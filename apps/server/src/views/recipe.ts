/** What a view reads and may do: `recipe.json`, written by the agent, checked here and by the policy. */
export interface Target {
  app: string;
  op: string;
  /** Values, with "$name" standing for something the view passes, and $today, $month, $now filled in here. */
  args?: Record<string, unknown>;
}
export interface Read extends Target {
  /** Seconds between refreshes while it's on screen (15 at least). Left out: on open and on return. */
  every?: number;
  /** Older than this many seconds counts as stale. */
  stale?: number;
  /** When it can't be read: "blank" (no data, for anything live) or "last" (the last answer, marked as old). */
  onFail?: 'blank' | 'last';
  /** Only when the view asks for it with read(): searches, anything slow. */
  ask?: boolean;
}
export interface Action extends Target {
  /** Reads to run again afterwards. */
  then?: string[];
}
export interface Link {
  label: string;
  /** https, or an app's own scheme (maps:, plex:…); "$name" values are escaped into it. */
  url: string;
}
/** A button that opens a chat, and what it says there. The page passes which item, a title and the details. */
export interface ChatStart {
  /** What the button does, in the person's words: "Prepare the application pack". */
  label: string;
  /** What's said, as the person; "{name}" is filled in from what the page passes. */
  message?: string;
  /** false: the message waits in the box to be changed first. */
  send?: boolean;
  /** "item": one chat for each thing the page names (the default). "one": one for this button. "new": a new one each time. */
  chat?: 'item' | 'one' | 'new';
  /** Say it every time. Otherwise the same words are said once in a chat, and tapping again only opens it. */
  again?: boolean;
}
export interface Recipe {
  name: string;
  /** One line: what the person is doing when they open it. */
  job: string;
  /** A Phosphor icon, for its tile. */
  icon: string;
  /** Its colour, #rrggbb. */
  tint: string;
  reads: Record<string, Read>;
  actions: Record<string, Action>;
  links?: Record<string, Link>;
  images?: Record<string, Target>;
  chats?: Record<string, ChatStart>;
  /** Its tile is blurred (money, health). Money and Wealth reads turn it on by themselves. */
  private?: boolean;
}

const NAME = /^[a-z][A-Za-z0-9]{0,30}$/;
const BUILTIN = /^\$(today|month)([+-]\d{1,4})?$|^\$now$/;
const INPUT = /^\$([a-z][A-Za-z0-9]{0,30})$/;
/** `$url` alone: an address from the app's own data (a job's page). The app shows it and asks before opening. */
const URL_OK = /^(https:\/\/|maps:|plex:|spotify:|tel:|lifeos:\/\/|\$[a-z]\w{0,30}$)/;

/** Every "$name" a target takes from the view. */
export function inputs(args: unknown): string[] {
  const out = new Set<string>();
  const walk = (v: unknown) => {
    if (typeof v === 'string') {
      const m = INPUT.exec(v);
      if (m && !BUILTIN.test(v)) out.add(m[1] as string);
    } else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(args);
  return [...out];
}

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** The arguments with every "$…" replaced whole (never joined into text). A value not given is left out. */
export function fill(
  args: Record<string, unknown> | undefined,
  given: Record<string, unknown>,
  now = new Date(),
): Record<string, unknown> {
  const known = new Set(inputs(args));
  const extra = Object.keys(given).filter((k) => !known.has(k));
  if (extra.length) throw new Error(`This view isn't allowed to send ${extra.join(', ')}.`);
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') {
      const b = BUILTIN.exec(v);
      if (b) {
        if (v === '$now') return now.toISOString();
        const n = Number(b[2] ?? 0);
        if (b[1] === 'today')
          return ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + n));
        return ymd(new Date(now.getFullYear(), now.getMonth() + n, 1)).slice(0, 7);
      }
      const m = INPUT.exec(v);
      return m ? given[m[1] as string] : v;
    }
    if (Array.isArray(v)) return v.map(walk).filter((x) => x !== undefined);
    if (v && typeof v === 'object')
      return Object.fromEntries(
        Object.entries(v)
          .map(([k, x]) => [k, walk(x)] as const)
          .filter(([, x]) => x !== undefined),
      );
    return v;
  };
  return walk(args ?? {}) as Record<string, unknown>;
}

/** What's wrong with a recipe's shape (the policy is checked separately). Empty when it's fine. */
export function problems(r: unknown): string[] {
  const out: string[] = [];
  const o = r as Partial<Recipe>;
  if (!o || typeof o !== 'object' || Array.isArray(o)) return ['recipe.json must be an object.'];
  if (typeof o.name !== 'string' || !o.name.trim() || o.name.length > 40)
    out.push('name: a short name (up to 40 characters).');
  if (typeof o.job !== 'string' || !o.job.trim()) out.push('job: one line on what it’s for.');
  if (typeof o.icon !== 'string') out.push('icon: a Phosphor icon name.');
  if (typeof o.tint !== 'string' || !/^#[0-9a-f]{6}$/i.test(o.tint))
    out.push('tint: a #rrggbb colour.');
  for (const kind of ['reads', 'actions', 'links', 'images', 'chats'] as const) {
    const group = o[kind];
    if (group === undefined && kind !== 'reads' && kind !== 'actions') continue;
    if (!group || typeof group !== 'object' || Array.isArray(group)) {
      out.push(`${kind}: an object (may be empty).`);
      continue;
    }
    for (const [id, v] of Object.entries(group)) {
      const at = `${kind}.${id}`;
      if (!NAME.test(id)) out.push(`${at}: names are letters and digits, starting lower case.`);
      if (kind === 'links') {
        const l = v as Link;
        if (typeof l?.label !== 'string' || typeof l.url !== 'string' || !URL_OK.test(l.url))
          out.push(`${at}: needs a label and an https (or maps:, plex:, lifeos://) url.`);
        continue;
      }
      if (kind === 'chats') {
        const b = v as ChatStart;
        if (typeof b?.label !== 'string' || !b.label.trim() || b.label.length > 60)
          out.push(`${at}.label: what it does, up to 60 characters.`);
        if (b?.message !== undefined && (typeof b.message !== 'string' || b.message.length > 2000))
          out.push(`${at}.message: text, up to 2000 characters.`);
        if (typeof b?.message === 'string' && /\$[a-z]\w*/.test(b.message))
          out.push(`${at}.message: values go in as {name}, not $name.`);
        if (b?.chat !== undefined && !['item', 'one', 'new'].includes(b.chat))
          out.push(`${at}.chat: "item", "one" or "new".`);
        continue;
      }
      const t = v as Target;
      if (typeof t?.app !== 'string' || typeof t.op !== 'string')
        out.push(`${at}: needs app and op.`);
      if (t?.args !== undefined && (typeof t.args !== 'object' || Array.isArray(t.args)))
        out.push(`${at}.args: an object.`);
      const strays = JSON.stringify(t?.args ?? {}).match(
        /[^"\s]\$[a-z]\w*|"\$[a-z]\w*[^"\w+-][^"]*"/g,
      );
      if (strays)
        out.push(`${at}.args: "$name" must be the whole value, not part of a text (${strays[0]}).`);
      if (kind === 'reads') {
        const rd = v as Read;
        if (rd.every !== undefined && !(rd.every >= 15))
          out.push(`${at}.every: 15 seconds or more.`);
        if (rd.onFail !== undefined && rd.onFail !== 'blank' && rd.onFail !== 'last')
          out.push(`${at}.onFail: "blank" or "last".`);
        if (!rd.ask && inputs(rd.args).length)
          out.push(
            `${at}: it takes ${inputs(rd.args).join(', ')} from the view, so it needs "ask": true.`,
          );
      }
      if (kind === 'actions')
        for (const n of (v as Action).then ?? [])
          if (!o.reads?.[n]) out.push(`${at}.then: there's no read called ${n}.`);
    }
  }
  return out;
}

/** In plain words, what a new version can do that the last one couldn't, worked out here rather than by the AI. */
export function changes(
  before: Recipe | null,
  after: Recipe,
  label: (t: Target) => string,
): string[] {
  const key = (t: Target) => `${t.app}.${t.op}`;
  const had = (g?: Record<string, Target>) => new Set(Object.values(g ?? {}).map(key));
  const added = (g: Record<string, Target> | undefined, old: Set<string>) => [
    ...new Map(
      Object.values(g ?? {})
        .filter((t) => !old.has(key(t)))
        .map((t) => [key(t), t]),
    ).values(),
  ];
  const out: string[] = [];
  const r = added(after.reads, had(before?.reads));
  const a = added(after.actions, had(before?.actions));
  if (r.length) out.push(`${before ? 'Also sees' : 'Sees'}: ${r.map(label).join(', ')}`);
  if (a.length) out.push(`Can now: ${a.map(label).join(', ')}`);
  const chats = (r?: Recipe | null) => Object.values(r?.chats ?? {}).map((b) => b.label);
  const starts = chats(after).filter((l) => !chats(before).includes(l));
  if (starts.length) out.push(`Can now open a chat: ${starts.join(', ')}`);
  if (before) {
    const gone = added(before.actions, had(after.actions));
    if (gone.length) out.push(`No longer: ${gone.map(label).join(', ')}`);
  }
  return out;
}
