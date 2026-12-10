'use strict';

const { expect } = require('chai');

const easyTunnel = require('../easyTunnel');
const {
  startFakeTunnelServer,
  sendThroughTunnel,
  startEchoServer,
  getClosedPort,
} = require('./helpers/fakeTunnelServer');

const waitFor = (emitter, event) => new Promise(resolve => emitter.once(event, (...args) => resolve(args)));

describe('easyTunnel (no external server)', () => {
  let server;
  let local;
  let tunnel;

  beforeEach(async () => {
    server = await startFakeTunnelServer();
    local = await startEchoServer();
  });

  afterEach(async () => {
    if (tunnel) tunnel.close();
    tunnel = undefined;
    await server.close();
    await local.close();
  });

  describe('call forms', () => {
    it('easyTunnel(options) resolves with an open tunnel', async () => {
      tunnel = await easyTunnel({ port: local.port, host: server.apiUrl });
      expect(tunnel.url).to.equal('http://fake.tunnel.test');
      expect(tunnel.clientId).to.equal('fake');
    });

    it('easyTunnel(port, options) resolves with an open tunnel', async () => {
      tunnel = await easyTunnel(local.port, { host: server.apiUrl });
      expect(tunnel.opts.port).to.equal(local.port);
    });

    it('easyTunnel(options, callback) returns the tunnel and calls back with it', async () => {
      let returned;
      const fromCallback = await new Promise((resolve, reject) => {
        returned = easyTunnel({ port: local.port, host: server.apiUrl }, (err, t) => (err ? reject(err) : resolve(t)));
      });
      tunnel = fromCallback;
      expect(returned).to.equal(fromCallback);
    });

    it('easyTunnel(port, options, callback) calls back with the tunnel', async () => {
      tunnel = await new Promise((resolve, reject) => {
        easyTunnel(local.port, { host: server.apiUrl }, (err, t) => (err ? reject(err) : resolve(t)));
      });
      expect(tunnel.opts.port).to.equal(local.port);
    });

    it('easyTunnel(options) rejects when the server fails', async () => {
      const host = `http://127.0.0.1:${await getClosedPort()}`;
      const err = await easyTunnel({ port: local.port, host }).catch(e => e);
      expect(err.code).to.equal('ECONNREFUSED');
    });

    it('easyTunnel(options, callback) passes the error to the callback', async () => {
      const host = `http://127.0.0.1:${await getClosedPort()}`;
      const err = await new Promise(resolve => {
        easyTunnel({ port: local.port, host }, e => resolve(e));
      });
      expect(err.code).to.equal('ECONNREFUSED');
    });
  });

  describe('traffic', () => {
    it('proxies a request to the local server without changing the Host header', async () => {
      tunnel = await easyTunnel({ port: local.port, host: server.apiUrl });
      const socket = await server.socket();
      const response = await sendThroughTunnel(socket, { method: 'POST', path: '/hook?a=1', body: 'payload' });
      expect(response).to.match(/^HTTP\/1\.1 200 OK/);
      expect(response).to.contain('POST /hook?a=1 host=fake.tunnel.test body=payload');
    });

    it('rewrites the Host header when local_host is set', async () => {
      tunnel = await easyTunnel({ port: local.port, host: server.apiUrl, local_host: '127.0.0.1' });
      const response = await sendThroughTunnel(await server.socket());
      expect(response).to.contain('GET / host=127.0.0.1 body=');
    });

    it('emits a request event with method and path', async () => {
      tunnel = await easyTunnel({ port: local.port, host: server.apiUrl });
      const requestEvent = waitFor(tunnel, 'request');
      await sendThroughTunnel(await server.socket(), { method: 'DELETE', path: '/items/7' });
      const [info] = await requestEvent;
      expect(info).to.deep.equal({ method: 'DELETE', path: '/items/7' });
    });

    it('opens a new tunnel socket after a request finishes', async () => {
      tunnel = await easyTunnel({ port: local.port, host: server.apiUrl });
      const first = await server.socket(0);
      await sendThroughTunnel(first);
      const socket = await server.socket(1);
      const response = await sendThroughTunnel(socket, { path: '/second' });
      expect(response).to.contain('GET /second');
    });
  });

  describe('events and sockets', () => {
    it('emits url once, after the first socket opens', async () => {
      await server.close();
      server = await startFakeTunnelServer({ maxConn: 3 });
      const urls = [];
      tunnel = await new Promise((resolve, reject) => {
        const t = easyTunnel({ port: local.port, host: server.apiUrl }, err => (err ? reject(err) : resolve(t)));
        t.on('url', u => urls.push(u));
      });
      await new Promise(resolve => setTimeout(resolve, 200));
      expect(urls).to.deep.equal(['http://fake.tunnel.test']);
      expect(server.sockets).to.have.length(3);
    });

    it('opens max_conn_count sockets', async () => {
      await server.close();
      server = await startFakeTunnelServer({ maxConn: 4 });
      tunnel = await easyTunnel({ port: local.port, host: server.apiUrl });
      await new Promise(resolve => setTimeout(resolve, 200));
      expect(server.sockets).to.have.length(4);
    });

    it('raises the max listener count to fit all sockets', async () => {
      await server.close();
      server = await startFakeTunnelServer({ maxConn: 20 });
      tunnel = await easyTunnel({ port: local.port, host: server.apiUrl });
      expect(tunnel.getMaxListeners()).to.be.at.least(20);
    });
  });

  describe('local server failures', () => {
    it('emits "Local server unreachable" after local_max_retries attempts', async () => {
      const closedPort = await getClosedPort();
      tunnel = await easyTunnel({
        port: closedPort,
        host: server.apiUrl,
        local_max_retries: 2,
        local_reconnect_delay: 20,
      });
      const [err] = await waitFor(tunnel, 'error');
      expect(err.message).to.equal('Local server unreachable');
    });

    it('connects once the local server comes up within the retries', async () => {
      const port = await getClosedPort();
      tunnel = await easyTunnel({ port, host: server.apiUrl, local_reconnect_delay: 100 });
      const errors = [];
      tunnel.on('error', e => errors.push(e));
      await new Promise(resolve => setTimeout(resolve, 150));
      const late = require('http').createServer((req, res) => res.end('late'));
      await new Promise(resolve => late.listen(port, resolve));
      try {
        const response = await sendThroughTunnel(await server.socket());
        expect(response).to.contain('late');
        expect(errors).to.deep.equal([]);
      } finally {
        late.closeAllConnections();
        await new Promise(resolve => late.close(resolve));
      }
    });
  });

  describe('tunnel server failures', () => {
    it('opens a new tunnel socket when the server closes one while the local server is down', async () => {
      tunnel = await easyTunnel({ port: await getClosedPort(), host: server.apiUrl, local_reconnect_delay: 100 });
      const first = await server.socket(0);
      // Let the client fail to reach the local server at least once.
      await new Promise(resolve => setTimeout(resolve, 250));
      first.destroy();
      await server.socket(1);
    });

    it('emits a connection refused error when the tunnel port closes', async () => {
      tunnel = await easyTunnel({ port: local.port, host: server.apiUrl });
      const socket = await server.socket();
      server.stopTunnelPort();
      const error = waitFor(tunnel, 'error');
      socket.destroy();
      const [err] = await error;
      expect(err.message).to.match(/^connection refused: 127\.0\.0\.1:\d+/);
    });

    it('fails with "Tunnel timed out" when no tunnel socket opens within connect_timeout', async () => {
      await server.close();
      // `.invalid` never resolves (RFC 6761), so the tunnel socket never connects.
      server = await startFakeTunnelServer({ body: { ip: 'tunnel.invalid' } });
      const err = await easyTunnel({ port: local.port, host: server.apiUrl, connect_timeout: 300 }).catch(e => e);
      expect(err.message).to.equal('Tunnel timed out');
    });

    it('fails with connection refused when the tunnel port is closed at start', async () => {
      await server.close();
      server = await startFakeTunnelServer({ body: { port: await getClosedPort() } });
      const err = await easyTunnel({ port: local.port, host: server.apiUrl }).catch(e => e);
      expect(err.message).to.match(/^connection refused: 127\.0\.0\.1:\d+ \(check your firewall settings\)$/);
    });
  });

  describe('close', () => {
    it('sets closed, emits close and destroys the tunnel sockets', async () => {
      tunnel = await easyTunnel({ port: local.port, host: server.apiUrl });
      const socket = await server.socket();
      const socketClosed = waitFor(socket, 'close');
      const closeEvent = waitFor(tunnel, 'close');
      tunnel.close();
      await closeEvent;
      await socketClosed;
      expect(tunnel.closed).to.equal(true);
    });

    it('does not open new sockets after close', async () => {
      tunnel = await easyTunnel({ port: local.port, host: server.apiUrl });
      tunnel.close();
      await new Promise(resolve => setTimeout(resolve, 1500));
      expect(server.sockets).to.have.length(1);
    });

    it('emits no error after close, also when a socket died just before', async () => {
      tunnel = await easyTunnel({ port: local.port, host: server.apiUrl, connect_timeout: 300 });
      const errors = [];
      tunnel.on('error', e => errors.push(e.message));
      const socket = await server.socket();
      server.stopTunnelPort();
      const dead = waitFor(tunnel.tunnelCluster, 'dead');
      socket.destroy();
      await dead;
      tunnel.close();
      // Longer than connect_timeout and the 1 s reopen delay.
      await new Promise(resolve => setTimeout(resolve, 1500));
      expect(errors).to.deep.equal([]);
    });

    it('reports an error when closed before the first socket opens', async () => {
      const err = await new Promise(resolve => {
        const t = easyTunnel({ port: local.port, host: server.apiUrl }, e => resolve(e));
        t.close();
      });
      expect(err).to.be.instanceOf(Error);
      expect(err.message).to.equal('Socket close requested earlier than it was opened');
    });
  });
});
