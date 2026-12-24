import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Recipe } from './recipe.ts';
import { readKept, saveKept } from './record.ts';

/** What LifeOS keeps about a view besides its recipe and its page. */
export interface Meta {
  id: string;
  /** The version in use; 0 until the first one is kept. */
  version: number;
  /** The chat that made it and changes it. */
  chatId?: string;
  /** The notebook its chats share ("mine/jobs"), when it isn't its own. */
  note?: string;
  /** What was asked for, while there's nothing to show yet. */
  ask: string;
  starter?: string;
  createdAt: string;
  updatedAt: string;
  opens: number;
  lastOpened?: string;
  /** What the draft changes, in the agent's words. */
  draftNote?: string;
  draftAt?: string;
}
export interface Files {
  recipe: Recipe;
  html: string;
}
export interface Pref {
  value: unknown;
  text: string;
  at: string;
}

const ID = /^[a-z][a-z0-9-]{0,48}$/;
const read = <T>(f: string, or: T): T => {
  try {
    return JSON.parse(readFileSync(f, 'utf8')) as T;
  } catch {
    return or;
  }
};

/** One person's views: `<data>/<person>/views/<id>/`, each version in its own folder, a change being tried in draft/. */
export class ViewStore {
  constructor(private dir: string) {}

  folder(id: string): string {
    if (!ID.test(id)) throw new Error('No such view');
    return join(this.dir, 'views', id);
  }

  list(): Meta[] {
    const root = join(this.dir, 'views');
    if (!existsSync(root)) return [];
    return readdirSync(root)
      .filter((id) => ID.test(id))
      .map((id) => this.meta(id))
      .filter((m): m is Meta => !!m);
  }

  meta(id: string): Meta | undefined {
    if (!ID.test(id)) return undefined;
    return read<Meta | undefined>(join(this.folder(id), 'meta.json'), undefined);
  }

  private put(file: string, v: unknown) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(`${file}.tmp`, `${JSON.stringify(v, null, 2)}\n`);
    renameSync(`${file}.tmp`, file);
  }

  patch(id: string, p: Partial<Meta>): Meta {
    const m = this.meta(id);
    if (!m) throw new Error('No such view');
    const next = { ...m, ...p };
    this.put(join(this.folder(id), 'meta.json'), next);
    return next;
  }

  create(ask: string, more: Partial<Meta> = {}): Meta {
    const slug =
      ask
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^[^a-z]+/, '')
        .slice(0, 28)
        .replace(/-[^-]*$/, (m) => (ask.length > 28 ? '' : m))
        .replace(/-+$/, '') || 'view';
    let id = slug;
    for (let n = 2; existsSync(this.folder(id)); n++) id = `${slug}-${n}`;
    const now = new Date().toISOString();
    const m: Meta = { id, version: 0, ask, createdAt: now, updatedAt: now, opens: 0, ...more };
    this.put(join(this.folder(id), 'meta.json'), m);
    return m;
  }

  private files(dir: string): Files | undefined {
    const recipe = read<Recipe | undefined>(join(dir, 'recipe.json'), undefined);
    const page = join(dir, 'view.html');
    return recipe && existsSync(page) ? { recipe, html: readFileSync(page, 'utf8') } : undefined;
  }

  private writeFiles(dir: string, f: Files) {
    this.put(join(dir, 'recipe.json'), f.recipe);
    writeFileSync(join(dir, 'view.html'), f.html);
  }

  current(id: string): Files | undefined {
    const m = this.meta(id);
    return m?.version
      ? this.files(join(this.folder(id), 'versions', String(m.version)))
      : undefined;
  }

  draft(id: string): Files | undefined {
    return this.files(join(this.folder(id), 'draft'));
  }

  setDraft(id: string, f: Files, note: string) {
    this.writeFiles(join(this.folder(id), 'draft'), f);
    this.patch(id, { draftNote: note, draftAt: new Date().toISOString() });
  }

  dropDraft(id: string) {
    rmSync(join(this.folder(id), 'draft'), { recursive: true, force: true });
    const { draftNote: _n, draftAt: _a, ...rest } = this.meta(id) as Meta;
    this.put(join(this.folder(id), 'meta.json'), rest);
  }

  private versions(id: string): number[] {
    const dir = join(this.folder(id), 'versions');
    return existsSync(dir)
      ? readdirSync(dir)
          .map(Number)
          .filter((n) => n > 0)
          .sort((a, b) => a - b)
      : [];
  }

  /** The draft becomes the view. */
  keep(id: string): Meta {
    const d = this.draft(id);
    if (!d) throw new Error("There's no change waiting.");
    const n = (this.versions(id).at(-1) ?? 0) + 1;
    this.writeFiles(join(this.folder(id), 'versions', String(n)), d);
    this.dropDraft(id);
    return this.patch(id, { version: n, updatedAt: new Date().toISOString() });
  }

  /** Whether there's an earlier version to go back to. */
  before(id: string): number | undefined {
    const m = this.meta(id);
    return this.versions(id)
      .filter((n) => n < (m?.version ?? 0))
      .at(-1);
  }

  undo(id: string): Meta {
    const n = this.before(id);
    if (!n) throw new Error('This is the first version.');
    return this.patch(id, { version: n, updatedAt: new Date().toISOString() });
  }

  remove(id: string) {
    rmSync(this.folder(id), { recursive: true, force: true });
  }

  /** Its record: what the person has set in it, kept beside its versions. */
  record(id: string): string {
    return join(this.folder(id), 'state.json');
  }

  state(id: string): { rev: number; state: Record<string, unknown> } {
    const { rev, state } = readKept(this.record(id));
    return { rev, state };
  }

  /** Saves the view's own record; undefined when another device saved since `rev`. */
  saveState(
    id: string,
    rev: number,
    state: Record<string, unknown>,
    words?: Record<string, unknown>,
  ): number | undefined {
    return saveKept(this.record(id), rev, state, words);
  }

  prefs(id: string): Record<string, Pref> {
    return read(join(this.folder(id), 'prefs.json'), {});
  }

  setPref(id: string, key: string, p: Pref | null) {
    if (!/^[\w.:-]{1,80}$/.test(key)) throw new Error('Bad name for something to remember.');
    const all = this.prefs(id);
    if (p) all[key] = p;
    else delete all[key];
    this.put(join(this.folder(id), 'prefs.json'), all);
  }

  /** Puts the files where the agent works on them (its chat folder), so a change edits what's there. */
  checkout(id: string, to: string) {
    mkdirSync(to, { recursive: true });
    const f = this.draft(id) ?? this.current(id);
    if (f) this.writeFiles(to, f);
  }

  static readFrom(dir: string): Files {
    const page = join(dir, 'view.html');
    const file = join(dir, 'recipe.json');
    if (!existsSync(file) || !existsSync(page))
      throw new Error(`Write recipe.json and view.html in ${dir} first.`);
    let recipe: Recipe;
    try {
      recipe = JSON.parse(readFileSync(file, 'utf8')) as Recipe;
    } catch (e) {
      throw new Error(`recipe.json isn't valid JSON: ${(e as Error).message}`);
    }
    return { recipe, html: readFileSync(page, 'utf8') };
  }
}

/** Views that come with LifeOS: anyone can add one, then make it their own. */
const STARTERS = join(dirname(fileURLToPath(import.meta.url)), 'starters');
export const starters = {
  ids: () => readdirSync(STARTERS).filter((d) => existsSync(join(STARTERS, d, 'recipe.json'))),
  get: (id: string): Files | undefined =>
    /^[a-z-]+$/.test(id) && existsSync(join(STARTERS, id, 'recipe.json'))
      ? ViewStore.readFrom(join(STARTERS, id))
      : undefined,
  /** What it looks like, drawn from made-up answers (scripts/view-pictures.mts). */
  picture(id: string, dark: boolean): Buffer | undefined {
    const file = join(STARTERS, id, dark ? 'dark.jpg' : 'light.jpg');
    return /^[a-z-]+$/.test(id) && existsSync(file) ? readFileSync(file) : undefined;
  },
  add(id: string, views: ViewStore): Meta {
    if (!starters.get(id)) throw new Error('No such view');
    const m = views.create(id, { starter: id });
    cpSync(join(STARTERS, id), join(views.folder(m.id), 'versions', '1'), {
      recursive: true,
      filter: (f) => !f.endsWith('.jpg'),
    });
    return views.patch(m.id, { version: 1 });
  },
};
