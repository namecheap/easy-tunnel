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

  describe('test setup', () => {
    const pkg = require('../package.json');

    it('the unit test script does not use --exit', () => {
      // Without --exit, a socket or timer left open makes the run hang, so leaks are seen.
      expect(pkg.scripts['test:unit']).not.to.contain('--exit');
    });

    it('npm run check runs the linter', () => {
      expect(pkg.scripts.lint).to.equal('eslint .');
      expect(pkg.scripts.check).to.contain('npm run lint');
    });

    it('the source has no eslint-disable for a whole file', () => {
      const fs = require('fs');
      const root = path.join(__dirname, '..');
      const jsFiles = dir =>
        fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(entry => {
          const rel = dir ? `${dir}/${entry.name}` : entry.name;
          if (entry.isDirectory()) {
            return ['lib', 'bin', 'test'].includes(rel.split('/')[0]) ? jsFiles(rel) : [];
          }
          return rel.endsWith('.js') ? [rel] : [];
        });
      // An eslint-disable block comment turns rules off from where it stands to the end of the file.
      const disabled = jsFiles('').filter(file =>
        /\/\*\s*eslint-disable(?![-\w])/.test(fs.readFileSync(path.join(root, file), 'utf8')),
      );
      expect(disabled).to.deep.equal([]);
    });

    it('npm run check enforces the coverage limits', () => {
      expect(pkg.scripts.check).to.contain('npm run coverage:unit');
    });

    it('c8 enforces coverage limits', () => {
      const c8 = require('../.c8rc.json');
      expect(c8['check-coverage']).to.equal(true);
      ['statements', 'branches', 'functions', 'lines'].forEach(name => {
        expect(c8[name], name).to.be.at.least(90);
      });
    });
  });
});
