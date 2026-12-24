import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { AppDef, Caps } from './caps.ts';

/**
 * Connecting a person's accounts to their apps, with the app link protocol (README.md):
 * LifeOS asks the app for a link, the person opens it signed in as whoever they want and taps Allow, LifeOS
 * collects a token only it can. Several accounts per app can be kept (one in use); the one in use is written to
 * the key file the app's MCP reads, per person.
 */
export interface Account {
  id: string;
  name: string;
  email?: string;
  token: string;
  linked: string;
}
interface Conn {
  active?: string;
  accounts: Account[];
}
export interface AppStatus {
  id: string;
  name: string;
  about: string;
  web?: string;
  multi: boolean;
  /** Needs no sign-in. */
  builtin: boolean;
  active?: string;
  accounts: Omit<Account, 'token'>[];
}

type Res = { status: number; data: Record<string, unknown> | null };

async function call(url: string, init: { token?: string; body?: unknown } = {}): Promise<Res> {
  const res = await fetch(url, {
    method: init.body === undefined ? 'GET' : 'POST',
    headers: {
      accept: 'application/json',
      ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    signal: AbortSignal.timeout(20_000),
  });
  const text = await res.text();
  let data: Record<string, unknown> | null = null;
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : null;
  } catch {
    data = { message: text.slice(0, 200) };
  }
  return { status: res.status, data };
}
const why = (r: Res) => {
  const d = r.data ?? {};
  const e = d.error as unknown;
  return String(
    d.message ||
      (typeof e === 'object' && e ? (e as { message?: string }).message : e) ||
      `HTTP ${r.status}`,
  );
};

export class Connections {
  private pending = new Map<string, { app: string; personId: string; secret: string }>();

  constructor(
    private caps: Caps,
    private dataDir: string,
  ) {}

  private file(personId: string) {
    return join(this.dataDir, personId, 'connections.json');
  }
  private load(personId: string): Record<string, Conn> {
    const f = this.file(personId);
    return existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as Record<string, Conn>) : {};
  }
  private save(personId: string, all: Record<string, Conn>) {
    const f = this.file(personId);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, `${JSON.stringify(all, null, 2)}\n`, { mode: 0o600 });
  }
  /** The key file follows the account in use; no account, no file (the app drops out of the agent's list). */
  private async sync(personId: string, app: string, c: Conn | undefined) {
    const key = this.caps.keyFile(personId, app);
    const acct = c?.accounts.find((a) => a.id === c.active);
    if (acct) {
      mkdirSync(dirname(key), { recursive: true });
      writeFileSync(key, `${acct.token}\n`, { mode: 0o600 });
      chmodSync(key, 0o600);
    } else rmSync(key, { force: true });
    await this.caps.restart(personId, app);
  }
  private def(app: string): AppDef & { link: NonNullable<AppDef['link']>; api: string } {
    const d = this.caps.defs[app];
    if (!d?.link || !d.api) throw new Error(`${app} has no sign-in.`);
    return d as AppDef & { link: NonNullable<AppDef['link']>; api: string };
  }

  list(personId: string): AppStatus[] {
    const all = this.load(personId);
    return Object.entries(this.caps.defs).map(([id, d]) => ({
      id,
      name: d.name ?? id,
      about: d.about,
      ...(d.web ? { web: d.web } : {}),
      multi: !!d.multi,
      builtin: !d.link,
      ...(all[id]?.active ? { active: all[id]?.active } : {}),
      accounts: (all[id]?.accounts ?? []).map(({ token: _t, ...a }) => a),
    }));
  }

  /** Ask the app for a link the person opens in it. */
  async start(personId: string, app: string): Promise<{ url: string; code: string }> {
    const d = this.def(app);
    const r = await call(d.api + d.link.start, { body: { name: 'LifeOS' } });
    if (r.status !== 200 || !r.data?.code || !r.data?.secret)
      throw new Error(`${d.name ?? app} didn't give a link: ${why(r)}`);
    const code = String(r.data.code);
    this.pending.set(code, { app, personId, secret: String(r.data.secret) });
    setTimeout(() => this.pending.delete(code), 11 * 60_000).unref();
    const path = String(r.data.path || `/link?code=${code}`);
    return { url: (d.web ?? '').replace(/\/$/, '') + path, code };
  }

  /** Check a link; once allowed the account is saved and put in use. */
  async check(
    personId: string,
    app: string,
    code: string,
  ): Promise<{ status: string; account?: Omit<Account, 'token'> }> {
    const p = this.pending.get(code);
    if (!p || p.app !== app || p.personId !== personId) return { status: 'expired' };
    const d = this.def(app);
    const r = await call(d.api + d.link.collect, { body: { code, secret: p.secret } });
    if (r.status === 404) {
      this.pending.delete(code);
      return { status: 'expired' };
    }
    if (r.status !== 200) throw new Error(`${d.name ?? app}: ${why(r)}`);
    const status = String(r.data?.status || 'pending');
    if (status !== 'allowed') {
      if (status !== 'pending') this.pending.delete(code);
      return { status };
    }
    this.pending.delete(code);
    const u = (r.data?.user ?? {}) as Record<string, unknown>;
    const acct: Account = {
      id: String(u.id || 'account'),
      name: String(u.name || u.id || d.name || app),
      ...(u.email ? { email: String(u.email) } : {}),
      token: String(r.data?.token),
      linked: new Date().toISOString(),
    };
    const all = this.load(personId);
    const c: Conn = all[app] ?? { accounts: [] };
    const before = [...c.accounts];
    c.accounts = [...before.filter((x) => x.id !== acct.id && d.multi), acct];
    // A replaced token (the same account again, or the one account of a single-account app) is logged out.
    for (const x of before)
      if (x.token !== acct.token && (x.id === acct.id || !d.multi)) void this.revoke(d, x.token);
    c.active = acct.id;
    all[app] = c;
    this.save(personId, all);
    await this.sync(personId, app, c);
    const { token: _t, ...shown } = acct;
    return { status: 'allowed', account: shown };
  }

  async use(personId: string, app: string, id: string): Promise<boolean> {
    const all = this.load(personId);
    const c = all[app];
    if (!c?.accounts.some((x) => x.id === id)) return false;
    c.active = id;
    this.save(personId, all);
    await this.sync(personId, app, c);
    return true;
  }

  /** Log an account out: the app cuts its token off and LifeOS forgets it; another account takes over. */
  async logout(personId: string, app: string, id: string): Promise<boolean> {
    const all = this.load(personId);
    const c = all[app];
    const acct = c?.accounts.find((x) => x.id === id);
    if (!c || !acct) return false;
    await this.revoke(this.def(app), acct.token);
    c.accounts = c.accounts.filter((x) => x.id !== id);
    if (c.active === id) {
      const next = c.accounts[c.accounts.length - 1]?.id;
      if (next) c.active = next;
      else delete c.active;
    }
    all[app] = c;
    this.save(personId, all);
    await this.sync(personId, app, c);
    return true;
  }

  private async revoke(
    d: AppDef & { api: string; link: NonNullable<AppDef['link']> },
    token: string,
  ) {
    if (!d.link.logout) return;
    try {
      await call(d.api + d.link.logout, { token, body: {} });
    } catch {
      // The app is down: the token is forgotten here anyway.
    }
  }

  /** A card button that acts in the app (`{act: "<app>:<ref>"}`), as the person, on their tap. */
  async act(personId: string, ref: string): Promise<unknown> {
    const { app, rest, d, token } = this.cardTarget(personId, ref);
    if (!d.cards?.act) throw new Error(`${app} has no card actions.`);
    const r = await call(d.api + d.cards.act, { token, body: { ref: rest } });
    if (r.status !== 200) throw new Error(why(r));
    return r.data;
  }

  /** A live card's latest version (`{live: "<app>:<ref>"}`). */
  async live(personId: string, ref: string): Promise<unknown> {
    const { app, rest, d, token } = this.cardTarget(personId, ref);
    if (!d.cards?.live) throw new Error(`${app} has no live cards.`);
    const r = await call(`${d.api + d.cards.live}?ref=${encodeURIComponent(rest)}`, { token });
    if (r.status !== 200) throw new Error(why(r));
    return r.data;
  }

  private cardTarget(personId: string, ref: string) {
    const m = /^([a-z][a-z0-9-]{1,30}):(.{1,300})$/.exec(ref);
    if (!m) throw new Error('Not a card ref.');
    const app = m[1] as string;
    const d = this.def(app);
    const key = this.caps.keyFile(personId, app);
    if (!existsSync(key)) throw new Error(`${d.name ?? app} isn't connected.`);
    return { app, rest: m[2] as string, d, token: readFileSync(key, 'utf8').trim() };
  }
}
