'use strict';

const { expect } = require('chai');

const validateOptions = require('../lib/validateOptions');

const valid = extra => ({ port: 3000, ...extra });
const message = fn => {
  try {
    fn();
  } catch (err) {
    expect(err).to.be.instanceOf(TypeError);
    return err.message;
  }
  throw new Error('expected a TypeError');
};

describe('validateOptions', () => {
  describe('options', () => {
    [null, undefined, 3000, 'x'].forEach(value => {
      it(`rejects ${JSON.stringify(value)}`, () => {
        expect(message(() => validateOptions(value))).to.equal('options must be an object');
      });
    });

    it("leaves the caller's options object unchanged", () => {
      const options = { port: '3000', host: 'http://tunnel.example/' };
      const copy = { ...options };
      const result = validateOptions(options);
      expect(options).to.deep.equal(copy);
      expect(result).not.to.equal(options);
    });
  });

  describe('port', () => {
    [1, 3000, 65535].forEach(port => {
      it(`accepts ${port}`, () => {
        expect(validateOptions({ port }).port).to.equal(port);
      });
    });

    it("converts a numeric string such as '3000'", () => {
      expect(validateOptions({ port: '3000' }).port).to.equal(3000);
    });

    [undefined, 0, 65536, 3.5, -1, NaN, 'abc', '30 00', ''].forEach(port => {
      it(`rejects ${String(port)}`, () => {
        expect(message(() => validateOptions({ port }))).to.equal('port must be an integer from 1 to 65535');
      });
    });
  });

  describe('host', () => {
    it('defaults to http://localhost:8087', () => {
      expect(validateOptions(valid()).host).to.equal('http://localhost:8087');
      expect(validateOptions(valid({ host: '' })).host).to.equal('http://localhost:8087');
    });

    it('accepts http and https URLs', () => {
      expect(validateOptions(valid({ host: 'https://tunnel.example' })).host).to.equal('https://tunnel.example');
      expect(validateOptions(valid({ host: 'http://127.0.0.1:8087' })).host).to.equal('http://127.0.0.1:8087');
    });

    it('removes a trailing slash from host', () => {
      expect(validateOptions(valid({ host: 'http://server/' })).host).to.equal('http://server');
      expect(validateOptions(valid({ host: 'http://server//' })).host).to.equal('http://server');
    });

    it('trims spaces and keeps a path', () => {
      expect(validateOptions(valid({ host: ' http://x/ ' })).host).to.equal('http://x');
      expect(validateOptions(valid({ host: 'https://x.example/tunnel/' })).host).to.equal('https://x.example/tunnel');
    });

    [
      '127.0.0.1:8087',
      'localhost:8087',
      'ftp://tunnel.example',
      'tunnel.example',
      42,
      'http://x?y=1',
      'http://x/#a',
    ].forEach(host => {
      it(`rejects ${JSON.stringify(host)}`, () => {
        expect(message(() => validateOptions(valid({ host })))).to.equal(
          'host must be an http or https URL, for example https://tunnel.example',
        );
      });
    });
  });

  describe('subdomain', () => {
    ['abcd', 'my-app', 'a1b2c3', 'a'.repeat(65), 12345].forEach(subdomain => {
      it(`accepts ${JSON.stringify(subdomain)}`, () => {
        expect(validateOptions(valid({ subdomain })).subdomain).to.equal(String(subdomain));
      });
    });

    it('drops an empty subdomain', () => {
      expect(validateOptions(valid({ subdomain: '' }))).not.to.have.property('subdomain');
    });

    ['a/b?x=1#y', 'abc', 'My-App', '-myapp', 'myapp-', 'a'.repeat(66), 'my_app', 'my app', true].forEach(subdomain => {
      it(`rejects ${JSON.stringify(subdomain)}`, () => {
        expect(message(() => validateOptions(valid({ subdomain })))).to.equal(
          'subdomain must be 4 to 65 characters: lower-case letters, digits and hyphens, with no hyphen at the start or end',
        );
      });
    });
  });

  describe('timeouts and delays', () => {
    ['connect_timeout', 'idle_timeout', 'local_reconnect_delay'].forEach(name => {
      it(`accepts 0 and a positive ${name}`, () => {
        expect(validateOptions(valid({ [name]: 0 }))[name]).to.equal(0);
        expect(validateOptions(valid({ [name]: 2500 }))[name]).to.equal(2500);
      });

      [-1, Infinity, NaN, '1000'].forEach(value => {
        it(`rejects ${name} ${String(value)}`, () => {
          expect(message(() => validateOptions(valid({ [name]: value })))).to.equal(
            `${name} must be a number of milliseconds, 0 or more`,
          );
        });
      });
    });

    it('defaults connect_timeout to 10000', () => {
      expect(validateOptions(valid()).connect_timeout).to.equal(10000);
    });
  });

  describe('max_conn', () => {
    it('defaults to 10', () => {
      expect(validateOptions(valid()).max_conn).to.equal(10);
    });

    it('accepts a positive integer', () => {
      expect(validateOptions(valid({ max_conn: 3 })).max_conn).to.equal(3);
    });

    [0, -1, 1.5, Infinity, '3'].forEach(value => {
      it(`rejects ${String(value)}`, () => {
        expect(message(() => validateOptions(valid({ max_conn: value })))).to.equal(
          'max_conn must be an integer of 1 or more',
        );
      });
    });
  });

  describe('local_max_retries', () => {
    [0, 5, Infinity].forEach(value => {
      it(`accepts ${value}`, () => {
        expect(validateOptions(valid({ local_max_retries: value })).local_max_retries).to.equal(value);
      });
    });

    [-1, 1.5, NaN, '3'].forEach(value => {
      it(`rejects ${String(value)}`, () => {
        expect(message(() => validateOptions(valid({ local_max_retries: value })))).to.equal(
          'local_max_retries must be an integer of 0 or more, or Infinity',
        );
      });
    });
  });

  describe('secure tunnel options', () => {
    it('require_secure_tunnel implies request_secure_tunnel', () => {
      expect(validateOptions(valid({ require_secure_tunnel: true })).request_secure_tunnel).to.equal(true);
      expect(validateOptions(valid({ require_secure_tunnel: false }))).not.to.have.property('request_secure_tunnel');
    });

    ['yes', 1].forEach(value => {
      it(`rejects require_secure_tunnel ${JSON.stringify(value)}`, () => {
        expect(message(() => validateOptions(valid({ require_secure_tunnel: value })))).to.equal(
          'require_secure_tunnel must be true or false',
        );
      });
    });

    it('accepts a tunnel_ca path', () => {
      expect(validateOptions(valid({ tunnel_ca: 'ca.pem' })).tunnel_ca).to.equal('ca.pem');
    });

    ['', 42].forEach(value => {
      it(`rejects tunnel_ca ${JSON.stringify(value)}`, () => {
        expect(message(() => validateOptions(valid({ tunnel_ca: value })))).to.equal(
          'tunnel_ca must be the path of a CA file',
        );
      });
    });
  });

  describe('local_cert and local_key', () => {
    it('accepts both together', () => {
      expect(() => validateOptions(valid({ local_cert: 'c.pem', local_key: 'k.pem' }))).not.to.throw();
    });

    it('accepts local_ca alone', () => {
      expect(() => validateOptions(valid({ local_ca: 'ca.pem' }))).not.to.throw();
    });

    [{ local_cert: 'c.pem' }, { local_key: 'k.pem' }].forEach(extra => {
      it(`rejects ${Object.keys(extra)[0]} alone`, () => {
        expect(message(() => validateOptions(valid(extra)))).to.equal(
          'local_cert and local_key must be given together',
        );
      });
    });
  });
});
