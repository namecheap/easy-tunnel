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

  describe('package metadata', () => {
    const pkg = require('../package.json');

    it('has no pump and no openurl dependency', () => {
      expect(Object.keys(pkg.dependencies).sort()).to.deep.equal(['axios', 'debug', 'yargs']);
    });

    it('has a git+https repository url, bugs, homepage and keywords, and no empty contributors', () => {
      expect(pkg.repository.url).to.equal('git+https://github.com/namecheap/easy-tunnel.git');
      expect(pkg.bugs.url).to.equal('https://github.com/namecheap/easy-tunnel/issues');
      expect(pkg.homepage).to.match(/^https:\/\/github\.com\/namecheap\/easy-tunnel/);
      expect(pkg.keywords).to.include.members(['tunnel', 'localhost', 'localtunnel', 'expose', 'webhook']);
      expect(pkg).not.to.have.property('contributors');
    });

    it('the published files are the expected list', function () {
      this.timeout(30000);
      const out = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
        cwd: path.join(__dirname, '..'),
        encoding: 'utf8',
      });
      const files = JSON.parse(out)[0]
        .files.map(file => file.path)
        .sort();
      expect(files).to.deep.equal([
        'LICENSE',
        'README.md',
        'bin/et.js',
        'easyTunnel.d.ts',
        'easyTunnel.js',
        'lib/HeaderHostTransformer.js',
        'lib/Tunnel.js',
        'lib/TunnelCluster.js',
        'lib/openInBrowser.js',
        'lib/validateOptions.js',
        'lib/validateServerInfo.js',
        'package.json',
      ]);
    });
  });

  describe('supported Node.js versions', () => {
    const pkg = require('../package.json');
    const lowestMajor = () => {
      const match = /^>=\s*(\d+)\./.exec(pkg.engines.node);
      expect(match, `engines.node ${pkg.engines.node}`).to.exist;
      return match[1];
    };

    it('the CI matrix tests the lowest Node.js major that engines allows', () => {
      const workflow = require('yaml').parse(
        require('fs').readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'easy-tunnel-ci.yaml'), 'utf8'),
      );
      expect(workflow.jobs.build.strategy.matrix['node-version']).to.include(`${lowestMajor()}.x`);
    });

    it('@types/node has the same major as the lowest supported Node.js', () => {
      expect(pkg.devDependencies['@types/node']).to.match(new RegExp(`^\\^${lowestMajor()}\\.`));
    });
  });
});
