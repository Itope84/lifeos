import type { AppDef } from '../caps.ts';

/**
 * What a view may do. Every read, action and picture in a recipe is looked up here, when the view is saved and again
 * each time it runs. A recipe can't loosen any of it, and anything not covered is refused.
 */
export type Level =
  /** Runs whenever the view is open. */
  | 'read'
  /** Runs at once on a tap: small and easy to put back. */
  | 'instant'
  /** LifeOS shows what's about to be sent, outside the view, and waits for a second tap. */
  | 'confirm'
  /** The app asks for its own approval. */
  | 'app'
  | 'never';

export interface Rule {
  level: Level;
  /** What the confirmation calls it, in LifeOS's words (never the view's). */
  label: string;
  /** Slow or costly reads: only on a tap, never on open. */
  onAsk?: boolean;
  /** Argument values that make an instant change ask first. */
  confirmWhen?: Record<string, unknown[]>;
  why?: string;
}

const T = (level: Level, label: string): Rule => ({ level, label });
/** LifeOS's own data and changes. Other apps' come from their entry in apps.json (AppDef.views). */
const OWN: Record<string, Rule> = {
  tasks: T('read', 'Tasks'),
  calendar: T('read', 'Calendar'),
  weather: T('read', 'Weather'),
  travel: T('read', 'Journeys in London'),
  news: T('read', 'Headlines'),
  home: T('read', "Today's board"),
  courses: T('read', 'What you’re learning'),
  schedules: T('read', 'Scheduled jobs'),
  task_add: T('instant', 'Add a task'),
  task_update: T('instant', 'Change a task'),
};

/** The tools listed for views, by app; undefined when an app lists none. */
export function toolsFor(
  defs: Record<string, AppDef>,
  app: string,
): Record<string, Rule> | undefined {
  if (app === 'lifeos') return OWN;
  return Object.hasOwn(defs, app) ? defs[app]?.views : undefined;
}

export const appName = (defs: Record<string, AppDef>, app: string): string =>
  app === 'lifeos' ? 'LifeOS' : (Object.hasOwn(defs, app) && defs[app]?.name) || app;

/** The level for these exact values (some depend on what's sent). */
export function levelFor(rule: Rule, args: Record<string, unknown>): Rule {
  const asks = Object.entries(rule.confirmWhen ?? {}).some(([k, v]) => v.includes(args[k]));
  return asks && rule.level === 'instant' ? { ...rule, level: 'confirm' } : rule;
}

/** "createEvent" → "Create event", "log_workout" → "Log workout". */
export function words(id: string): string {
  const s = id
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .toLowerCase()
    .trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const SIGN: Record<string, string> = { GBP: '£', USD: '$', EUR: '€', NGN: '₦' };

/** The real values about to be sent, one line each, for the confirmation. */
export function rows(args: Record<string, unknown>, max = 14): [string, string][] {
  const out: [string, string][] = [];
  const walk = (v: unknown, name: string) => {
    if (v === null || v === undefined || v === '') return;
    if (typeof v !== 'object') {
      out.push([name, typeof v === 'boolean' ? (v ? 'Yes' : 'No') : date(String(v)).slice(0, 200)]);
      return;
    }
    const o = v as Record<string, unknown>;
    if (typeof o.amount === 'number' && typeof o.currency === 'string') {
      const n = (Math.abs(o.amount) / 100).toLocaleString('en-GB', { minimumFractionDigits: 2 });
      out.push([name, `${o.amount < 0 ? '−' : ''}${SIGN[o.currency] ?? `${o.currency} `}${n}`]);
      return;
    }
    if (Array.isArray(v)) {
      if (v.every((x) => typeof x !== 'object')) out.push([name, v.join(', ').slice(0, 200)]);
      // A list of things that name themselves: one line each ("Bench press: 60 × 8, 60 × 8").
      else for (const x of v) item(x as Record<string, unknown>, name);
      return;
    }
    for (const [k, x] of Object.entries(o)) walk(x, words(k));
  };
  const item = (o: Record<string, unknown>, name: string) => {
    const title = o.exercise ?? o.label ?? o.name ?? o.title;
    if (Array.isArray(o.sets) && title)
      out.push([
        String(title),
        (o.sets as Record<string, unknown>[])
          .map((s) =>
            s.seconds ? `${s.seconds} s` : `${s.weight ? `${s.weight} × ` : ''}${s.reps ?? ''}`,
          )
          .join(', '),
      ]);
    else if (title) {
      const { exercise: _e, label: _l, name: _n, title: _t, ...rest } = o;
      const inner = rows(rest).map(([k, x]) => (k === 'Amount' ? x : `${k} ${x}`));
      out.push([String(title), inner.join(', ') || '✓']);
    } else walk(o, name);
  };
  for (const [k, v] of Object.entries(args))
    if (k === 'body' && v && typeof v === 'object')
      for (const [k2, v2] of Object.entries(v)) walk(v2, words(k2));
    else walk(v, words(k));
  return out.length > max ? [...out.slice(0, max), ['And', `${out.length - max} more`]] : out;
}

const date = (s: string) =>
  /^\d{4}-\d\d-\d\d$/.test(s)
    ? new Date(`${s}T12:00`)
        .toLocaleDateString('en-GB', {
          weekday: 'short',
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        })
        .replace(',', '')
    : s;
