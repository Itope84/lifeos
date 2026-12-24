import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { NoteFamily, NoteSummary, SearchHit } from '@lifeos/shared';

/** One line about a note, from the helper model. */
export type Summarise = (title: string, text: string) => Promise<string>;

/** The notes agents work with too. The person's private ones are kept apart, encrypted (private.ts). */
type Scope = 'mine' | 'shared';

/** A whole notebook in memory, on its way into or out of being private. */
export interface Pack {
  text: string;
  updatedAt: string;
  notes: { name: string; text: string; updatedAt: string }[];
  /** By their paths in the notebook's own folder. */
  files: { path: string; bytes: Buffer; updatedAt: string }[];
}

/** A note's name: letters, digits, - and _; a sub-note is "<notebook>~<note>", kept in the notebook's folder. */
const SLUG = /^[\w-]+(~[\w-]+)?$/;
const PLAIN = /^[\w-]+$/;

/** "mine/garden", "mine/garden/tools" or "mine/garden~tools", with or without .md, or a lifeos://note/ link to one. */
export function noteRef(input: unknown): { scope: Scope; slug: string } | undefined {
  const m = /^(?:lifeos:\/\/note\/)?(mine|shared)\/([\w-]+)(?:[/~]([\w-]+))?(?:\.md)?$/.exec(
    String(input ?? '').trim(),
  );
  return m
    ? { scope: m[1] as Scope, slug: m[3] ? `${m[2]}~${m[3]}` : (m[2] as string) }
    : undefined;
}

/** How a link to a note is written. */
export const noteLink = (scope: string, slug: string) =>
  `lifeos://note/${scope}/${slug.replace('~', '/')}`;

/**
 * What a note's live blocks and files belong to. They sit in the notebook's folder, and the apps ask for them where
 * they'd ask for a chat's: /api/chats/note~mine~garden/…. A chat's id never has a ~.
 */
export function noteHost(id: string): { scope: Scope; slug: string } | undefined {
  const m = /^note~(mine|shared)~([\w-]+)$/.exec(id);
  return m ? { scope: m[1] as Scope, slug: m[2] as string } : undefined;
}
export const hostOf = (n: { scope: string; slug: string }) =>
  `note~${n.scope}~${n.slug.split('~')[0]}`;

/** Where notes are, for a person's folder (<data>/<person>). */
export const notesDir = (personDir: string, scope: Scope) =>
  join(scope === 'mine' ? personDir : join(dirname(personDir), 'shared'), 'notebooks');

/**
 * Notebooks are markdown files: the person's own in <person>/notebooks, the household's in <data>/shared/notebooks.
 * Each has a one-line summary (kept in .summaries.json beside them, refreshed when the file changes), which is what
 * agents and the list see; the text is read only when it matters. A notebook can hold sub-notes: files in a folder of
 * the same name (garden.md, garden/tools.md), one level deep.
 */
export class Notebooks {
  private pending = new Set<string>();

  constructor(
    private personDir: string,
    private sharedDir: string,
    private summarise?: Summarise,
    private onChange?: () => void,
  ) {
    mkdirSync(this.dir('mine'), { recursive: true });
    mkdirSync(this.dir('shared'), { recursive: true });
  }

  dir(scope: Scope) {
    return scope === 'mine' ? join(this.personDir, 'notebooks') : join(this.sharedDir, 'notebooks');
  }

  path(scope: Scope, slug: string) {
    if (!SLUG.test(slug)) throw new Error('Bad note name');
    return join(this.dir(scope), `${slug.replace('~', '/')}.md`);
  }

  private summaries(scope: Scope): Record<string, { mtime: number; summary: string }> {
    const f = join(this.dir(scope), '.summaries.json');
    return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {};
  }

  /** Every note in a scope, sub-notes included. */
  private files(scope: Scope): { slug: string; full: string }[] {
    const dir = this.dir(scope);
    return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
      if (d.isFile() && d.name.endsWith('.md'))
        return [{ slug: d.name.slice(0, -3), full: join(dir, d.name) }];
      if (!d.isDirectory() || !PLAIN.test(d.name)) return [];
      return this.subs(scope, d.name).map((s) => ({ slug: s, full: this.path(scope, s) }));
    });
  }

  private subs(scope: Scope, top: string): string[] {
    const dir = join(this.dir(scope), top);
    return existsSync(dir)
      ? readdirSync(dir)
          .filter((f) => f.endsWith('.md') && PLAIN.test(f.slice(0, -3)))
          .map((f) => `${top}~${f.slice(0, -3)}`)
      : [];
  }

  /** When a note here last changed, to tell whether an agent's turn wrote in one. */
  newest(): number {
    return Math.max(
      0,
      ...(['mine', 'shared'] as const).flatMap((s) =>
        this.files(s).map((f) => statSync(f.full).mtimeMs),
      ),
    );
  }

  /** A note's place in its notebook: its sub-notes (newest first), or the notebook it's in. */
  family(scope: Scope, slug: string): NoteFamily {
    const [top, sub] = slug.split('~') as [string, string?];
    const brief = (s: string) => {
      const full = this.path(scope, s);
      return {
        id: `${scope}/${s}`,
        title: titleOf(readFileSync(full, 'utf8'), s),
        updatedAt: new Date(statSync(full).mtimeMs).toISOString(),
      };
    };
    if (sub) return existsSync(this.path(scope, top)) ? { parent: brief(top) } : {};
    const notes = this.subs(scope, top).map(brief);
    return notes.length
      ? { notes: notes.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) }
      : {};
  }

  list(): (NoteSummary & { scope: Scope })[] {
    const out: (NoteSummary & { scope: Scope })[] = [];
    for (const scope of ['mine', 'shared'] as const) {
      const sums = this.summaries(scope);
      const files = this.files(scope);
      for (const { slug, full } of files) {
        const mtime = statSync(full).mtimeMs;
        const text = readFileSync(full, 'utf8');
        const known = sums[slug];
        if (!known || known.mtime < mtime) this.refresh(scope, slug, text, mtime);
        out.push({
          id: `${scope}/${slug}`,
          scope,
          slug,
          title: titleOf(text, slug),
          summary: known?.summary ?? firstLine(text),
          updatedAt: new Date(mtime).toISOString(),
          path: full,
          ...(files.some((f) => slug.startsWith(`${f.slug}~`))
            ? { parent: `${scope}/${slug.split('~')[0]}` }
            : {}),
        });
      }
    }
    return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  /** Summarise a changed note in the background (one helper call per change). */
  private refresh(scope: Scope, slug: string, text: string, mtime: number) {
    const key = `${scope}/${slug}`;
    if (!this.summarise || this.pending.has(key) || !text.trim()) return;
    this.pending.add(key);
    this.summarise(titleOf(text, slug), text.slice(0, 12_000))
      .then((summary) => {
        // Deleted or made private meanwhile: nothing about it stays behind.
        if (!existsSync(this.path(scope, slug))) return;
        const sums = this.summaries(scope);
        const line = (summary.trim().split('\n')[0] ?? '').replace(/^note\s+"[^"]*":\s*/i, '');
        sums[slug] = { mtime, summary: line };
        writeFileSync(
          join(this.dir(scope), '.summaries.json'),
          `${JSON.stringify(sums, null, 1)}\n`,
        );
        this.onChange?.();
      })
      .catch((e) => console.error(`Summary of ${key} failed: ${(e as Error).message}`))
      .finally(() => this.pending.delete(key));
  }

  /**
   * A file beside the notes (a picture a note shows as ![…](rel), a gallery it links to), by its path relative to
   * the notebook folder, or to its own notebook's when that's given. Never outside it, never hidden files
   * (.summaries.json, .trash).
   */
  file(scope: Scope, rel: string, notebook?: string): string | undefined {
    const own = notebook && this.file(scope, `${notebook}/${rel.replace(/^\.\//, '')}`);
    if (own) return own;
    const dir = resolve(this.dir(scope));
    const clean = rel.replace(/^\.\//, '');
    if (!clean || clean.split('/').some((s) => s.startsWith('.'))) return undefined;
    const full = resolve(dir, clean);
    if (!full.startsWith(`${dir}/`) || !existsSync(full) || !statSync(full).isFile())
      return undefined;
    return full;
  }

  read(scope: Scope, slug: string): string | undefined {
    const p = this.path(scope, slug);
    return existsSync(p) ? readFileSync(p, 'utf8') : undefined;
  }

  write(scope: Scope, slug: string, text: string) {
    const p = this.path(scope, slug);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, text.endsWith('\n') ? text : `${text}\n`);
    this.onChange?.();
  }

  /** Moves a note to .trash (kept, out of sight) and forgets its summary; a notebook takes its sub-notes along. */
  remove(scope: Scope, slug: string): boolean {
    const p = this.path(scope, slug);
    if (!existsSync(p)) return false;
    const trash = join(this.dir(scope), '.trash');
    mkdirSync(trash, { recursive: true });
    const at = Date.now();
    const subs = slug.includes('~') ? [] : this.subs(scope, slug);
    const sums = this.summaries(scope);
    for (const s of [slug, ...subs]) {
      renameSync(this.path(scope, s), join(trash, `${s}-${at}.md`));
      delete sums[s];
    }
    // Its live blocks and what was attached to it go too. Other files stay: another note may show them.
    if (!slug.includes('~'))
      for (const d of ['blocks', '.blocks', 'attachments']) {
        const from = join(this.dir(scope), slug, d);
        if (existsSync(from))
          renameSync(from, join(trash, `${slug}-${at}-${d.replace('.', 'shown-')}`));
      }
    writeFileSync(join(this.dir(scope), '.summaries.json'), `${JSON.stringify(sums, null, 1)}\n`);
    this.onChange?.();
    return true;
  }

  /** A new note, or a sub-note of the notebook `within`. */
  create(title: string, text: string, scope: Scope = 'mine', within?: string): string {
    const slug = this.nameFor(title, scope, within);
    this.write(scope, slug, `# ${title}\n\n${text}`);
    return slug;
  }

  /** A free name for a note with this title. */
  private nameFor(title: string, scope: Scope, within?: string): string {
    const name =
      title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 40) || 'note';
    const base = within ? `${within}~${name}` : name;
    let slug = base;
    for (let i = 2; existsSync(this.path(scope, slug)); i++) slug = `${base}-${i}`;
    return slug;
  }

  /** Keeps a file in the notebook's folder and shows it at the end of the note; the note's new text. */
  attach(scope: Scope, slug: string, name: string, title: string, bytes: Uint8Array): string {
    const text = this.read(scope, slug);
    if (text === undefined) throw new Error('No such note');
    const dir = join(this.dir(scope), slug.split('~')[0] as string, 'attachments');
    mkdirSync(dir, { recursive: true });
    const dot = name.lastIndexOf('.');
    let as = name;
    for (let n = 2; existsSync(join(dir, as)); n++)
      as = dot > 0 ? `${name.slice(0, dot)}-${n}${name.slice(dot)}` : `${name}-${n}`;
    writeFileSync(join(dir, as), bytes);
    const next = withFile(text, `attachments/${as}`, title);
    this.write(scope, slug, next);
    return next;
  }

  /** Whether it has live blocks, which agents made and read. */
  hasBlocks(scope: Scope, slug: string) {
    return existsSync(join(this.dir(scope), slug, 'blocks'));
  }

  /** Everything in a notebook, with the files from elsewhere that its notes show. */
  pack(scope: Scope, slug: string): Pack | undefined {
    const text = this.read(scope, slug);
    if (text === undefined || slug.includes('~')) return undefined;
    const at = (full: string) => new Date(statSync(full).mtimeMs).toISOString();
    const notes = this.subs(scope, slug).map((s) => ({
      name: s.split('~')[1] as string,
      text: this.read(scope, s) as string,
      updatedAt: at(this.path(scope, s)),
    }));
    const root = join(this.dir(scope), slug);
    const own = existsSync(root)
      ? readdirSync(root, { recursive: true, withFileTypes: true })
          .filter((d) => d.isFile())
          .map((d) => join(d.parentPath, d.name))
          .filter((f) => !(dirname(f) === root && f.endsWith('.md')))
      : [];
    const files = new Map(own.map((f) => [f.slice(root.length + 1), f]));
    for (const t of [text, ...notes.map((n) => n.text)])
      for (const m of t.matchAll(/\]\(([^)\s]+)\)|^\s*path:[ \t]*(.+)$/gm)) {
        const rel = (m[1] ?? m[2] ?? '').trim().replace(/^\.\//, '');
        const full = this.file(scope, rel, slug);
        if (full && !full.endsWith('.md') && !own.includes(full)) files.set(rel, full);
      }
    return {
      text,
      updatedAt: at(this.path(scope, slug)),
      notes,
      files: [...files].map(([path, f]) => ({ path, bytes: readFileSync(f), updatedAt: at(f) })),
    };
  }

  /** Puts a packed notebook here, named by its title. */
  unpack(pack: Pack, scope: Scope = 'mine'): string {
    const slug = this.nameFor(titleOf(pack.text, 'notebook'), scope);
    const place = (s: string, text: string, updatedAt: string) => {
      this.write(scope, s, text);
      utimesSync(this.path(scope, s), new Date(updatedAt), new Date(updatedAt));
    };
    place(slug, pack.text, pack.updatedAt);
    for (const n of pack.notes) place(this.nameFor(n.name, scope, slug), n.text, n.updatedAt);
    const root = join(this.dir(scope), slug);
    for (const f of pack.files) {
      const full = resolve(root, f.path);
      if (!full.startsWith(`${resolve(root)}/`)) continue;
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, f.bytes);
    }
    return slug;
  }

  /** Deletes a notebook and its folder outright, not to the bin (it's private now, and the bin can be read). */
  erase(scope: Scope, slug: string) {
    const sums = this.summaries(scope);
    for (const s of [slug, ...this.subs(scope, slug)]) delete sums[s];
    rmSync(this.path(scope, slug), { force: true });
    rmSync(join(this.dir(scope), slug), { recursive: true, force: true });
    writeFileSync(join(this.dir(scope), '.summaries.json'), `${JSON.stringify(sums, null, 1)}\n`);
    this.onChange?.();
  }

  /** A dictated or typed thought, kept as it was said; the morning run files it. */
  dump(text: string, now = new Date()) {
    const p = this.path('mine', 'inbox');
    if (!existsSync(p))
      writeFileSync(
        p,
        '# Inbox\n\nThoughts as they came. The morning run files them into notes.\n\n',
      );
    const stamp = now.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
    appendFileSync(p, `- ${stamp}: ${text.trim().replace(/\n+/g, ' ')}\n`);
    this.onChange?.();
  }

  /** Notebooks and past chats, by how many of the words they contain. */
  search(query: string, chatsDir?: string, limit = 8): SearchHit[] {
    const words = query
      .toLowerCase()
      .split(/\W+/)
      .filter((w) => w.length > 2);
    if (!words.length) return [];
    const hits: SearchHit[] = [];
    const consider = (where: string, title: string, path: string, text: string) => {
      const lower = text.toLowerCase();
      let score = 0;
      for (const w of words) score += lower.split(w).length - 1;
      if (!score) return;
      const at = Math.max(0, lower.indexOf(words.find((w) => lower.includes(w)) ?? '') - 80);
      hits.push({
        where,
        title,
        path,
        score,
        snippet: text
          .slice(at, at + 240)
          .replace(/\s+/g, ' ')
          .trim(),
      });
    };
    for (const n of this.list())
      consider(`notebook ${n.id}`, n.title, n.path, readFileSync(n.path, 'utf8'));
    if (chatsDir && existsSync(chatsDir))
      for (const id of readdirSync(chatsDir)) {
        const dir = join(chatsDir, id);
        const meta = join(dir, 'chat.json');
        if (!existsSync(meta)) continue;
        const title = (JSON.parse(readFileSync(meta, 'utf8')) as { title: string }).title;
        for (const f of ['log.md', 'items.jsonl']) {
          const p = join(dir, f);
          if (!existsSync(p)) continue;
          const raw = readFileSync(p, 'utf8');
          const text =
            f === 'items.jsonl'
              ? raw
                  .split('\n')
                  .filter(Boolean)
                  .map((l) => {
                    const it = JSON.parse(l) as { role: string; text: string };
                    return it.role === 'user' || it.role === 'assistant' ? it.text : '';
                  })
                  .join('\n')
              : raw;
          consider(`chat ${id}`, title, p, text);
        }
      }
    return hits.sort((a, b) => b.score - a.score).slice(0, limit);
  }
}

export function titleOf(text: string, slug: string) {
  return (
    /^#\s+(.+)$/m.exec(text)?.[1]?.trim() ?? (slug.split('~').pop() as string).replace(/-/g, ' ')
  );
}

export function firstLine(text: string) {
  return (
    text
      // A file that's only shown says nothing in a line of text.
      .replace(/```file\n[\s\S]*?```|!\[[^\]]*\]\([^)\s]+\)/g, '')
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith('#'))
      ?.slice(0, 140) ?? ''
  );
}

/** The note with a file shown at its end: a picture as itself, anything else as a card to open. */
export function withFile(text: string, path: string, title: string) {
  // Not HEIC: browsers can't draw it, so it's a card.
  const shown = /\.(png|jpe?g|gif|webp)$/i.test(path)
    ? `![](${path})`
    : `\`\`\`file\npath: ${path}\ntitle: ${title.replace(/[\r\n`]+/g, ' ')}\n\`\`\``;
  return `${text.trimEnd()}\n\n${shown}\n`;
}

/** A name a file can have in a note: markdown's links take no spaces or brackets. */
export const fileName = (name: string) =>
  name
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}._-]+/gu, '-')
    .replace(/^[.-]+|-+(?=\.)/g, '')
    .slice(-80) || 'file';
