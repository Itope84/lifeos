import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SearchHit } from '@lifeos/shared';

/** Something the person can search: a note, or a chat. */
export interface Findable {
  where: string;
  kind: NonNullable<SearchHit['kind']>;
  title: string;
  text: string;
  /** When it last changed. */
  at: string;
}

const wordsOf = (q: string) => [
  ...new Set(
    q
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w.length > 1),
  ),
];

/**
 * The apps' search box: every word must be somewhere in it, its name counts most, and among equals the newest is first.
 * When nothing has every word, what has some of them. (Agents search with Notebooks.search, by how often words occur.)
 */
export function find(query: string, docs: Iterable<Findable>, limit = 30): SearchHit[] {
  const words = wordsOf(query);
  if (!words.length) return [];
  const phrase = query.trim().toLowerCase().replace(/\s+/g, ' ');
  const hits: (SearchHit & { at: string; all: boolean })[] = [];
  for (const d of docs) {
    const title = d.title.toLowerCase();
    const text = d.text.toLowerCase();
    const found = words.filter((w) => title.includes(w) || text.includes(w));
    if (!found.length) continue;
    const all = found.length === words.length;
    const score = all
      ? 1 +
        (title.includes(phrase) ? 8 : 0) +
        (words.every((w) => title.includes(w)) ? 4 : 0) +
        (text.includes(phrase) ? 2 : 0)
      : found.length / (words.length + 1);
    hits.push({
      where: d.where,
      kind: d.kind,
      title: d.title,
      path: '',
      at: d.at,
      score,
      all,
      snippet: snippet(d.text, text, [phrase, ...found]),
    });
  }
  const best = hits.some((h) => h.all) ? hits.filter((h) => h.all) : hits;
  return best
    .sort((a, b) => b.score - a.score || b.at.localeCompare(a.at))
    .slice(0, limit)
    .map(({ all: _, ...h }) => h);
}

/** A note as it reads: without its own name on top, and with files by their names rather than how they're written. */
export const plainNote = (text: string) =>
  text
    .replace(/^\s*#[ \t]+.*\n*/, '')
    .replace(/!\[([^\]]*)\]\([^)\s]*\)/g, '$1')
    .replace(
      /```file\n([\s\S]*?)```/g,
      (_, card: string) => /^title:\s*(.+)$/m.exec(card)?.[1] ?? '',
    );

/** The words around the first match, as plain text; how it starts when only its name matched. */
function snippet(text: string, lower: string, looking: string[]) {
  const at = looking.map((w) => lower.indexOf(w)).find((i) => i >= 0) ?? 0;
  const from = Math.max(0, at - 60);
  const cut = text
    .slice(from, from + 240)
    .replace(/```[\w-]*|[#*_>`|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return from > 0 ? `…${cut}` : cut;
}

/** Past chats as something to search, one each: what was said, then the facts kept. */
export function* chatsToFind(chatsDir: string, query: string): Generator<Findable> {
  const words = wordsOf(query);
  if (!words.length || !existsSync(chatsDir)) return;
  for (const id of readdirSync(chatsDir)) {
    const read = (f: string) => {
      const p = join(chatsDir, id, f);
      return existsSync(p) ? readFileSync(p, 'utf8') : '';
    };
    const meta = read('chat.json');
    if (!meta) continue;
    const chat = JSON.parse(meta) as { title: string; kind: Findable['kind']; updatedAt: string };
    const raw = read('items.jsonl');
    const log = read('log.md');
    // Most chats have none of the words: tell before taking the transcript apart.
    const lower = `${chat.title}\n${raw}\n${log}`.toLowerCase();
    if (!words.some((w) => lower.includes(w))) continue;
    const said = raw
      .split('\n')
      .filter(Boolean)
      .flatMap((l) => {
        const it = JSON.parse(l) as { role: string; text: string };
        return it.role === 'user' || it.role === 'assistant' ? [it.text] : [];
      });
    yield {
      where: `chat ${id}`,
      kind: chat.kind,
      title: chat.title,
      text: [...said, log].join('\n'),
      at: chat.updatedAt ?? '',
    };
  }
}
