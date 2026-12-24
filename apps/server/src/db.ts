import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Person, Settings } from '@lifeos/shared';
import { resolveModel, upgradeModel } from './catalog.ts';

export const hash = (s: string) => createHash('sha256').update(s).digest('hex');
export const newId = (bytes = 9) => randomBytes(bytes).toString('base64url');

export const DEFAULT_SETTINGS: Settings = {
  defaultEngine: 'claude',
  auto: true,
  defaults: { claude: 'sonnet', codex: 'gpt-6.2-sol', opencode: 'opencode-go/glm-5.3' },
  homeModel: {
    claude: 'sonnet',
    codex: 'gpt-6.2-sol',
    opencode: 'opencode-go/deepseek-v4.1-flash',
  },
  helperModel: {
    claude: 'haiku',
    codex: 'gpt-6-luna',
    opencode: 'opencode-go/deepseek-v4.1-flash',
  },
  briefing: { news: [] },
  backstop: true,
  dictationTidy: true,
  voice: 'emma',
  compactAt: 80,
  browsers: { mac: true, phone: true },
};

/**
 * A settings model set with its Claude model on the newest version of its family: the defaults
 * follow new releases; a family name ("sonnet") is resolved too.
 */
function latestClaude<T extends { claude?: string }>(models: T): T {
  return models.claude ? { ...models, claude: upgradeModel(resolveModel(models.claude)) } : models;
}

/** People, sign-in tokens, invites and settings. Chats live as files in each person's folder. */
export class Db {
  readonly db: DatabaseSync;

  constructor(dataDir: string) {
    mkdirSync(dataDir, { recursive: true });
    this.db = new DatabaseSync(join(dataDir, 'lifeos.db'));
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS people (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, shell INTEGER NOT NULL DEFAULT 0,
        admin INTEGER NOT NULL DEFAULT 0, settings TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS tokens (
        hash TEXT PRIMARY KEY, person_id TEXT NOT NULL, label TEXT NOT NULL, created_at TEXT NOT NULL,
        last_used TEXT);
      CREATE TABLE IF NOT EXISTS invites (
        code_hash TEXT PRIMARY KEY, person_id TEXT NOT NULL, expires_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS push_subs (
        endpoint TEXT PRIMARY KEY, person_id TEXT NOT NULL, json TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS enrolments (
        code_hash TEXT PRIMARY KEY, person_id TEXT NOT NULL, expires_at TEXT NOT NULL);
    `);
    // A device's client certificate (Cloudflare's id), revoked when the device is signed out.
    const cols = this.db.prepare('PRAGMA table_info(tokens)').all() as unknown as {
      name: string;
    }[];
    if (!cols.some((c) => c.name === 'cert_id'))
      this.db.exec('ALTER TABLE tokens ADD COLUMN cert_id TEXT');
  }

  get<T>(key: string): T | undefined {
    const row = this.db.prepare('SELECT value FROM kv WHERE key = ?').get(key) as
      | { value: string }
      | undefined;
    return row ? (JSON.parse(row.value) as T) : undefined;
  }

  set(key: string, value: unknown) {
    this.db
      .prepare(
        'INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      )
      .run(key, JSON.stringify(value));
  }

  addPushSub(personId: string, sub: { endpoint: string }) {
    this.db
      .prepare(
        'INSERT INTO push_subs (endpoint, person_id, json, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET person_id = excluded.person_id, json = excluded.json',
      )
      .run(sub.endpoint, personId, JSON.stringify(sub), new Date().toISOString());
  }

  pushSubs(personId: string): { endpoint: string; json: string }[] {
    return this.db
      .prepare('SELECT endpoint, json FROM push_subs WHERE person_id = ?')
      .all(personId) as unknown as { endpoint: string; json: string }[];
  }

  dropPushSub(endpoint: string) {
    this.db.prepare('DELETE FROM push_subs WHERE endpoint = ?').run(endpoint);
  }

  people(): Person[] {
    return (
      this.db.prepare('SELECT * FROM people ORDER BY created_at').all() as unknown as Row[]
    ).map(toPerson);
  }

  person(id: string): Person | undefined {
    const row = this.db.prepare('SELECT * FROM people WHERE id = ?').get(id) as unknown as
      | Row
      | undefined;
    return row ? toPerson(row) : undefined;
  }

  addPerson(name: string, opts: { admin?: boolean; shell?: boolean } = {}): Person {
    const id =
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || newId(4);
    this.db
      .prepare('INSERT INTO people (id, name, shell, admin, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, name, opts.shell ? 1 : 0, opts.admin ? 1 : 0, new Date().toISOString());
    return this.person(id) as Person;
  }

  setAdmin(id: string, admin: boolean) {
    this.db.prepare('UPDATE people SET admin = ? WHERE id = ?').run(admin ? 1 : 0, id);
  }

  rename(id: string, name: string) {
    this.db.prepare('UPDATE people SET name = ? WHERE id = ?').run(name, id);
  }

  /** The devices signed in as this person (an id from the token's hash; the token itself is never kept). */
  devices(personId: string): {
    id: string;
    label: string;
    createdAt: string;
    lastUsed: string | null;
    certificate: boolean;
  }[] {
    return (
      this.db
        .prepare(
          'SELECT hash, label, created_at, last_used, cert_id FROM tokens WHERE person_id = ? ORDER BY last_used DESC',
        )
        .all(personId) as unknown as {
        hash: string;
        label: string;
        created_at: string;
        last_used: string | null;
        cert_id: string | null;
      }[]
    ).map((r) => ({
      id: r.hash.slice(0, 12),
      label: r.label,
      createdAt: r.created_at,
      lastUsed: r.last_used,
      certificate: !!r.cert_id,
    }));
  }

  /** Sign a device out (by its id from devices()), or every device when id is '*'. Returns the certificates to revoke. */
  dropDevice(personId: string, id: string): string[] {
    const where =
      id === '*'
        ? 'person_id = ?'
        : /^[0-9a-f]{12}$/.test(id)
          ? 'person_id = ? AND hash LIKE ?'
          : null;
    if (!where) return [];
    const args = id === '*' ? [personId] : [personId, `${id}%`];
    const certs = (
      this.db.prepare(`SELECT cert_id FROM tokens WHERE ${where}`).all(...args) as unknown as {
        cert_id: string | null;
      }[]
    )
      .map((r) => r.cert_id)
      .filter((c): c is string => !!c);
    this.db.prepare(`DELETE FROM tokens WHERE ${where}`).run(...args);
    return certs;
  }

  /** A long one-use code for the enrolment QR (it's the one thing reachable from outside, so not 6 digits). */
  enrolCode(personId: string): { code: string; expiresAt: string } {
    const code = newId(24);
    const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();
    this.db
      .prepare('INSERT INTO enrolments (code_hash, person_id, expires_at) VALUES (?, ?, ?)')
      .run(hash(code), personId, expiresAt);
    return { code, expiresAt };
  }

  /** The person an unexpired enrolment code is for (doesn't use it up: see takeEnrolment). */
  enrolmentFor(code: string): string | undefined {
    const row = this.db
      .prepare('SELECT person_id, expires_at FROM enrolments WHERE code_hash = ?')
      .get(hash(code)) as { person_id: string; expires_at: string } | undefined;
    return row && row.expires_at >= new Date().toISOString() ? row.person_id : undefined;
  }

  /** Uses up the code and signs the device in with its certificate. */
  takeEnrolment(
    code: string,
    label: string,
    certId: string,
  ): { token: string; person: Person } | null {
    const personId = this.enrolmentFor(code);
    this.db.prepare('DELETE FROM enrolments WHERE code_hash = ?').run(hash(code));
    if (!personId) return null;
    const token = newId(24);
    this.db
      .prepare(
        'INSERT INTO tokens (hash, person_id, label, created_at, cert_id) VALUES (?, ?, ?, ?, ?)',
      )
      .run(hash(token), personId, label.slice(0, 80), new Date().toISOString(), certId);
    return { token, person: this.person(personId) as Person };
  }

  /** Records a certificate for an already signed-in device; returns the one it replaces, if any. */
  setDeviceCert(token: string, certId: string): string | null {
    const old = this.db.prepare('SELECT cert_id FROM tokens WHERE hash = ?').get(hash(token)) as
      | { cert_id: string | null }
      | undefined;
    this.db.prepare('UPDATE tokens SET cert_id = ? WHERE hash = ?').run(certId, hash(token));
    return old?.cert_id ?? null;
  }

  setShell(id: string, shell: boolean) {
    this.db.prepare('UPDATE people SET shell = ? WHERE id = ?').run(shell ? 1 : 0, id);
  }

  settings(id: string): Settings {
    const row = this.db.prepare('SELECT settings, admin FROM people WHERE id = ?').get(id) as
      | { settings: string; admin: number }
      | undefined;
    const saved = JSON.parse(row?.settings ?? '{}') as Partial<Settings>;
    return {
      defaultEngine: saved.defaultEngine ?? DEFAULT_SETTINGS.defaultEngine,
      auto: saved.auto ?? DEFAULT_SETTINGS.auto,
      defaults: latestClaude({ ...DEFAULT_SETTINGS.defaults, ...saved.defaults }),
      homeModel: latestClaude({ ...DEFAULT_SETTINGS.homeModel, ...saved.homeModel }),
      helperModel: latestClaude({ ...DEFAULT_SETTINGS.helperModel, ...saved.helperModel }),
      briefing: { news: [], ...saved.briefing },
      backstop: saved.backstop ?? true,
      dictationTidy: saved.dictationTidy ?? true,
      voice: saved.voice ?? DEFAULT_SETTINGS.voice,
      compactAt: saved.compactAt ?? 80,
      // The Mac's Chrome holds the owner's sign-ins, so others start without it.
      browsers: { mac: !!row?.admin, phone: true, ...saved.browsers },
    };
  }

  saveSettings(id: string, patch: Partial<Settings>) {
    const next = { ...this.settings(id), ...patch };
    this.db.prepare('UPDATE people SET settings = ? WHERE id = ?').run(JSON.stringify(next), id);
    return next;
  }

  /** A one-use code, valid for 30 minutes, that signs a device in as this person. */
  invite(personId: string): string {
    const code = String(100000 + (randomBytes(4).readUInt32BE() % 900000));
    const expires = new Date(Date.now() + 30 * 60_000).toISOString();
    this.db
      .prepare('INSERT OR REPLACE INTO invites (code_hash, person_id, expires_at) VALUES (?, ?, ?)')
      .run(hash(code), personId, expires);
    return code;
  }

  redeem(code: string, label: string): { token: string; person: Person } | null {
    const row = this.db
      .prepare('SELECT person_id, expires_at FROM invites WHERE code_hash = ?')
      .get(hash(code.trim())) as { person_id: string; expires_at: string } | undefined;
    if (!row || row.expires_at < new Date().toISOString()) return null;
    this.db.prepare('DELETE FROM invites WHERE code_hash = ?').run(hash(code.trim()));
    const token = newId(24);
    this.db
      .prepare('INSERT INTO tokens (hash, person_id, label, created_at) VALUES (?, ?, ?, ?)')
      .run(hash(token), row.person_id, label.slice(0, 80), new Date().toISOString());
    return { token, person: this.person(row.person_id) as Person };
  }

  /** A token straight away (CLI only), e.g. for an agent or a test client. */
  mintToken(personId: string, label: string): string {
    const token = newId(24);
    this.db
      .prepare('INSERT INTO tokens (hash, person_id, label, created_at) VALUES (?, ?, ?, ?)')
      .run(hash(token), personId, label, new Date().toISOString());
    return token;
  }

  personForToken(token: string): Person | undefined {
    const row = this.db.prepare('SELECT person_id FROM tokens WHERE hash = ?').get(hash(token)) as
      | { person_id: string }
      | undefined;
    if (!row) return undefined;
    this.db
      .prepare('UPDATE tokens SET last_used = ? WHERE hash = ?')
      .run(new Date().toISOString(), hash(token));
    return this.person(row.person_id);
  }
}

interface Row {
  id: string;
  name: string;
  shell: number;
  admin: number;
}

const toPerson = (r: Row): Person => ({
  id: r.id,
  name: r.name,
  shell: r.shell === 1,
  admin: r.admin === 1,
});
