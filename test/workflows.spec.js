'use strict';

const { expect } = require('chai');
const fs = require('fs');
const path = require('path');
const YAML = require('yaml');

// Reads the workflow and Dependabot files as text and YAML. No network.
const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const ciText = read('.github/workflows/easy-tunnel-ci.yaml');
const autoMergeText = read('.github/workflows/dependabot-auto-merge.yaml');
const ci = YAML.parse(ciText);
const autoMerge = YAML.parse(autoMergeText);
const dependabot = YAML.parse(read('.github/dependabot.yml'));

const steps = (workflow, job) => workflow.jobs[job].steps;
const stepNamed = (workflow, job, name) => steps(workflow, job).find(step => step.name === name);

describe('workflows', () => {
  describe('Dependabot auto-merge', () => {
    const PATCH = 'version-update:semver-patch';
    const MINOR = 'version-update:semver-minor';
    const MAJOR = 'version-update:semver-major';

    it('reads the update type with dependabot/fetch-metadata', () => {
      const metadata = steps(autoMerge, 'auto-merge').find(step => /^dependabot\/fetch-metadata@/.test(step.uses));
      expect(metadata, 'fetch-metadata step').to.exist;
      expect(metadata.id).to.equal('metadata');
    });

    it('auto-merge runs only for patch and minor updates', () => {
      ['Approve a patch or minor update', 'Enable auto-merge for a patch or minor update'].forEach(name => {
        const step = stepNamed(autoMerge, 'auto-merge', name);
        expect(step, name).to.exist;
        expect(step.if).to.contain(PATCH).and.to.contain(MINOR).and.not.to.contain(MAJOR);
        // A lockfile-only update of an indirect dependency has no update type and also merges.
        expect(step.if).to.contain(
          "(steps.metadata.outputs.update-type == '' && steps.metadata.outputs.dependency-type == 'indirect')",
        );
      });
    });

    it('no other step approves or merges', () => {
      const approving = steps(autoMerge, 'auto-merge').filter(step => /gh pr (review|merge)/.test(step.run || ''));
      expect(approving.map(step => step.name)).to.deep.equal([
        'Approve a patch or minor update',
        'Enable auto-merge for a patch or minor update',
      ]);
    });

    it('asks a person to review a major update, once', () => {
      const step = stepNamed(autoMerge, 'auto-merge', 'Ask for a review of a major update');
      expect(step.if).to.contain(MAJOR);
      expect(step.env.COMMENT).to.equal('Major update: needs a review by a person.');
      expect(step.run).to.contain('gh pr comment').and.to.contain('grep -qxF');
    });

    it('runs only for pull requests that Dependabot opened and pushed', () => {
      expect(autoMerge.jobs['auto-merge'].if).to.contain("github.event.pull_request.user.login == 'dependabot[bot]'");
      expect(autoMerge.jobs['auto-merge'].if).to.contain("github.actor == 'dependabot[bot]'");
    });
  });

  describe('Dependabot ignores', () => {
    it('does not propose @types/node major updates', () => {
      const npm = dependabot.updates.find(update => update['package-ecosystem'] === 'npm');
      expect(npm.ignore).to.deep.include({
        'dependency-name': '@types/node',
        'update-types': ['version-update:semver-major'],
      });
    });
  });

  describe('Dependabot groups', () => {
    it('keeps major updates out of every group', () => {
      dependabot.updates.forEach(update => {
        Object.entries(update.groups || {}).forEach(([name, group]) => {
          expect(group['update-types'], `${update['package-ecosystem']} group ${name}`).to.deep.equal([
            'minor',
            'patch',
          ]);
        });
      });
    });
  });

  describe('actions and tools', () => {
    it('every action is pinned to a full commit SHA', () => {
      [ci, autoMerge].forEach(workflow => {
        Object.values(workflow.jobs).forEach(job => {
          (job.steps || []).filter(step => step.uses).forEach(step => expect(step.uses).to.match(/@[0-9a-f]{40}$/));
        });
      });
    });

    it('no run script expands ${{ }} itself: event values go through env', () => {
      [ci, autoMerge].forEach(workflow => {
        Object.entries(workflow.jobs).forEach(([name, job]) => {
          (job.steps || [])
            .filter(step => step.run)
            .forEach(step => expect(step.run, `${name}: ${step.name || step.run}`).not.to.contain('${{'));
        });
      });
    });

    it('downloads no package with npx outside the lockfile', () => {
      [ci, autoMerge].forEach(workflow => {
        Object.values(workflow.jobs).forEach(job => {
          (job.steps || [])
            .filter(step => step.run)
            .forEach(step => expect(step.run).not.to.match(/\b(npx|npm exec)\b[^\n]*\s(-y|--yes)\b/));
        });
      });
    });

    it('the publish job installs only an exact npm version, without scripts', () => {
      const installs = steps(ci, 'publish')
        .map(step => step.run || '')
        .join('\n')
        .match(/\bnpm (install|i|add|ci)\b[^\n]*/g);
      expect(installs).to.have.length(1);
      expect(installs[0]).to.contain('--ignore-scripts');
      expect(installs[0]).to.match(/\bnpm@\d+\.\d+\.\d+(\s|$)/);
    });

    it('runs actionlint at a pinned version', () => {
      const run = steps(ci, 'actionlint')
        .map(step => step.run || '')
        .join('\n');
      expect(run).to.match(/rhysd\/actionlint:\d+\.\d+\.\d+@sha256:[0-9a-f]{64} /);
    });
  });

  describe('publish job', () => {
    it('gets no npm token', () => {
      expect(ciText).not.to.contain('NPM_TOKEN');
    });

    it('runs only for a published release', () => {
      expect(ci.on.release.types).to.deep.equal(['published']);
      expect(ci.jobs.publish.if).to.equal("github.event_name == 'release'");
      expect(ci.jobs.publish.needs).to.equal('build');
    });

    it('has a concurrency group and is never cancelled', () => {
      expect(ci.jobs.publish.concurrency).to.deep.equal({ group: 'publish', 'cancel-in-progress': false });
    });

    it('asks only for the permissions it needs', () => {
      expect(ci.jobs.publish.permissions).to.deep.equal({ contents: 'read', 'id-token': 'write' });
    });
  });

  describe('build job', () => {
    it('has a time limit, because the unit tests hang instead of failing on a leaked handle', () => {
      expect(ci.jobs.build['timeout-minutes']).to.be.a('number').and.at.most(30);
    });
  });

  describe('concurrency', () => {
    it('is set for the whole run, not per job, so the matrix legs cannot cancel each other', () => {
      expect(ci.jobs.build.concurrency).to.equal(undefined);
      expect(ci.jobs.build.strategy.matrix['node-version'].length).to.be.above(1);
    });

    it('cancels older runs of a pull request, but never a run for master or a release', () => {
      expect(ci.concurrency['cancel-in-progress']).to.equal("${{ github.event_name == 'pull_request' }}");
      expect(ci.concurrency.group).to.contain("format('{0}-pr-{1}', github.workflow, github.ref)");
      expect(ci.concurrency.group).to.contain('github.run_id');
    });
  });

  describe('permissions', () => {
    it('are read-only or empty at the top of each workflow', () => {
      expect(ci.permissions).to.deep.equal({ contents: 'read' });
      expect(autoMerge.permissions).to.deep.equal({});
    });

    it('only the publish and auto-merge jobs ask for write access', () => {
      const writers = [];
      [
        ['ci', ci],
        ['auto-merge', autoMerge],
      ].forEach(([file, workflow]) => {
        Object.entries(workflow.jobs).forEach(([name, job]) => {
          if (Object.values(job.permissions || {}).includes('write')) {
            writers.push(`${file}:${name}`);
          }
        });
      });
      expect(writers).to.deep.equal(['ci:publish', 'auto-merge:auto-merge']);
    });
  });
});
