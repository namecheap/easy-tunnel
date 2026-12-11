# Contributing

## Setup

You need Node.js 20.19.0 or later and npm.

```bash
git clone https://github.com/namecheap/easy-tunnel.git
cd easy-tunnel
npm ci
```

`npm ci` also installs the Git hooks (husky):

| hook         | runs                                                        | purpose                                                                         |
| ------------ | ----------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `pre-commit` | `lint-staged` (`eslint --fix` and prettier on staged files) | lint, formatting                                                                |
| `commit-msg` | `commitlint`                                                | [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/) messages |
| `pre-push`   | `npm run check`                                             | format check, type check and unit tests (about 10 s)                            |

## Project layout

| path                           | content                                                            |
| ------------------------------ | ------------------------------------------------------------------ |
| `easyTunnel.js`                | entry point; accepts the promise and callback call forms           |
| `easyTunnel.d.ts`              | TypeScript declarations shipped with the package                   |
| `lib/Tunnel.js`                | asks the server for a tunnel, keeps the sockets open, emits events |
| `lib/TunnelCluster.js`         | one TCP/TLS socket to the server, piped to the local server        |
| `lib/HeaderHostTransformer.js` | rewrites the `Host` header for `local_host`                        |
| `bin/et.js`                    | the `et` CLI                                                       |
| `server.js`                    | local test backend for manual tests (`npm run dev`)                |
| `test/`                        | unit tests; no network and no tunnel server needed                 |
| `easyTunnel.spec.js`           | integration tests; need mytunnel-server on port 8087               |

## Lint

`npm run lint` runs [ESLint](https://eslint.org/) with `eslint.config.js`: the recommended rules plus `no-unused-vars`, `no-shadow`, `consistent-return`, `eqeqeq`, `no-var`, `prefer-const`, `no-throw-literal` and `no-useless-catch`, all as errors. `eslint-config-prettier` turns off the rules that Prettier handles. CI and `npm run check` fail on any finding. Disable a rule only for one line (`// eslint-disable-next-line <rule>`) with a reason, never for a whole file.

## Tests

There are two test levels.

**Unit tests** (`test/**/*.spec.js`) start an in-process fake tunnel server (`test/helpers/fakeTunnelServer.js`) on random local ports. They need no network and no other repository, and run in about 10 seconds.

```bash
npm run test:unit
```

**Integration tests** (`easyTunnel.spec.js`) use the real [mytunnel-server](https://github.com/namecheap/mytunnel-server) on port 8087 and the `lvh.me` domain, which resolves to 127.0.0.1. CI uses the mytunnel-server commit pinned in `.github/workflows/easy-tunnel-ci.yaml`; update that SHA on purpose. Start the server in a second terminal first:

```bash
git clone https://github.com/namecheap/mytunnel-server.git ../mytunnel-server
cd ../mytunnel-server && npm ci && npm run dev
```

```bash
npm run test:integration
```

The unit tests must end by themselves: `npm run test:unit` has no `--exit`, so a socket or timer that a test or a change leaves open makes the run hang instead of passing. The integration tests (`npm run test:integration`) still use `--exit`, because the old nock-based tests in `easyTunnel.spec.js` leave sockets open.

**Coverage limits**: `.c8rc.json` sets the minimum coverage of the unit tests (`npm run coverage:unit`): statements 100 %, branches 99 %, functions 100 %, lines 100 %. `npm run check`, the `pre-push` hook and CI fail below them. A change that adds code adds the tests for it; raise the limits when coverage goes up.

**All tests with coverage** (what CI runs):

```bash
npm run coverage
```

The report is printed and written to `coverage/index.html`.

**TypeScript declarations**: `test/types/` has one setup per kind of consumer: CommonJS with and without `esModuleInterop`, and `module: node16` as ES module and as CommonJS. They are compiled, never run, and fail when `easyTunnel.d.ts` does not match the API or the way the package is loaded.

```bash
npm run typecheck
```

### Writing tests

- Put new tests in `test/`, and use the fake tunnel server instead of nock or the real server. Use `easyTunnel.spec.js` only for behaviour that needs the real server.
- Do not use fixed ports. Listen on port `0` and read the port from `server.address()`.
- Close every tunnel and server in `afterEach`, also when the test fails.
- Wait for events, not for fixed delays. `server.socket(n)` waits until the client opened its `n`th tunnel socket.
- To find a flaky test, run the suite many times:

  ```bash
  for i in $(seq 1 20); do npm run test:unit --silent || break; done
  ```

## Manual test

```bash
npm run dev
```

This starts the test backend `server.js` on port 3001 and the CLI against a tunnel server on `http://lvh.me:8087`, with debug logs. Open the printed URL. The backend resets some connections on purpose, to show the reconnect logic.

Debug logs of the library: `DEBUG=mytunnel:* et --port 3000`.

## Before you open a pull request

1. `npm run check` passes (the `pre-push` hook runs it): formatting, ESLint (`npm run lint`), types, and the unit tests with the coverage limits.
2. With mytunnel-server running: `npm run coverage` passes, and coverage of the files you changed does not go down.
3. A bug fix has a test that fails without the fix.
4. A change to options, events or errors also updates `README.md`, `easyTunnel.d.ts`, the type tests in `test/types/` and, for the CLI, `bin/et.js` and `test/cli.spec.js`.
5. Commit messages follow Conventional Commits. The types tell the maintainer which version to release next:
   - `fix:` → patch, `feat:` → minor, a `BREAKING CHANGE:` footer → major.
   - `chore:`, `ci:`, `docs:`, `test:`, `build:`, `refactor:`, `style:` → no new version needed.
     A merge does not publish anything; see [Releases](#releases).
6. One topic per pull request.
7. A user-facing change is described well enough in its commit message to go into the release notes as is.

CI also checks the workflow files with [actionlint](https://github.com/rhysd/actionlint) (job `actionlint`; not a required check, so look at it before you merge); `test/workflows.spec.js` checks the rules they must keep, such as pinned actions, no auto-merge for major updates, no `${{ }}` inside a `run` script (pass event values through `env`) and no `npx --yes` downloads. CI runs the same checks on Node.js 20, the lowest major that `engines` allows (`>=20.19.0`), and on the LTS lines 22, 24 and 26. `build (20.x)`, `build (22.x)`, `build (24.x)` and `build (26.x)` must pass before a merge. `@types/node` stays on `^20`, so the type check cannot accept a newer Node.js API. A test in `test/package.spec.js` keeps `engines`, the CI matrix and `@types/node` in step.

## Releases

A merge to `master` publishes nothing. A repository admin publishes a version by publishing a GitHub Release; the tag decides the version. The tag ruleset "Release tags: admins only" lets only repository and organization admins create, move or delete `v*` tags, so nobody else can start a release.

1. Choose the version from the commits since the last tag: a `BREAKING CHANGE` → major, a `feat:` → minor, otherwise a `fix:` → patch.
2. On GitHub, open **Releases → Draft a new release**. Create a new tag `vX.Y.Z` on `master` (for a pre-release `vX.Y.Z-beta.1` and tick **Set as a pre-release**). Use **Generate release notes** and edit the text.
3. Click **Publish release**. The workflow `easy-tunnel-ci.yaml` then runs the build and tests on the tagged commit, and the `Publish` job:
   - checks that the tag is `vX.Y.Z` or `vX.Y.Z-pre`, that its commit is on `master`, and that the version is not on npm yet;
   - sets the version in `package.json` from the tag (the file in git keeps `0.0.0`);
   - runs `npm publish` without installing dependencies or running package scripts. The npm dist-tag comes from the version: a pre-release (`-` in the version) goes to `next`, a stable version lower than the current `latest` goes to `previous`, any other stable version becomes `latest`.

- **npm authentication:** npm trusted publishing (OIDC). The npm package trusts the workflow `easy-tunnel-ci.yaml` in the GitHub environment `npm_publish`; no npm token is stored. npm adds a signed provenance statement to each version. The environment allows deployments only for tags `v*`. If you rename the workflow file or the environment, update the trusted publisher on npmjs.com too.
- **Changelog:** after a release, copy its notes to the top of `CHANGELOG.md` in a `docs:` pull request.
- **Failed publish:** fix the cause, then rerun the failed `Publish` job of the release run (**Re-run failed jobs** in GitHub Actions). If the fix needs a new commit, an admin deletes the release and its tag, and publishes the release again on the new commit. A version number that reached npm once can never be published again, even after `npm unpublish`; use the next version.

Dependabot pull requests for patch and minor updates, and lockfile-only updates of indirect dependencies (which stay within the ranges their parents allow), merge automatically when CI passes; like every merge, they publish nothing. A major update gets its own pull request and the comment `Major update: needs a review by a person.`: review its changelog, then approve and merge it by hand.
