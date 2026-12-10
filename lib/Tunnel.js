/* eslint-disable consistent-return, no-underscore-dangle */

const { EventEmitter } = require('events');
const fs = require('fs');
const axios = require('axios');
const debug = require('debug')('mytunnel:Tunnel');

const TunnelCluster = require('./TunnelCluster');
const validateOptions = require('./validateOptions');
const validateServerInfo = require('./validateServerInfo');

// Host name of a URL, without the brackets of an IPv6 address, as net.connect() expects it.
const getHostname = url => new URL(url).hostname.replace(/^\[(.*)\]$/, '$1');

module.exports = class Tunnel extends EventEmitter {
  #secure = false;

  constructor(opts = {}) {
    super();
    // Wrong options never throw here: open() reports them, so the caller gets a rejection or callback.
    try {
      this.opts = validateOptions(opts);
      this.optionsError = null;
    } catch (err) {
      this.opts = {};
      this.optionsError = err;
    }
    this.closed = false;
    this.destroyTimer = null;
    // Timers that reopen a dead tunnel socket after 1 s; close() clears them.
    this.reopenTimers = new Set();
    // Callback of open(); see settleOpen().
    this.openCallback = null;
    // Aborts the pending request to the tunnel server when close() is called during it.
    this.abortController = null;
    // As before, an 'error' event with no user listener does not crash the process
    // (earlier versions added an internal listener once the server answered).
    this.on('error', err => debug('error: %s', err.message));
  }

  _getInfo(body) {
    /* eslint-disable camelcase */
    const { id, ip, port, url, cached_url, max_conn_count, is_tunnel_secure } = body;
    const {
      host,
      port: local_port,
      local_host,
      local_https,
      allow_invalid_cert,
      local_max_retries,
      local_reconnect_delay,
      connect_timeout,
      idle_timeout,
    } = this.opts;

    return {
      name: id,
      url,
      cached_url,
      max_conn: max_conn_count || 1,
      remote_host: getHostname(host),
      remote_ip: ip,
      remote_port: port,
      local_port,
      local_host,
      local_https,
      local_tls: this.localTls,
      tunnel_ca: this.tunnelCa,
      allow_invalid_cert,
      // One strict boolean for both the socket type and `secure`: a server answer of 1 or "true" is not TLS.
      is_tunnel_secure: is_tunnel_secure === true,
      local_max_retries,
      local_reconnect_delay,
      connect_timeout: connect_timeout,
      idle_timeout: idle_timeout ?? 15_000,
    };
    /* eslint-enable camelcase */
  }

  // initialize connection
  // callback with connection info
  _init(cb) {
    const opt = this.opts;
    const getInfo = this._getInfo.bind(this);

    this.abortController = new AbortController();
    const params = {
      responseType: 'json',
      timeout: opt.connect_timeout,
      signal: this.abortController.signal,
      // Every HTTP status reaches the code below, so that the server's own error message is kept.
      validateStatus: () => true,
    };

    const baseUri = `${opt.host}/`;
    // no subdomain at first, maybe use requested domain
    const assignedDomain = opt.subdomain;
    // where to quest
    let uri = baseUri + (assignedDomain || '?new');
    if (opt.request_secure_tunnel) {
      uri += assignedDomain ? '?' : '&';
      uri += 'secureTunnel';
    }

    axios
      .get(uri, params)
      .then(res => {
        const body = res.data;
        debug('got tunnel information', res.data);
        if (res.status !== 200) {
          const serverMessage =
            body && typeof body === 'object' && typeof body.message === 'string' && body.message !== ''
              ? body.message
              : null;
          const err = new Error(serverMessage || `tunnel server returned status ${res.status}`);
          err.status = res.status;
          return cb(err);
        }
        let checked;
        try {
          checked = validateServerInfo(body, opt.max_conn);
        } catch (err) {
          return cb(err);
        }
        cb(null, getInfo(checked));
      })
      .catch(err => {
        return cb(err);
      })
      .finally(() => {
        this.abortController = null;
      });
  }

  _establish(info) {
    // increase max event listeners so that localtunnel consumers don't get
    // warning messages as soon as they setup even one listener. See #71
    this.setMaxListeners(info.max_conn + (EventEmitter.defaultMaxListeners || 10));

    this.tunnelCluster = new TunnelCluster(info);

    // only emit the url the first time
    this.tunnelCluster.once('open', () => {
      this.emit('url', info.url);
    });

    // Before the first socket is open, an error fails open(); later errors go to the 'error' event.
    // The cluster emits nothing after close(), so these handlers need no `closed` check.
    this.tunnelCluster.on('error', err => {
      debug('got socket error', err.message);
      if (this.openCallback) {
        this.failOpen(err);
        return;
      }
      this.emit('error', err);
    });

    let tunnelCount = 0;

    // track open count
    this.tunnelCluster.on('open', () => {
      tunnelCount++;
      debug('tunnel open [total: %d]', tunnelCount);
      this.cancelDestroy();

      // wait for at least one socket to be opened,
      // since other processes might lock event loop
      // which might cause socket close on the tunnel server due to timeout
      this.settleOpen();
    });

    // when a tunnel dies, open a new one
    this.tunnelCluster.on('dead', tunnelOptions => {
      debug('tunnel dead [total: %d]', tunnelCount);
      if (tunnelCount > 0) {
        tunnelCount -= 1;
        this.scheduleDestroy(info.connect_timeout);
      } else {
        debug('Emitted dead tunnels more than it should');
      }
      const timer = setTimeout(() => {
        this.reopenTimers.delete(timer);
        this.tunnelCluster.open(tunnelOptions);
      }, 1000);
      this.reopenTimers.add(timer);
    });

    // A tunnel socket used up its retries to the local server: report it once and close the tunnel.
    // close() closes the cluster, so a second socket that fails later emits nothing.
    this.tunnelCluster.on('unreachable', () => {
      try {
        this.emit('error', new Error('Local server unreachable'));
      } finally {
        // Also when an 'error' listener throws, as the CLI does.
        this.close();
      }
    });

    this.tunnelCluster.on('request', req => {
      this.emit('request', req);
    });

    // establish as many tunnels as allowed
    for (let count = 0; count < info.max_conn; ++count) {
      const idleMonitoring = count === 0;
      this.tunnelCluster.open({ idleMonitoring });
    }

    this.scheduleDestroy(info.connect_timeout);
  }

  // Calls the open() callback once. Later calls do nothing.
  settleOpen(err) {
    const cb = this.openCallback;
    this.openCallback = null;
    if (cb) {
      cb(err);
    }
  }

  // A failed open() closes the tunnel first, then calls the callback with the error.
  failOpen(err) {
    const cb = this.openCallback;
    this.openCallback = null;
    this.close();
    if (cb) {
      cb(err);
    }
  }

  // True only when the sockets to the tunnel server use TLS. Read-only.
  get secure() {
    return this.#secure;
  }

  // Reads the certificate files once per tunnel: those for a local HTTPS server and tunnel_ca.
  async readTlsFiles() {
    const { local_https: localHttps, allow_invalid_cert: allowInvalidCert } = this.opts;
    const read = async name => {
      const file = this.opts[name];
      if (file === undefined || file === null) {
        return undefined;
      }
      try {
        return await fs.promises.readFile(file);
      } catch {
        throw new Error(`cannot read ${name}: ${file}`);
      }
    };
    const tunnelCa = await read('tunnel_ca');
    if (!localHttps || allowInvalidCert) {
      return { local: {}, tunnelCa };
    }
    const [cert, key, ca] = await Promise.all([read('local_cert'), read('local_key'), read('local_ca')]);
    return { local: { cert, key, ca }, tunnelCa };
  }

  open(cb) {
    if (this.closed) {
      process.nextTick(cb, new Error('Tunnel closed before it was opened'));
      return;
    }
    this.openCallback = cb;
    if (this.optionsError) {
      const err = this.optionsError;
      process.nextTick(() => this.failOpen(err));
      return;
    }
    this.readTlsFiles().then(
      files => {
        if (this.closed) {
          return;
        }
        this.localTls = files.local;
        this.tunnelCa = files.tunnelCa;
        this.requestTunnel();
      },
      err => {
        if (!this.closed) {
          this.failOpen(err);
        }
      },
    );
  }

  requestTunnel() {
    this._init((err, info) => {
      if (this.closed) {
        // close() was called during the request and has already called back.
        return;
      }
      if (err) {
        return this.failOpen(err);
      }

      this.#secure = info.is_tunnel_secure;
      if (this.opts.require_secure_tunnel && !this.#secure) {
        return this.failOpen(new Error('the tunnel server did not provide a secure tunnel'));
      }

      this.clientId = info.name;
      this.url = info.url;

      // `cached_url` is only returned by proxy servers that support resource caching.
      if (info.cached_url) {
        this.cachedUrl = info.cached_url;
      }

      this._establish(info);
    });
  }

  // Idempotent. After close() the tunnel emits no event and keeps no socket or timer.
  close() {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.cancelDestroy();
    this.reopenTimers.forEach(timer => clearTimeout(timer));
    this.reopenTimers.clear();
    if (this.abortController) {
      this.abortController.abort();
    }
    if (this.tunnelCluster) {
      this.tunnelCluster.close();
    }
    this.emit('close');
    this.settleOpen(new Error('Tunnel closed before it was opened'));
  }

  scheduleDestroy(ms) {
    if (!this.destroyTimer) {
      this.destroyTimer = setTimeout(() => this.destroy(), ms);
    }
  }

  cancelDestroy() {
    if (this.destroyTimer !== null) {
      clearTimeout(this.destroyTimer);
      this.destroyTimer = null;
    }
  }

  destroy() {
    const err = new Error('Tunnel timed out');
    if (this.openCallback) {
      this.failOpen(err);
      return;
    }
    try {
      this.emit('error', err);
    } finally {
      this.close();
    }
  }
};
