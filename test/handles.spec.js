'use strict';

const { expect } = require('chai');
const { spawn } = require('child_process');
const path = require('path');

const { startFakeTunnelServer, getClosedPort } = require('./helpers/fakeTunnelServer');

const ENTRY = path.join(__dirname, '..', 'easyTunnel.js');

/**
 * Runs `script` in a new Node.js process that never calls process.exit().
 * Resolves with the exit code, or with 'timeout' if the process is still alive after `ms`:
 * then a socket or timer was left behind.
 */
function runChild(script, ms = 2000) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, ['-e', script], { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', d => {
      stderr += d;
    });
    const timer = setTimeout(() => {
      child.kill();
      resolve({ code: 'timeout', stderr });
    }, ms);
    child.on('exit', code => {
      clearTimeout(timer);
      resolve({ code, stderr });
    });
  });
}

describe('open handles', () => {
  let server;

  afterEach(async () => {
    if (server) await server.close();
    server = undefined;
  });

  it('the process exits by itself after close()', async () => {
    server = await startFakeTunnelServer();
    const localPort = await getClosedPort();
    const script = `
      const easyTunnel = require(${JSON.stringify(ENTRY)});
      easyTunnel({ port: ${localPort}, host: ${JSON.stringify(server.apiUrl)}, local_reconnect_delay: 60000 })
        .then(tunnel => setTimeout(() => tunnel.close(), 100));
    `;
    const { code, stderr } = await runChild(script);
    expect(code, stderr).to.equal(0);
  });

  it('closes the tunnel when an error listener throws', async () => {
    server = await startFakeTunnelServer();
    const localPort = await getClosedPort();
    // The listener throws, as the et CLI does; the tunnel must still be closed.
    const script = `
      const easyTunnel = require(${JSON.stringify(ENTRY)});
      easyTunnel({ port: ${localPort}, host: ${JSON.stringify(server.apiUrl)}, local_max_retries: 0 }).then(tunnel => {
        tunnel.on('error', e => { throw e; });
        process.on('uncaughtException', e => {
          setImmediate(() => {
            process.stderr.write(JSON.stringify({ message: e.message, closed: tunnel.closed }));
          });
        });
      });
    `;
    const { code, stderr } = await runChild(script);
    expect(code, stderr).to.equal(0);
    expect(JSON.parse(stderr)).to.deep.equal({ message: 'Local server unreachable', closed: true });
  });

  it('the process exits by itself after a failed open', async () => {
    server = await startFakeTunnelServer();
    server.stopTunnelPort();
    const localPort = await getClosedPort();
    const script = `
      const easyTunnel = require(${JSON.stringify(ENTRY)});
      easyTunnel({ port: ${localPort}, host: ${JSON.stringify(server.apiUrl)} }).catch(() => {});
    `;
    const { code, stderr } = await runChild(script);
    expect(code, stderr).to.equal(0);
  });
});
