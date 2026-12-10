# Contributing

## Setup

You need Node.js 20.19.0 or later and npm.

```bash
git clone https://github.com/namecheap/easy-tunnel.git
cd easy-tunnel
npm ci
```

`npm ci` also installs the Git hooks (husky):

| hook         | runs                                     | purpose                                                                         |
| ------------ | ---------------------------------------- | ------------------------------------------------------------------------------- |
| `pre-commit` | `lint-staged` (prettier on staged files) | formatting                                                                      |
| `commit-msg` | `commitlint`                             | [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/) messages |
| `pre-push`   | `npm run check`                          | format check, type check and unit tests (about 10 s)                            |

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

## Tests

There are two test levels.

**Unit tests** (`test/**/*.spec.js`) start an in-process fake tunnel server (`test/helpers/fakeTunnelServer.js`) on random local ports. They need no network and no other repository, and run in about 10 seconds.

```bash
npm run test:unit
```

**Integration tests** (`easyTunnel.spec.js`) use the real [mytunnel-server](https://github.com/namecheap/mytunnel-server) on port 8087 and the `lvh.me` domain, which resolves to 127.0.0.1. Start the server in a second terminal first:

```bash
git clone https://github.com/namecheap/mytunnel-server.git ../mytunnel-server
cd ../mytunnel-server && npm ci && npm run dev
```

```bash
npm run test:integration
```

**All tests with coverage** (what CI runs):

```bash
npm run coverage
```

The report is printed and written to `coverage/index.html`.

**TypeScript declarations**: `test/types/index.ts` is compiled, never run. It fails when `easyTunnel.d.ts` does not match the documented API.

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

1. `npm run check` passes (the `pre-push` hook runs it).
2. With mytunnel-server running: `npm run coverage` passes, and coverage of the files you changed does not go down.
3. A bug fix has a test that fails without the fix.
4. A change to options, events or errors also updates `README.md`, `easyTunnel.d.ts`, `test/types/index.ts` and, for the CLI, `bin/et.js` and `test/cli.spec.js`.
5. Commit messages follow Conventional Commits. The type decides the release:
   - `fix:` → patch release, `feat:` → minor release, a `BREAKING CHANGE:` footer → major release.
   - `chore:`, `ci:`, `docs:`, `test:`, `build:`, `refactor:`, `style:` → no release.
6. One topic per pull request.

CI runs the same checks on Node 20, 22 and 24. `build (20.x)`, `build (22.x)` and `build (24.x)` must pass before a merge.

## Releases

Merges to `master` run [semantic-release](https://github.com/semantic-release/semantic-release), which picks the version from the commit messages, publishes to npm and creates a GitHub release. It is not a dev dependency: the publish job in `.github/workflows/easy-tunnel-ci.yaml` runs it with `npx` at pinned versions, which Dependabot does not update. Update them there. Dependabot pull requests merge automatically when CI passes.
