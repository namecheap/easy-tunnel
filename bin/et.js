#!/usr/bin/env node
/* eslint-disable no-console */

const openurl = require('openurl');
const yargs = require('yargs');

const localtunnel = require('../easyTunnel');
const { version } = require('../package');

const isWebUrl = value => {
  try {
    const { protocol } = new URL(value);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
};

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
  .option('local-max-retries', {
    describe: 'Max number of reconnection retries to local server if it goes offline.',
    default: Infinity,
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
  // Number() turns 'Infinity' into Infinity, the default of --local-max-retries.
  .number('local-max-retries')
  .boolean('local-https')
  .boolean('allow-invalid-cert')
  .boolean('print-requests')
  .boolean('request-secure-tunnel')
  .boolean('require-secure-tunnel')
  .help('help', 'Show this help and exit')
  .version(version);

if (typeof argv.port !== 'number') {
  yargs.showHelp();
  console.error('\nInvalid argument: `port` must be a number');
  process.exit(1);
}

(async () => {
  const tunnel = await localtunnel({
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
    connect_timeout: argv.connectTimeout,
    idle_timeout: argv.idleTimeout,
  }).catch(err => {
    // For example a wrong option: print the message, not a stack trace.
    console.error(`error: ${err.message}`);
    process.exitCode = 1;
    return null;
  });
  if (!tunnel) {
    return;
  }

  tunnel.on('error', err => {
    throw err;
  });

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
    // The URL comes from the tunnel server. Pass only http(s) URLs to the system opener, so that a
    // server cannot make it open a local file, start an app, or inject an option such as `-a`.
    if (isWebUrl(tunnel.url)) {
      openurl.open(tunnel.url);
    } else {
      console.error('not opening the tunnel url: it is not an http or https url');
    }
  }

  if (argv['print-requests']) {
    tunnel.on('request', info => {
      console.log(new Date().toString(), info.method, info.path);
    });
  }
})();
