# easy-tunnel

easy-tunnel exposes your localhost to the world for easy testing and sharing! No need to mess with DNS or deploy just to have others test out your changes.

Great for working with browser testing tools like browserling or external api callback services like twilio which require a public url for callbacks.

easy-tunnel is the client. It needs a tunnel server, such as [mytunnel-server](https://github.com/namecheap/mytunnel-server).

## Requirements

Node.js 20.19.0 or later. Tested on the supported LTS lines 22, 24 and 26.

## Upgrading from 2.x

Version 3.0.0 has one breaking change: Node 18 is no longer supported. Other changes you may notice:

- `et` closes the tunnel and exits with code 0 on Ctrl+C (SIGINT) or SIGTERM.
- `et --open` opens only `http` and `https` URLs. For any other URL from the server it prints an error instead.
- The tunnel emits no errors after `close()`.
- The TypeScript declarations now match the API: `host` is optional, and the port and callback call forms, `connect_timeout`, `idle_timeout`, `cachedUrl`, `closed` and typed events are declared. Code that relied on the old, incomplete declarations may need small changes.

See [CHANGELOG.md](CHANGELOG.md) for all changes.

## Quickstart

```
npx @namecheap/easy-tunnel --port 8000 --host https://your-tunnel-server.example
```

## Installation

### Globally

```
npm install -g @namecheap/easy-tunnel
```

### As a dependency in your project

```
npm install @namecheap/easy-tunnel
```

## CLI usage

When `easy-tunnel` is installed globally, just use the `et` command to start the tunnel.

```
et --port 8000
```

Thats it! It will connect to the tunnel server, setup the tunnel, and tell you what url to use for your testing. This url will remain active for the duration of your session; so feel free to share it with others for happy fun time!

You can restart your local server all you want, `et` is smart enough to detect this and reconnect once it is back.

Press Ctrl+C to close the tunnel.

### Options

| Option                                | Default                 | Description                                                                                                                                         |
| ------------------------------------- | ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `-p`, `--port`                        | (required)              | Local HTTP server port.                                                                                                                             |
| `-h`, `--host`                        | `http://localhost:8087` | Tunnel server URL.                                                                                                                                  |
| `-s`, `--subdomain`                   | random                  | Request this subdomain. The server can assign another one.                                                                                          |
| `-l`, `--local-host`                  | `localhost`             | Send traffic to this host instead of `localhost`, and set the `Host` header to it.                                                                  |
| `--local-https`                       | `false`                 | The local server uses HTTPS.                                                                                                                        |
| `--local-cert`                        |                         | Path to the certificate PEM file for the local HTTPS server.                                                                                        |
| `--local-key`                         |                         | Path to the certificate key file for the local HTTPS server.                                                                                        |
| `--local-ca`                          |                         | Path to the certificate authority file for self-signed certificates.                                                                                |
| `--allow-invalid-cert`                | `false`                 | Do not check the certificate of the local HTTPS server. Ignores cert, key and CA.                                                                   |
| `-o`, `--open`                        |                         | Open the tunnel URL in your browser.                                                                                                                |
| `--print-requests`                    | `false`                 | Print the method and path of each request.                                                                                                          |
| `--secure`, `--request-secure-tunnel` | `false`                 | Ask the server for a TLS connection between client and server. If the server does not provide one, `et` prints a warning and continues unencrypted. |
| `--require-secure-tunnel`             | `false`                 | Like `--secure`, but exit with an error when the server does not provide TLS.                                                                       |
| `--tunnel-ca`                         |                         | Path to a CA file for the tunnel server certificate, for a private CA.                                                                              |
| `--local-max-retries`                 | `Infinity`              | Number of reconnect attempts when the local server is down.                                                                                         |
| `--local-reconnect-delay`             | `1000`                  | Milliseconds between reconnect attempts to the local server.                                                                                        |
| `--max-conn`                          | `10`                    | Most sockets to open to the tunnel server, whatever the server asks for.                                                                            |
| `--connect-timeout`                   | `10000`                 | Timeout in milliseconds for the server request and for the first tunnel socket.                                                                     |
| `--idle-timeout`                      | `15000`                 | Close an idle tunnel socket after this many milliseconds.                                                                                           |
| `--help`                              |                         | Show help.                                                                                                                                          |
| `--version`                           |                         | Show the version.                                                                                                                                   |

A wrong value of a numeric option prints the help and `Invalid argument: <option> …`, and exits with code 1. When the tunnel cannot start or fails later (for example `cannot reach the tunnel server at <host>: <reason>` or `Local server unreachable`), `et` prints one line `error: <message>`, closes the tunnel and exits with code 1. Set `DEBUG` (for example `DEBUG=mytunnel:*`) to also print the stack trace. Ctrl+C exits with code 0.

### Environment variables

Every option can also come from an environment variable with the same name in upper case, with `_` for `-`. For example:

```
PORT=3000 et
LOCAL_HOST=127.0.0.1 PORT=3000 et
```

**Note:** this includes `HOST`. If your shell sets `HOST` to something other than a tunnel server URL, pass `--host` explicitly.

## API

The easy-tunnel client is also usable through an API (for test integration, automation, etc)

### easyTunnel(port [,options][,callback])

### easyTunnel(options [,callback])

Creates a new tunnel to the local `port`. Without a callback it returns a Promise that resolves with the tunnel once the first tunnel socket is open. With a Node-style callback it returns the tunnel object at once and calls `callback(err, tunnel)` later, exactly once.

If opening fails, the promise rejects (or the callback gets the error) with the first error, and the tunnel is already closed: it has emitted `close`, holds no socket or timer, and emits no further event. Until the tunnel is open, errors go only to the promise or callback, not to the `error` event.

```js
const easyTunnel = require('@namecheap/easy-tunnel');

(async () => {
  const tunnel = await easyTunnel({ port: 3000, host: 'https://your-tunnel-server.example' });

  // the assigned public url for your tunnel
  console.log(tunnel.url);

  tunnel.on('request', info => console.log(info.method, info.path));
  tunnel.on('error', err => console.error(err));
  tunnel.on('close', () => {
    // tunnels are closed
  });

  // later
  tunnel.close();
})();
```

TypeScript declarations are included (`easyTunnel.d.ts`). The package is CommonJS; import it in the way that fits your project:

```ts
// ES module, or CommonJS with esModuleInterop
import easyTunnel, { Tunnel, BootstrapOpts } from '@namecheap/easy-tunnel';

// CommonJS without esModuleInterop
import easyTunnel = require('@namecheap/easy-tunnel');
const opts: easyTunnel.BootstrapOpts = { port: 3000 };
```

#### options

- `port` (number) [required] The local port number to expose through easy-tunnel: an integer from 1 to 65535. A numeric string such as `'3000'` is accepted.
- `host` (string) URL for the upstream tunnel server, with `http://` or `https://`. Default: `http://localhost:8087`. A trailing slash is removed.
- `subdomain` (string) Request a specific subdomain on the tunnel server: 4 to 65 characters, lower-case letters, digits and hyphens, with no hyphen at the start or end. **Note:** you may not receive this name, depending on availability.
- `local_host` (string) Proxy to this hostname instead of `localhost`. This also rewrites the `Host` header of proxied requests to this value. Only the header block is changed; request bodies pass through byte for byte. Known limit: only the first request on a tunnel socket is rewritten, so later requests on a kept-alive connection keep their original `Host` header.
- `local_https` (boolean) Tunnel to a local HTTPS server. Without the options below, its certificate is checked against Node.js's default trusted CAs and the name in `local_host` (default `localhost`).
- `local_cert` (string) Path to a client certificate PEM file, for a local HTTPS server that asks for one. Give it together with `local_key`.
- `local_key` (string) Path to the key file of `local_cert`.
- `local_ca` (string) Path to the certificate authority file that signed the local server's certificate, for example a private or self-signed CA. Works alone, without `local_cert` and `local_key`.
- `allow_invalid_cert` (boolean) Do not check the certificate of the local HTTPS server (ignores the cert, key and CA options).

- `request_secure_tunnel` (boolean) Ask the server for a TLS connection between client and server. The server decides; when it has no certificate, the tunnel is plain TCP and `tunnel.secure` is `false`.
- `require_secure_tunnel` (boolean) Like `request_secure_tunnel`, but the open fails with `the tunnel server did not provide a secure tunnel` when the server does not provide TLS.
- `tunnel_ca` (string) Path to a CA file that signed the tunnel server's certificate, for a private CA. It replaces Node.js's default trusted CAs for this connection; without it, the default CAs are used. The certificate is checked against the host name in `host`, also when the server answers with an IP address.
- `local_max_retries` (number) Number of reconnect attempts to the local server, for each tunnel socket, when the local server is down. The count starts again after each successful connection. Default: `Infinity`. When one socket has used them up, the tunnel emits `error` with `Local server unreachable` once and then closes, so the tunnel server releases the tunnel. An error during a request (for example a reset connection) is not a retry: that tunnel socket is simply replaced.
- `local_reconnect_delay` (number) Milliseconds between reconnect attempts to the local server. Default: `1000`.
- `max_conn` (number) Most sockets to open to the tunnel server. The server's `max_conn_count` is limited to this value. Default: `10`, the mytunnel-server default.
- `connect_timeout` (number) Milliseconds. Timeout for the request to the tunnel server, and time allowed without any open tunnel socket before the tunnel fails with `Tunnel timed out`. Default: `10000`. A closed socket is reopened after 1 second, so use more than `1000`.
- `idle_timeout` (number) Milliseconds. An idle tunnel socket is closed and replaced after this time. Default: `15000`.

A wrong option fails the call with a `TypeError` and sends nothing to the server. `connect_timeout`, `idle_timeout` and `local_reconnect_delay` must be numbers of 0 or more; `local_max_retries` must be an integer of 0 or more, or `Infinity`.

The certificate files are read once, when the tunnel opens. A file that cannot be read fails the open with `cannot read local_cert: <path>` (or `local_key`, `local_ca`).

Refer to [tls.createSecureContext](https://nodejs.org/api/tls.html#tls_tls_createsecurecontext_options) for details on the certificate options.

### Tunnel

The `tunnel` instance emits the following events

| event   | args | description                                                                                                                                                                         |
| ------- | ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| url     | url  | fires once, when the first tunnel socket is open                                                                                                                                    |
| request | info | fires for the first request on each tunnel socket, with _method_ and _path_ fields, read from its HTTP/1.x request line; later requests on a kept-alive connection are not reported |
| error   | err  | fires when an error happens on the open tunnel; without a listener it is ignored                                                                                                    |
| close   |      | fires once, when the tunnel has closed                                                                                                                                              |

Errors you can get:

| message                                                                                     | cause                                                                                                                                     |
| ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `connection refused: <host>:<port> (check your firewall settings)`                          | the client cannot open a tunnel socket to the server                                                                                      |
| `TLS connection to the tunnel server failed: <reason>`                                      | the tunnel server certificate is not trusted or not valid for the host name in `host`                                                     |
| `the tunnel server did not provide a secure tunnel`                                         | `require_secure_tunnel` is set and the server answered without TLS                                                                        |
| `invalid answer from the tunnel server` or `invalid answer from the tunnel server: <field>` | the server's answer is not a JSON object, or a field (`url`, `port`, `id`, `ip`, `max_conn_count`) is missing or wrong; nothing is opened |
| `Local server unreachable`                                                                  | the local server stayed down for `local_max_retries` attempts of one tunnel socket; the tunnel then closes                                |
| `Tunnel timed out`                                                                          | no tunnel socket was open for `connect_timeout` milliseconds                                                                              |
| `timeout of <n>ms exceeded`                                                                 | the tunnel server did not answer the first request within `connect_timeout`                                                               |
| `Tunnel closed before it was opened`                                                        | `close()` was called before the first tunnel socket was open                                                                              |
| `TypeError` such as `port must be an integer from 1 to 65535`                               | a wrong option; nothing is sent to the server                                                                                             |
| `cannot read local_cert: <path>` (or `local_key`, `local_ca`)                               | a certificate file of the options cannot be read                                                                                          |
| the `message` from the server, or `tunnel server returned status <status>`                  | the tunnel server refused the request (any status other than 200); the error has `status` set to the HTTP status                          |

The `tunnel` instance has the following properties and methods

| name      | type     | description                                                          |
| --------- | -------- | -------------------------------------------------------------------- |
| url       | string   | public URL assigned by the server                                    |
| clientId  | string   | tunnel id assigned by the server                                     |
| cachedUrl | string   | set only by servers that support resource caching                    |
| closed    | boolean  | `true` after `close()`                                               |
| secure    | boolean  | `true` only when the sockets to the tunnel server use TLS; read-only |
| close()   | function | close the tunnel; calling it again does nothing                      |

After `close()` the tunnel emits no event, opens no socket and keeps no timer, so the process can exit.

## other clients

Clients in other languages

_go_ [gotunnelme](https://github.com/NoahShen/gotunnelme)

_go_ [go-localtunnel](https://github.com/localtunnel/go-localtunnel)

_C#/.NET_ [localtunnel-client](https://github.com/angelobreuer/localtunnel-client)

## Changelog

See [CHANGELOG.md](CHANGELOG.md) and [GitHub Releases](https://github.com/namecheap/easy-tunnel/releases).

## Security

See [SECURITY.md](SECURITY.md) for supported versions and how to report a vulnerability.

## License

MIT

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for the development setup, the tests and the checks to run before you open a pull request.
