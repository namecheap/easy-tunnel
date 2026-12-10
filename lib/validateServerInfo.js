'use strict';

const PREFIX = 'invalid answer from the tunnel server';

const isNonEmptyString = value => typeof value === 'string' && value !== '';

const isWebUrl = value => {
  // URL() silently drops spaces and control characters; such a url must not reach the system opener.
  // eslint-disable-next-line no-control-regex
  if (!isNonEmptyString(value) || /[\s\x00-\x1f\x7f]/.test(value)) {
    return false;
  }
  try {
    const { protocol } = new URL(value);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
};

const fail = field => {
  throw new Error(field ? `${PREFIX}: ${field}` : PREFIX);
};

/**
 * Checks the tunnel server's answer to the tunnel request and returns a normalized copy.
 * Throws an Error with the name of the first wrong field. `maxConn` limits max_conn_count.
 */
module.exports = function validateServerInfo(body, maxConn) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    fail();
  }
  if (!isWebUrl(body.url)) {
    fail('url');
  }
  if (!Number.isInteger(body.port) || body.port < 1 || body.port > 65535) {
    fail('port');
  }
  if (!isNonEmptyString(body.id)) {
    fail('id');
  }
  if (body.ip !== undefined && body.ip !== null && !isNonEmptyString(body.ip)) {
    fail('ip');
  }

  let maxConnCount = 1;
  if (body.max_conn_count !== undefined && body.max_conn_count !== null) {
    if (!Number.isInteger(body.max_conn_count) || body.max_conn_count < 1) {
      fail('max_conn_count');
    }
    maxConnCount = body.max_conn_count;
  }

  const info = { ...body, max_conn_count: Math.min(maxConnCount, maxConn) };
  if (info.ip === null) {
    delete info.ip;
  }
  // A cached_url that is not an http(s) URL is ignored, not an error.
  if (info.cached_url !== undefined && !isWebUrl(info.cached_url)) {
    delete info.cached_url;
  }
  return info;
};
