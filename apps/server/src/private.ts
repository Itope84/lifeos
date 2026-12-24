/**
 * Private notebooks: the person's own, which no agent can read.
 *
 * Agents have a shell on this Mac, so hiding a file isn't enough: these are encrypted (AES-256-GCM) in
 * <person>/private, and the key is in the macOS Keychain beside the saved cards (secrets.ts). What's on disk and in
 * the data's git history says nothing, not even a title: names are random. They're a store of their own rather than a
 * flag on a note, so nothing that hands notes to an agent (lists, search, hints, summaries, the backstop) can reach one
 * by forgetting to check.
 *
 *   private/<id>/book.enc          the notebook's text, its sub-notes, and what its files are called
 *   private/<id>/attachments/<f>   one file each (kept out of git by the attachments/ rule, like any other)
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { NoteBrief, NoteFamily, NoteSummary } from '@lifeos/shared';
import { newId } from './db.ts';
import { firstLine, type Pack, titleOf, withFile } from './notebooks.ts';
import type { SecretStore } from './secrets.ts';

export class PrivateError extends Error {}

/** Why private notebooks don't open on the Mac itself: an agent's request would look the same. */
export const PRIVATE_ELSEWHERE =
  'Private notebooks only open on your phone or another device, at home or on Tailscale: not on the Mac itself, where agents run, nor through the outside-home address.';

interface Book {
  text: string;
  updatedAt: string;
  notes: Record<string, { text: string; updatedAt: string }>;
  files: { id: string; path: string; size: number; updatedAt: string }[];
}

const MAGIC = Buffer.from('LOP1');

/** `at` (where it's kept) is sealed in too, so one file can't be passed off as another. */
function seal(key: Buffer, at: string, plain: Buffer): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(at));
  const body = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([MAGIC, iv, c.getAuthTag(), body]);
}

function unseal(key: Buffer, at: string, sealed: Buffer): Buffer {
  try {
    if (!sealed.subarray(0, 4).equals(MAGIC)) throw new Error('Not one of ours');
    const d = createDecipheriv('aes-256-gcm', key, sealed.subarray(4, 16));
    d.setAAD(Buffer.from(at));
    d.setAuthTag(sealed.subarray(16, 32));
    return Buffer.concat([d.update(sealed.subarray(32)), d.final()]);
  } catch {
    throw new PrivateError('This private notebook can’t be opened: its key doesn’t match.');
  }
}

/** Written beside, then moved into place, so a crash can't leave half a notebook. */
function put(file: string, bytes: Buffer) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, bytes, { mode: 0o600 });
  renameSync(tmp, file);
}

const ID = /^[\w-]+$/;
const SLUG = /^[\w-]+(~[\w-]+)?$/;

/** The ids of someone's private notebooks, which is all that can be told without the key. */
export function privateIds(personDir: string): string[] {
  const dir = join(personDir, 'private');
  return existsSync(dir)
    ? readdirSync(dir).filter((d) => ID.test(d) && existsSync(join(dir, d, 'book.enc')))
    : [];
}

/**
 * The person's key, made with their first private notebook. The Keychain says "not there" and "can't say right now" the
 * same way, so a missing key is never replaced while there's something only the old one opens.
 */
export async function privateKey(
  keys: SecretStore,
  personId: string,
  personDir: string,
): Promise<Buffer> {
  const account = `private-notebooks:${personId}`;
  const read = async () => {
    const k = Buffer.from((await keys.get(account))?.key ?? '', 'base64');
    return k.length === 32 ? k : null;
  };
  const have = await read();
  if (have) return have;
  if (privateIds(personDir).length)
    throw new PrivateError(
      'Your private notebooks are locked: this Mac’s Keychain isn’t giving up their key.',
    );
  const key = randomBytes(32);
  await keys.set(account, { key: key.toString('base64') });
  // Nothing is written with a key that wasn't kept.
  if (!(await read())?.equals(key))
    throw new PrivateError('The key for private notebooks couldn’t be saved in the Keychain.');
  return key;
}

export class PrivateNotebooks {
  private dir: string;

  constructor(
    personDir: string,
    private key: Buffer,
    private onChange?: () => void,
  ) {
    this.dir = join(personDir, 'private');
  }

  private split(slug: string): [string, string | undefined] {
    if (!SLUG.test(slug)) throw new PrivateError('No such note');
    return slug.split('~') as [string, string | undefined];
  }

  private book(id: string): Book | undefined {
    const file = join(this.dir, id, 'book.enc');
    if (!ID.test(id) || !existsSync(file)) return undefined;
    return JSON.parse(unseal(this.key, `${id}/book`, readFileSync(file)).toString('utf8')) as Book;
  }

  private save(id: string, book: Book) {
    put(
      join(this.dir, id, 'book.enc'),
      seal(this.key, `${id}/book`, Buffer.from(JSON.stringify(book))),
    );
    this.onChange?.();
  }

  /** Every note, sub-notes included, newest first, with its text (for the list and for search). */
  all(): (NoteSummary & { text: string })[] {
    return privateIds(join(this.dir, '..'))
      .flatMap((id) => {
        const b = this.book(id);
        if (!b) return [];
        const row = (slug: string, n: { text: string; updatedAt: string }, parent?: string) => ({
          id: `private/${slug}`,
          scope: 'private' as const,
          slug,
          title: titleOf(n.text, 'Untitled'),
          // No helper model here: the first line of it is the summary.
          summary: firstLine(n.text),
          updatedAt: n.updatedAt,
          path: '',
          text: n.text,
          ...(parent ? { parent } : {}),
        });
        return [
          row(id, b),
          ...Object.entries(b.notes).map(([s, n]) => row(`${id}~${s}`, n, `private/${id}`)),
        ];
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  read(slug: string): string | undefined {
    const [id, sub] = this.split(slug);
    const b = this.book(id);
    return sub ? b?.notes[sub]?.text : b?.text;
  }

  family(slug: string): NoteFamily {
    const [id, sub] = this.split(slug);
    const b = this.book(id);
    if (!b) return {};
    const brief = (s: string, n: { text: string; updatedAt: string }): NoteBrief => ({
      id: `private/${s}`,
      title: titleOf(n.text, 'Untitled'),
      updatedAt: n.updatedAt,
    });
    if (sub) return { parent: brief(id, b) };
    const notes = Object.entries(b.notes).map(([s, n]) => brief(`${id}~${s}`, n));
    return notes.length
      ? { notes: notes.sort((x, y) => y.updatedAt.localeCompare(x.updatedAt)) }
      : {};
  }

  write(slug: string, text: string) {
    const [id, sub] = this.split(slug);
    const b = this.book(id);
    if (!b || (sub && !b.notes[sub])) throw new PrivateError('No such note');
    const n = { text: text.endsWith('\n') ? text : `${text}\n`, updatedAt: now() };
    if (sub) b.notes[sub] = n;
    else Object.assign(b, n);
    this.save(id, b);
  }

  /** A new notebook, or a note in the notebook `within`. */
  create(title: string, text: string, within?: string): string {
    const n = { text: `# ${title}\n\n${text}`, updatedAt: now() };
    if (within) {
      const b = this.book(within);
      if (!b) throw new PrivateError('No such notebook');
      const sub = newId(6);
      b.notes[sub] = n;
      this.save(within, b);
      return `${within}~${sub}`;
    }
    const id = newId(9);
    this.save(id, { ...n, notes: {}, files: [] });
    return id;
  }

  /** To private/.trash, still encrypted; a sub-note just goes. */
  remove(slug: string): boolean {
    const [id, sub] = this.split(slug);
    const b = this.book(id);
    if (!b || (sub && !b.notes[sub])) return false;
    if (sub) {
      delete b.notes[sub];
      this.save(id, b);
      return true;
    }
    const trash = join(this.dir, '.trash');
    mkdirSync(trash, { recursive: true });
    renameSync(join(this.dir, id), join(trash, `${id}-${Date.now()}`));
    this.onChange?.();
    return true;
  }

  /** Keeps a file with the notebook and shows it at the end of the note; the note's new text. */
  attach(slug: string, name: string, title: string, bytes: Buffer): string {
    const [id, sub] = this.split(slug);
    const b = this.book(id);
    const note = sub ? b?.notes[sub] : b;
    if (!b || !note) throw new PrivateError('No such note');
    let path = `attachments/${name}`;
    const dot = name.lastIndexOf('.');
    for (let n = 2; b.files.some((f) => f.path === path); n++)
      path = `attachments/${dot > 0 ? `${name.slice(0, dot)}-${n}${name.slice(dot)}` : `${name}-${n}`}`;
    this.keep(id, b, path, bytes);
    note.text = withFile(note.text, path, title);
    note.updatedAt = now();
    this.save(id, b);
    return note.text;
  }

  private keep(id: string, b: Book, path: string, bytes: Buffer, updatedAt = now()) {
    const f = newId(9);
    put(join(this.dir, id, 'attachments', f), seal(this.key, `${id}/${f}`, bytes));
    b.files.push({ id: f, path, size: bytes.length, updatedAt });
  }

  /** A file a note shows, by the path it's written with; read only when `bytes` is called. */
  file(slug: string, rel: string) {
    const [id] = this.split(slug);
    const path = rel.replace(/^\.\//, '');
    const files = this.book(id)?.files ?? [];
    // Also as it was written before the notebook was made private: "garden/bed.jpg" for its own bed.jpg.
    const f =
      files.find((x) => x.path === path) ??
      files.find((x) => x.path === path.slice(path.indexOf('/') + 1));
    if (!f) return undefined;
    const at = join(this.dir, id, 'attachments', f.id);
    return {
      path: f.path,
      name: basename(f.path),
      size: f.size,
      updatedAt: f.updatedAt,
      bytes: () => unseal(this.key, `${id}/${f.id}`, readFileSync(at)),
    };
  }

  /** Takes in a whole notebook, and checks it reads back the same before anyone deletes the readable one. */
  take(pack: Pack): string {
    const id = newId(9);
    const b: Book = { text: pack.text, updatedAt: pack.updatedAt, notes: {}, files: [] };
    // Sub-notes' names say what they are, so they get new ones too.
    for (const n of pack.notes) b.notes[newId(6)] = { text: n.text, updatedAt: n.updatedAt };
    for (const f of pack.files) this.keep(id, b, f.path, f.bytes, f.updatedAt);
    this.save(id, b);
    const same =
      this.read(id) === pack.text &&
      pack.files.every((f) => this.file(id, f.path)?.bytes().equals(f.bytes));
    if (!same) {
      this.erase(id);
      throw new PrivateError('It couldn’t be made private; nothing was changed.');
    }
    return id;
  }

  pack(id: string): Pack | undefined {
    const b = this.book(id);
    return (
      b && {
        text: b.text,
        updatedAt: b.updatedAt,
        notes: Object.values(b.notes).map((n) => ({ name: titleOf(n.text, 'note'), ...n })),
        files: b.files.map((f) => ({
          path: f.path,
          updatedAt: f.updatedAt,
          bytes: unseal(
            this.key,
            `${id}/${f.id}`,
            readFileSync(join(this.dir, id, 'attachments', f.id)),
          ),
        })),
      }
    );
  }

  erase(id: string) {
    if (!ID.test(id)) return;
    rmSync(join(this.dir, id), { recursive: true, force: true });
    this.onChange?.();
  }
}

const now = () => new Date().toISOString();
