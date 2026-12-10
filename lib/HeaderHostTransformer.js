const { Transform } = require('stream');

const END_OF_HEADERS = Buffer.from('\r\n\r\n');
// Give up on rewriting when the header block of the first request is larger than this.
const MAX_HEADER_BYTES = 64 * 1024;
// The first Host header line: the name in any case, optional spaces or tabs, the value up to the line end.
const HOST_HEADER = /(\r\nhost:)[ \t]*[^\r\n]*/i;

/**
 * Rewrites the Host header of the first request on a tunnel socket (for `local_host`).
 *
 * Works on Buffers: the header block is decoded as latin1, which maps every byte to one character
 * and back, and body bytes are never decoded. After the first header block, all data passes through
 * unchanged. Only the first request on the socket is rewritten.
 */
class HeaderHostTransformer extends Transform {
  constructor(opts = {}) {
    super(opts);
    this.host = opts.host || 'localhost';
    this.buffered = [];
    this.bufferedBytes = 0;
    this.passThrough = false;
  }

  _transform(chunk, encoding, callback) {
    if (this.passThrough) {
      callback(null, chunk);
      return;
    }
    // Search only the new bytes and the 3 before them, where an end of headers can start.
    const searchFrom = Math.max(0, this.bufferedBytes - (END_OF_HEADERS.length - 1));
    this.buffered.push(chunk);
    this.bufferedBytes += chunk.length;
    const data = Buffer.concat(this.buffered, this.bufferedBytes);
    const end = data.indexOf(END_OF_HEADERS, searchFrom);
    if (end === -1) {
      if (data.length >= MAX_HEADER_BYTES) {
        // No end of headers within the limit: stop buffering and pass the data on unchanged.
        this.stopBuffering();
        callback(null, data);
        return;
      }
      this.buffered = [data];
      callback();
      return;
    }
    const headerEnd = end + END_OF_HEADERS.length;
    this.stopBuffering();
    this.push(this.rewrite(data.subarray(0, headerEnd)));
    if (headerEnd < data.length) {
      this.push(data.subarray(headerEnd));
    }
    callback();
  }

  _flush(callback) {
    // The stream ended before the header block did: pass on what was buffered.
    if (!this.passThrough && this.bufferedBytes > 0) {
      this.push(Buffer.concat(this.buffered, this.bufferedBytes));
    }
    this.stopBuffering();
    callback();
  }

  stopBuffering() {
    this.passThrough = true;
    this.buffered = [];
    this.bufferedBytes = 0;
  }

  rewrite(headerBlock) {
    const text = headerBlock.toString('latin1');
    const rewritten = text.replace(HOST_HEADER, (match, name) => `${name} ${this.host}`);
    return rewritten === text ? headerBlock : Buffer.from(rewritten, 'latin1');
  }
}

module.exports = HeaderHostTransformer;
