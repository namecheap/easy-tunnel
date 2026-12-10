'use strict';

const { expect } = require('chai');
const path = require('path');
const fs = require('fs');
const net = require('net');

const easyTunnel = require('../easyTunnel');
const {
  countClusterOpens,
  startFakeTunnelServer,
  sendThroughTunnel,
  startEchoServer,
  getClosedPort,
} = require('./helpers/fakeTunnelServer');

const waitFor = (emitter, event) => new Promise(resolve => emitter.once(event, (...args) => resolve(args)));
// Resolves when the local server has received data on a new connection: a later write is a separate chunk.
const localReceived = local =>
  new Promise(resolve => local.server.once('connection', socket => socket.once('data', () => resolve())));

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

    it('proxies a binary body unchanged when local_host is set', async () => {
      // A local server that answers with the hex of the body it received.
      const hexServer = require('http').createServer((req, res) => {
        const parts = [];
        req.on('data', d => parts.push(d));
        req.on('end', () => res.end(Buffer.concat(parts).toString('hex')));
      });
      await new Promise(resolve => hexServer.listen(0, resolve));
      try {
        tunnel = await easyTunnel({ port: hexServer.address().port, host: server.apiUrl, local_host: '127.0.0.1' });
        const socket = await server.socket();
        const response = await new Promise((resolve, reject) => {
          const parts = [];
          socket.on('data', d => parts.push(d));
          socket.once('end', () => resolve(Buffer.concat(parts).toString('latin1')));
          socket.once('error', reject);
          socket.write(
            Buffer.concat([
              Buffer.from(
                'POST /up HTTP/1.1\r\nHost: fake.tunnel.test\r\nContent-Length: 6\r\nConnection: close\r\n\r\n',
              ),
              Buffer.from([0xff, 0xfe, 0x80, 0x00, 0xc3, 0x28]),
            ]),
          );
        });
        expect(response).to.match(/^HTTP\/1\.1 200 OK/);
        expect(response.endsWith('fffe8000c328')).to.equal(true);
      } finally {
        hexServer.closeAllConnections();
        await new Promise(resolve => hexServer.close(resolve));
      }
    });

    it('emits a request event with method and path', async () => {
      tunnel = await easyTunnel({ port: local.port, host: server.apiUrl });
      const requestEvent = waitFor(tunnel, 'request');
      await sendThroughTunnel(await server.socket(), { method: 'DELETE', path: '/items/7' });
      const [info] = await requestEvent;
      expect(info).to.deep.equal({ method: 'DELETE', path: '/items/7' });
    });

    it('emits one request event when the body starts with text like a request line', async () => {
      // The local connection opens with the tunnel: start waiting for its data first.
      const received = localReceived(local);
      tunnel = await easyTunnel({ port: local.port, host: server.apiUrl });
      const events = [];
      tunnel.on('request', info => events.push(info));
      const socket = await server.socket();
      const response = new Promise(resolve => {
        let text = '';
        socket.on('data', d => {
          text += d;
        });
        socket.once('end', () => resolve(text));
      });
      socket.write('POST /real HTTP/1.1\r\nHost: fake.tunnel.test\r\nContent-Length: 22\r\nConnection: close\r\n\r\n');
      await received;
      socket.write('DELETE /fake-in-body\r\n');
      expect(await response).to.contain('POST /real');
      expect(events).to.deep.equal([{ method: 'POST', path: '/real' }]);
    });

    it('emits no request event for data that is not an HTTP request line', async () => {
      tunnel = await easyTunnel({ port: local.port, host: server.apiUrl });
      const events = [];
      tunnel.on('request', info => events.push(info));
      const socket = await server.socket();
      const closed = waitFor(socket, 'close');
      // Read the answer (400 Bad Request), or the socket never ends.
      socket.resume();
      socket.write('hello world\r\n\r\n');
      await closed;
      expect(events).to.deep.equal([]);
    });

    it('emits a request event for a request line split over two chunks', async () => {
      // The local connection opens with the tunnel: start waiting for its data first.
      const received = localReceived(local);
      tunnel = await easyTunnel({ port: local.port, host: server.apiUrl });
      const requestEvent = waitFor(tunnel, 'request');
      const socket = await server.socket();
      socket.write('GET /spl');
      await received;
      socket.write('it HTTP/1.1\r\nHost: fake.tunnel.test\r\nConnection: close\r\n\r\n');
      const [info] = await requestEvent;
      expect(info).to.deep.equal({ method: 'GET', path: '/split' });
    });

    it('emits a request event for an 8 KiB line whose CRLF comes in the next chunk', async () => {
      // The local connection opens with the tunnel: start waiting for its data first.
      const received = localReceived(local);
      tunnel = await easyTunnel({ port: local.port, host: server.apiUrl });
      const requestEvent = waitFor(tunnel, 'request');
      const socket = await server.socket();
      socket.resume();
      const target = `/${'a'.repeat(8192 - 'GET / HTTP/1.1'.length)}`;
      const line = `GET ${target} HTTP/1.1`;
      expect(line.length).to.equal(8192);
      socket.write(line);
      await received;
      socket.write('\r\nHost: x\r\nConnection: close\r\n\r\n');
      const [info] = await requestEvent;
      expect(info).to.deep.equal({ method: 'GET', path: target });
    });

    it('emits no request event when the first line is longer than 8 KiB', async () => {
      tunnel = await easyTunnel({ port: local.port, host: server.apiUrl });
      const events = [];
      tunnel.on('request', info => events.push(info));
      const socket = await server.socket();
      const closed = waitFor(socket, 'close');
      socket.resume();
      socket.write(`GET /${'a'.repeat(9 * 1024)} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`);
      await closed;
      expect(events).to.deep.equal([]);
    });

    it('closes and replaces an idle tunnel socket after idle_timeout', async () => {
      tunnel = await easyTunnel({ port: local.port, host: server.apiUrl, idle_timeout: 100 });
      const errors = [];
      tunnel.on('error', e => errors.push(e.message));
      const first = await server.socket(0);
      first.resume();
      await waitFor(first, 'close');
      // The client reopens a dead socket after 1 s.
      await server.socket(1);
      expect(errors).to.deep.equal([]);
    });

    it('emits dead once and opens one new socket when the local server closes the connection', async () => {
      tunnel = await easyTunnel({ port: local.port, host: server.apiUrl });
      for (let i = 0; i < 3; i += 1) {
        expect(await sendThroughTunnel(await server.socket(i), { path: `/r${i}` })).to.contain(`GET /r${i}`);
      }
      await server.socket(3);
      // A negative check: one dead socket must not be replaced twice (the reopen comes after 1 s).
      await new Promise(resolve => setTimeout(resolve, 1200));
      expect(server.sockets).to.have.length(4);
    });

    it('destroys the local connection when the tunnel socket closes', async () => {
      const localClosed = new Promise(resolve => {
        local.server.once('connection', socket => socket.once('close', resolve));
      });
      tunnel = await easyTunnel({ port: local.port, host: server.apiUrl });
      (await server.socket()).destroy();
      await localClosed;
    });

    [false, true].forEach(withLocalHost => {
      it(`proxies a 1 MiB body in both directions unchanged${withLocalHost ? ' with local_host' : ''}`, async () => {
        const crypto = require('crypto');
        const sha = data => crypto.createHash('sha256').update(data).digest('hex');
        const requestBody = crypto.randomBytes(1024 * 1024);
        const responseBody = crypto.randomBytes(1024 * 1024);
        let received = null;
        const big = require('http').createServer((req, res) => {
          const parts = [];
          req.on('data', d => parts.push(d));
          req.on('end', () => {
            received = Buffer.concat(parts);
            res.writeHead(200, { 'content-length': responseBody.length, connection: 'close' });
            res.end(responseBody);
          });
        });
        await new Promise(resolve => big.listen(0, resolve));
        try {
          tunnel = await easyTunnel({
            port: big.address().port,
            host: server.apiUrl,
            ...(withLocalHost ? { local_host: '127.0.0.1' } : {}),
          });
          const socket = await server.socket();
          const raw = await new Promise((resolve, reject) => {
            const parts = [];
            socket.on('data', d => parts.push(d));
            socket.once('end', () => resolve(Buffer.concat(parts)));
            socket.once('error', reject);
            socket.write(
              `POST /upload HTTP/1.1\r\nHost: fake.tunnel.test\r\nContent-Length: ${requestBody.length}\r\nConnection: close\r\n\r\n`,
            );
            socket.write(requestBody);
          });
          const headerEnd = raw.indexOf('\r\n\r\n');
          expect(raw.subarray(0, headerEnd).toString('latin1')).to.match(/^HTTP\/1\.1 200 OK/);
          expect(sha(raw.subarray(headerEnd + 4))).to.equal(sha(responseBody));
          expect(sha(received)).to.equal(sha(requestBody));
        } finally {
          big.closeAllConnections();
          await new Promise(resolve => big.close(resolve));
        }
      });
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

    it('opens at most max_conn sockets', async () => {
      await server.close();
      server = await startFakeTunnelServer({ maxConn: 50 });
      const opens = countClusterOpens();
      try {
        tunnel = await easyTunnel({ port: local.port, host: server.apiUrl });
        // All sockets are opened at once, before easyTunnel() resolves.
        expect(opens.count()).to.equal(10);
      } finally {
        opens.restore();
      }
      await server.socket(9);
    });

    it('opens at most the max_conn that is passed', async () => {
      await server.close();
      server = await startFakeTunnelServer({ maxConn: 50 });
      const opens = countClusterOpens();
      try {
        tunnel = await easyTunnel({ port: local.port, host: server.apiUrl, max_conn: 3 });
        // All sockets are opened at once, before easyTunnel() resolves.
        expect(opens.count()).to.equal(3);
      } finally {
        opens.restore();
      }
      await server.socket(2);
    });

    it('raises the max listener count to fit all sockets', async () => {
      await server.close();
      server = await startFakeTunnelServer({ maxConn: 20 });
      tunnel = await easyTunnel({ port: local.port, host: server.apiUrl });
      expect(tunnel.getMaxListeners()).to.be.at.least(20);
    });
  });

  describe('local server failures', () => {
    it('closes the tunnel after "Local server unreachable"', async () => {
      tunnel = await easyTunnel({
        port: await getClosedPort(),
        host: server.apiUrl,
        local_max_retries: 2,
        local_reconnect_delay: 20,
      });
      const socket = await server.socket();
      const serverSocketClosed = waitFor(socket, 'close');
      const events = [];
      tunnel.on('error', e => events.push(`error: ${e.message}`));
      const closed = waitFor(tunnel, 'close').then(() => events.push('close'));
      await closed;
      await serverSocketClosed;
      expect(events).to.deep.equal(['error: Local server unreachable', 'close']);
      expect(tunnel.closed).to.equal(true);
    });

    it('emits "Local server unreachable" once when several sockets fail', async () => {
      await server.close();
      server = await startFakeTunnelServer({ maxConn: 5 });
      tunnel = await easyTunnel({
        port: await getClosedPort(),
        host: server.apiUrl,
        local_max_retries: 1,
        local_reconnect_delay: 20,
      });
      const errors = [];
      tunnel.on('error', e => errors.push(e.message));
      await waitFor(tunnel, 'close');
      await new Promise(resolve => setTimeout(resolve, 200));
      expect(errors).to.deep.equal(['Local server unreachable']);
    });

    it('gives each socket its own retries', async () => {
      await server.close();
      server = await startFakeTunnelServer({ maxConn: 4 });
      const port = await getClosedPort();
      // 3 retries 100 ms apart leave about 300 ms for the local server to start.
      tunnel = await easyTunnel({ port, host: server.apiUrl, local_max_retries: 3, local_reconnect_delay: 100 });
      const errors = [];
      tunnel.on('error', e => errors.push(e.message));
      // All 4 sockets fail at once; the local server starts during their retries.
      await new Promise(resolve => setTimeout(resolve, 120));
      const late = require('http').createServer((req, res) => res.end('late'));
      await new Promise(resolve => late.listen(port, resolve));
      try {
        for (let i = 0; i < 4; i += 1) {
          expect(await sendThroughTunnel(await server.socket(i))).to.contain('late');
        }
        expect(errors).to.deep.equal([]);
      } finally {
        late.closeAllConnections();
        await new Promise(resolve => late.close(resolve));
      }
    });

    it('does not report "Local server unreachable" when the local server resets one connection', async () => {
      // A local server that accepts connections, but resets the first one when data arrives.
      let resets = 0;
      const resetting = net.createServer(socket => {
        socket.on('error', () => {});
        socket.once('data', () => {
          if (resets === 0) {
            resets += 1;
            socket.resetAndDestroy();
          } else {
            socket.end('HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok');
          }
        });
      });
      await new Promise(resolve => resetting.listen(0, resolve));
      try {
        tunnel = await easyTunnel({ port: resetting.address().port, host: server.apiUrl, local_max_retries: 0 });
        const errors = [];
        tunnel.on('error', e => errors.push(e.message));
        await sendThroughTunnel(await server.socket(0)).catch(() => {});
        // The client replaces the tunnel socket, and the tunnel stays open.
        await server.socket(1);
        await new Promise(resolve => setTimeout(resolve, 500));
        expect(errors).to.deep.equal([]);
        expect(tunnel.closed).to.equal(false);
      } finally {
        resetting.close();
      }
    });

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

  describe('invalid options', () => {
    it('rejects when port is missing', async () => {
      const err = await easyTunnel({ host: server.apiUrl }).catch(e => e);
      expect(err).to.be.instanceOf(TypeError);
      expect(err.message).to.equal('port must be an integer from 1 to 65535');
      expect(server.apiRequests).to.have.length(0);
    });

    it('rejects, and does not throw, for easyTunnel(null)', async () => {
      let promise;
      expect(() => {
        promise = easyTunnel(null);
      }).not.to.throw();
      const err = await promise.catch(e => e);
      expect(err.message).to.equal('options must be an object');
    });

    it('passes the error to the callback for a wrong port, once and asynchronously', async () => {
      const calls = [];
      let returned = false;
      tunnel = easyTunnel({ port: 99999, host: server.apiUrl }, e => calls.push({ e, returned }));
      returned = true;
      await new Promise(resolve => setTimeout(resolve, 100));
      expect(calls).to.have.length(1);
      expect(calls[0].returned, 'called after easyTunnel() returned').to.equal(true);
      expect(calls[0].e.message).to.equal('port must be an integer from 1 to 65535');
      expect(tunnel.closed).to.equal(true);
      expect(server.apiRequests).to.have.length(0);
    });

    it('rejects for a host without a scheme', async () => {
      const host = server.apiUrl.replace('http://', '');
      const err = await easyTunnel({ port: local.port, host }).catch(e => e);
      expect(err.message).to.equal('host must be an http or https URL, for example https://tunnel.example');
      expect(server.apiRequests).to.have.length(0);
    });

    it('rejects for a subdomain with a slash or a query', async () => {
      const err = await easyTunnel({ port: local.port, host: server.apiUrl, subdomain: 'a/b?x=1#y' }).catch(e => e);
      expect(err.message).to.match(/^subdomain must be 4 to 65 characters/);
      expect(server.apiRequests).to.have.length(0);
    });

    it('sends /?new, not //?new, for a host with a trailing slash', async () => {
      tunnel = await easyTunnel({ port: local.port, host: `${server.apiUrl}/` });
      expect(server.apiRequests).to.deep.equal(['/?new']);
    });

    it("leaves the caller's options object unchanged", async () => {
      const options = { port: String(local.port), host: server.apiUrl };
      tunnel = await easyTunnel(options);
      expect(options).to.deep.equal({ port: String(local.port), host: server.apiUrl });
    });
  });

  describe('local https', () => {
    const fixture = name => path.join(__dirname, '..', 'fixtures', 'tls', name);
    let https;

    // An HTTPS server with the fixture certificate for `localhost`, signed by the fixture CA.
    async function startHttpsServer(extra = {}) {
      const httpsServer = require('https').createServer(
        { cert: fs.readFileSync(fixture('server-crt.pem')), key: fs.readFileSync(fixture('server-key.pem')), ...extra },
        (req, res) => res.end(`TLS ${req.socket.authorized ? 'client-authorized' : 'anonymous'}`),
      );
      await new Promise(resolve => httpsServer.listen(0, resolve));
      return httpsServer;
    }

    afterEach(async () => {
      if (https) {
        https.closeAllConnections();
        await new Promise(resolve => https.close(resolve));
      }
      https = undefined;
    });

    it('connects to a local HTTPS server with allow_invalid_cert', async () => {
      https = await startHttpsServer();
      tunnel = await easyTunnel({
        port: https.address().port,
        host: server.apiUrl,
        local_https: true,
        allow_invalid_cert: true,
      });
      expect(await sendThroughTunnel(await server.socket())).to.contain('TLS anonymous');
    });

    it('connects with local_ca only', async () => {
      https = await startHttpsServer();
      tunnel = await easyTunnel({
        port: https.address().port,
        host: server.apiUrl,
        local_https: true,
        local_ca: fixture('ca-crt.pem'),
      });
      expect(await sendThroughTunnel(await server.socket())).to.contain('TLS anonymous');
    });

    it('connects with local_cert, local_key and local_ca to a server that requires a client certificate', async () => {
      https = await startHttpsServer({
        requestCert: true,
        rejectUnauthorized: true,
        ca: fs.readFileSync(fixture('ca-crt.pem')),
      });
      tunnel = await easyTunnel({
        port: https.address().port,
        host: server.apiUrl,
        local_https: true,
        local_cert: fixture('client-crt.pem'),
        local_key: fixture('client-key.pem'),
        local_ca: fixture('ca-crt.pem'),
      });
      expect(await sendThroughTunnel(await server.socket())).to.contain('TLS client-authorized');
    });

    it('fails open() with a clear error when local_cert cannot be read', async () => {
      let uncaught = null;
      const onUncaught = e => {
        uncaught = e;
      };
      process.once('uncaughtException', onUncaught);
      try {
        const missing = fixture('missing-crt.pem');
        const err = await easyTunnel({
          port: local.port,
          host: server.apiUrl,
          local_https: true,
          local_cert: missing,
          local_key: fixture('client-key.pem'),
        }).catch(e => e);
        expect(err.message).to.equal(`cannot read local_cert: ${missing}`);
        expect(server.apiRequests).to.have.length(0);
        await new Promise(resolve => setTimeout(resolve, 100));
        expect(uncaught).to.equal(null);
      } finally {
        process.removeListener('uncaughtException', onUncaught);
      }
    });

    ['local_key', 'local_ca'].forEach(name => {
      it(`fails open() with a clear error when ${name} cannot be read`, async () => {
        const missing = fixture(`missing-${name}.pem`);
        const err = await easyTunnel({
          port: local.port,
          host: server.apiUrl,
          local_https: true,
          local_cert: fixture('client-crt.pem'),
          local_key: fixture('client-key.pem'),
          [name]: missing,
        }).catch(e => e);
        expect(err.message).to.equal(`cannot read ${name}: ${missing}`);
        expect(server.apiRequests).to.have.length(0);
      });
    });

    it('reads the certificate files once per tunnel, not per connection', async () => {
      await server.close();
      server = await startFakeTunnelServer({ maxConn: 3 });
      https = await startHttpsServer({
        requestCert: true,
        rejectUnauthorized: true,
        ca: fs.readFileSync(fixture('ca-crt.pem')),
      });
      const realReadFile = fs.promises.readFile;
      const reads = [];
      fs.promises.readFile = (file, ...rest) => {
        reads.push(path.basename(String(file)));
        return realReadFile.call(fs.promises, file, ...rest);
      };
      try {
        tunnel = await easyTunnel({
          port: https.address().port,
          host: server.apiUrl,
          local_https: true,
          local_cert: fixture('client-crt.pem'),
          local_key: fixture('client-key.pem'),
          local_ca: fixture('ca-crt.pem'),
        });
        for (let i = 0; i < 3; i += 1) {
          expect(await sendThroughTunnel(await server.socket(i))).to.contain('TLS client-authorized');
        }
      } finally {
        fs.promises.readFile = realReadFile;
      }
      expect(reads.sort()).to.deep.equal(['ca-crt.pem', 'client-crt.pem', 'client-key.pem']);
    });

    it('calls back once and sends no request when closed while the files are read', async () => {
      const calls = [];
      tunnel = easyTunnel(
        {
          port: local.port,
          host: server.apiUrl,
          local_https: true,
          local_ca: fixture('ca-crt.pem'),
        },
        e => calls.push(e),
      );
      tunnel.close();
      await new Promise(resolve => setTimeout(resolve, 100));
      expect(calls.map(e => e.message)).to.deep.equal(['Tunnel closed before it was opened']);
      expect(server.apiRequests).to.have.length(0);
    });

    it('does not crash with local_https and no certificate options', async () => {
      // The fixture CA is not in the default trust store, so the local TLS connection fails.
      https = await startHttpsServer();
      let uncaught = null;
      const onUncaught = e => {
        uncaught = e;
      };
      process.once('uncaughtException', onUncaught);
      try {
        tunnel = await easyTunnel({
          port: https.address().port,
          host: server.apiUrl,
          local_https: true,
          local_max_retries: 0,
        });
        const [err] = await waitFor(tunnel, 'error');
        expect(err.message).to.equal('Local server unreachable');
        expect(uncaught).to.equal(null);
      } finally {
        process.removeListener('uncaughtException', onUncaught);
      }
    });
  });

  describe('secure tunnel', () => {
    const fixture = name => path.join(__dirname, '..', 'fixtures', 'tls', name);
    // The fixture server certificate is for `localhost`, signed by the fixture CA.
    const tlsFor = (cert = 'server') => ({
      cert: fs.readFileSync(fixture(`${cert}-crt.pem`)),
      key: fs.readFileSync(fixture(`${cert}-key.pem`)),
    });
    // The client takes the tunnel server's host name from `host`: use `localhost`, not 127.0.0.1.
    const localhostApi = () => server.apiUrl.replace('127.0.0.1', 'localhost');

    it('connects with TLS when the server answers is_tunnel_secure', async () => {
      await server.close();
      server = await startFakeTunnelServer({ tls: tlsFor() });
      tunnel = await easyTunnel({ port: local.port, host: localhostApi(), tunnel_ca: fixture('ca-crt.pem') });
      expect(tunnel.secure).to.equal(true);
      const socket = await server.socket();
      expect(socket.encrypted).to.equal(true);
      expect(await sendThroughTunnel(socket, { path: '/over-tls' })).to.contain('GET /over-tls');
    });

    it('verifies the certificate against the host name, not the ip from the answer', async () => {
      await server.close();
      server = await startFakeTunnelServer({ tls: tlsFor(), body: { ip: '127.0.0.1' } });
      const warnings = [];
      const onWarning = w => warnings.push(w.code || w.name);
      process.on('warning', onWarning);
      try {
        tunnel = await easyTunnel({ port: local.port, host: localhostApi(), tunnel_ca: fixture('ca-crt.pem') });
        const socket = await server.socket();
        expect(socket.servername).to.equal('localhost');
        await new Promise(resolve => setImmediate(resolve));
        // DEP0123: "Setting the TLS ServerName to an IP address is not permitted". Node emits it only once
        // per process (and newer versions throw instead), so the servername check above is the real proof.
        expect(warnings).not.to.include('DEP0123');
      } finally {
        process.removeListener('warning', onWarning);
      }
    });

    it('rejects a certificate that is not valid for the host', async () => {
      await server.close();
      // The fixture client certificate is signed by the same CA, but not issued for `localhost`.
      server = await startFakeTunnelServer({ tls: tlsFor('client') });
      const err = await easyTunnel({
        port: local.port,
        host: localhostApi(),
        tunnel_ca: fixture('ca-crt.pem'),
      }).catch(e => e);
      expect(err.message).to.match(/^TLS connection to the tunnel server failed: Hostname\/IP does not match/);
      expect(server.sockets).to.have.length(0);
    });

    it('rejects a certificate from an unknown CA when no tunnel_ca is given', async () => {
      await server.close();
      server = await startFakeTunnelServer({ tls: tlsFor() });
      const err = await easyTunnel({ port: local.port, host: localhostApi() }).catch(e => e);
      expect(err.message).to.match(/^TLS connection to the tunnel server failed: /);
      expect(server.sockets).to.have.length(0);
    });

    it('uses a plain socket and secure false when is_tunnel_secure is not exactly true', async () => {
      await server.close();
      server = await startFakeTunnelServer({ body: { is_tunnel_secure: 1 } });
      tunnel = await easyTunnel({ port: local.port, host: server.apiUrl });
      expect(tunnel.secure).to.equal(false);
      const socket = await server.socket();
      expect(socket.encrypted).not.to.equal(true);
    });

    it('sets secure to false for a plain tunnel', async () => {
      tunnel = await easyTunnel({ port: local.port, host: server.apiUrl });
      expect(tunnel.secure).to.equal(false);
      expect(() => {
        tunnel.secure = true;
      }).to.throw(TypeError);
    });

    it('fails with require_secure_tunnel when the server is not secure', async () => {
      const err = await easyTunnel({ port: local.port, host: server.apiUrl, require_secure_tunnel: true }).catch(
        e => e,
      );
      expect(err.message).to.equal('the tunnel server did not provide a secure tunnel');
      expect(server.sockets).to.have.length(0);
    });

    it('sends secureTunnel in the request for require_secure_tunnel', async () => {
      await easyTunnel({ port: local.port, host: server.apiUrl, require_secure_tunnel: true }).catch(() => {});
      expect(server.apiRequests[0]).to.equal('/?new&secureTunnel');
    });

    it('opens with require_secure_tunnel when the server is secure', async () => {
      await server.close();
      server = await startFakeTunnelServer({ tls: tlsFor() });
      tunnel = await easyTunnel({
        port: local.port,
        host: localhostApi(),
        tunnel_ca: fixture('ca-crt.pem'),
        require_secure_tunnel: true,
      });
      expect(tunnel.secure).to.equal(true);
    });

    it('fails open() with a clear error when tunnel_ca cannot be read', async () => {
      const missing = fixture('missing-tunnel-ca.pem');
      const err = await easyTunnel({ port: local.port, host: server.apiUrl, tunnel_ca: missing }).catch(e => e);
      expect(err.message).to.equal(`cannot read tunnel_ca: ${missing}`);
      expect(server.apiRequests).to.have.length(0);
    });
  });

  describe('open and close lifecycle', () => {
    it('calls the callback once when several sockets are refused', async () => {
      await server.close();
      server = await startFakeTunnelServer({ maxConn: 3 });
      server.stopTunnelPort();
      const calls = [];
      tunnel = easyTunnel({ port: local.port, host: server.apiUrl, connect_timeout: 300 }, e => calls.push(e));
      await new Promise(resolve => setTimeout(resolve, 600));
      expect(calls).to.have.length(1);
      expect(calls[0].message).to.match(/^connection refused: /);
    });

    it('closes the tunnel when open fails', async () => {
      await server.close();
      server = await startFakeTunnelServer({ maxConn: 2 });
      server.stopTunnelPort();
      const events = [];
      let failed;
      const opened = new Promise(resolve => {
        tunnel = easyTunnel({ port: local.port, host: server.apiUrl, connect_timeout: 300 }, e => {
          failed = tunnel.closed;
          resolve(e);
        });
      });
      tunnel.on('error', e => events.push(`error: ${e.message}`));
      tunnel.on('close', () => events.push('close'));
      const err = await opened;
      expect(err.message).to.match(/^connection refused: /);
      expect(failed, 'closed before the callback runs').to.equal(true);
      await new Promise(resolve => setTimeout(resolve, 500));
      expect(events).to.deep.equal(['close']);
    });

    it('emits no event after close() during the server request', async () => {
      await server.close();
      server = await startFakeTunnelServer({ apiDelayMs: 200 });
      server.stopTunnelPort();
      const calls = [];
      const events = [];
      tunnel = easyTunnel({ port: local.port, host: server.apiUrl }, e => calls.push(e));
      tunnel.on('error', e => events.push(e.message));
      await new Promise(resolve => setTimeout(resolve, 50));
      tunnel.close();
      await new Promise(resolve => setTimeout(resolve, 1000));
      expect(calls.map(e => e.message)).to.deep.equal(['Tunnel closed before it was opened']);
      expect(events).to.deep.equal([]);
      expect(server.sockets).to.have.length(0);
    });

    it('emits "Tunnel timed out" and closes when no socket reopens within connect_timeout', async () => {
      // connect_timeout is shorter than the 1 s reopen delay, so the tunnel times out first.
      tunnel = await easyTunnel({ port: local.port, host: server.apiUrl, connect_timeout: 300 });
      const events = [];
      tunnel.on('error', e => events.push(`error: ${e.message}`));
      tunnel.on('close', () => events.push('close'));
      const closed = waitFor(tunnel, 'close');
      (await server.socket()).destroy();
      await closed;
      expect(events).to.deep.equal(['error: Tunnel timed out', 'close']);
      expect(tunnel.closed).to.equal(true);
    });

    it('drops a local connection that completes after the tunnel socket closed', async () => {
      // Delay the local connection, so that the tunnel socket can close while it is pending.
      const realConnect = net.connect;
      const pending = [];
      net.connect = (...args) => {
        const [opts] = args;
        if (opts && opts.port === local.port) {
          const socket = new net.Socket();
          pending.push(() => socket.connect(local.port, opts.host));
          return socket;
        }
        return realConnect.apply(net, args);
      };
      try {
        tunnel = await easyTunnel({ port: local.port, host: server.apiUrl });
        const first = await server.socket(0);
        const firstClosed = waitFor(first, 'close');
        first.destroy();
        await firstClosed;
        const localClosed = new Promise(resolve => {
          local.server.once('connection', socket => socket.once('close', resolve));
        });
        pending.shift()();
        // The client destroys the late local connection, and replaces the dead tunnel socket after 1 s.
        await localClosed;
        await server.socket(1);
      } finally {
        net.connect = realConnect;
        pending.forEach(connect => connect());
      }
    });

    it('close() twice emits close once', async () => {
      tunnel = await easyTunnel({ port: local.port, host: server.apiUrl });
      let closes = 0;
      tunnel.on('close', () => {
        closes += 1;
      });
      tunnel.close();
      tunnel.close();
      expect(closes).to.equal(1);
    });

    it('emits no connection refused error after close()', async () => {
      await server.close();
      server = await startFakeTunnelServer({ maxConn: 2 });
      server.stopTunnelPort();
      const errors = [];
      await new Promise(resolve => {
        tunnel = easyTunnel({ port: local.port, host: server.apiUrl }, () => {
          tunnel.close();
          resolve();
        });
        tunnel.on('error', e => errors.push(e.message));
      });
      // The second socket is refused too; that must not reach the closed tunnel.
      await new Promise(resolve => setTimeout(resolve, 500));
      expect(errors).to.deep.equal([]);
    });

    it('does not crash on an error after open when no error listener is added', async () => {
      tunnel = await easyTunnel({ port: local.port, host: server.apiUrl, connect_timeout: 300 });
      const closed = waitFor(tunnel, 'close');
      (await server.socket()).destroy();
      await closed;
      expect(tunnel.closed).to.equal(true);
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
      expect(err.message).to.equal('Tunnel closed before it was opened');
    });
  });
});
