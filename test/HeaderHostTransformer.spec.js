'use strict';

const { expect } = require('chai');
const { Readable } = require('stream');

const HeaderHostTransformer = require('../lib/HeaderHostTransformer');

function transform(chunks, opts) {
  return new Promise((resolve, reject) => {
    let out = '';
    Readable.from(chunks.map(c => Buffer.from(c)))
      .pipe(new HeaderHostTransformer(opts))
      .on('data', d => {
        out += d.toString();
      })
      .on('end', () => resolve(out))
      .on('error', reject);
  });
}

describe('HeaderHostTransformer', () => {
  it('replaces the Host header value', async () => {
    const out = await transform(['GET / HTTP/1.1\r\nHost: public.example\r\nAccept: */*\r\n\r\n'], {
      host: 'internal.local',
    });
    expect(out).to.equal('GET / HTTP/1.1\r\nHost: internal.local\r\nAccept: */*\r\n\r\n');
  });

  it('matches a lowercase host header', async () => {
    const out = await transform(['GET / HTTP/1.1\r\nhost: public.example\r\n\r\n'], { host: 'internal.local' });
    expect(out).to.equal('GET / HTTP/1.1\r\nhost: internal.local\r\n\r\n');
  });

  it('defaults to localhost', async () => {
    const out = await transform(['GET / HTTP/1.1\r\nHost: public.example\r\n\r\n']);
    expect(out).to.equal('GET / HTTP/1.1\r\nHost: localhost\r\n\r\n');
  });

  it('replaces only the first Host header and then passes data through', async () => {
    const out = await transform(['GET / HTTP/1.1\r\nHost: a.example\r\n\r\n', 'body with\r\nHost: b.example\r\n'], {
      host: 'internal.local',
    });
    expect(out).to.equal('GET / HTTP/1.1\r\nHost: internal.local\r\n\r\nbody with\r\nHost: b.example\r\n');
  });

  it('leaves a chunk without a Host header unchanged', async () => {
    const out = await transform(['GET / HTTP/1.1\r\nAccept: */*\r\n\r\n'], { host: 'internal.local' });
    expect(out).to.equal('GET / HTTP/1.1\r\nAccept: */*\r\n\r\n');
  });
});
