// Compile-only checks for easyTunnel.d.ts (`npm run typecheck`), for a CommonJS project with
// esModuleInterop. This file never runs.
import easyTunnel, { BootstrapOpts, RequestInfo, Tunnel } from '../../../easyTunnel';

async function promiseForms(): Promise<void> {
  const a: Tunnel = await easyTunnel({ port: 3000 });
  const b: Tunnel = await easyTunnel(3000);
  const c: Tunnel = await easyTunnel(3000, { host: 'https://tunnel.example', subdomain: 'demo' });

  const url: string = a.url;
  const id: string = b.clientId;
  const cached: string | undefined = c.cachedUrl;
  const closed: boolean = c.closed;
  const secure: boolean = c.secure;
  // @ts-expect-error secure is read-only
  c.secure = true;
  void [url, id, cached, closed, secure];

  a.on('request', (info: RequestInfo) => info.method + info.path);
  a.on('url', (u: string) => u);
  a.on('error', (err: Error) => err.message);
  a.once('close', () => undefined);
  a.close();
}

function callbackForms(): void {
  const opts: BootstrapOpts = {
    port: 3000,
    local_host: '127.0.0.1',
    local_https: true,
    local_cert: 'cert.pem',
    local_key: 'key.pem',
    local_ca: 'ca.pem',
    allow_invalid_cert: false,
    request_secure_tunnel: true,
    require_secure_tunnel: true,
    tunnel_ca: 'tunnel-ca.pem',
    local_max_retries: 5,
    max_conn: 3,
    local_reconnect_delay: 500,
    connect_timeout: 5000,
    idle_timeout: 20000,
  };
  const t1: Tunnel = easyTunnel(opts, (err, tunnel) => {
    if (err) throw err;
    tunnel?.close();
  });
  const t2: Tunnel = easyTunnel(3000, undefined, err => err);
  void [t1, t2];
}

// @ts-expect-error port is required
easyTunnel({ host: 'https://tunnel.example' });
// @ts-expect-error unknown option
easyTunnel({ port: 3000, unknown_option: true });

void [promiseForms, callbackForms];
