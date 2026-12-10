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

// Writes Buffers and returns the output as one Buffer, plus the output chunks themselves.
function transformBuffers(chunks, opts = { host: 'internal.local' }) {
  return new Promise((resolve, reject) => {
    const out = [];
    const transformer = new HeaderHostTransformer(opts);
    transformer.on('data', d => out.push(d));
    transformer.on('end', () => resolve({ data: Buffer.concat(out), chunks: out }));
    transformer.on('error', reject);
    chunks.forEach(c => transformer.write(c));
    transformer.end();
  });
}

const BINARY_BODY = Buffer.from([0xff, 0xfe, 0x80, 0x00, 0xc3, 0x28]);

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

  describe('binary data', () => {
    it('keeps binary body bytes that follow the headers in the same chunk', async () => {
      const head = Buffer.from('POST /up HTTP/1.1\r\nHost: public.example\r\nContent-Length: 6\r\n\r\n');
      const { data } = await transformBuffers([Buffer.concat([head, BINARY_BODY])]);
      const expectedHead = Buffer.from('POST /up HTTP/1.1\r\nHost: internal.local\r\nContent-Length: 6\r\n\r\n');
      expect(data.equals(Buffer.concat([expectedHead, BINARY_BODY]))).to.equal(true);
    });

    it('passes later chunks through unchanged after the first header block', async () => {
      const later = Buffer.concat([BINARY_BODY, Buffer.from('\r\nHost: other.example\r\n')]);
      const { chunks } = await transformBuffers([Buffer.from('GET / HTTP/1.1\r\nHost: public.example\r\n\r\n'), later]);
      expect(chunks[chunks.length - 1]).to.equal(later);
    });
  });

  describe('split headers', () => {
    const request = 'GET / HTTP/1.1\r\nHost: pub.example\r\nAccept: */*\r\n\r\n';
    const expected = 'GET / HTTP/1.1\r\nHost: internal.local\r\nAccept: */*\r\n\r\n';
    [
      ['inside the name', request.indexOf('Ho') + 2],
      ['at the colon', request.indexOf(':', 20)],
      ['inside the value', request.indexOf('pub.') + 3],
      ['inside the end of headers', request.length - 2],
    ].forEach(([where, at]) => {
      it(`rewrites a Host header that is split ${where}`, async () => {
        const { data } = await transformBuffers([Buffer.from(request.slice(0, at)), Buffer.from(request.slice(at))]);
        expect(data.toString()).to.equal(expected);
      });
    });
  });

  describe('header forms', () => {
    it('matches HOST: and a header without a space after the colon', async () => {
      expect(
        (await transformBuffers([Buffer.from('GET / HTTP/1.1\r\nHOST: a.example\r\n\r\n')])).data.toString(),
      ).to.equal('GET / HTTP/1.1\r\nHOST: internal.local\r\n\r\n');
      expect(
        (await transformBuffers([Buffer.from('GET / HTTP/1.1\r\nHost:a.example\r\n\r\n')])).data.toString(),
      ).to.equal('GET / HTTP/1.1\r\nHost: internal.local\r\n\r\n');
      expect(
        (await transformBuffers([Buffer.from('GET / HTTP/1.1\r\nhost:\ta.example:8080\r\n\r\n')])).data.toString(),
      ).to.equal('GET / HTTP/1.1\r\nhost: internal.local\r\n\r\n');
    });

    it('does not rewrite a Host line in the body when the headers have no Host header', async () => {
      const request = 'POST / HTTP/1.1\r\nContent-Length: 22\r\n\r\nline\r\nHost: body.example';
      const { data } = await transformBuffers([Buffer.from(request)]);
      expect(data.toString()).to.equal(request);
    });

    it('uses a host with $ characters literally', async () => {
      const { data } = await transformBuffers([Buffer.from('GET / HTTP/1.1\r\nHost: a\r\n\r\n')], { host: '$1$&' });
      expect(data.toString()).to.equal('GET / HTTP/1.1\r\nHost: $1$&\r\n\r\n');
    });
  });

  describe('limits', () => {
    it('pushes buffered data when the stream ends before the header block ends', async () => {
      const partial = Buffer.concat([Buffer.from('GET / HTTP/1.1\r\nHost: a.example\r\n'), BINARY_BODY]);
      const { data } = await transformBuffers([partial]);
      expect(data.equals(partial)).to.equal(true);
    });

    it('stops buffering after 64 KiB without an end of headers', async () => {
      const big = Buffer.concat([Buffer.from('GET / HTTP/1.1\r\nX: '), Buffer.alloc(70 * 1024, 0xff)]);
      const tail = Buffer.from('\r\nHost: late.example\r\n\r\n');
      const { data } = await transformBuffers([big.subarray(0, 40 * 1024), big.subarray(40 * 1024), tail]);
      expect(data.equals(Buffer.concat([big, tail]))).to.equal(true);
    });

    it('passes an empty stream through', async () => {
      const { data } = await transformBuffers([]);
      expect(data.length).to.equal(0);
    });
  });
});
