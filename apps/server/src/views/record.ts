import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

type State = Record<string, unknown>;

/** What the person has set in a view or a live block, and how much of it its chat's agent has been told. */
export interface Kept {
  rev: number;
  state: State;
  /** The record as the agent last heard it: what differs from it now is news. */
  told?: State;
  /** The screen's own words for a value ("hotel £120 a night"), by key. */
  words?: Record<string, string>;
  /** Actions that ran since the agent last heard, latest last. */
  did?: { key: string; text: string }[];
  /** Entries a new version dropped on purpose, in case they're wanted back. */
  dropped?: State;
  at?: string;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const isObject = (v: unknown): v is State => !!v && typeof v === 'object' && !Array.isArray(v);
/** One line, whatever is in it: a value typed or read from an app can't start a line of its own. */
const flat = (s: string, max: number) => {
  const t = s
    .replace(/[\s\p{Cc}]+/gu, ' ')
    .replace(/[<>]/g, '')
    .trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

export function readKept(file: string): Kept {
  try {
    const k = JSON.parse(readFileSync(file, 'utf8')) as Kept;
    return { ...k, rev: k.rev ?? 0, state: k.state ?? {} };
  } catch {
    return { rev: 0, state: {} };
  }
}

export function writeKept(file: string, k: Kept) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, `${JSON.stringify(k, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
}

/** Saves the whole record; undefined when it was saved from somewhere else since `rev`. */
export function saveKept(
  file: string,
  rev: number,
  state: State,
  words?: Record<string, unknown>,
): number | undefined {
  const k = readKept(file);
  if (k.rev !== rev) return undefined;
  if (JSON.stringify(state).length > 200_000)
    throw new Error('That is too much for a view to keep.');
  const say = { ...k.words };
  // Words belong to the value they came with: a value that moved on without any loses its old ones.
  for (const key of Object.keys(say)) if (!same(k.state[key], state[key])) delete say[key];
  for (const [key, text] of Object.entries(words ?? {}))
    if (key in state && typeof text === 'string' && text.trim()) say[key] = flat(text, 160);
  writeKept(file, { ...k, rev: rev + 1, state, words: say, at: new Date().toISOString() });
  return rev + 1;
}

/** Notes an action that ran. The same one again (a slider let go five times) is one line: the last. */
export function noteDid(file: string, key: string, text: string) {
  const k = readKept(file);
  const did = [...(k.did ?? []).filter((d) => d.key !== key), { key, text: flat(text, 200) }];
  writeKept(file, { ...k, did: did.slice(-20) });
}

const show = (v: unknown): string =>
  typeof v === 'boolean'
    ? v
      ? 'yes'
      : 'no'
    : typeof v === 'string'
      ? `"${flat(v, 120)}"`
      : flat(JSON.stringify(v) ?? 'nothing', 160);

function differs(key: string, was: unknown, now: unknown): string {
  if (now === undefined || now === null) return `cleared ${key}`;
  // A map of things (ticks by name): only the ones that changed.
  if (isObject(now) && (was === undefined || isObject(was))) {
    const old = (was ?? {}) as State;
    const parts = [...new Set([...Object.keys(now), ...Object.keys(old)])]
      .filter((x) => !same(old[x], now[x]))
      .map((x) => `${flat(x, 60)} ${now[x] === undefined ? 'cleared' : show(now[x])}`);
    if (parts.length && parts.length <= 12) return `${key}: ${parts.join(', ')}`;
  }
  return `${key}: ${show(now)}`;
}

/** What changed since the agent last heard, where things ended up rather than each step. */
export function news(k: Kept): string[] {
  const told = k.told ?? {};
  const keys = [...new Set([...Object.keys(k.state), ...Object.keys(told)])];
  const said = keys
    .filter((key) => !same(k.state[key], told[key]))
    .map((key) =>
      key in k.state
        ? (k.words?.[key] ?? differs(flat(key, 60), told[key], k.state[key]))
        : `cleared ${flat(key, 60)}`,
    );
  return [...new Set([...said, ...(k.did ?? []).map((d) => d.text)])];
}

/** The news as one line for the agent, which then counts as told. Empty when there's none. */
export function takeNews(file: string, name: string): string {
  const k = readKept(file);
  const list = news(k);
  if (!list.length) return '';
  const { did: _d, ...rest } = k;
  writeKept(file, { ...rest, told: k.state });
  const shown = list.slice(0, 20);
  const more = list.length - shown.length;
  return `${name}: ${shown.join('; ')}${more ? `; and ${more} more` : ''}`;
}

/** The agent sets values itself: merged in, and not told back to it. */
export function setKept(file: string, patch: State): Kept {
  const k = readKept(file);
  const state = { ...k.state, ...patch };
  const told = { ...k.told, ...patch };
  for (const [key, v] of Object.entries(patch))
    if (v === null) {
      delete state[key];
      delete told[key];
    }
  const words = { ...k.words };
  for (const key of Object.keys(patch)) delete words[key];
  const next = { ...k, rev: k.rev + 1, state, told, words, at: new Date().toISOString() };
  writeKept(file, next);
  return next;
}

/** Entries a new version has no place for, dropped because the person asked: set aside, not lost. */
export function dropKept(file: string, keys: string[]) {
  const k = readKept(file);
  const gone = keys.filter((x) => x in k.state);
  if (!gone.length) return;
  const state = { ...k.state };
  const told = { ...k.told };
  const dropped = { ...k.dropped };
  for (const x of gone) {
    dropped[x] = state[x];
    delete state[x];
    delete told[x];
  }
  writeKept(file, { ...k, rev: k.rev + 1, state, told, dropped });
}

/** Saved entries a page neither read while it drew nor names anywhere: it would lose them. */
export const orphans = (state: State, html: string, used: string[] = []): string[] =>
  Object.keys(state).filter(
    (key) =>
      !used.includes(key) &&
      !new RegExp(`(?<![\\w$])${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w$])`).test(html),
  );
