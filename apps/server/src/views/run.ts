import { randomBytes } from 'node:crypto';
import type { Person } from '@lifeos/shared';
import type { Caps } from '../caps.ts';
import { appName, type Level, levelFor, type Rule, rows, toolsFor, words } from './policy.ts';
import {
  type Action,
  fill,
  inputs,
  problems,
  type Read,
  type Recipe,
  type Target,
} from './recipe.ts';

/** One read's answer. An error never looks like an empty list: it has no data and says why. */
export interface ReadResult {
  state: 'ok' | 'failed' | 'denied';
  at: string;
  data?: unknown;
  message?: string;
}
export interface ActResult {
  status: 'done' | 'confirm' | 'waiting' | 'practice' | 'refused' | 'failed';
  message: string;
  data?: unknown;
  /** With "confirm": send this back to go ahead. Works once, for two minutes, for exactly these values. */
  token?: string;
  sheet?: { title: string; app: string; rows: [string, string][]; practice?: boolean };
}
/** LifeOS's own data, as data (its tools for agents answer in sentences). */
export type Own = Record<string, (p: Person, args: Record<string, unknown>) => unknown>;

const TOKEN_MS = 120_000;
/** Instant actions a view may run in a minute. */
const BURST = 60;

class Denied extends Error {}

export class ViewRunner {
  private tokens = new Map<
    string,
    {
      personId: string;
      viewId: string;
      app: string;
      op: string;
      args: string;
      label: string;
      expires: number;
    }
  >();
  /** Call ids already handled, so a retry on a bad connection doesn't do it twice. */
  private calls = new Map<string, { at: number; result: Promise<ActResult> }>();
  private recent = new Map<string, number[]>();

  constructor(
    private caps: Pick<Caps, 'call' | 'defs' | 'appsFor' | 'list'>,
    private own: Own,
  ) {}

  private name(app: string) {
    return appName(this.caps.defs, app);
  }

  /** What a view may do with this op. Throws when the app can't be asked. */
  async rule(p: Person, t: Target): Promise<Rule> {
    const none = (why: string): Rule => ({ level: 'never', label: words(t.op ?? ''), why });
    if (t.app !== 'lifeos' && !this.caps.appsFor(p).includes(t.app))
      return none(
        Object.hasOwn(this.caps.defs, t.app)
          ? `${this.name(t.app)} isn't connected. Connect it in Settings › Apps.`
          : `There's no app called ${t.app}.`,
      );
    const listed = toolsFor(this.caps.defs, t.app);
    if (listed)
      return (
        (Object.hasOwn(listed, t.op) && listed[t.op]) ||
        none(`${words(t.op)} isn't something views can use.`)
      );
    // Any other linked app: what it marks as only reading, never a browser or a designer.
    if (t.app === 'browser' || t.app === 'stitch' || t.app === 'phone')
      return none("That app isn't for views.");
    const tool = (await this.caps.list(p.id, t.app)).find((x) => x.name === t.op);
    return tool?.annotations?.readOnlyHint
      ? { level: 'read', label: words(t.op) }
      : none('Views can only read from this app so far.');
  }

  /** Everything wrong with a recipe: its shape, then each target against the policy. */
  async check(p: Person, r: Recipe): Promise<string[]> {
    const out = problems(r);
    if (out.length) return out;
    const look = async (at: string, t: Target, want: (l: Level) => boolean, not: string) => {
      const rule = await this.rule(p, t);
      if (!want(rule.level)) out.push(`${at} (${t.app} ${t.op}): ${rule.why ?? not}`);
      return rule;
    };
    for (const [id, t] of Object.entries(r.reads)) {
      const rule = await look(
        `reads.${id}`,
        t,
        (l) => l === 'read',
        'It changes things, so it can only be an action.',
      );
      if (rule.onAsk && !t.ask)
        out.push(`reads.${id}: it's slow, so it needs "ask": true and a tap.`);
    }
    for (const [id, t] of Object.entries(r.actions))
      await look(
        `actions.${id}`,
        t,
        (l) => l !== 'read' && l !== 'never',
        'It only reads: put it in reads.',
      );
    for (const [id, t] of Object.entries(r.images ?? {}))
      out.push(`images.${id} (${t.app} ${t.op}): no app offers views its pictures yet.`);
    return out;
  }

  /** Runs reads side by side; each has its own result, so one failing leaves the rest. */
  async read(
    p: Person,
    r: Recipe,
    names?: string[],
    given: Record<string, unknown> = {},
  ): Promise<Record<string, ReadResult>> {
    const ids = names ?? Object.keys(r.reads).filter((id) => !r.reads[id]?.ask);
    const out: Record<string, ReadResult> = {};
    await Promise.all(
      ids.map(async (id) => {
        const t = Object.hasOwn(r.reads, id) ? r.reads[id] : undefined;
        const at = new Date().toISOString();
        if (!t) out[id] = { state: 'denied', at, message: `This view doesn't read ${id}.` };
        else out[id] = await this.one(p, t, given);
      }),
    );
    return out;
  }

  private async one(p: Person, t: Read, given: Record<string, unknown>): Promise<ReadResult> {
    const at = new Date().toISOString();
    try {
      const rule = await this.rule(p, t);
      if (rule.level !== 'read')
        return { state: 'denied', at, message: rule.why ?? 'That changes things.' };
      return { state: 'ok', at, data: await this.fetchRead(p, t, fill(t.args, given)) };
    } catch (e) {
      const denied = e instanceof Denied;
      return { state: denied ? 'denied' : 'failed', at, message: (e as Error).message };
    }
  }

  private async fetchRead(p: Person, t: Target, args: Record<string, unknown>): Promise<unknown> {
    if (t.app === 'lifeos') return (await this.own[t.op]?.(p, args)) ?? null;
    return parse(await this.caps.call(p.id, t.app, t.op, args));
  }

  /** A picture a recipe names. No app offers any yet, so every name is refused. */
  async image(
    _p: Person,
    _r: Recipe,
    _name: string,
    _given: Record<string, unknown>,
  ): Promise<Response> {
    throw new Denied('No such picture.');
  }

  /** A tap. Looks the action up in the saved recipe, never in what the page sent. */
  async act(
    p: Person,
    viewId: string,
    r: Recipe,
    ask: {
      action: string;
      inputs?: Record<string, unknown>;
      call?: string;
      token?: string;
      practice?: boolean;
    },
  ): Promise<ActResult> {
    const id = ask.call ? `${p.id}:${viewId}:${ask.call}:${ask.token ? 'go' : ''}` : '';
    for (const [k, c] of this.calls) if (Date.now() - c.at > 10 * 60_000) this.calls.delete(k);
    const before = id ? this.calls.get(id) : undefined;
    if (before) return before.result;
    const result = this.run(p, viewId, r, ask).catch(
      (e: Error): ActResult => ({
        status: e instanceof Denied ? 'refused' : 'failed',
        message: e.message,
      }),
    );
    if (id) this.calls.set(id, { at: Date.now(), result });
    return result;
  }

  private async run(
    p: Person,
    viewId: string,
    r: Recipe,
    ask: { action: string; inputs?: Record<string, unknown>; token?: string; practice?: boolean },
  ): Promise<ActResult> {
    const a: Action | undefined = Object.hasOwn(r.actions, ask.action)
      ? r.actions[ask.action]
      : undefined;
    if (!a) throw new Denied("This view isn't allowed to do that.");
    let args: Record<string, unknown>;
    try {
      args = fill(a.args, ask.inputs ?? {});
    } catch (e) {
      throw new Denied((e as Error).message);
    }
    const base = await this.rule(p, a);
    if (base.level === 'never' || base.level === 'read')
      throw new Denied(base.why ?? "That isn't something a view can do.");
    const rule = levelFor(base, args);
    const app = this.name(a.app);
    const key = JSON.stringify(args);
    if (ask.practice)
      return {
        status: 'practice',
        message: `Practice: ${lower(rule.label)}. Keep the view to do it for real.`,
      };
    if (rule.level === 'confirm') {
      const t = ask.token ? this.tokens.get(ask.token) : undefined;
      if (ask.token) this.tokens.delete(ask.token);
      const ok =
        t &&
        t.expires > Date.now() &&
        t.personId === p.id &&
        t.viewId === viewId &&
        t.app === a.app &&
        t.op === a.op &&
        t.args === key;
      if (ask.token && !ok) throw new Denied('That confirmation has run out. Try again.');
      if (!ok) {
        for (const [k, x] of this.tokens) if (x.expires < Date.now()) this.tokens.delete(k);
        const token = randomBytes(18).toString('base64url');
        this.tokens.set(token, {
          personId: p.id,
          viewId,
          app: a.app,
          op: a.op,
          args: key,
          label: rule.label,
          expires: Date.now() + TOKEN_MS,
        });
        return {
          status: 'confirm',
          message: rule.label,
          token,
          sheet: { title: rule.label, app, rows: rows(args) },
        };
      }
    } else {
      const k = `${p.id}:${viewId}`;
      const now = Date.now();
      const last = (this.recent.get(k) ?? []).filter((x) => now - x < 60_000);
      if (last.length >= BURST) throw new Denied('Too many changes at once. Wait a moment.');
      this.recent.set(k, [...last, now]);
    }
    return this.send(p, a, args, rule);
  }

  private async send(
    p: Person,
    a: Action,
    args: Record<string, unknown>,
    rule: Rule,
  ): Promise<ActResult> {
    if (a.app === 'lifeos') {
      const data = await this.own[a.op]?.(p, args);
      return { status: 'done', message: said(a.op, args) ?? 'Saved', data };
    }
    const text = await this.caps.call(p.id, a.app, a.op, args).catch((e: Error) => {
      // The app may have done it before the line dropped, so don't claim it didn't.
      throw new Error(`Not sure it happened: ${e.message}. Check in ${this.name(a.app)}.`);
    });
    if (text.startsWith('Error:')) throw new Error(clean(text));
    const data = parse(text, true);
    if (
      rule.level === 'app' ||
      (isObject(data) && ('waitingForApproval' in data || 'approvalId' in data))
    )
      return {
        status: 'waiting',
        message: `Waiting for you to approve it in ${this.name(a.app)}`,
        data,
      };
    return { status: 'done', message: 'Done', data };
  }

  /** An action that ran, as its chat's agent hears of it: what it was and the values, in words. */
  async told(p: Person, r: Recipe, action: string, given: Record<string, unknown>) {
    const a = r.actions[action] as Action;
    const rule = await this.rule(p, a);
    const with_ = rows(fill(a.args, given))
      .slice(0, 6)
      .map(([k, v]) => `${k} ${v}`)
      .join(', ');
    return {
      // The same thing done to the same things: only numbers and switches differ, so the last one stands.
      key: `${action} ${JSON.stringify(Object.entries(given).filter(([, v]) => typeof v === 'string'))}`,
      text: `${rule.label}${with_ ? ` (${with_})` : ''}`,
    };
  }

  /** What the "about this view" page lists: what it reads and can do, from the policy rather than the view. */
  async describe(p: Person, r: Recipe) {
    const line = async (id: string, t: Target) => {
      const rule = await this.rule(p, t).catch(
        (): Rule => ({ level: 'never', label: words(t.op) }),
      );
      return {
        id,
        app: this.name(t.app),
        label: rule.label,
        level: rule.level,
        inputs: inputs(t.args),
      };
    };
    // The same thing asked for in two ways (this week's, next week's) is one thing it can see.
    const each = async (g: Record<string, Target>) => {
      const all = await Promise.all(Object.entries(g).map(([id, t]) => line(id, t)));
      return [
        ...new Map(all.reverse().map((a) => [`${a.app} ${a.label} ${a.level}`, a])).values(),
      ].reverse();
    };
    const chats = Object.entries(r.chats ?? {}).map(([id, b]) => ({
      id: `chat.${id}`,
      app: 'Chat',
      label: b.message && b.send !== false ? `${b.label}: says “${b.message}”` : b.label,
      level: 'instant' as const,
      inputs: [],
    }));
    return { reads: await each(r.reads), actions: [...(await each(r.actions)), ...chats] };
  }
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const lower = (s: string) => `would ${s.charAt(0).toLowerCase()}${s.slice(1)}`;
const clean = (t: string) => {
  const s = t.replace(/^Error:\s*/, '').replace(/^HTTP \d+:\s*/, '');
  try {
    const o = JSON.parse(s) as { error?: { message?: string } | string; message?: string };
    return (
      (typeof o.error === 'string' ? o.error : (o.error?.message ?? o.message)) ?? s.slice(0, 300)
    );
  } catch {
    return s.slice(0, 300);
  }
};

/** An app's text answer as data. A read that isn't data is a failure; an action's words are kept as words. */
function parse(text: string, loose = false): unknown {
  if (text.startsWith('Error:')) {
    const m = clean(text);
    if (/not (signed|connected|allowed)|sign in|no access|forbidden/i.test(m)) throw new Denied(m);
    throw new Error(m);
  }
  try {
    return JSON.parse(text);
  } catch {
    if (loose) return text;
    throw new Error("The app's answer wasn't something a view can use.");
  }
}

/** What happened, for the line above the view. */
function said(op: string, args: Record<string, unknown>): string | undefined {
  switch (op) {
    case 'task_add':
      return 'Task added';
    case 'task_update':
      return args.done ? 'Ticked off' : 'Task changed';
    default:
      return undefined;
  }
}
