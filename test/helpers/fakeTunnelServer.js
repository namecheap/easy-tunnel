'use strict';

const http = require('http');
const net = require('net');
const tls = require('tls');

/**
 * A small in-process stand-in for mytunnel-server.
 *
 * - `apiUrl` answers the client's `GET /?new` or `GET /<subdomain>` request with JSON.
 * - The tunnel port accepts the client's raw TCP sockets. Tests write raw HTTP requests
 *   into these sockets, exactly as the real server does for a public request.
 *
 * Nothing leaves the machine, so tests that use it need no network and no external server.
 */
async function startFakeTunnelServer({
  maxConn = 1,
  status = 200,
  body = {},
  rawBody,
  apiDelayMs = 0,
  tls: tlsOptions,
} = {}) {
  const sockets = [];
  const apiRequests = [];
  const onSocket = socket => {
    sockets.push(socket);
    socket.on('error', () => {});
  };

  // With `tls` ({ cert, key }), the tunnel port speaks TLS and the answer says is_tunnel_secure: true.
  // A socket counts only after a successful handshake.
  const tunnelServer = tlsOptions ? tls.createServer(tlsOptions, onSocket) : net.createServer(onSocket);
  if (tlsOptions) {
    tunnelServer.on('tlsClientError', () => {});
  }
  await new Promise(resolve => tunnelServer.listen(0, '127.0.0.1', resolve));
  const tunnelPort = tunnelServer.address().port;

  const apiServer = http.createServer((req, res) => {
    apiRequests.push(req.url);
    const send = () => {
      res.writeHead(status, { 'content-type': 'application/json' });
      // `rawBody` sends this text as it is (for example 'null' or HTML), instead of the JSON answer.
      if (rawBody !== undefined) {
        res.end(rawBody);
        return;
      }
      // A field set to undefined in `body` is left out of the answer.
      res.end(
        JSON.stringify({
          id: 'fake',
          ip: '127.0.0.1',
          port: tunnelPort,
          max_conn_count: maxConn,
          is_tunnel_secure: Boolean(tlsOptions),
          url: 'http://fake.tunnel.test',
          ...body,
        }),
      );
    };
    if (apiDelayMs) setTimeout(send, apiDelayMs);
    else send();
  });
  await new Promise(resolve => apiServer.listen(0, '127.0.0.1', resolve));
  const apiUrl = `http://127.0.0.1:${apiServer.address().port}`;

  return {
    apiUrl,
    tunnelPort,
    apiRequests,
    sockets,
    /**
     * Resolves with the tunnel socket at `index`, waiting until the client has opened it.
     * The client can see its socket connect before this server sees the connection.
     */
    async socket(index = 0) {
      while (!sockets[index]) {
        await new Promise(resolve => setTimeout(resolve, 5));
      }
      return sockets[index];
    },
    /**
     * Stops accepting new tunnel sockets; already open sockets stay open.
     * Does not wait: `close` calls back only after every open socket has closed.
     */
    stopTunnelPort() {
      tunnelServer.close();
    },
    async close() {
      sockets.forEach(s => s.destroy());
      await Promise.all([
        new Promise(resolve => (tunnelServer.listening ? tunnelServer.close(() => resolve()) : resolve())),
        new Promise(resolve => {
          apiServer.closeAllConnections();
          apiServer.close(() => resolve());
        }),
      ]);
    },
  };
}

/**
 * Writes a raw HTTP/1.1 request into a tunnel socket, as the tunnel server would,
 * and resolves with the raw response text once the local server closes the connection.
 */
function sendThroughTunnel(socket, { method = 'GET', path = '/', host = 'fake.tunnel.test', body = '' } = {}) {
  return new Promise((resolve, reject) => {
    let response = '';
    socket.setEncoding('utf8');
    socket.on('data', chunk => {
      response += chunk;
    });
    socket.once('end', () => resolve(response));
    socket.once('close', () => resolve(response));
    socket.once('error', reject);
    const headers = [
      `${method} ${path} HTTP/1.1`,
      `Host: ${host}`,
      'Connection: close',
      `Content-Length: ${Buffer.byteLength(body)}`,
      '',
      '',
    ].join('\r\n');
    socket.write(headers + body);
  });
}

/** Starts a local HTTP server that echoes the request line, Host header and body. */
async function startEchoServer() {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
    });
    req.on('end', () => {
      // Plain text, so that the echoed request data is never served as HTML.
      res.setHeader('content-type', 'text/plain; charset=utf-8');
      res.end(`${req.method} ${req.url} host=${req.headers.host} body=${body}`);
    });
  });
  // No host: listen on all addresses, so `localhost` works whether it resolves to 127.0.0.1 or ::1.
  await new Promise(resolve => server.listen(0, resolve));
  return {
    server,
    port: server.address().port,
    close() {
      server.closeAllConnections();
      return new Promise(resolve => server.close(() => resolve()));
    },
  };
}

/** Returns a TCP port on 127.0.0.1 that nothing listens on. */
async function getClosedPort() {
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

/**
 * Counts TunnelCluster.open() calls, that is the sockets the client opens to the tunnel server.
 * Returns { count(), restore() }.
 */
function countClusterOpens() {
  const TunnelCluster = require('../../lib/TunnelCluster');
  const realOpen = TunnelCluster.prototype.open;
  let calls = 0;
  TunnelCluster.prototype.open = function countedOpen(...args) {
    calls += 1;
    return realOpen.apply(this, args);
  };
  return {
    count: () => calls,
    restore: () => {
      TunnelCluster.prototype.open = realOpen;
    },
  };
}

module.exports = { countClusterOpens, startFakeTunnelServer, sendThroughTunnel, startEchoServer, getClosedPort };
