import { EventEmitter } from 'events';

// The package is CommonJS (`module.exports = easyTunnel`), so the declarations use `export =`.
// Named types live in the namespace: `import easyTunnel, { Tunnel } from '@namecheap/easy-tunnel'`
// works with esModuleInterop, and `easyTunnel.Tunnel` works with `import easyTunnel = require(...)`.

declare function easyTunnel(opts: easyTunnel.BootstrapOpts): Promise<easyTunnel.Tunnel>;
declare function easyTunnel(opts: easyTunnel.BootstrapOpts, callback: easyTunnel.TunnelCallback): easyTunnel.Tunnel;
declare function easyTunnel(port: number, opts?: Omit<easyTunnel.BootstrapOpts, 'port'>): Promise<easyTunnel.Tunnel>;
declare function easyTunnel(
  port: number,
  opts: Omit<easyTunnel.BootstrapOpts, 'port'> | undefined,
  callback: easyTunnel.TunnelCallback,
): easyTunnel.Tunnel;

declare namespace easyTunnel {
  export interface RequestInfo {
    method: string;
    path: string;
  }

  export interface Tunnel extends EventEmitter {
    /** Public URL assigned by the tunnel server. */
    url: string;
    /** Tunnel id assigned by the tunnel server. */
    clientId: string;
    /** Set only by tunnel servers that support resource caching. */
    cachedUrl?: string;
    /** `true` after `close()` was called. */
    closed: boolean;
    /** `true` only when the sockets to the tunnel server use TLS. */
    readonly secure: boolean;
    close(): void;

    on(event: 'url', listener: (url: string) => void): this;
    on(event: 'request', listener: (info: RequestInfo) => void): this;
    on(event: 'error', listener: (err: Error) => void): this;
    on(event: 'close', listener: () => void): this;
    once(event: 'url', listener: (url: string) => void): this;
    once(event: 'request', listener: (info: RequestInfo) => void): this;
    once(event: 'error', listener: (err: Error) => void): this;
    once(event: 'close', listener: () => void): this;
  }

  export interface BootstrapOpts {
    /** Local port to expose: an integer from 1 to 65535. */
    port: number;
    /** Tunnel server URL with http:// or https://, no query. Default: `http://localhost:8087`. */
    host?: string;
    /** 4 to 65 characters: lower-case letters, digits and hyphens, no hyphen at the start or end. */
    subdomain?: string;
    local_host?: string;
    local_https?: boolean;
    /** Path to a client certificate for the local HTTPS server; give it together with `local_key`. */
    local_cert?: string;
    /** Path to the key of `local_cert`. */
    local_key?: string;
    /** Path to the CA that signed the local server's certificate; works alone. */
    local_ca?: string;
    allow_invalid_cert?: boolean;
    /** Ask the server for a TLS tunnel; the server decides, see `secure`. */
    request_secure_tunnel?: boolean;
    /** Fail the open when the server does not provide a TLS tunnel. Implies `request_secure_tunnel`. */
    require_secure_tunnel?: boolean;
    /** Path to a CA file for the tunnel server certificate, for a private CA. */
    tunnel_ca?: string;
    /** Default: `Infinity`. */
    local_max_retries?: number;
    /** Most sockets to open to the tunnel server, whatever the server asks for. Default: `10`. */
    max_conn?: number;
    /** Milliseconds. Default: `1000`. */
    local_reconnect_delay?: number;
    /** Milliseconds. Default: `10000`. */
    connect_timeout?: number;
    /** Milliseconds. Default: `15000`. */
    idle_timeout?: number;
  }

  export type TunnelCallback = (err: Error | null, tunnel?: Tunnel) => void;

  /** The same function, for code compiled without esModuleInterop: `require(...).default`. */
  export { easyTunnel as default };
}

export = easyTunnel;
