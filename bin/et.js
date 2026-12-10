#!/usr/bin/env node

const openurl = require('openurl');
const yargs = require('yargs');

const easyTunnel = require('../easyTunnel');
const { version } = require('../package');

const { argv } = yargs
  .usage('Usage: et --port [num] <options>')
  .env(true)
  .option('p', {
    alias: 'port',
    describe: 'Internal HTTP server port',
  })
  .option('h', {
    alias: 'host',
    describe: 'Upstream server providing forwarding',
    default: 'http://localhost:8087',
  })
  .option('s', {
    alias: 'subdomain',
    describe: 'Request this subdomain',
  })
  .option('l', {
    alias: 'local-host',
    describe: 'Tunnel traffic to this host instead of localhost, override Host header to this host',
  })
  .option('local-https', {
    describe: 'Tunnel traffic to a local HTTPS server',
  })
  .option('local-cert', {
    describe: 'Path to certificate PEM file for local HTTPS server',
  })
  .option('local-key', {
    describe: 'Path to certificate key file for local HTTPS server',
  })
  .option('local-ca', {
    describe: 'Path to certificate authority file for self-signed certificates',
  })
  .option('allow-invalid-cert', {
    describe: 'Disable certificate checks for your local HTTPS server (ignore cert/key/ca options)',
  })
  .options('o', {
    alias: 'open',
    describe: 'Opens the tunnel URL in your browser',
  })
  .option('print-requests', {
    describe: 'Print basic request info',
  })
  .option('request-secure-tunnel', {
    alias: 'secure',
    describe: 'Requests tunnel server to create secure tunnel if it is available.',
  })
  .option('require-secure-tunnel', {
    describe: 'Fail when the tunnel server does not provide a secure (TLS) tunnel. Implies --secure.',
  })
  .option('tunnel-ca', {
    describe: 'Path to a CA file for the certificate of the tunnel server, for a private CA',
  })
  .option('max-conn', {
    describe: 'Most sockets to open to the tunnel server, whatever the server asks for',
    default: 10,
  })
  .option('local-max-retries', {
    describe: 'Max number of reconnection retries to local server if it goes offline.',
    default: Infinity,
  })
  .option('local-reconnect-delay', {
    describe: 'Delay between reconnection retries to the local server (ms)',
    default: 1000,
  })
  .option('connect-timeout', {
    describe: 'Connection timeout (ms)',
    default: 10_000,
  })
  .option('idle-timeout', {
    describe: 'Idle socket timeout (ms)',
    default: 15_000,
  })
  .require('port')
  // Number() turns 'Infinity' into Infinity, the default of --local-max-retries; 'abc' becomes NaN.
  .number(['port', 'connect-timeout', 'idle-timeout', 'local-max-retries', 'local-reconnect-delay', 'max-conn'])
  // A numeric subdomain such as 0012345 must keep its leading zeros.
  .string('subdomain')
  .check(args => {
    const isInteger = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
    if (!isInteger(args.port, 1, 65535)) {
      throw new Error('Invalid argument: port must be an integer from 1 to 65535');
    }
    // Node timers take at most 2147483647 ms; a larger value would fire after 1 ms.
    ['connect-timeout', 'idle-timeout', 'local-reconnect-delay'].forEach(name => {
      if (!(Number.isFinite(args[name]) && args[name] >= 0 && args[name] <= 2147483647)) {
        throw new Error(`Invalid argument: ${name} must be a number of milliseconds from 0 to 2147483647`);
      }
    });
    const retries = args['local-max-retries'];
    if (retries !== Infinity && !isInteger(retries, 0, Infinity)) {
      throw new Error('Invalid argument: local-max-retries must be an integer of 0 or more, or Infinity');
    }
    if (!isInteger(args['max-conn'], 1, Infinity)) {
      throw new Error('Invalid argument: max-conn must be an integer of 1 or more');
    }
    return true;
  })
  .boolean('local-https')
  .boolean('allow-invalid-cert')
  .boolean('print-requests')
  .boolean('request-secure-tunnel')
  .boolean('require-secure-tunnel')
  .help('help', 'Show this help and exit')
  .version(version);

// Text from the tunnel server may contain terminal control sequences; show it as one plain, short line.
const printable = text => {
  // Control characters are what this removes.
  // eslint-disable-next-line no-control-regex
  const plain = String(text).replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ');
  return plain.length > 500 ? `${plain.slice(0, 500)}…` : plain;
};

// The one way the CLI reports a failure: one line, no stack trace (unless DEBUG is set), exit code 1.
const fail = (err, tunnel) => {
  // axios errors are network errors or timeouts of the first request: the server was not reached.
  const message = err.isAxiosError ? `cannot reach the tunnel server at ${argv.host}: ${err.message}` : err.message;
  console.error(`error: ${printable(message)}`);
  if (process.env.DEBUG && err.stack) {
    // The stack starts with the message, which can be server text: keep its line breaks, drop other controls.
    // eslint-disable-next-line no-control-regex
    console.error(String(err.stack).replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, ' '));
  }
  process.exitCode = 1;
  if (tunnel) {
    tunnel.close();
  }
};

(async () => {
  const tunnel = await easyTunnel({
    port: argv.port,
    host: argv.host,
    subdomain: argv.subdomain,
    local_host: argv.localHost,
    local_https: argv.localHttps,
    local_cert: argv.localCert,
    local_key: argv.localKey,
    local_ca: argv.localCa,
    allow_invalid_cert: argv.allowInvalidCert,
    request_secure_tunnel: argv.requestSecureTunnel,
    require_secure_tunnel: argv.requireSecureTunnel,
    tunnel_ca: argv.tunnelCa,
    local_max_retries: argv.localMaxRetries,
    local_reconnect_delay: argv.localReconnectDelay,
    max_conn: argv.maxConn,
    connect_timeout: argv.connectTimeout,
    idle_timeout: argv.idleTimeout,
  }).catch(err => {
    fail(err);
    return null;
  });
  if (!tunnel) {
    return;
  }

  // The tunnel closes after such an error (for example 'Local server unreachable'), and the process exits.
  tunnel.on('error', err => fail(err, tunnel));

  // Close the tunnel sockets cleanly on Ctrl+C or a stop signal, so the server releases the tunnel at once.
  const shutdown = () => {
    tunnel.close();
    process.exit(0);
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  if (argv.requestSecureTunnel && !tunnel.secure) {
    console.error('warning: the tunnel server did not provide a secure tunnel; traffic to the server is not encrypted');
  }

  console.log('your url is: %s', tunnel.url);

  /**
   * `cachedUrl` is set when using a proxy server that support resource caching.
   * This URL generally remains available after the tunnel itself has closed.
   * @see https://github.com/localtunnel/localtunnel/pull/319#discussion_r319846289
   */
  if (tunnel.cachedUrl) {
    console.log('your cachedUrl is: %s', tunnel.cachedUrl);
  }

  if (argv.open) {
    // easyTunnel() accepts only an http or https url from the tunnel server, so the url cannot make the
    // system opener open a local file, start an app, or pass an option such as -a.
    openurl.open(tunnel.url);
  }

  if (argv['print-requests']) {
    tunnel.on('request', info => {
      console.log(new Date().toString(), info.method, info.path);
    });
  }
})();
