/**
 * Secrets agents type into web pages without ever seeing them (cards, sign-ins).
 *
 * An agent asks with `life lifeos secret_request` naming the kind, the site and what it's for. The person answers
 * on the phone with a form (an approval card): a saved one or new values. Giving it is the approval. The agent gets
 * a reference (`ref`), never the values; `secret_fill` has the server type one field into the focused box of the
 * agents' Chrome, only on that site. While a filled page could show the values, the browser tools that could read
 * them back (screenshots, scripts, network bodies, saving to files) are off, and every other answer from the browser
 * has the values taken out.
 *
 * Saved values live in the macOS Keychain (service lifeos-secret), never in a file; the list of what's saved
 * (labels, no values) is in <data>/<person>/saved-secrets.json (secrets.json is the calendar link's, accounts.ts). One-off values are only held in memory, for one use.
 */
import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  type Approval,
  askFields,
  type Chat,
  type Person,
  SECRET_KINDS,
  type SecretAnswer,
  type SecretAsk,
  type SecretField,
  type SecretKind,
  type SecretSummary,
} from '@lifeos/shared';
import type { Bus } from './bus.ts';
import { newId } from './db.ts';

/** How long a given secret may be used for: one checkout or one sign-in. */
export const GRANT_MS = 30 * 60_000;
/** After a fill, how long the browser tools that could read it back stay off. */
export const TAINT_MS = 30 * 60_000;

/** Where saved values are kept. The Keychain on the Mac; memory in tests. */
export interface SecretStore {
  get(account: string): Promise<Record<string, string> | null>;
  set(account: string, values: Record<string, string>): Promise<void>;
  delete(account: string): Promise<void>;
}

export const KEYCHAIN_SERVICE = 'lifeos-secret';

const security = (args: string[]) =>
  new Promise<string>((resolve, reject) =>
    execFile('/usr/bin/security', args, (e, out) => (e ? reject(e) : resolve(out))),
  );

/** The login Keychain. Values go in on stdin (never a command line), as base64 JSON so `security` prints them back whole. */
export class KeychainStore implements SecretStore {
  async get(account: string) {
    try {
      const out = await security([
        'find-generic-password',
        '-s',
        KEYCHAIN_SERVICE,
        '-a',
        account,
        '-w',
      ]);
      return JSON.parse(Buffer.from(out.trim(), 'base64').toString('utf8')) as Record<
        string,
        string
      >;
    } catch {
      return null;
    }
  }

  set(account: string, values: Record<string, string>) {
    const blob = Buffer.from(JSON.stringify(values)).toString('base64');
    return new Promise<void>((resolve, reject) => {
      const p = spawn('/usr/bin/security', ['-i'], { stdio: ['pipe', 'ignore', 'pipe'] });
      let err = '';
      p.stderr.on('data', (d) => {
        err += d;
      });
      p.on('close', (code) =>
        code === 0 && !err.trim()
          ? resolve()
          : reject(new Error(err.trim() || `security stopped with ${code}`)),
      );
      p.stdin.end(
        `add-generic-password -U -s ${KEYCHAIN_SERVICE} -a "${account}" -l "LifeOS secret" -w "${blob}"\n`,
      );
    });
  }

  async delete(account: string) {
    await security(['delete-generic-password', '-s', KEYCHAIN_SERVICE, '-a', account]).catch(
      () => undefined,
    );
  }
}

export class MemoryStore implements SecretStore {
  readonly items = new Map<string, Record<string, string>>();
  async get(account: string) {
    return this.items.get(account) ?? null;
  }
  async set(account: string, values: Record<string, string>) {
    this.items.set(account, values);
  }
  async delete(account: string) {
    this.items.delete(account);
  }
}

/** "https://www.Tesco.com/checkout" → "tesco.com"; null when it isn't a host. */
export function siteOf(input: string): string | null {
  const s = input.trim().toLowerCase();
  if (!s) return null;
  let host: string;
  try {
    host = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(s) ? s : `https://${s}`).hostname;
  } catch {
    return null;
  }
  host = host.replace(/^www\./, '').replace(/\.$/, '');
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) ? host : null;
}

/** Whether a page's address is on the site (or a subdomain of it). */
export function onSite(url: string, site: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return false;
  }
  if (!/^https:$/.test(new URL(url).protocol)) return false;
  return host === site || host.endsWith(`.${site}`);
}

/** Card numbers by their first digits; only the brand and last four are ever shown. */
function brand(number: string): string {
  const n = number.replace(/\D/g, '');
  if (/^4/.test(n)) return 'Visa';
  if (/^(5[1-5]|2[2-7])/.test(n)) return 'Mastercard';
  if (/^3[47]/.test(n)) return 'Amex';
  return 'Card';
}

export function labelFor(kind: SecretKind, v: Record<string, string>, site?: string): string {
  if (kind === 'payment_card') {
    const n = (v.number ?? '').replace(/\D/g, '');
    return `${brand(n)} ending ${n.slice(-4)}`;
  }
  if (kind === 'personal_info')
    return [v.first_name, v.last_name].filter(Boolean).join(' ') || 'Personal details';
  return `${v.username ?? ''}${site ? ` on ${site}` : ''}`;
}

/** "3/8/1990", "03-08-1990" or "1990-08-03" → "03/08/1990"; null when it isn't a real date of birth. */
export function cleanDate(s: string, now = new Date()): string | null {
  const t = s.trim();
  let d: number;
  let m: number;
  let y: number;
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  const uk = /^(\d{1,2})[/.\-\s](\d{1,2})[/.\-\s](\d{4})$/.exec(t);
  if (iso) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (uk) [d, m, y] = [Number(uk[1]), Number(uk[2]), Number(uk[3])];
  else return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  if (y < 1900 || date.getTime() > now.getTime()) return null;
  return `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`;
}

/** Checks and tidies a form's values; a string is what's wrong. */
export function cleanValues(
  kind: SecretKind,
  raw: Record<string, unknown>,
  fields: SecretField[] = SECRET_KINDS[kind].fields,
): Record<string, string> | string {
  const out: Record<string, string> = {};
  for (const f of fields) {
    const v = typeof raw[f.key] === 'string' ? (raw[f.key] as string).trim() : '';
    if (!v && !f.optional) return `${f.label} is missing.`;
    if (v.length > 200) return `${f.label} is too long.`;
    if (v) out[f.key] = v;
  }
  // Only what was typed is checked (a saved one's values were checked when saved).
  const has = (k: string) => fields.some((f) => f.key === k);
  if (kind === 'payment_card' && has('number')) {
    const n = (out.number ?? '').replace(/[\s-]/g, '');
    if (!/^\d{12,19}$/.test(n)) return 'That card number doesn’t look right.';
    out.number = n;
    const m = /^(\d{1,2})\s*\/\s*(\d{2}|\d{4})$/.exec(out.expiry ?? '');
    if (!m || Number(m[1]) < 1 || Number(m[1]) > 12) return 'Expiry should look like 08/29.';
    out.expiry = `${(m[1] ?? '').padStart(2, '0')}/${(m[2] ?? '').slice(-2)}`;
    if (!/^\d{3,4}$/.test(out.cvc ?? '')) return 'The security code should be 3 or 4 digits.';
  }
  if (kind === 'personal_info') {
    if (out.date_of_birth) {
      const d = cleanDate(out.date_of_birth);
      if (!d) return 'Date of birth should look like 03/08/1990.';
      out.date_of_birth = d;
    }
    if (out.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email))
      return 'That email doesn’t look right.';
    if (out.phone && !/^\+?[\d\s()-]{7,20}$/.test(out.phone))
      return 'That phone number doesn’t look right.';
    if (out.vehicle_registration) {
      const reg = out.vehicle_registration.toUpperCase().replace(/\s+/g, ' ');
      if (!/^[A-Z0-9 ]{2,10}$/.test(reg)) return 'That registration doesn’t look right.';
      out.vehicle_registration = reg;
    }
  }
  return out;
}

/** The fields an agent can ask to have typed, with ones made from others (expiry month and year apart). */
export function fieldValue(
  kind: SecretKind,
  v: Record<string, string>,
  field: string,
): string | undefined {
  if (kind === 'personal_info') {
    const [dd, mm, yyyy] = (v.date_of_birth ?? '').split('/');
    const dob = dd && mm && yyyy;
    if (field === 'address')
      return [v.address_line1, v.address_line2].filter(Boolean).join(', ') || undefined;
    if (field === 'full_name')
      return [v.first_name, v.last_name].filter(Boolean).join(' ') || undefined;
    if (field === 'dob_day') return dd;
    if (field === 'dob_month') return mm;
    if (field === 'dob_year') return yyyy;
    if (field === 'dob_iso') return dob ? `${yyyy}-${mm}-${dd}` : undefined;
    if (field === 'dob_us') return dob ? `${mm}/${dd}/${yyyy}` : undefined;
  }
  if (kind === 'payment_card') {
    const [mm, yy] = (v.expiry ?? '').split('/');
    if (field === 'expiry_month') return mm;
    if (field === 'expiry_year') return yy;
    if (field === 'expiry_year4') return yy ? `20${yy}` : undefined;
    if (field === 'expiry_mmyyyy') return mm && yy ? `${mm}/20${yy}` : undefined;
  }
  return v[field];
}

export const FILL_FIELDS: Record<SecretKind, string[]> = {
  payment_card: [
    'name',
    'number',
    'expiry',
    'expiry_month',
    'expiry_year',
    'expiry_year4',
    'expiry_mmyyyy',
    'cvc',
    'postcode',
  ],
  login: ['username', 'password'],
  personal_info: [
    ...SECRET_KINDS.personal_info.fields.map((f) => f.key),
    'address',
    'full_name',
    'dob_day',
    'dob_month',
    'dob_year',
    'dob_iso',
    'dob_us',
  ],
};

interface Grant {
  ref: string;
  personId: string;
  chatId: string;
  kind: SecretKind;
  site: string;
  label: string;
  values: Record<string, string>;
  /** The saved one it came from, if any. */
  savedId?: string;
  /** Personal details: only the ones the person was asked to share may be typed. */
  allowed?: string[];
  expires: number;
}

interface Pending {
  approval: Approval;
  personId: string;
  done: (g: Grant | null) => void;
}

/** What an agent gets back from a request. */
export type Granted = { ref: string; kind: SecretKind; site: string; label: string };

export class Vault {
  private pending = new Map<string, Pending>();
  private grants = new Map<string, Grant>();
  /** Per person: when the browser tools that could read a filled value stay off until. */
  private taint = new Map<string, number>();
  /** Per person: values typed into pages lately, taken out of whatever the browser tools return. */
  private filled = new Map<string, { value: string; until: number }[]>();

  constructor(
    private dataDir: string,
    private bus: Bus,
    private store: SecretStore,
    private now: () => number = Date.now,
  ) {}

  // ---------- Saved ones ----------

  private listFile(personId: string) {
    return join(this.dataDir, personId, 'saved-secrets.json');
  }

  list(personId: string): SecretSummary[] {
    const f = this.listFile(personId);
    if (!existsSync(f)) return [];
    try {
      const list = JSON.parse(readFileSync(f, 'utf8')) as unknown;
      return Array.isArray(list) ? (list as SecretSummary[]) : [];
    } catch {
      return [];
    }
  }

  private writeList(personId: string, list: SecretSummary[]) {
    mkdirSync(join(this.dataDir, personId), { recursive: true });
    writeFileSync(this.listFile(personId), `${JSON.stringify(list, null, 1)}\n`, { mode: 0o600 });
  }

  private account = (personId: string, id: string) => `${personId}:${id}`;

  async remove(personId: string, id: string): Promise<boolean> {
    const list = this.list(personId);
    if (!list.some((s) => s.id === id)) return false;
    await this.store.delete(this.account(personId, id));
    this.writeList(
      personId,
      list.filter((s) => s.id !== id),
    );
    return true;
  }

  /** A saved one's values, for the person to see on their own device (never for agents). */
  async reveal(personId: string, id: string): Promise<Record<string, string> | null> {
    if (!this.list(personId).some((s) => s.id === id)) return null;
    return this.store.get(this.account(personId, id));
  }

  /**
   * Replaces a saved one's values (the whole set, as the edit form shows it). Personal details may leave fields
   * empty; a card or sign-in needs them all. A string is what's wrong.
   */
  async edit(
    personId: string,
    id: string,
    raw: Record<string, unknown>,
    site?: string,
  ): Promise<string | null> {
    const list = this.list(personId);
    const s = list.find((x) => x.id === id);
    if (!s) return 'No such saved secret.';
    const fields =
      s.kind === 'personal_info'
        ? SECRET_KINDS.personal_info.fields.filter(
            (f) => typeof raw[f.key] === 'string' && (raw[f.key] as string).trim(),
          )
        : SECRET_KINDS[s.kind].fields;
    if (!fields.length) return 'Nothing to save: forget it instead.';
    const values = cleanValues(s.kind, raw, fields);
    if (typeof values === 'string') return values;
    let newSite = s.site;
    if (s.kind === 'login' && site !== undefined) {
      const clean = siteOf(site);
      if (!clean) return 'That site doesn’t look right (e.g. zacks.com).';
      newSite = clean;
    }
    try {
      await this.store.set(this.account(personId, id), values);
    } catch (e) {
      return `Couldn’t save it to the Keychain (${(e as Error).message}).`;
    }
    this.writeList(
      personId,
      list.map((x) =>
        x.id === id
          ? {
              ...x,
              label: labelFor(s.kind, values, s.kind === 'login' ? newSite : undefined),
              ...(newSite ? { site: newSite } : {}),
              ...(s.kind === 'personal_info' ? { fields: Object.keys(values) } : {}),
            }
          : x,
      ),
    );
    return null;
  }

  // ---------- Asking ----------

  /** Answers waiting to be collected by the asking chat: ask id → the outcome. */
  private outcomes = new Map<string, { chatId: string; result: Promise<Grant | null> }>();

  /**
   * An agent's ask. Waits up to `waitMs` for the person; then `{ waiting: id }`, and `wait(id)` carries on (an
   * agent's shell command can't wait for ever). A string is what's wrong with the ask.
   */
  async request(
    person: Person,
    chat: Chat,
    args: Record<string, unknown>,
    waitMs = 90_000,
  ): Promise<Granted | { waiting: string } | string> {
    const kind = args.kind as SecretKind;
    if (!(kind in SECRET_KINDS)) return 'kind must be payment_card, login or personal_info.';
    const site = siteOf(String(args.site ?? ''));
    if (!site) return 'site must be the website it will be typed into, e.g. "tesco.com".';
    const reason = String(args.reason ?? '').trim();
    if (!reason) return 'reason must say what it is for, e.g. "Pay for this week’s groceries".';
    const amount = typeof args.amount === 'string' ? args.amount.trim() : '';
    if (kind === 'payment_card' && !amount)
      return 'amount must say what you will pay, with its currency, e.g. "£84.20".';
    let fields: string[] | undefined;
    if (kind === 'personal_info' && args.fields !== undefined) {
      const known = SECRET_KINDS.personal_info.fields.map((f) => f.key);
      if (!Array.isArray(args.fields) || !args.fields.length)
        return `fields must be a list of: ${known.join(', ')}.`;
      const bad = args.fields.filter((f) => !known.includes(String(f)));
      if (bad.length) return `Unknown fields ${bad.join(', ')}; use: ${known.join(', ')}.`;
      fields = known.filter((k) => (args.fields as unknown[]).map(String).includes(k));
    }
    const saved = this.list(person.id).filter(
      (s) => s.kind === kind && (kind !== 'login' || s.site === site),
    );
    const ask: SecretAsk = {
      kind,
      site,
      reason: reason.slice(0, 300),
      ...(amount ? { amount: amount.slice(0, 40) } : {}),
      ...(fields ? { fields } : {}),
      saved,
    };
    const approval: Approval = {
      id: newId(6),
      chatId: chat.id,
      chatTitle: chat.title,
      action:
        kind === 'payment_card'
          ? 'Pay with a card'
          : kind === 'login'
            ? 'Sign in'
            : 'Share personal details',
      tool: 'secret',
      input: `${site}${ask.amount ? ` · ${ask.amount}` : ''}`,
      reason: ask.reason,
      write: true,
      at: new Date(this.now()).toISOString(),
      secret: ask,
    };
    const result = new Promise<Grant | null>((done) => {
      this.pending.set(approval.id, { approval, personId: person.id, done });
      this.bus.emit(person.id, { type: 'approval', approval });
    });
    this.outcomes.set(approval.id, { chatId: chat.id, result });
    return this.wait(person.id, chat.id, approval.id, waitMs);
  }

  /** Carries on waiting for an ask's answer. */
  async wait(
    personId: string,
    chatId: string,
    id: string,
    waitMs = 90_000,
  ): Promise<Granted | { waiting: string } | string> {
    const o = this.outcomes.get(id);
    if (!o || o.chatId !== chatId) return 'No such ask in this chat.';
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<'late'>((r) => {
      timer = setTimeout(() => r('late'), waitMs);
    });
    const g = await Promise.race([o.result, late]);
    clearTimeout(timer);
    if (g === 'late') return { waiting: id };
    this.outcomes.delete(id);
    if (!g || g.personId !== personId) return 'The person said no.';
    return { ref: g.ref, kind: g.kind, site: g.site, label: g.label };
  }

  waiting(personId: string): Approval[] {
    return [...this.pending.values()].filter((p) => p.personId === personId).map((p) => p.approval);
  }

  has(personId: string, id: string): boolean {
    return this.pending.get(id)?.personId === personId;
  }

  private settle(id: string, grant: Grant | null) {
    const p = this.pending.get(id);
    if (!p) return;
    this.pending.delete(id);
    p.done(grant);
    this.bus.emit(p.personId, { type: 'approval.done', id, chatId: p.approval.chatId });
  }

  no(personId: string, id: string): boolean {
    if (!this.has(personId, id)) return false;
    this.settle(id, null);
    return true;
  }

  cancelChat(chatId: string) {
    for (const [id, p] of this.pending) if (p.approval.chatId === chatId) this.settle(id, null);
  }

  /** The person's answer. A string is what's wrong (the ask stays open). */
  async answer(personId: string, id: string, a: SecretAnswer): Promise<string | null> {
    const p = this.pending.get(id);
    if (!p || p.personId !== personId) return 'That request has already been answered.';
    const ask = p.approval.secret as SecretAsk;
    const asked = askFields(ask);
    let savedId: string | undefined;
    let base: Record<string, string> = {};
    if (a.savedId) {
      const s = this.list(personId).find((x) => x.id === a.savedId && x.kind === ask.kind);
      if (!s) return 'That saved one has gone.';
      if (s.kind === 'login' && s.site !== ask.site) return `That sign-in is for ${s.site}.`;
      const v = await this.store.get(this.account(personId, s.id));
      if (!v) return 'Couldn’t read it from the Keychain.';
      base = v;
      savedId = s.id;
    }
    // Typed values: everything for a new one; for a saved one, only what it lacks (personal details).
    const missing = asked.filter((f) => !base[f.key]);
    const typed = cleanValues(ask.kind, a.values ?? {}, a.savedId ? missing : asked);
    if (typeof typed === 'string') return typed;
    const values = { ...base, ...typed };
    if (a.savedId && ask.kind !== 'personal_info' && Object.keys(typed).length)
      return 'Pick a saved one or type a new one, not both.';
    const label = labelFor(ask.kind, values, ask.kind === 'login' ? ask.site : undefined);
    const stamp = new Date(this.now()).toISOString();
    const fieldsOf = (v: Record<string, string>) =>
      ask.kind === 'personal_info' ? { fields: Object.keys(v) } : {};
    if (savedId) {
      const grew = Object.keys(typed).length > 0;
      if (grew && a.save) {
        try {
          await this.store.set(this.account(personId, savedId), values);
        } catch (e) {
          return `Couldn’t save it to the Keychain (${(e as Error).message}).`;
        }
      }
      const id = savedId;
      this.writeList(
        personId,
        this.list(personId).map((x) =>
          x.id === id
            ? { ...x, lastUsed: stamp, ...(grew && a.save ? { label, ...fieldsOf(values) } : {}) }
            : x,
        ),
      );
    } else if (a.save) {
      savedId = newId(8);
      try {
        await this.store.set(this.account(personId, savedId), values);
      } catch (e) {
        return `Couldn’t save it to the Keychain (${(e as Error).message}).`;
      }
      this.writeList(personId, [
        ...this.list(personId),
        {
          id: savedId,
          kind: ask.kind,
          label,
          ...(ask.kind === 'login' ? { site: ask.site } : {}),
          ...fieldsOf(values),
          createdAt: stamp,
          lastUsed: stamp,
        },
      ]);
    }
    const grant: Grant = {
      ref: `sec_${newId(8)}`,
      personId,
      chatId: p.approval.chatId,
      kind: ask.kind,
      site: ask.site,
      label,
      values,
      ...(savedId ? { savedId } : {}),
      ...(ask.kind === 'personal_info' ? { allowed: asked.map((f) => f.key) } : {}),
      expires: this.now() + GRANT_MS,
    };
    this.grants.set(grant.ref, grant);
    this.settle(id, grant);
    return null;
  }

  // ---------- Using ----------

  private sweep() {
    const t = this.now();
    for (const [ref, g] of this.grants) if (g.expires < t) this.grants.delete(ref);
    for (const [pid, list] of this.filled) {
      const keep = list.filter((x) => x.until > t);
      if (keep.length) this.filled.set(pid, keep);
      else this.filled.delete(pid);
    }
  }

  /** The value to type for one field of a grant, checked against the asking chat. */
  use(
    personId: string,
    chatId: string,
    ref: string,
    field: string,
  ): { site: string; kind: SecretKind; value: string } | string {
    this.sweep();
    const g = this.grants.get(ref);
    if (!g || g.personId !== personId || g.chatId !== chatId)
      return 'No such secret in this chat (it may have expired after 30 minutes: ask again).';
    if (!FILL_FIELDS[g.kind].includes(field))
      return `field must be one of: ${FILL_FIELDS[g.kind].join(', ')}.`;
    if (g.allowed) {
      const needs =
        field === 'full_name'
          ? ['first_name', 'last_name']
          : field === 'address'
            ? ['address_line1']
            : field.startsWith('dob_')
              ? ['date_of_birth']
              : [field];
      if (!needs.every((k) => g.allowed?.includes(k)))
        return `The person only shared ${g.allowed.join(', ')}; ask again for ${field}.`;
    }
    const value = fieldValue(g.kind, g.values, field);
    if (!value) return `This ${SECRET_KINDS[g.kind].label.toLowerCase()} has no ${field}.`;
    return { site: g.site, kind: g.kind, value };
  }

  /** After the server typed a value into a page: hide it from the browser tools for a while. */
  typed(personId: string, value: string) {
    const until = this.now() + TAINT_MS;
    this.taint.set(personId, until);
    const list = (this.filled.get(personId) ?? []).filter((x) => x.value !== value);
    list.push({ value, until: this.now() + 24 * 3600_000 });
    this.filled.set(personId, list);
  }

  /** The agent is done with it: a one-off is forgotten now. */
  done(personId: string, chatId: string, ref: string): boolean {
    const g = this.grants.get(ref);
    if (!g || g.personId !== personId || g.chatId !== chatId) return false;
    this.grants.delete(ref);
    return true;
  }

  tainted(personId: string): boolean {
    return (this.taint.get(personId) ?? 0) > this.now();
  }

  /** Takes typed values out of text the browser tools return. */
  scrub(personId: string, text: string): string {
    this.sweep();
    const list = this.filled.get(personId);
    if (!list?.length) return text;
    let out = text;
    for (const { value } of list) {
      const digits = /^\d+$/.test(value);
      // Whatever a page shows in a box: the snapshot's value="…" (short values, like a security code, only here).
      out = out.replace(/value="([^"]*)"/g, (m, v: string) =>
        (digits ? v.replace(/[\s-]/g, '') : v).includes(value) ? 'value="[secret]"' : m,
      );
      if (value.length < 6) continue;
      // Anywhere else; card numbers also with spaces or dashes between the digits.
      const re = digits
        ? new RegExp(value.split('').join('[\\s-]?'), 'g')
        : new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g');
      out = out.replace(re, '[secret]');
      if (!digits) out = out.split(encodeURIComponent(value)).join('[secret]');
    }
    return out;
  }
}

/**
 * The browser tools that stay on while a filled value could be on the page: they only act, or read the page as
 * text (which is scrubbed). Anything else (screenshots, scripts, network bodies, files, traces) waits.
 */
export const SAFE_WHILE_FILLED = new Set([
  'take_snapshot',
  'click',
  'click_at',
  'hover',
  'drag',
  'fill',
  'fill_form',
  'press_key',
  'navigate_page',
  'new_page',
  'list_pages',
  'select_page',
  'close_page',
  'wait_for',
  'handle_dialog',
  'list_network_requests',
  'list_console_messages',
  'resize_page',
]);

/** A browser call while a filled value could be on show: null to go ahead, or why not. */
export function browserBlock(tainted: boolean, tool: string, args: Record<string, unknown>) {
  if (!tainted) return null;
  if (!SAFE_WHILE_FILLED.has(tool) || 'filePath' in args)
    return `Not available for ${TAINT_MS / 60_000} minutes after a secret was typed into a page, so it can't be read back. Use take_snapshot (without filePath) to read the page.`;
  return null;
}

// ---------- Matching an address in a site's list ----------

/** Street words written in full, so "Rd" and "ROAD" compare equal. */
const STREET: Record<string, string> = {
  RD: 'ROAD',
  ST: 'STREET',
  AVE: 'AVENUE',
  AV: 'AVENUE',
  LN: 'LANE',
  CL: 'CLOSE',
  DR: 'DRIVE',
  CT: 'COURT',
  PL: 'PLACE',
  CRES: 'CRESCENT',
  GDNS: 'GARDENS',
  TCE: 'TERRACE',
  GRV: 'GROVE',
  SQ: 'SQUARE',
  PK: 'PARK',
  WY: 'WAY',
  HSE: 'HOUSE',
};
/** Words that say what kind of home, not which: "Flat 1" and "1" are the same home. */
const FILLER = new Set(['FLAT', 'APARTMENT', 'APT', 'UNIT', 'NO', 'NUMBER', 'THE']);

function addressWords(s: string): { numbers: string[]; words: string[] } {
  const tokens = s
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .map((t) => STREET[t] ?? t)
    .filter((t) => !FILLER.has(t));
  return {
    numbers: tokens.filter((t) => /\d/.test(t)),
    words: tokens.filter((t) => !/\d/.test(t)),
  };
}

/**
 * Which of a site's address options is the person's, given their first lines ("Flat 1, 40 Kiln Row"). Sites write
 * addresses their own way ("1, 40 KILN ROW, GRAVESEND, SW1A 1AA"), so it compares the numbers and words of the
 * person's lines: every one must be in the option. Of several, the one with no other numbers wins (so "40 Kiln
 * Row" is the house, not flat 1 in it). Answers the option's index, or how many matched (never their text).
 */
export function matchAddress(
  want: string,
  options: string[],
): { index: number } | { matched: number } {
  const w = addressWords(want);
  if (!w.numbers.length && !w.words.length) return { matched: 0 };
  const hits: { index: number; extra: number }[] = [];
  options.forEach((o, index) => {
    const t = addressWords(o);
    if (!w.numbers.every((n) => t.numbers.includes(n))) return;
    if (!w.words.every((x) => t.words.includes(x))) return;
    hits.push({ index, extra: t.numbers.filter((n) => !w.numbers.includes(n)).length });
  });
  // A postcode in the option ("SW1A 1AA") counts as numbers too, so only the street part's extras matter: compare
  // with the fewest extras.
  // Without a house number there's nothing to prefer by: only a single fit will do.
  if (!w.numbers.length)
    return hits.length === 1 && hits[0] ? { index: hits[0].index } : { matched: hits.length };
  const least = Math.min(...hits.map((h) => h.extra));
  const best = hits.filter((h) => h.extra === least);
  return best.length === 1 && best[0] ? { index: best[0].index } : { matched: hits.length };
}
