'use strict';

const { expect } = require('chai');
const { execFileSync } = require('child_process');
const path = require('path');
const { pathToFileURL } = require('url');

const ENTRY = path.join(__dirname, '..', 'easyTunnel.js');

describe('package entry', () => {
  it("require('../easyTunnel').default is the same function as require('../easyTunnel')", () => {
    // TypeScript compiles `import easyTunnel from` without esModuleInterop to `require(...).default`.
    const easyTunnel = require('../easyTunnel');
    expect(easyTunnel).to.be.a('function');
    expect(easyTunnel.default).to.equal(easyTunnel);
    expect(Object.keys(easyTunnel)).to.deep.equal([]);
  });

  it('can be imported from an ES module', () => {
    const script = `import t from ${JSON.stringify(pathToFileURL(ENTRY).href)};
      if (typeof t !== 'function' || t.default !== t) process.exit(1);`;
    // Throws when the child process exits with a code other than 0.
    execFileSync(process.execPath, ['--input-type=module', '-e', script], { stdio: 'pipe' });
  });
});
