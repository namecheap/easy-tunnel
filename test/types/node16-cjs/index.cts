// Compile-only checks for a CommonJS file under module node16 (.cts): `import x = require(...)`.
import easyTunnel = require('../../../easyTunnel.js');

async function promiseForms(): Promise<void> {
  const a: easyTunnel.Tunnel = await easyTunnel({ port: 3000 });
  const b: Promise<easyTunnel.Tunnel> = easyTunnel(3000);
  const c: easyTunnel.Tunnel = await easyTunnel(3000, { host: 'https://tunnel.example' });
  const secure: boolean = c.secure;
  a.on('request', (info: easyTunnel.RequestInfo) => info.method + info.path);
  void [b, secure];
}

function callbackForms(): void {
  const opts: easyTunnel.BootstrapOpts = { port: 3000, max_conn: 3 };
  const t1: easyTunnel.Tunnel = easyTunnel(opts, (err, tunnel) => {
    if (err) throw err;
    tunnel?.close();
  });
  const t2: easyTunnel.Tunnel = easyTunnel(3000, undefined, err => err);
  void [t1, t2];
}

// @ts-expect-error port is required
easyTunnel({ host: 'https://tunnel.example' });
// @ts-expect-error unknown option
easyTunnel({ port: 3000, unknown_option: true });

void [promiseForms, callbackForms];
