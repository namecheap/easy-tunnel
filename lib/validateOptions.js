'use strict';

const DEFAULT_HOST = 'http://localhost:8087';
const DEFAULT_CONNECT_TIMEOUT = 10_000;
// Same default as mytunnel-server: the most sockets a tunnel opens, whatever the server asks for.
const DEFAULT_MAX_CONN = 10;

// Same rule as mytunnel-server for a requested subdomain.
const SUBDOMAIN = /^(?:[a-z0-9][a-z0-9-]{4,63}[a-z0-9]|[a-z0-9]{4,63})$/;

const isSet = value => value !== undefined && value !== null;

function checkMilliseconds(opts, name) {
  const value = opts[name];
  if (isSet(value) && !(typeof value === 'number' && Number.isFinite(value) && value >= 0)) {
    throw new TypeError(`${name} must be a number of milliseconds, 0 or more`);
  }
}

/**
 * Checks the options of easyTunnel() and returns a new, normalized object.
 * Throws a TypeError with a clear message for a wrong option. Never changes `options`.
 */
module.exports = function validateOptions(options) {
  if (options === null || typeof options !== 'object') {
    throw new TypeError('options must be an object');
  }
  const opts = { ...options };

  let { port } = opts;
  if (typeof port === 'string' && /^\d+$/.test(port)) {
    port = Number(port);
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new TypeError('port must be an integer from 1 to 65535');
  }
  opts.port = port;

  const rawHost = isSet(opts.host) && opts.host !== '' ? opts.host : DEFAULT_HOST;
  let url = null;
  try {
    url = typeof rawHost === 'string' ? new URL(rawHost.trim()) : null;
  } catch {
    url = null;
  }
  if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:') || url.search || url.hash) {
    throw new TypeError('host must be an http or https URL, for example https://tunnel.example');
  }
  // Rebuilt from the parsed URL: no query, no fragment, no trailing slash.
  opts.host = (url.origin + url.pathname).replace(/\/+$/, '');

  if (isSet(opts.subdomain) && opts.subdomain !== '') {
    // The CLI parses a numeric subdomain such as 12345 as a number.
    const subdomain = typeof opts.subdomain === 'number' ? String(opts.subdomain) : opts.subdomain;
    if (typeof subdomain !== 'string' || !SUBDOMAIN.test(subdomain)) {
      throw new TypeError(
        'subdomain must be 4 to 65 characters: lower-case letters, digits and hyphens, with no hyphen at the start or end',
      );
    }
    opts.subdomain = subdomain;
  } else {
    delete opts.subdomain;
  }

  checkMilliseconds(opts, 'connect_timeout');
  checkMilliseconds(opts, 'idle_timeout');
  checkMilliseconds(opts, 'local_reconnect_delay');
  opts.connect_timeout = opts.connect_timeout ?? DEFAULT_CONNECT_TIMEOUT;

  if (isSet(opts.max_conn) && !(Number.isInteger(opts.max_conn) && opts.max_conn >= 1)) {
    throw new TypeError('max_conn must be an integer of 1 or more');
  }
  opts.max_conn = opts.max_conn ?? DEFAULT_MAX_CONN;

  const retries = opts.local_max_retries;
  if (isSet(retries) && retries !== Infinity && !(Number.isInteger(retries) && retries >= 0)) {
    throw new TypeError('local_max_retries must be an integer of 0 or more, or Infinity');
  }

  if (isSet(opts.require_secure_tunnel) && typeof opts.require_secure_tunnel !== 'boolean') {
    throw new TypeError('require_secure_tunnel must be true or false');
  }
  if (opts.require_secure_tunnel) {
    // Requiring a secure tunnel means asking for one.
    opts.request_secure_tunnel = true;
  }
  if (isSet(opts.tunnel_ca) && (typeof opts.tunnel_ca !== 'string' || opts.tunnel_ca === '')) {
    throw new TypeError('tunnel_ca must be the path of a CA file');
  }

  if (isSet(opts.local_cert) !== isSet(opts.local_key)) {
    throw new TypeError('local_cert and local_key must be given together');
  }

  return opts;
};
