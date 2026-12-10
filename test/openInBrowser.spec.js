'use strict';

const { expect } = require('chai');
const { EventEmitter } = require('events');

const openInBrowser = require('../lib/openInBrowser');

// A fake spawn that records its calls and returns a child that can emit 'error'. Starts nothing.
function fakeSpawn() {
  const calls = [];
  let child;
  const spawn = (command, args, options) => {
    child = new EventEmitter();
    child.unref = () => {
      child.unrefCalled = true;
    };
    calls.push({ command, args, options });
    return child;
  };
  return { spawn, calls, child: () => child };
}

describe('openInBrowser', () => {
  [
    ['darwin', 'open', ['https://x.test/']],
    ['linux', 'xdg-open', ['https://x.test/']],
    ['win32', 'rundll32', ['url.dll,FileProtocolHandler', 'https://x.test/']],
  ].forEach(([platform, command, args]) => {
    it(`starts ${command} on ${platform}`, () => {
      const fake = fakeSpawn();
      expect(openInBrowser('https://x.test', { spawn: fake.spawn, platform })).to.equal(true);
      expect(fake.calls).to.have.length(1);
      expect(fake.calls[0].command).to.equal(command);
      // The url is one separate argument, never part of a command line.
      expect(fake.calls[0].args).to.deep.equal(args);
      expect(fake.child().unrefCalled).to.equal(true);
    });
  });

  it('passes the normalized URL', () => {
    const fake = fakeSpawn();
    openInBrowser('HTTP://Example.TEST:80/a b', { spawn: fake.spawn, platform: 'linux' });
    expect(fake.calls[0].args).to.deep.equal(['http://example.test/a%20b']);
  });

  ['-a Calculator', 'file:///etc/passwd', 'javascript:alert(1)', 'not a url', ''].forEach(value => {
    it(`refuses ${JSON.stringify(value)}`, () => {
      const fake = fakeSpawn();
      expect(openInBrowser(value, { spawn: fake.spawn, platform: 'linux' })).to.equal(false);
      expect(fake.calls).to.have.length(0);
    });
  });

  it('never uses a shell', () => {
    const fake = fakeSpawn();
    openInBrowser('https://x.test', { spawn: fake.spawn, platform: 'linux' });
    expect(fake.calls[0].options).to.deep.equal({ shell: false, stdio: 'ignore', detached: true });
  });

  it('reports a missing opener and does not throw', () => {
    const fake = fakeSpawn();
    const errors = [];
    openInBrowser('https://x.test', { spawn: fake.spawn, platform: 'linux', onError: e => errors.push(e.code) });
    const err = Object.assign(new Error('spawn xdg-open ENOENT'), { code: 'ENOENT' });
    expect(() => fake.child().emit('error', err)).not.to.throw();
    expect(errors).to.deep.equal(['ENOENT']);
  });

  it('reports a spawn that throws and does not throw', () => {
    const errors = [];
    const spawn = () => {
      throw new Error('spawn failed');
    };
    expect(
      openInBrowser('https://x.test', { spawn, platform: 'linux', onError: e => errors.push(e.message) }),
    ).to.equal(true);
    expect(errors).to.deep.equal(['spawn failed']);
  });

  it('prints "cannot open the browser" by default', () => {
    const fake = fakeSpawn();
    const printed = [];
    const realError = console.error;
    console.error = text => printed.push(text);
    try {
      openInBrowser('https://x.test', { spawn: fake.spawn, platform: 'linux' });
      fake.child().emit('error', new Error('spawn xdg-open ENOENT'));
    } finally {
      console.error = realError;
    }
    expect(printed).to.deep.equal(['cannot open the browser: spawn xdg-open ENOENT']);
  });
});
