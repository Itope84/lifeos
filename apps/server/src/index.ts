import { readFileSync, statSync } from 'node:fs';
import type { Server } from 'node:https';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { createApp } from './app.ts';
import { config, loadClaudeToken, loadDotEnv, REPO_ROOT } from './config.ts';
import { Db } from './db.ts';
import { MemoryStore } from './secrets.ts';

loadDotEnv();
loadClaudeToken();
const cfg = config();
const db = new Db(cfg.dataDir);
if (db.people().length === 0) {
  const owner = db.addPerson(process.env.LIFEOS_OWNER ?? 'Owner', { admin: true, shell: true });
  console.log(`Made the owner, ${owner.name}. Sign in with: pnpm cli invite ${owner.id}`);
}
// The agents' shells find the `life` command (the apps) and LifeOS's loopback door.
process.env.PATH = `${join(REPO_ROOT, 'apps', 'server', 'bin')}:${process.env.PATH}`;
process.env.LIFE_URL = `http://127.0.0.1:${cfg.internalPort}`;
// scripts/test-server.sh: nothing real in it, so its secrets stay in memory (never this Mac's Keychain) and private
// notebooks open on the Mac. Only for data under /tmp, so the real server can't be started this way.
const throwaway = process.env.LIFEOS_TEST === '1' && /^(\/private)?\/tmp\//.test(cfg.dataDir);
const { app, internal, stop } = createApp(
  cfg,
  db,
  throwaway ? { secretStore: new MemoryStore(), trustThisMac: true } : {},
);
const internalServer = serve({
  fetch: internal.fetch,
  port: cfg.internalPort,
  hostname: '127.0.0.1',
});

const server = cfg.tls
  ? serve({
      fetch: app.fetch,
      port: cfg.port,
      hostname: cfg.host,
      createServer: (await import('node:https')).createServer,
      serverOptions: { cert: readFileSync(cfg.tls.cert), key: readFileSync(cfg.tls.key) },
    })
  : serve({ fetch: app.fetch, port: cfg.port, hostname: cfg.host });

// The Tailscale certificate is renewed on a timer (by whatever renews it); pick up the new one without a restart.
if (cfg.tls) {
  const tls = cfg.tls;
  let seen = statSync(tls.cert).mtimeMs;
  setInterval(() => {
    try {
      const m = statSync(tls.cert).mtimeMs;
      if (m === seen) return;
      seen = m;
      (server as Server).setSecureContext({
        cert: readFileSync(tls.cert),
        key: readFileSync(tls.key),
      });
      console.log('HTTPS certificate reloaded');
    } catch (e) {
      console.error(`HTTPS certificate reload failed: ${(e as Error).message}`);
    }
  }, 60 * 60_000).unref();
}

console.log(
  `LifeOS on ${cfg.tls ? 'https' : 'http'}://${cfg.host}:${cfg.port} (data in ${cfg.dataDir})`,
);

for (const sig of ['SIGINT', 'SIGTERM'] as const)
  process.on(sig, () => {
    stop();
    server.close();
    internalServer.close();
    process.exit(0);
  });
