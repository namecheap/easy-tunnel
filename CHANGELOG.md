# Changelog

All notable changes to `@namecheap/easy-tunnel`. Versions follow [Semantic Versioning](https://semver.org/).

Each version is published from a [GitHub Release](https://github.com/namecheap/easy-tunnel/releases) and its tag. From 2.0.0 to 3.0.1 semantic-release published a version on every merge with a `fix` or `feat` commit; since then a maintainer publishes a release by hand (see [CONTRIBUTING.md](CONTRIBUTING.md#releases)). This file collects the release notes; add a new release here in the next pull request after it is published.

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
