'use strict';

const { expect } = require('chai');
const { spawn } = require('child_process');
const os = require('os');
const fs = require('fs');
const path = require('path');

const { version } = require('../package.json');
const {
  getClosedPort,
  startFakeTunnelServer,
  sendThroughTunnel,
  startEchoServer,
} = require('./helpers/fakeTunnelServer');

const CLI = path.join(__dirname, '..', 'bin', 'et.js');

/**
 * Clean environment: yargs reads every option from env vars (PORT, HOST, ...).
 * NODE_V8_COVERAGE is kept so that `npm run coverage` also measures the CLI.
 */
function cleanEnv(extra = {}) {
  const env = { PATH: process.env.PATH, ...extra };
  if (process.env.NODE_V8_COVERAGE) env.NODE_V8_COVERAGE = process.env.NODE_V8_COVERAGE;
  return env;
}

/** Runs the CLI to completion. */
function runCli(args, env = cleanEnv()) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [CLI, ...args], { env });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', d => {
      stdout += d;
    });
    child.stderr.on('data', d => {
      stderr += d;
    });
    child.on('close', code => resolve({ code, stdout, stderr }));
  });
}

/** Starts the CLI and resolves once stdout matches `pattern`. Call `stop()` when done. */
function startCli(args, pattern, env = cleanEnv()) {
  const child = spawn(process.execPath, [CLI, ...args], { env });
  let stdout = '';
  let stderr = '';
  const exit = new Promise(resolve => child.once('exit', code => resolve(code)));
  child.stderr.on('data', d => {
    stderr += d;
  });
  const ready = new Promise((resolve, reject) => {
    child.stdout.on('data', d => {
      stdout += d;
      if (pattern.test(stdout)) resolve();
    });
    child.on('close', code => reject(new Error(`CLI exited with ${code}: ${stderr}`)));
  });
  return {
    ready,
    output: () => stdout,
    errors: () => stderr,
    /** Resolves with the exit code when the CLI exits by itself. */
    exited: () => exit,
    waitForStderr(re) {
      return new Promise(resolve => {
        const check = () => (re.test(stderr) ? resolve() : setTimeout(check, 10));
        check();
      });
    },
    waitForOutput(re) {
      return new Promise(resolve => {
        const check = () => (re.test(stdout) ? resolve() : setTimeout(check, 10));
        check();
      });
    },
    /** Sends SIGTERM and resolves with the exit code. */
    stop() {
      child.removeAllListeners('close');
      if (child.exitCode !== null) return Promise.resolve(child.exitCode);
      return new Promise(resolve => {
        child.once('exit', code => resolve(code));
        child.kill('SIGTERM');
      });
    },
  };
}

describe('CLI (bin/et.js)', () => {
  it('prints the package version', async () => {
    const { code, stdout } = await runCli(['--version']);
    expect(code).to.equal(0);
    expect(stdout.trim()).to.equal(version);
  });

  it('prints help with all options', async () => {
    const { code, stdout } = await runCli(['--help']);
    expect(code).to.equal(0);
    [
      '--port',
      '--host',
      '--subdomain',
      '--local-host',
      '--local-https',
      '--local-cert',
      '--local-key',
      '--local-ca',
      '--allow-invalid-cert',
      '--open',
      '--print-requests',
      '--request-secure-tunnel',
      '--require-secure-tunnel',
      '--tunnel-ca',
      '--local-max-retries',
      '--local-reconnect-delay',
      '--max-conn',
      '--connect-timeout',
      '--idle-timeout',
    ].forEach(option => expect(stdout).to.contain(option));
  });

  it('fails without --port', async () => {
    const { code, stderr } = await runCli([]);
    expect(code).to.not.equal(0);
    expect(stderr).to.contain('Missing required argument: p');
  });

  it('fails when --port is not a number', async () => {
    const { code, stderr } = await runCli(['--port', 'abc']);
    expect(code).to.equal(1);
    expect(stderr).to.contain('Invalid argument: port must be an integer from 1 to 65535');
  });

  describe('wrong numeric values', () => {
    let server;

    afterEach(async () => {
      if (server) await server.close();
      server = undefined;
    });

    [
      [['--port', '0'], 'port must be an integer from 1 to 65535'],
      [['--port', '70000'], 'port must be an integer from 1 to 65535'],
      [['--port', '3.5'], 'port must be an integer from 1 to 65535'],
      [
        ['--port', '3000', '--connect-timeout', 'abc'],
        'connect-timeout must be a number of milliseconds from 0 to 2147483647',
      ],
      [
        ['--port', '3000', '--idle-timeout', '-1'],
        'idle-timeout must be a number of milliseconds from 0 to 2147483647',
      ],
      [
        ['--port', '3000', '--local-max-retries', '1.5'],
        'local-max-retries must be an integer of 0 or more, or Infinity',
      ],
      [
        ['--port', '3000', '--local-reconnect-delay', 'abc'],
        'local-reconnect-delay must be a number of milliseconds from 0 to 2147483647',
      ],
      [['--port', '3000', '--max-conn', '0'], 'max-conn must be an integer of 1 or more'],
      [
        ['--port', '3000', '--connect-timeout', '1e10'],
        'connect-timeout must be a number of milliseconds from 0 to 2147483647',
      ],
    ].forEach(([args, message]) => {
      it(`rejects ${args.slice(-2).join(' ')}`, async () => {
        server = await startFakeTunnelServer();
        const { code, stderr } = await runCli([...args, '--host', server.apiUrl]);
        expect(code).to.equal(1);
        expect(stderr).to.contain(`Invalid argument: ${message}`);
        expect(server.apiRequests).to.deep.equal([]);
      });
    });
  });

  describe('errors', () => {
    it('fails with a one-line error when the tunnel server is not reachable', async () => {
      const port = await getClosedPort();
      const { code, stderr } = await runCli(['--port', '3000', '--host', `http://127.0.0.1:${port}`]);
      expect(code).to.equal(1);
      expect(stderr).to.match(/^error: cannot reach the tunnel server at http:\/\/127\.0\.0\.1:\d+: /m);
      expect(stderr).not.to.contain('    at ');
      expect(stderr).not.to.contain('AxiosError');
      expect(stderr.trim().split('\n')).to.have.length(1);
    });

    it('prints the stack when DEBUG is set', async () => {
      const port = await getClosedPort();
      const { code, stderr } = await runCli(
        ['--port', '3000', '--host', `http://127.0.0.1:${port}`],
        cleanEnv({ DEBUG: 'mytunnel:*' }),
      );
      expect(code).to.equal(1);
      expect(stderr).to.contain('    at ');
    });

    it('prints a server message as one plain line without control characters', async () => {
      const server = await startFakeTunnelServer({
        status: 403,
        body: { message: `\u001b]0;pwned\u0007bad\nsecond line ${'x'.repeat(600)}` },
      });
      try {
        const { code, stderr } = await runCli(['--port', '3000', '--host', server.apiUrl]);
        expect(code).to.equal(1);
        const lines = stderr.trim().split('\n');
        expect(lines).to.have.length(1);
        // Checks that no control characters are left.
        // eslint-disable-next-line no-control-regex
        expect(lines[0]).not.to.match(/[\u0000-\u001f]/);
        expect(lines[0]).to.match(/^error: +\]0;pwned bad second line x+…$/);
        expect(lines[0].length).to.be.below(520);
      } finally {
        await server.close();
      }
    });
  });

  it('fails with a clear message for --host without a scheme', async () => {
    const { code, stderr } = await runCli(['--port', '3000', '--host', '127.0.0.1:8087']);
    expect(code).to.equal(1);
    expect(stderr.trim()).to.equal('error: host must be an http or https URL, for example https://tunnel.example');
  });

  describe('with a tunnel server', () => {
    it('accepts --local-max-retries Infinity', async () => {
      server = await startFakeTunnelServer();
      cli = startCli(
        ['--port', String(local.port), '--host', server.apiUrl, '--local-max-retries', 'Infinity'],
        /your url is: /,
      );
      await cli.ready;
    });

    let server;
    let local;
    let cli;

    beforeEach(async () => {
      local = await startEchoServer();
    });

    afterEach(async () => {
      if (cli) await cli.stop();
      cli = undefined;
      await server.close();
      await local.close();
    });

    it('prints the tunnel url', async () => {
      server = await startFakeTunnelServer();
      cli = startCli(['--port', String(local.port), '--host', server.apiUrl], /your url is: /);
      await cli.ready;
      expect(cli.output()).to.contain('your url is: http://fake.tunnel.test');
      expect(cli.output()).not.to.contain('cachedUrl');
    });

    it('prints the cached url when the server returns one', async () => {
      server = await startFakeTunnelServer({ body: { cached_url: 'http://cache.test/fake' } });
      cli = startCli(['--port', String(local.port), '--host', server.apiUrl], /your cachedUrl is: /);
      await cli.ready;
      expect(cli.output()).to.contain('your cachedUrl is: http://cache.test/fake');
    });

    it('requests the subdomain and secure tunnel that are passed', async () => {
      server = await startFakeTunnelServer();
      cli = startCli(
        ['--port', String(local.port), '--host', server.apiUrl, '--subdomain', 'demo', '--secure'],
        /your url is: /,
      );
      await cli.ready;
      expect(server.apiRequests).to.deep.equal(['/demo?secureTunnel']);
    });

    it('reads options from environment variables', async () => {
      server = await startFakeTunnelServer();
      cli = startCli([], /your url is: /, cleanEnv({ PORT: String(local.port), HOST: server.apiUrl }));
      await cli.ready;
      expect(server.apiRequests).to.deep.equal(['/?new']);
    });

    it('reads multi-word options from environment variables', async () => {
      server = await startFakeTunnelServer();
      cli = startCli(
        [],
        /your url is: /,
        cleanEnv({ PORT: String(local.port), HOST: server.apiUrl, LOCAL_HOST: '127.0.0.1' }),
      );
      await cli.ready;
      const response = await sendThroughTunnel(await server.socket());
      expect(response).to.contain('host=127.0.0.1');
    });

    it('closes the tunnel and exits with 0 on SIGTERM', async () => {
      server = await startFakeTunnelServer();
      cli = startCli(['--port', String(local.port), '--host', server.apiUrl], /your url is: /);
      await cli.ready;
      const socket = await server.socket();
      const socketClosed = new Promise(resolve => socket.once('close', resolve));
      const code = await cli.stop();
      cli = undefined;
      expect(code).to.equal(0);
      await socketClosed;
    });

    it('opens the tunnel url with --open', async function () {
      // The CLI runs `open` or `xdg-open` only on macOS and Linux; elsewhere the fake below would not apply.
      if (!['darwin', 'linux'].includes(process.platform)) {
        this.skip();
      }
      // A fake `open` (macOS) and `xdg-open` (Linux) on PATH record the url instead of starting a browser.
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'et-open-'));
      const opened = path.join(dir, 'opened.txt');
      ['open', 'xdg-open'].forEach(name => {
        fs.writeFileSync(path.join(dir, name), `#!/bin/sh\nprintf '%s' "$1" > "${opened}"\n`, { mode: 0o755 });
      });
      try {
        server = await startFakeTunnelServer();
        cli = startCli(
          ['--port', String(local.port), '--host', server.apiUrl, '--open'],
          /your url is: /,
          cleanEnv({ PATH: `${dir}${path.delimiter}${process.env.PATH}` }),
        );
        await cli.ready;
        while (!fs.existsSync(opened) || fs.readFileSync(opened, 'utf8') === '') {
          await new Promise(resolve => setTimeout(resolve, 20));
        }
        // The normalized url: new URL() adds the trailing slash.
        expect(fs.readFileSync(opened, 'utf8')).to.equal('http://fake.tunnel.test/');
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });

    ['file:///etc/passwd', '-a Calculator', 'javascript:alert(1)', 'not a url'].forEach(url => {
      it(`does not open the non-web url ${JSON.stringify(url)} with --open`, async () => {
        server = await startFakeTunnelServer({ body: { url } });
        const { code, stdout, stderr } = await runCli([
          '--port',
          String(local.port),
          '--host',
          server.apiUrl,
          '--open',
        ]);
        expect(code).to.equal(1);
        expect(stderr.trim()).to.equal('error: invalid answer from the tunnel server: url');
        expect(stdout).not.to.contain('your url is');
      });
    });

    it('passes --max-conn to the tunnel', async () => {
      server = await startFakeTunnelServer({ maxConn: 50 });
      cli = startCli(['--port', String(local.port), '--host', server.apiUrl, '--max-conn', '2'], /your url is: /);
      await cli.ready;
      await server.socket(1);
      // A negative check across processes: give a third socket time to arrive, then expect none.
      await new Promise(resolve => setTimeout(resolve, 200));
      expect(server.sockets).to.have.length(2);
    });

    it('prints the server message when the server refuses the tunnel', async () => {
      server = await startFakeTunnelServer({ status: 403, body: { message: 'subdomain is not allowed' } });
      const { code, stderr } = await runCli(['--port', String(local.port), '--host', server.apiUrl]);
      expect(code).not.to.equal(0);
      expect(stderr.trim()).to.equal('error: subdomain is not allowed');
    });

    it('warns when --secure is not granted', async () => {
      server = await startFakeTunnelServer();
      cli = startCli(['--port', String(local.port), '--host', server.apiUrl, '--secure'], /your url is: /);
      await cli.ready;
      await cli.waitForStderr(
        /warning: the tunnel server did not provide a secure tunnel; traffic to the server is not encrypted/,
      );
      expect(cli.output()).to.contain('your url is: http://fake.tunnel.test');
    });

    it('fails with --require-secure-tunnel when the server is not secure', async () => {
      server = await startFakeTunnelServer();
      const { code, stderr } = await runCli([
        '--port',
        String(local.port),
        '--host',
        server.apiUrl,
        '--require-secure-tunnel',
      ]);
      expect(code).to.equal(1);
      expect(stderr.trim()).to.equal('error: the tunnel server did not provide a secure tunnel');
      expect(server.apiRequests).to.deep.equal(['/?new&secureTunnel']);
    });

    it('passes --tunnel-ca to the tunnel', async () => {
      server = await startFakeTunnelServer();
      const missing = '/nonexistent/tunnel-ca.pem';
      const { code, stderr } = await runCli([
        '--port',
        String(local.port),
        '--host',
        server.apiUrl,
        '--tunnel-ca',
        missing,
      ]);
      expect(code).to.equal(1);
      expect(stderr.trim()).to.equal(`error: cannot read tunnel_ca: ${missing}`);
    });

    it('exits with 1 and one line when the tunnel fails later', async () => {
      server = await startFakeTunnelServer();
      cli = startCli(['--port', String(local.port), '--host', server.apiUrl], /your url is: /);
      const child = cli;
      await child.ready;
      const socket = await server.socket();
      server.stopTunnelPort();
      socket.destroy();
      const code = await child.exited();
      expect(code).to.equal(1);
      const stderr = child.errors();
      expect(stderr).to.match(/^error: connection refused/m);
      expect(stderr).not.to.contain('    at ');
    });

    it('passes --local-reconnect-delay to the tunnel', async () => {
      server = await startFakeTunnelServer();
      cli = startCli(
        [
          '--port',
          String(await getClosedPort()),
          '--host',
          server.apiUrl,
          '--local-max-retries',
          '1',
          '--local-reconnect-delay',
          '10',
        ],
        /your url is: /,
      );
      const child = cli;
      await child.ready;
      // Measured from the open tunnel, not from process start: with the default delay this takes 1 s.
      const started = Date.now();
      expect(await child.exited()).to.equal(1);
      expect(child.errors()).to.contain('error: Local server unreachable');
      expect(Date.now() - started).to.be.below(800);
    });

    it('reads LOCAL_RECONNECT_DELAY from the environment', async () => {
      server = await startFakeTunnelServer();
      cli = startCli(
        [],
        /your url is: /,
        cleanEnv({
          PORT: String(await getClosedPort()),
          HOST: server.apiUrl,
          LOCAL_MAX_RETRIES: '1',
          LOCAL_RECONNECT_DELAY: '10',
        }),
      );
      const child = cli;
      await child.ready;
      // Measured from the open tunnel, not from process start: with the default delay this takes 1 s.
      const started = Date.now();
      expect(await child.exited()).to.equal(1);
      expect(child.errors()).to.contain('error: Local server unreachable');
      expect(Date.now() - started).to.be.below(800);
    });

    it('prints requests with --print-requests', async () => {
      server = await startFakeTunnelServer();
      cli = startCli(['--port', String(local.port), '--host', server.apiUrl, '--print-requests'], /your url is: /);
      await cli.ready;
      await sendThroughTunnel(await server.socket(), { method: 'PUT', path: '/printed' });
      await cli.waitForOutput(/PUT \/printed/);
    });
  });
});
