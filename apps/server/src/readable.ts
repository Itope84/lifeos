/**
 * Markdown (a reply, a page, a note) as words to read aloud, in pieces for Kokoro to say one at a time. It sets its
 * rhythm within each piece, so a piece is a whole paragraph where it can be: one cut into sentences sounds like
 * separate recordings.
 */

/** Kokoro takes 510 speech sounds at a time, about one to a letter; this leaves room for numbers said in words. */
const MOST = 450;
/** A paragraph shorter than this is said with the next one. */
const SHORT = 60;
/** A table with this many rows says so first: it's a while to listen to, and Next goes past it. */
const LONG_TABLE = 8;

export interface Piece {
  text: string;
  /** Seconds of quiet after it: longer between paragraphs than inside one that had to be cut. */
  gap: number;
  /** The table it's part of: Next goes past all of it. */
  table?: number;
}

/** A stretch of words as written: a heading leads into what follows, list items are said together. */
interface Bit {
  text: string;
  kind: 'heading' | 'item' | 'text' | 'row';
  /** Which table a row is in. */
  table?: number;
  /** The words on the screen, where more is said than shown (a row says its headings). It's only ever said whole. */
  shown?: string;
  /** Reading starts here, so it's not said with what's before it. */
  fresh?: boolean;
}

/** Where on the screen to start: the words as shown from there on, and those leading up to it. */
export interface From {
  text: string;
  before?: string;
}

const attr = (line: string, name: string) => new RegExp(`${name}="([^"]*)"`).exec(line)?.[1] ?? '';
const field = (body: string, name: string) => {
  const v = new RegExp(`^\\s*${name}\\s*:\\s*(.*)$`, 'm').exec(body)?.[1]?.trim() ?? '';
  try {
    return v.startsWith('"') ? String(JSON.parse(v)) : v;
  } catch {
    return v;
  }
};

/** A line's words without its marks. */
export function spoken(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/(?:www\.)?([^\s/)]+)[^\s)]*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\$\$?([^$\n]*[\\^_{}=][^$\n]*)\$\$?/g, (_, tex: string) =>
      tex.replace(/\\[a-z]+/gi, ' ').replace(/[{}^_\\]/g, ' '),
    )
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/\*+|~~|(?<!\w)_+|_+(?!\w)/g, '')
    .replace(/_/g, ' ')
    .replace(/\s*(?:→|⇒|->|=>)\s*/g, ' to ')
    .replace(/\s*[·•|]\s*/g, ', ')
    .replace(/(\d)\s*×\s*(?=\d)/g, '$1 by ')
    .replace(/(\d)\s*×/g, '$1 times')
    .replace(/[~≈]\s*(?=[£$€]?\d)/g, 'about ')
    .replace(/≥\s*/g, 'at least ')
    .replace(/≤\s*/g, 'at most ')
    .replace(/\s*›\s*/g, ', ')
    .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, '')
    .replace(/\\([^\w\s])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Ends like a sentence, so the voice comes down and stops. */
const stopped = (s: string) =>
  !s || /[.!?…]["'”’)]*$/.test(s) ? s : `${s.replace(/[\s:;,–—-]+$/, '')}.`;

const hasWords = (s: string) => /[\p{L}\p{N}]/u.test(s);

/** "Order: wrong", said as one: the first part leads into the second. */
const pair = (a: string, b: string) =>
  !a ? b : !b ? a : /[?!]$/.test(a) ? `${a} ${b}` : `${a.replace(/[\s:;,.–—-]+$/, '')}: ${b}`;

/** A cell as words; a tick or a cross is an answer, and a dash is nothing. */
function cell(text: string): string {
  const said = spoken(
    text
      .replace(/<br\s*\/?>/gi, ', ')
      .replace(/^([\s*]*)[−-](?=[£$€]?\d)/, '$1minus ')
      .replace(/^([\s*]*)\+(?=[£$€]?\d)/, '$1plus ')
      .replace(/^\s*[✓✔✅☑]\u{FE0F}?\s*(.*)$/u, (_, more: string) =>
        more ? `yes, ${more}` : 'yes',
      )
      .replace(/^\s*[✗✘✕❌✖]\u{FE0F}?\s*(.*)$/u, (_, more: string) =>
        more ? `no, ${more}` : 'no',
      ),
  );
  return hasWords(said) ? said : '';
}

const cells = (line: string) =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/(?<!\\)\|$/, '')
    .split(/(?<!\\)\|/)
    .map((x) => x.replace(/\\\|/g, '|'));

const DIVIDER = /^\s*\|[\s:|-]*-[\s:|-]*$/;

/**
 * A table as a sentence to a row: "Loading the model: 1.5 seconds." with two columns, "Saffron. Order: wrong.
 * Tracks: 12." with more, since by ear a value means nothing without its heading.
 */
function table(id: number, head: string[], rows: string[][], count = rows.length): Bit[] {
  const names = head.map(cell);
  const out: Bit[] = [];
  /** The headings as shown, on whatever is said first: a highlight in them starts the table. */
  let above = head.map(spoken).join(' ');
  const add = (text: string, shown: string[]) => {
    const t = stopped(text);
    if (!hasWords(t)) return;
    out.push({ kind: 'row', table: id, text: t, shown: `${above} ${shown.map(spoken).join(' ')}` });
    above = '';
  };
  if (count >= LONG_TABLE) add(`A table with ${count} rows`, []);
  if (names.length === 2 && names[0] && names[1] && rows.length) add(pair(names[0], names[1]), []);
  for (const row of rows) {
    const said = row.map(cell);
    if (!names.length) add(said.filter(Boolean).join(', '), row);
    else if (names.length < 3) add(pair(said[0] ?? '', said[1] ?? ''), row);
    else
      add(
        names
          .map((name, n) => (n && said[n] ? pair(name, said[n]) : (said[n] ?? '')))
          .filter(Boolean)
          .map(stopped)
          .join(' '),
        row,
      );
  }
  return out;
}

/** A card's value as the apps show it (Cards.tsx's fmt). */
function shownValue(v: unknown, format: unknown): string {
  if (typeof v !== 'number') return v == null ? '' : typeof v === 'object' ? '' : String(v);
  const currency = { gbp: 'GBP', usd: 'USD', eur: 'EUR' }[String(format)];
  const digits = currency && (Number.isInteger(v) || Math.abs(v) >= 1000) ? 0 : 2;
  const said = new Intl.NumberFormat('en-GB', {
    ...(currency ? { style: 'currency', currency } : {}),
    minimumFractionDigits: currency ? digits : 0,
    maximumFractionDigits: digits,
  }).format(v);
  return format === 'pct' ? `${v}%` : said;
}

type Row = Record<string, unknown>;

/** A table card's rows, as many as it opens with, and its totals. */
function cardTable(id: number, card: Row): Bit[] {
  if (!Array.isArray(card.columns) || !Array.isArray(card.rows)) return [];
  const columns = (card.columns as Row[]).filter((x) => x && typeof x === 'object');
  const all = (card.rows as Row[]).filter((x) => x && typeof x === 'object');
  const row = (r: Row) => columns.map((x) => shownValue(r[String(x.key)], x.format));
  const rows = all.slice(0, typeof card.show === 'number' ? card.show : 8);
  const head = columns.map((x) => String(x.label ?? x.key ?? ''));
  const out = table(id, head, rows.map(row), all.length);
  const totals = card.totals as Row | undefined;
  if (rows.length < all.length)
    out.push({ kind: 'row', table: id, text: `And ${all.length - rows.length} more.`, shown: '' });
  if (totals && typeof totals === 'object' && Object.keys(totals).length)
    out.push(
      ...table(id, head, [[String(totals.label ?? 'Total'), ...row(totals).slice(1)]]).slice(-1),
    );
  return out;
}

/** `tables`: how many there have been, so each is its own when some are inside callouts. */
function bits(md: string, tables = { n: 0 }): Bit[] {
  const lines = md
    .replace(/\r/g, '')
    .replace(/^---\n[\s\S]*?\n---\n/, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .split('\n');
  const out: Bit[] = [];
  const add = (kind: Bit['kind'], text: string) => {
    const t = stopped(spoken(text));
    if (hasWords(t)) out.push({ kind, text: t });
  };
  const seen = (what: string, title = '') =>
    add('text', title ? `${what} on screen: ${title}` : `There’s ${what.toLowerCase()} on screen`);
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    const fence = /^\s*(`{3,}|~{3,})\s*([\w-]*)\s*(.*)$/.exec(line);
    if (fence) {
      const mark = fence[1] ?? '```';
      const close = new RegExp(`^\\s*${mark[0]}{${mark.length},}\\s*$`);
      const body: string[] = [];
      i++;
      while (i < lines.length && !close.test(lines[i] ?? '')) body.push(lines[i++] ?? '');
      i++;
      const text = body.join('\n');
      const kind = fence[2] ?? '';
      if (kind === 'callout' || kind === 'details') {
        const title = attr(line, kind === 'callout' ? 'title' : 'summary');
        if (title) add('heading', title);
        out.push(...bits(text, tables));
      } else if (kind === 'card') {
        let card: Row = {};
        try {
          card = JSON.parse(text) ?? {};
        } catch {}
        const rows = card.kind === 'table' ? cardTable(++tables.n, card) : [];
        if (rows.length) {
          if (typeof card.title === 'string') add('heading', card.title);
          out.push(...rows);
          continue;
        }
        const what =
          card.kind === 'images' ? 'Pictures' : card.kind === 'chart' ? 'A chart' : 'A card';
        if (typeof card.title === 'string' && card.title) seen(what, card.title);
        else
          add(
            'text',
            card.kind === 'images'
              ? 'There are pictures on screen'
              : `There’s ${what.toLowerCase()} on screen`,
          );
      } else if (kind === 'file')
        seen('A file', field(text, 'title') || field(text, 'path').split('/').pop());
      else if (kind === 'newchat') add('text', `Suggested chat: ${field(text, 'title')}`);
      else if (kind === 'input') {
        const value = field(text, 'value');
        add('text', stopped(field(text, 'label')) + (value ? ` You put: ${value}` : ''));
      } else if (kind === 'check')
        seen('A question to try', field(text, 'question').replace(/^\|$/, ''));
      else if (kind === 'mermaid') seen('A diagram');
      else if (kind === 'steps' || kind === 'cases' || kind === 'sim')
        seen(kind === 'sim' ? 'A small model' : 'A walk-through', field(text, 'title'));
      else if (kind === 'math' || kind === 'latex' || kind === 'tex') seen('A formula');
      else if (kind === 'block') seen('A block', (fence[3] ?? '').replace(/-/g, ' '));
      // Anything else is code: nobody wants it read out.
      continue;
    }
    if (/^\s*(\$\$|\\\[)/.test(line)) {
      const end = /^\s*\$\$/.test(line) ? /\$\$\s*$/ : /\\\]\s*$/;
      if (!end.test(line.trim().slice(2))) {
        i++;
        while (i < lines.length && !end.test(lines[i] ?? '')) i++;
      }
      i++;
      seen('A formula');
      continue;
    }
    const headed = /^\s*\|/.test(line) && DIVIDER.test(lines[i + 1] ?? '');
    if (headed || /^\s*\|.*\|\s*$/.test(line)) {
      const rows: string[][] = [];
      while (i < lines.length && /^\s*\|/.test(lines[i] ?? '')) {
        const l = lines[i++] ?? '';
        if (!DIVIDER.test(l)) rows.push(cells(l));
      }
      const head = headed ? (rows.shift() ?? []) : [];
      const said = table(++tables.n, head, rows);
      if (said.length) out.push(...said);
      else seen('A table');
      continue;
    }
    i++;
    const picture = /^\s*!\[([^\]]*)\]\([^)]*\)\s*$/.exec(line);
    if (picture) {
      seen('A picture', picture[1]);
      continue;
    }
    if (!line.trim() || /^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) continue;
    const heading = /^\s*#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      add('heading', heading[1] ?? '');
      continue;
    }
    const item = /^\s*(?:[-*+]|(\d+)[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/;
    const li = item.exec(line);
    const plain = (l: string) =>
      !!l.trim() && !item.test(l) && !/^\s*(#{1,6}\s|```|~~~|\||\$\$|!\[)/.test(l);
    const words = [li ? (li[3] ?? '') : line.replace(/^\s*>+\s?/, '')];
    while (i < lines.length && plain(lines[i] ?? ''))
      words.push((lines[i++] ?? '').replace(/^\s*>+\s?/, ''));
    const said = words.join(' ');
    if (!li) add('text', said);
    else
      add('item', `${li[1] ? `${li[1]}: ` : ''}${/x/i.test(li[2] ?? '') ? 'Done: ' : ''}${said}`);
  }
  return out;
}

const sentences = new Intl.Segmenter('en-GB', { granularity: 'sentence' });

/** Words too long for one go, cut at the ends of sentences into pieces of much the same length. */
function cut(text: string): string[] {
  if (text.length <= MOST) return [text];
  const parts = [...sentences.segment(text)].flatMap(({ segment }) => {
    if (segment.length <= MOST) return [segment];
    // One endless sentence: at its commas, else between words.
    const out: string[] = [];
    let rest = segment;
    while (rest.length > MOST) {
      const head = rest.slice(0, MOST);
      const comma = Math.max(
        ...[', ', '; ', ': ', ' – ', ' — '].map((x) => head.lastIndexOf(x) + 1),
      );
      const at =
        comma > MOST / 3 ? comma : head.lastIndexOf(' ') > 0 ? head.lastIndexOf(' ') : MOST;
      out.push(rest.slice(0, at));
      rest = rest.slice(at);
    }
    return [...out, rest];
  });
  const about = text.length / Math.ceil(text.length / (MOST * 0.85));
  const out: string[] = [];
  let now = '';
  for (const p of parts) {
    if (now && (now.length + p.length > MOST || now.length + p.length / 2 > about)) {
      out.push(now.trim());
      now = '';
    }
    now += p;
  }
  return [...out, now.trim()].filter(Boolean);
}

const words = (s: string) =>
  [...s.matchAll(/[\p{L}\p{N}]+/gu)].map((m) => ({ w: m[0].toLowerCase(), at: m.index }));

/** How many words two runs share in order from here, forgiving a few that differ: what's shown isn't quite what's said. */
function alike(a: string[], i: number, b: string[], j: number, step: 1 | -1): number {
  let same = 0;
  let missed = 0;
  while (same < 40 && missed < 5 && a[i] !== undefined && b[j] !== undefined) {
    if (a[i] === b[j]) {
      same++;
      i += step;
      j += step;
      continue;
    }
    missed++;
    let next: [number, number] = [1, 1];
    search: for (let far = 1; far <= 4; far++)
      for (let x = 0; x <= far; x++) {
        const w = a[i + step * x];
        if (w !== undefined && w === b[j + step * (far - x)]) {
          next = [x, far - x];
          break search;
        }
      }
    i += step * next[0];
    j += step * next[1];
  }
  return same;
}

/** Cuts the words where `from` is, or null when that isn't something that's read (code). */
function begin(all: Bit[], from: From): Bit[] | null {
  const doc = all.flatMap((b, bit) => words(b.shown ?? b.text).map((x) => ({ ...x, bit })));
  const said = doc.map((x) => x.w);
  const where = new Map<string, number[]>();
  said.forEach((w, n) => {
    const had = where.get(w);
    if (had) had.push(n);
    else where.set(w, [n]);
  });
  const after = words(from.text.slice(0, 4000)).map((x) => x.w);
  const before = words((from.before ?? '').slice(-600)).map((x) => x.w);
  let found = -1;
  // The first word chosen may not be said (it's in code): then the first run of words after it that is.
  for (let k = 0; k < after.length && found < 0; k++) {
    let best = k ? 2 : after.length + before.length > 1 ? 1 : 0;
    for (const n of where.get(after[k] ?? '') ?? []) {
      const score =
        alike(after, k, said, n, 1) + (k ? 0 : alike(before, before.length - 1, said, n - 1, -1));
      if (score > best) {
        best = score;
        found = n;
      }
    }
  }
  const hit = doc[found];
  const bit = hit && all[hit.bit];
  if (!hit || !bit) return null;
  const head = bit.text.slice(0, hit.at);
  // From the first word of a list item is from its number, and from anywhere in a table's row is from its start: a
  // lone cell says nothing.
  const whole = bit.shown !== undefined || /^(\d+: )?(Done: )?\P{L}*$/u.test(head);
  // An opening quote or bracket belongs with the word after it.
  const at = whole ? 0 : hit.at - (/[^\s\p{L}\p{N}]*$/u.exec(head)?.[0].length ?? 0);
  return [
    ...all.slice(0, hit.bit),
    ...(at ? [{ ...bit, text: bit.text.slice(0, at).trim() }] : []),
    { ...bit, text: bit.text.slice(at), fresh: true },
    ...all.slice(hit.bit + 1),
  ];
}

/** The text as pieces to say in turn; none when there's nothing to read (only code, say). */
export function pieces(md: string): Piece[] {
  return reading(md)?.pieces ?? [];
}

/** The pieces, and which to start at; null when `from` isn't in what's read. All are there, to go back to. */
export function reading(md: string, from?: From): { pieces: Piece[]; start: number } | null {
  const all = from ? begin(bits(md), from) : bits(md);
  if (!all) return null;
  const groups: { text: string; last: Bit['kind']; fresh?: boolean; table?: number }[] = [];
  for (const b of all) {
    const g = b.fresh ? undefined : groups[groups.length - 1];
    const fits = g && g.text.length + b.text.length < MOST;
    // A heading or a short line goes with what follows it; so do list items with each other and with the line
    // that introduces them. A heading always starts afresh, unless it's under another. A table's rows go only with
    // each other and their heading, so that all of it can be passed over.
    const joins =
      fits &&
      (g.last === 'heading' ||
        (b.kind === 'row'
          ? g.table === b.table
          : b.kind !== 'heading' &&
            g.last !== 'row' &&
            (b.kind === 'item' || g.text.length < SHORT)));
    if (joins && g) {
      g.text += ` ${b.text}`;
      g.last = b.kind;
      if (b.table) g.table = b.table;
    } else
      groups.push({
        text: b.text,
        last: b.kind,
        ...(b.fresh ? { fresh: true } : {}),
        ...(b.table ? { table: b.table } : {}),
      });
  }
  const out: Piece[] = [];
  let start = 0;
  groups.forEach((g, i) => {
    if (g.fresh) start = out.length;
    const parts = cut(g.text);
    const on = g.table !== undefined && groups[i + 1]?.table === g.table;
    parts.forEach((text, n) => {
      const gap = on || n < parts.length - 1 ? 0.35 : 0.7;
      out.push({ text, gap, ...(g.table ? { table: g.table } : {}) });
    });
  });
  return { pieces: out, start };
}

/** For each piece, where Next goes: the one after, or past the table it's in when something follows that. */
export function onward(list: Piece[]): number[] {
  return list.map((p, i) => {
    let n = i + 1;
    while (p.table && list[n]?.table === p.table) n++;
    return n < list.length ? n : i + 1;
  });
}
