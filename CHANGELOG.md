# Changelog

All notable changes to `@namecheap/easy-tunnel`. Versions follow [Semantic Versioning](https://semver.org/).

Each version is published from a [GitHub Release](https://github.com/namecheap/easy-tunnel/releases) and its tag. From 2.0.0 to 3.0.1 semantic-release published a version on every merge with a `fix` or `feat` commit; since then a maintainer publishes a release by hand (see [CONTRIBUTING.md](CONTRIBUTING.md#releases)). This file collects the release notes; add a new release here in the next pull request after it is published.

## [4.0.0](https://github.com/namecheap/easy-tunnel/compare/v3.0.1...v4.0.0) (2026-12-10)

### ⚠ Breaking changes

- **Options are checked.** A wrong option now fails `easyTunnel()` with a `TypeError` and sends nothing to the server, instead of crashing the process or being sent as is. Rules:
  - `port`: an integer from 1 to 65535.
  - `host`: an `http://` or `https://` URL without a query.
  - `subdomain`: 4 to 65 lower-case letters, digits and hyphens.
  - Timeouts and delays: numbers ≥ 0.
  - `local_cert` and `local_key`: given together.

  The CLI checks its numeric flags the same way. ([#53](https://github.com/namecheap/easy-tunnel/pull/53), [#61](https://github.com/namecheap/easy-tunnel/pull/61))
- **Errors from the tunnel server** (any answer other than 200) are a plain `Error`. Its message is the server's `message`, or `tunnel server returned status <n>`, and `err.status` is the HTTP status. They are no longer axios errors, so read `err.status` instead of `err.response.status`. ([#60](https://github.com/namecheap/easy-tunnel/pull/60))
- **At most 10 sockets by default.** The server's `max_conn_count` is limited by the new option `max_conn` (CLI `--max-conn`, default 10). The server's answer is validated, and a wrong one fails with `invalid answer from the tunnel server: <field>`. ([#57](https://github.com/namecheap/easy-tunnel/pull/57))
- **The tunnel closes after `Local server unreachable`.** Retries are counted per tunnel socket, the error is emitted once, and the tunnel then closes so that the server releases it. ([#54](https://github.com/namecheap/easy-tunnel/pull/54))
- **The `request` event** fires only for the first HTTP request line of each tunnel socket. Before, body text that looked like a request line gave false events. Later requests on a kept-alive connection are not reported. ([#62](https://github.com/namecheap/easy-tunnel/pull/62))
- **TypeScript:** the declarations use `export =`, which matches the CommonJS module. `import easyTunnel, { Tunnel } from '@namecheap/easy-tunnel'` still works with `esModuleInterop`. Without it, use `import easyTunnel = require('@namecheap/easy-tunnel')`. ([#63](https://github.com/namecheap/easy-tunnel/pull/63))
- **CLI:** every failure prints one line `error: <message>` and exits with code 1. The stack trace is printed only with `DEBUG` set. Text from the server is printed without control characters. ([#61](https://github.com/namecheap/easy-tunnel/pull/61))

### Features

- **Secure tunnels:** `tunnel.secure` (read-only) says whether the sockets to the server use TLS.
  - New option `require_secure_tunnel` (CLI `--require-secure-tunnel`) fails the open when the server gives no TLS.
  - New option `tunnel_ca` (CLI `--tunnel-ca`) trusts a private CA.
  - `et --secure` warns when the server does not provide TLS.
  - The certificate is checked against the host name of `host`, not the IP address from the answer. ([#55](https://github.com/namecheap/easy-tunnel/pull/55))
- **Local HTTPS:** without certificate options, the local server certificate is checked against the default trusted CAs. `local_ca` works alone, and the certificate files are read once per tunnel. ([#53](https://github.com/namecheap/easy-tunnel/pull/53))
- **CLI:** new flag `--local-reconnect-delay`; `--subdomain` keeps leading zeros. ([#61](https://github.com/namecheap/easy-tunnel/pull/61))

### Bug fixes

- `local_host` no longer corrupts binary request bodies. A `Host` header split over chunks, `HOST:` and `Host:x` are now rewritten. ([#56](https://github.com/namecheap/easy-tunnel/pull/56))
- A tunnel socket that the server closes while the local server is down is now replaced. The tunnel also closes when an `error` listener throws. ([#54](https://github.com/namecheap/easy-tunnel/pull/54))
- `et --open` opens only `http`/`https` URLs, passes the URL as one argument, and uses no shell. ([#57](https://github.com/namecheap/easy-tunnel/pull/57), [#66](https://github.com/namecheap/easy-tunnel/pull/66))
- `require('@namecheap/easy-tunnel').default` is the same function, so code compiled without `esModuleInterop` works. ([#63](https://github.com/namecheap/easy-tunnel/pull/63))

### Dependencies

- Removed `pump` and `openurl`. The runtime dependencies are now `axios`, `debug` and `yargs`. ([#66](https://github.com/namecheap/easy-tunnel/pull/66))
- Node.js 20.19.0 or later, as in 3.x. CI tests Node 20, 22, 24 and 26. ([#67](https://github.com/namecheap/easy-tunnel/pull/67))

### Project

- Releases are published from a GitHub Release tag with npm trusted publishing and provenance. Merges no longer publish. ([#52](https://github.com/namecheap/easy-tunnel/pull/52))
- ESLint, coverage limits (100 % lines), workflow checks with actionlint, and Dependabot major updates need a review. ([#58](https://github.com/namecheap/easy-tunnel/pull/58), [#64](https://github.com/namecheap/easy-tunnel/pull/64), [#65](https://github.com/namecheap/easy-tunnel/pull/65))

## [3.0.1](https://github.com/namecheap/easy-tunnel/compare/v3.0.0...v3.0.1) (2026-12-10)

### Bug fixes

- call the open callback once and leave nothing behind after `close()` ([#51](https://github.com/namecheap/easy-tunnel/pull/51)), closes [#41](https://github.com/namecheap/easy-tunnel/issues/41)
- fail `open()` at once when the tunnel is already closed ([#51](https://github.com/namecheap/easy-tunnel/pull/51))

## [3.0.0](https://github.com/namecheap/easy-tunnel/compare/v2.0.1...v3.0.0) (2026-12-10)

### ⚠ Breaking changes

- Node 18 is no longer supported. Use Node 20.19.0 or later. ([c0e596b](https://github.com/namecheap/easy-tunnel/commit/c0e596bf0d5bc769b0aa36a2cfc37f22f9e11983))

### Features

- **cli:** close the tunnel on SIGINT and SIGTERM (Ctrl+C) and exit with 0, so the server releases the tunnel at once ([8b813c0](https://github.com/namecheap/easy-tunnel/commit/8b813c09a52199f51305d9f8378be1e69e05876a))

### Bug fixes

- **cli:** `--open` opens only `http` and `https` URLs; a tunnel server could otherwise make the client open a local file or start an app ([15967a1](https://github.com/namecheap/easy-tunnel/commit/15967a1fb104dc85d76a5b7fc3ff70fe36ef3d86))
- replace a tunnel socket that closes before the local server connects; before, the tunnel could stop without an error ([19ee200](https://github.com/namecheap/easy-tunnel/commit/19ee20021d9c86a1bbe994c17ecb7cb0fd9de018))
- emit no errors (`Tunnel timed out`, `connection refused`) after the tunnel is closed, and open no new sockets ([be76c17](https://github.com/namecheap/easy-tunnel/commit/be76c17c1580499e370363e811a036950b5d015c))
- **types:** add the port and callback call forms, make `host` optional, and add `connect_timeout`, `idle_timeout`, `cachedUrl`, `closed` and typed events ([3632ee2](https://github.com/namecheap/easy-tunnel/commit/3632ee2a9a3c2f1e7c349fc018e1df91e9f76a6a))
- use the URL API instead of the deprecated `url.parse()` (DEP0169) ([2e0e7a9](https://github.com/namecheap/easy-tunnel/commit/2e0e7a9847d3d1d885f405c87b33762fd36ce990))

### Dependencies

- axios 1.10.0 → 1.20.0

### Project

- Dependabot updates with auto-merge on green CI, CodeQL, secret scanning and a security policy ([SECURITY.md](SECURITY.md)).
- Unit tests that need no tunnel server, CLI tests, coverage, a type check, a pre-push hook and a contributing guide ([CONTRIBUTING.md](CONTRIBUTING.md)).
- Published with npm trusted publishing and a signed provenance statement.

## [2.0.1](https://github.com/namecheap/easy-tunnel/compare/v2.0.0...v2.0.1) (2025-07-17)

### Bug fixes

- remove active handles on close ([146d19e](https://github.com/namecheap/easy-tunnel/commit/146d19e244cb7d281b08d04eb7d543aa45726de8))

## [2.0.0](https://github.com/namecheap/easy-tunnel/compare/v1.3.1...v2.0.0) (2025-07-02)

### ⚠ Breaking changes

- drop support for Node.js <18

### Bug fixes

- pass keepAlive on init to prevent ETIMEDOUT on Node 22 ([a7d42c8](https://github.com/namecheap/easy-tunnel/commit/a7d42c8ceee9acf0ef32e74c4347b6d9333d4e61))

## [1.3.1](https://github.com/namecheap/easy-tunnel/compare/v1.3.0...v1.3.1) (2024-07-08)

### Bug fixes

- handle the ETIMEDOUT error; add missing typings

## [1.3.0](https://github.com/namecheap/easy-tunnel/compare/v1.2.0...v1.3.0) (2024-06-25)

### Bug fixes

- improve the reconnection logic

## 1.2.0 (2024-05-09)

### Features

- reconnect to the local server when the connection is lost (`local_max_retries`, `local_reconnect_delay`)
- default options

## 1.1.1 (2024-04-18)

### Bug fixes

- update the TypeScript declarations

## 1.1.0 (2024-04-18)

### Features

- TLS connection to the tunnel server (`request_secure_tunnel`)

### Bug fixes

- write diagnostics with `debug` instead of `console.log`

## 1.0.1 (2023-07-24)

### Bug fixes

- resolve `easyTunnel()` only when at least one connection to the tunnel server is open

## 1.0.0 (2022-06-14)

- Forked from [localtunnel](https://github.com/localtunnel/localtunnel) and renamed to `@namecheap/easy-tunnel`. For earlier changes, see the [mytunnel CHANGELOG](https://github.com/StyleT/mytunnel/blob/master/CHANGELOG.md).
