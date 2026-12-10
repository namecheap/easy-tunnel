'use strict';

const { expect } = require('chai');
const net = require('net');

const Tunnel = require('../lib/Tunnel');
const { startFakeTunnelServer, getClosedPort, countClusterOpens } = require('./helpers/fakeTunnelServer');

function openTunnel(tunnel) {
  return new Promise((resolve, reject) => tunnel.open(err => (err ? reject(err) : resolve(tunnel))));
}

describe('Tunnel', () => {
  describe('constructor defaults', () => {
    it('uses http://localhost:8087 and a 10 s connect timeout', () => {
      const tunnel = new Tunnel({ port: 3000 });
      expect(tunnel.opts.host).to.equal('http://localhost:8087');
      expect(tunnel.opts.connect_timeout).to.equal(10000);
      expect(tunnel.closed).to.equal(false);
    });

    it('keeps the host and connect timeout that are passed', () => {
      const tunnel = new Tunnel({ port: 3000, host: 'https://tunnel.example', connect_timeout: 500 });
      expect(tunnel.opts.host).to.equal('https://tunnel.example');
      expect(tunnel.opts.connect_timeout).to.equal(500);
    });

    it('keeps a connect timeout of 0', () => {
      const tunnel = new Tunnel({ port: 3000, connect_timeout: 0 });
      expect(tunnel.opts.connect_timeout).to.equal(0);
    });
  });

  describe('open after close', () => {
    it('calls back with an error and sends no server request', async () => {
      const server = await startFakeTunnelServer();
      try {
        const tunnel = new Tunnel({ port: 3000, host: server.apiUrl });
        tunnel.close();
        const err = await openTunnel(tunnel).catch(e => e);
        expect(err.message).to.equal('Tunnel closed before it was opened');
        expect(server.apiRequests).to.deep.equal([]);
      } finally {
        await server.close();
      }
    });
  });

  describe('_getInfo', () => {
    it('maps the server response and options to cluster options', () => {
      const tunnel = new Tunnel({
        port: 3000,
        host: 'https://tunnel.example:8443',
        local_host: 'app.local',
        local_https: true,
        local_cert: 'c',
        local_key: 'k',
        local_ca: 'ca',
        allow_invalid_cert: true,
        local_max_retries: 3,
        local_reconnect_delay: 50,
        idle_timeout: 2000,
      });
      // open() reads the certificate files once and stores them here.
      tunnel.localTls = { ca: Buffer.from('ca') };
      const info = tunnel._getInfo({
        id: 'abc',
        ip: '10.0.0.1',
        port: 4000,
        url: 'https://abc.tunnel.example',
        cached_url: 'https://cache.example/abc',
        max_conn_count: 4,
        is_tunnel_secure: true,
      });
      expect(info).to.deep.equal({
        name: 'abc',
        url: 'https://abc.tunnel.example',
        cached_url: 'https://cache.example/abc',
        max_conn: 4,
        remote_host: 'tunnel.example',
        remote_ip: '10.0.0.1',
        remote_port: 4000,
        local_port: 3000,
        local_host: 'app.local',
        local_https: true,
        local_tls: { ca: Buffer.from('ca') },
        tunnel_ca: undefined,
        allow_invalid_cert: true,
        is_tunnel_secure: true,
        local_max_retries: 3,
        local_reconnect_delay: 50,
        connect_timeout: 10000,
        idle_timeout: 2000,
      });
    });

    it('takes remote_host from an IPv6 host URL without brackets', () => {
      const info = new Tunnel({ port: 3000, host: 'http://[::1]:8087' })._getInfo({ id: 'abc', port: 4000, url: 'u' });
      expect(info.remote_host).to.equal('::1');
    });

    it('defaults to one connection and a 15 s idle timeout', () => {
      const info = new Tunnel({ port: 3000 })._getInfo({ id: 'abc', port: 4000, url: 'u' });
      expect(info.max_conn).to.equal(1);
      expect(info.idle_timeout).to.equal(15000);
      expect(info.remote_host).to.equal('localhost');
    });
  });

  describe('server answer validation', () => {
    let server;

    afterEach(async () => {
      if (server) await server.close();
      server = undefined;
    });

    const rejects = async (serverOptions, message) => {
      server = await startFakeTunnelServer(serverOptions);
      const err = await openTunnel(new Tunnel({ port: 3000, host: server.apiUrl })).catch(e => e);
      expect(err).to.be.instanceOf(Error);
      expect(err.message).to.equal(message);
      expect(server.sockets).to.have.length(0);
    };

    [
      ['missing url', { body: { url: undefined } }, 'url'],
      ['url with a leading space', { body: { url: ' http://x.test' } }, 'url'],
      ['url that is not a url', { body: { url: 'notaurl' } }, 'url'],
      ['url with a control character', { body: { url: 'http://x.test/\u0001' } }, 'url'],
      ['url file:///etc/passwd', { body: { url: 'file:///etc/passwd' } }, 'url'],
      ['missing port', { body: { port: undefined } }, 'port'],
      ['port 0', { body: { port: 0 } }, 'port'],
      ['port 99999', { body: { port: 99999 } }, 'port'],
      ["port 'abc'", { body: { port: 'abc' } }, 'port'],
      ['missing id', { body: { id: undefined } }, 'id'],
      ['empty ip', { body: { ip: '' } }, 'ip'],
      ['ip 42', { body: { ip: 42 } }, 'ip'],
      ['max_conn_count 0', { body: { max_conn_count: 0 } }, 'max_conn_count'],
      ['max_conn_count -1', { body: { max_conn_count: -1 } }, 'max_conn_count'],
      ["max_conn_count 'x'", { body: { max_conn_count: 'x' } }, 'max_conn_count'],
    ].forEach(([what, serverOptions, field]) => {
      it(`rejects ${what}`, () => rejects(serverOptions, `invalid answer from the tunnel server: ${field}`));
    });

    it('rejects a null body', () => rejects({ rawBody: 'null' }, 'invalid answer from the tunnel server'));

    it('rejects an empty body', () => rejects({ rawBody: '' }, 'invalid answer from the tunnel server'));

    it('rejects an array body', () => rejects({ rawBody: '[]' }, 'invalid answer from the tunnel server'));

    it('rejects a body that is not JSON', () =>
      rejects({ rawBody: '<html>proxy error</html>' }, 'invalid answer from the tunnel server'));

    it('uses 1 connection when max_conn_count is missing', async () => {
      server = await startFakeTunnelServer({ body: { max_conn_count: undefined } });
      const opens = countClusterOpens();
      let tunnel;
      try {
        tunnel = await openTunnel(new Tunnel({ port: await getClosedPort(), host: server.apiUrl }));
        // All sockets are opened at once, before open() resolves.
        expect(opens.count()).to.equal(1);
      } finally {
        opens.restore();
      }
      try {
        await server.socket(0);
      } finally {
        tunnel.close();
      }
    });

    it('accepts an answer with ip null and connects to the host of the server url', async () => {
      server = await startFakeTunnelServer({ body: { ip: null } });
      const tunnel = await openTunnel(new Tunnel({ port: await getClosedPort(), host: server.apiUrl }));
      try {
        await server.socket(0);
      } finally {
        tunnel.close();
      }
    });

    it('ignores a cached_url that is not an http(s) url', async () => {
      server = await startFakeTunnelServer({ body: { cached_url: 'javascript:alert(1)' } });
      const tunnel = await openTunnel(new Tunnel({ port: await getClosedPort(), host: server.apiUrl }));
      try {
        expect(tunnel).not.to.have.property('cachedUrl');
      } finally {
        tunnel.close();
      }
    });
  });

  describe('server request', () => {
    let server;
    let tunnel;

    afterEach(async () => {
      if (tunnel) tunnel.close();
      tunnel = undefined;
      if (server) await server.close();
      server = undefined;
    });

    const cases = [
      [{}, '/?new'],
      [{ request_secure_tunnel: true }, '/?new&secureTunnel'],
      [{ subdomain: 'myapp' }, '/myapp'],
      [{ subdomain: 'myapp', request_secure_tunnel: true }, '/myapp?secureTunnel'],
    ];
    cases.forEach(([opts, expectedPath]) => {
      it(`requests ${expectedPath} for ${JSON.stringify(opts)}`, async () => {
        server = await startFakeTunnelServer();
        tunnel = await openTunnel(new Tunnel({ port: await getClosedPort(), host: server.apiUrl, ...opts }));
        expect(server.apiRequests).to.deep.equal([expectedPath]);
      });
    });

    it('sets url, clientId and cachedUrl from the response', async () => {
      server = await startFakeTunnelServer({
        body: { id: 'my-id', url: 'http://x.test', cached_url: 'http://c.test' },
      });
      tunnel = await openTunnel(new Tunnel({ port: await getClosedPort(), host: server.apiUrl }));
      expect(tunnel.url).to.equal('http://x.test');
      expect(tunnel.clientId).to.equal('my-id');
      expect(tunnel.cachedUrl).to.equal('http://c.test');
    });

    it('leaves cachedUrl unset when the server does not return it', async () => {
      server = await startFakeTunnelServer();
      tunnel = await openTunnel(new Tunnel({ port: await getClosedPort(), host: server.apiUrl }));
      expect(tunnel).not.to.have.property('cachedUrl');
    });

    it('fails with the server message for a 2xx status other than 200', async () => {
      server = await startFakeTunnelServer({ status: 201, body: { message: 'subdomain taken' } });
      const err = await openTunnel(new Tunnel({ port: 3000, host: server.apiUrl })).catch(e => e);
      expect(err).to.be.instanceOf(Error);
      expect(err.message).to.equal('subdomain taken');
    });

    it('fails with a default message for a 2xx status other than 200 without a message', async () => {
      server = await startFakeTunnelServer({ status: 202 });
      const err = await openTunnel(new Tunnel({ port: 3000, host: server.apiUrl })).catch(e => e);
      expect(err.message).to.equal('tunnel server returned status 202');
      expect(err.status).to.equal(202);
    });

    it('fails for an error status from the server', async () => {
      server = await startFakeTunnelServer({ status: 403, body: { message: 'forbidden' } });
      const err = await openTunnel(new Tunnel({ port: 3000, host: server.apiUrl })).catch(e => e);
      expect(err.message).to.equal('forbidden');
      expect(err.status).to.equal(403);
    });

    it('shows the server message for a refused subdomain', async () => {
      server = await startFakeTunnelServer({ status: 409, body: { message: 'subdomain is taken' } });
      const err = await openTunnel(new Tunnel({ port: 3000, host: server.apiUrl })).catch(e => e);
      expect(err.message).to.equal('subdomain is taken');
      expect(err.status).to.equal(409);
    });

    it('fails with the status when an error answer has no message', async () => {
      server = await startFakeTunnelServer({ status: 500, rawBody: '{}' });
      const err = await openTunnel(new Tunnel({ port: 3000, host: server.apiUrl })).catch(e => e);
      expect(err.message).to.equal('tunnel server returned status 500');
      expect(err.status).to.equal(500);
    });

    it('fails with the status when an error answer is not JSON', async () => {
      server = await startFakeTunnelServer({ status: 502, rawBody: 'Bad Gateway' });
      const err = await openTunnel(new Tunnel({ port: 3000, host: server.apiUrl })).catch(e => e);
      expect(err.message).to.equal('tunnel server returned status 502');
      expect(err.status).to.equal(502);
    });

    it('fails when the server does not answer within connect_timeout', async () => {
      server = await startFakeTunnelServer({ apiDelayMs: 2000 });
      const err = await openTunnel(new Tunnel({ port: 3000, host: server.apiUrl, connect_timeout: 200 })).catch(e => e);
      expect(err.message).to.equal('timeout of 200ms exceeded');
    });

    it('fails when the server accepts the connection but never answers', async () => {
      const silent = net.createServer(socket => socket.on('error', () => {}));
      await new Promise(resolve => silent.listen(0, '127.0.0.1', resolve));
      try {
        const host = `http://127.0.0.1:${silent.address().port}`;
        const err = await openTunnel(new Tunnel({ port: 3000, host, connect_timeout: 200 })).catch(e => e);
        expect(err.message).to.equal('timeout of 200ms exceeded');
      } finally {
        silent.close();
      }
    });

    it('fails when the server API port is closed', async () => {
      const host = `http://127.0.0.1:${await getClosedPort()}`;
      const err = await openTunnel(new Tunnel({ port: 3000, host })).catch(e => e);
      expect(err.code).to.equal('ECONNREFUSED');
    });
  });
});
