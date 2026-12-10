const { EventEmitter } = require('events');
const { randomUUID } = require('crypto');
const Debug = require('debug');
const net = require('net');
const tls = require('tls');

const HeaderHostTransformer = require('./HeaderHostTransformer');

const getSocketId = () => randomUUID().slice(0, 7);

// An HTTP/1.x request line: an upper-case method, the target and the version.
const REQUEST_LINE = /^([A-Z]+) (\S+) HTTP\/1\.[01]$/;
const MAX_REQUEST_LINE_BYTES = 8 * 1024;

// Node's error codes for a certificate that failed verification.
const isCertificateError = err =>
  typeof err.code === 'string' && /^(ERR_TLS_|CERT_|UNABLE_TO_|DEPTH_ZERO_|SELF_SIGNED_)/.test(err.code);

// manages groups of tunnels
module.exports = class TunnelCluster extends EventEmitter {
  constructor(opts = {}) {
    super(opts);
    this.opts = opts;
    this.closed = false;
    // Sockets and timers to clean up in close(), so that nothing keeps the process alive.
    this.sockets = new Set();
    this.timers = new Set();
  }

  // Like emit(), but does nothing after close(): a closed cluster reports no events.
  emitIfOpen(...args) {
    if (!this.closed) {
      this.emit(...args);
    }
  }

  track(socket) {
    this.sockets.add(socket);
    socket.once('close', () => this.sockets.delete(socket));
    return socket;
  }

  // Safe to call more than once.
  close() {
    this.closed = true;
    this.timers.forEach(timer => clearTimeout(timer));
    this.timers.clear();
    this.sockets.forEach(socket => socket.destroy());
    this.sockets.clear();
  }

  // Tunnel never calls open() after close(): it clears its reopen timers first.
  open({ idleMonitoring = false } = {}) {
    const opt = this.opts;
    const id = getSocketId();
    // Retries of this tunnel socket; back to 0 after each successful local connection.
    let localRetries = 0;
    const debug = Debug(`mytunnel:TunnelCluster:${id}`);

    // Prefer IP if returned by the server
    const remoteHostOrIp = opt.remote_ip || opt.remote_host;
    const remotePort = opt.remote_port;
    const localHost = opt.local_host || 'localhost';
    const localPort = opt.local_port;
    const localProtocol = opt.local_https ? 'https' : 'http';
    const allowInvalidCert = opt.allow_invalid_cert;
    // With no certificate options, Node's default trust store checks the local server certificate.
    const { cert, key, ca } = opt.local_tls || {};
    const localTlsOptions = allowInvalidCert
      ? { rejectUnauthorized: false }
      : {
          cert,
          key,
          ca: ca ? [ca] : undefined,
          servername: net.isIP(localHost) ? undefined : localHost,
        };
    const isTunnelSecure = opt.is_tunnel_secure;
    const localReconnectionMaxRetryCount = opt.local_max_retries !== undefined ? opt.local_max_retries : Infinity;
    const localReconnectionDelay = opt.local_reconnect_delay !== undefined ? opt.local_reconnect_delay : 1000;

    debug(
      'establishing tunnel %s://%s:%s <> %s:%s [secure:%s]',
      localProtocol,
      localHost,
      localPort,
      remoteHostOrIp,
      remotePort,
      isTunnelSecure,
    );

    const connectionOptions = {
      host: remoteHostOrIp,
      port: remotePort,
      timeout: opt.connect_timeout,
      keepAlive: true,
    };

    // Connect to the ip from the server's answer, but check the certificate against the host name of
    // the tunnel server URL. For an ip host name, Node checks the ip subject alternative names.
    const remote = this.track(
      isTunnelSecure
        ? tls.connect({
            ...connectionOptions,
            servername: net.isIP(opt.remote_host) ? undefined : opt.remote_host,
            ca: opt.tunnel_ca ? [opt.tunnel_ca] : undefined,
          })
        : net.connect(connectionOptions),
    );

    // `opened`: the remote socket connected. `piped`: the local connection is piped and the handlers below report 'dead'.
    let opened = false;
    let piped = false;

    // The remote socket can close while the local connection is still pending or retrying.
    // The local connection is not piped yet in that case, so report the dead tunnel here, or it is never replaced.
    remote.once('close', () => {
      if (opened && !piped) {
        debug('remote closed before the local connection was piped');
        this.emitIfOpen('dead', { idleMonitoring });
      }
    });

    remote.on('error', err => {
      debug('got remote connection error', err.message);

      // emit connection refused errors immediately, because they
      // indicate that the tunnel can't be established.
      if (err.code === 'ECONNREFUSED') {
        this.emitIfOpen(
          'error',
          new Error(`connection refused: ${remoteHostOrIp}:${remotePort} (check your firewall settings)`),
        );
      } else if (isTunnelSecure && !opened && isCertificateError(err)) {
        // A certificate that is not trusted or not valid for the host name will not fix itself: report it.
        // Other errors before the handshake ends (a short network drop) are left to the timeout, as before.
        this.emitIfOpen('error', new Error(`TLS connection to the tunnel server failed: ${err.message}`));
      }
    });

    // idle connection detection
    if (idleMonitoring) {
      remote.once('timeout', () => {
        debug('remote timeout');
        remote.end();
      });
    }

    const connLocal = () => {
      if (this.closed || remote.destroyed) {
        debug('remote destroyed');
        return;
      }

      debug('connecting locally to %s://%s:%d', localProtocol, localHost, localPort);
      remote.pause();

      if (allowInvalidCert) {
        debug('allowing invalid certificates');
      }

      // connection to local http server
      const local = this.track(
        opt.local_https
          ? tls.connect({ host: localHost, port: localPort, ...localTlsOptions })
          : net.connect({ host: localHost, port: localPort }),
      );

      // Only for connecting: once the local connection is up, the piping below handles its errors, and an error
      // during a request just replaces this tunnel socket ('dead'), without a retry.
      const onConnectError = err => {
        debug('local error %O', err);
        local.end();
        if (localRetries < localReconnectionMaxRetryCount) {
          localRetries += 1;
          debug(
            `Local server connection is lost, reconnecting. Attempt ${localRetries}/${localReconnectionMaxRetryCount}`,
          );

          // retrying connection to local server; close() clears the timer
          const timer = setTimeout(() => {
            this.timers.delete(timer);
            connLocal();
          }, localReconnectionDelay);
          this.timers.add(timer);
        } else {
          // Tunnel reports this once and closes, so that the server releases the tunnel.
          this.emitIfOpen('unreachable');
        }
      };
      local.once('error', onConnectError);

      // For HTTPS the connection is usable after the TLS handshake, which can still fail.
      local.once(opt.local_https ? 'secureConnect' : 'connect', () => {
        debug('connected locally');
        local.removeListener('error', onConnectError);
        if (remote.destroyed) {
          // The 'close' handler of remote has already reported the dead tunnel.
          debug('remote destroyed before local connected');
          local.destroy();
          return;
        }
        piped = true;
        remote.resume();

        localRetries = 0;

        // Requests flow from the tunnel socket to the local server (through the Host header rewrite for
        // local_host), responses flow back. stream.pipeline() is not used: on an error it destroys every
        // stream in its chain, which would drop a response still queued on the tunnel socket.
        let reported = false;
        const reportDead = reason => {
          if (reported) {
            return;
          }
          reported = true;
          debug('stream finished: %s', reason);
          local.destroy();
          remote.destroy();
          this.emitIfOpen('dead', { idleMonitoring });
        };
        const inbound = opt.local_host ? remote.pipe(new HeaderHostTransformer({ host: opt.local_host })) : remote;
        if (opt.local_host) {
          debug('transform Host header to %s', opt.local_host);
        }
        inbound.pipe(local);
        local.pipe(remote);
        local.on('error', err => debug('local error after connect: %s', err.message));
        // The local server is done (closed or reset): send what is left to the tunnel server, then report.
        // A reset is passed on as a normal end, as before, because a reset can also follow a complete response.
        local.once('close', () => {
          if (!remote.writableEnded) {
            remote.end();
          }
        });
        remote.once('finish', () => reportDead('all data sent to the tunnel server'));
        remote.once('close', () => reportDead('tunnel socket closed'));

        // Only logs: the handlers above report the dead tunnel socket.
        local.once('close', hadError => {
          debug('local connection closed [%s]', hadError);
        });
      });
    };

    // Report the request on this socket from its first line only: collect bytes up to the first CRLF
    // (at most 8 KiB), then stop listening, so body data is never decoded or mistaken for a request.
    let firstBytes = null;
    const onFirstData = chunk => {
      firstBytes = firstBytes ? Buffer.concat([firstBytes, chunk]) : chunk;
      const end = firstBytes.indexOf('\r\n');
      // Wait for a full-length line plus its CRLF, however the data is split into chunks.
      if (end === -1 && firstBytes.length < MAX_REQUEST_LINE_BYTES + 2) {
        return;
      }
      remote.removeListener('data', onFirstData);
      const isRequestLine = end !== -1 && end <= MAX_REQUEST_LINE_BYTES;
      const match = isRequestLine ? REQUEST_LINE.exec(firstBytes.subarray(0, end).toString('latin1')) : null;
      firstBytes = null;
      if (match) {
        this.emitIfOpen('request', {
          method: match[1],
          path: match[2],
        });
      }
    };
    remote.on('data', onFirstData);

    // tunnel is considered open when remote connects
    // A TLS socket is usable, and its certificate checked, only after the handshake.
    remote.once(isTunnelSecure ? 'secureConnect' : 'connect', () => {
      opened = true;
      remote.setTimeout(opt.idle_timeout);
      this.emitIfOpen('open', remote);
      connLocal();
    });
  }
};
