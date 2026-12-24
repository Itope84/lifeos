/**
 * The person's own edits to a page (page.md, pages/*.md): ticking a checklist item, filling in an input block,
 * rewriting one section. What they enter lives in the page itself, so the agent reads it like any other text.
 * Everything here is pure (markdown in, markdown out) and finds its target by content, not by line number: the
 * agent may have rewritten the page since the person opened it.
 */

import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FENCE = /^\s*(`{3,}|~{3,})/;
const CHECK = /^(\s*(?:[-*+]|\d+[.)])\s+)\[([ xX])\](\s+)(.*)$/;
const ITEM = /^\s*([-*+]|\d+[.)])\s+/;
// As the apps' parsers read headings (trailing #s and all), so both sides name a section the same way.
const HEADING = /^(#{1,6})\s+(.*)$/;

/** Lines outside fences, math and <details>, with their index: the lines the page's own parsers treat as text. */
function textLines(lines: string[]): number[] {
  const out: number[] = [];
  let fence: string | null = null;
  let math = false;
  let details = false;
  // Front matter is not page text.
  let i = 0;
  if (lines[0] === '---') {
    const end = lines.indexOf('---', 1);
    if (end > 0) i = end + 1;
  }
  for (; i < lines.length; i++) {
    const l = lines[i] ?? '';
    if (fence) {
      if (new RegExp(`^\\s*${fence[0] === '`' ? '`' : '~'}{${fence.length},}\\s*$`).test(l))
        fence = null;
      continue;
    }
    if (math) {
      if (l.trimEnd().endsWith('$$') || l.trimEnd().endsWith('\\]')) math = false;
      continue;
    }
    if (details) {
      if (/<\/details>/.test(l)) details = false;
      continue;
    }
    const f = FENCE.exec(l);
    if (f) {
      fence = f[1] ?? '```';
      continue;
    }
    const m = /^\s*(\$\$|\\\[)/.exec(l);
    if (m) {
      const rest = l.trim().slice(2).trimEnd();
      if (!(rest.endsWith('$$') || rest.endsWith('\\]'))) math = true;
      continue;
    }
    if (/^\s*<details/.test(l)) {
      if (!/<\/details>/.test(l)) details = true;
      continue;
    }
    out.push(i);
  }
  return out;
}

const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

/**
 * Ticks or unticks a checklist item (`- [ ] text`). `text` is the item as the app shows it (continuation lines
 * joined with a space); `nth` picks among items with the same text. Null when there's no such item.
 */
export function setCheck(
  md: string,
  item: { text: string; nth?: number; checked: boolean },
): string | null {
  const lines = md.split('\n');
  const want = norm(item.text);
  let seen = 0;
  const text = textLines(lines);
  for (let k = 0; k < text.length; k++) {
    const i = text[k] as number;
    const m = CHECK.exec(lines[i] ?? '');
    if (!m) continue;
    // The item's full text: its line plus indented continuation lines, as the app's list parser joins them.
    let full = m[4] ?? '';
    for (let j = i + 1; j < lines.length; j++) {
      const l = lines[j] ?? '';
      if (ITEM.test(l) || !/^\s{2,}\S/.test(l)) break;
      full += ` ${l.trim()}`;
    }
    if (norm(full) !== want) continue;
    if (seen++ !== (item.nth ?? 0)) continue;
    lines[i] = `${m[1]}[${item.checked ? 'x' : ' '}]${m[3]}${m[4]}`;
    return lines.join('\n');
  }
  return null;
}

/** An input block's value as stored: a JSON string, or the raw text if the agent wrote it bare. */
export function readValue(raw: string): string {
  const v = raw.trim();
  if (v.startsWith('"'))
    try {
      const s = JSON.parse(v);
      if (typeof s === 'string') return s;
    } catch {
      // Not JSON after all: fall through to the raw text.
    }
  return v;
}

/**
 * Fills in an input block (```input <name> … ```): sets its `value:` line, adding one if it has none. A block
 * is found by its name, or for an unnamed one by its label; `nth` picks among matches. Null when there's none.
 */
export function setInput(
  md: string,
  input: { name: string; label?: string; nth?: number; value: string },
): string | null {
  const lines = md.split('\n');
  let seen = 0;
  for (let i = 0; i < lines.length; i++) {
    const f = /^(\s*)(`{3,}|~{3,})input(?:\s+([\w-]+))?\s*$/.exec(lines[i] ?? '');
    if (!f) continue;
    const mark = f[2] ?? '```';
    const close = new RegExp(`^\\s*${mark[0] === '`' ? '`' : '~'}{${mark.length},}\\s*$`);
    let end = i + 1;
    while (end < lines.length && !close.test(lines[end] ?? '')) end++;
    const label = lines
      .slice(i + 1, end)
      .map((l) => /^\s*label\s*:(.*)$/.exec(l)?.[1])
      .find((l) => l !== undefined);
    const match = input.name
      ? f[3] === input.name
      : !f[3] && (input.label === undefined || norm(readValue(label ?? '')) === norm(input.label));
    if (!match || seen++ !== (input.nth ?? 0)) {
      i = end;
      continue;
    }
    const line = `${f[1]}value: ${JSON.stringify(input.value)}`;
    const at = lines.slice(i + 1, end).findIndex((l) => /^\s*value\s*:/.test(l));
    if (at >= 0) lines[i + 1 + at] = line;
    else lines.splice(end, 0, line);
    return lines.join('\n');
  }
  return null;
}

interface Section {
  heading: string;
  /** Which of the sections with this heading text (0 for the first). */
  nth: number;
  start: number;
  /** One past its last line. */
  end: number;
}

/** The page's sections: each heading (outside fences) to the next heading of any level. */
export function sections(md: string): Section[] {
  const lines = md.split('\n');
  const heads = textLines(lines).filter((i) => HEADING.test(lines[i] ?? ''));
  const count = new Map<string, number>();
  return heads.map((start, k) => {
    const heading = norm(HEADING.exec(lines[start] ?? '')?.[2] ?? '');
    const nth = count.get(heading) ?? 0;
    count.set(heading, nth + 1);
    return { heading, nth, start, end: heads[k + 1] ?? lines.length };
  });
}

function find(md: string, heading: string, nth = 0) {
  return sections(md).find((s) => s.heading === norm(heading) && s.nth === nth);
}

/** A section's markdown (heading line included, trailing blank lines left out), or null. */
export function getSection(md: string, heading: string, nth = 0): string | null {
  const s = find(md, heading, nth);
  if (!s) return null;
  return md.split('\n').slice(s.start, s.end).join('\n').replace(/\s+$/, '');
}

/**
 * Replaces a section with the person's version. `base` is the section as they started editing it: if the page's
 * copy no longer matches (the agent changed it meanwhile), nothing is written and the current text comes back.
 */
export function replaceSection(
  md: string,
  edit: { heading: string; nth?: number; base: string; text: string },
): { md: string } | { conflict: true; current: string | null } {
  const current = getSection(md, edit.heading, edit.nth);
  if (current === null || current !== edit.base.replace(/\s+$/, ''))
    return { conflict: true, current };
  const s = find(md, edit.heading, edit.nth) as Section;
  const lines = md.split('\n');
  // Keep the blank lines that separated it from what follows.
  let keep = s.end;
  while (keep > s.start && !(lines[keep - 1] ?? '').trim()) keep--;
  const body = edit.text.replace(/\s+$/, '');
  lines.splice(s.start, keep - s.start, ...(body ? body.split('\n') : []));
  return { md: lines.join('\n') };
}

// What the person changed since the agent's last turn, kept beside the chat so the next turn can be told.

const EDITS = '.page-edits.json';

/** Notes one edit ("ticked "Passport" on page.md") for the agent's next turn. */
export function notePageEdit(folder: string, what: string) {
  const file = join(folder, EDITS);
  let list: string[] = [];
  try {
    list = JSON.parse(readFileSync(file, 'utf8')) as string[];
  } catch {
    list = [];
  }
  // The same change twice (ticked, unticked, ticked) is one line; keep the latest.
  list = [...list.filter((l) => l !== what), what].slice(-30);
  writeFileSync(file, JSON.stringify(list));
}

/** The edits since the last turn, as one line for the agent, and forgets them. Empty when there are none. */
export function takePageEdits(folder: string): string {
  const file = join(folder, EDITS);
  if (!existsSync(file)) return '';
  let list: string[] = [];
  try {
    list = JSON.parse(readFileSync(file, 'utf8')) as string[];
  } catch {
    list = [];
  }
  rmSync(file, { force: true });
  if (!list.length) return '';
  return `Since your last turn I edited the page myself: ${list.join('; ')}. Read the page again before relying on it.`;
}
