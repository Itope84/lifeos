import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** A block kept in the household's library: any chat can place it with a ```block <name> fence. */
export interface LibraryBlock {
  name: string;
  about: string;
  keptBy: string;
  keptAt: string;
  from?: string;
}

/**
 * The block library: custom blocks an agent built and someone kept, in <data>/blocks/. A live block (views/blocks.ts)
 * is a folder, <name>/ with recipe.json and view.html; an older one is a single <name>.html. Both are drawn in the
 * same sealed frame as a chat's own blocks, on the web and in the phone apps.
 */
export class BlockLibrary {
  readonly dir: string;
  constructor(dataDir: string) {
    this.dir = join(dataDir, 'blocks');
  }

  list(): LibraryBlock[] {
    const f = join(this.dir, 'index.json');
    return existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as LibraryBlock[]) : [];
  }

  file(name: string): string | undefined {
    if (!/^[\w-]+$/.test(name)) return undefined;
    const f = join(this.dir, `${name}.html`);
    return existsSync(f) ? f : undefined;
  }

  /** A live block's folder. */
  live(name: string): string | undefined {
    if (!/^[\w-]+$/.test(name)) return undefined;
    const d = join(this.dir, name);
    return existsSync(join(d, 'view.html')) ? d : undefined;
  }

  keep(name: string, html: string, by: string, from?: string): LibraryBlock {
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(join(this.dir, `${name}.html`), html);
    return this.entry(name, describe(html), by, from);
  }

  keepLive(
    name: string,
    f: { recipe: { name: string; job: string }; html: string },
    by: string,
    from?: string,
  ): LibraryBlock {
    const d = join(this.dir, name);
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, 'recipe.json'), `${JSON.stringify(f.recipe, null, 2)}\n`);
    writeFileSync(join(d, 'view.html'), f.html);
    return this.entry(name, `${f.recipe.name}: ${f.recipe.job}`.slice(0, 140), by, from);
  }

  private entry(name: string, about: string, by: string, from?: string): LibraryBlock {
    const entry: LibraryBlock = {
      name,
      about: about || (from ? `from "${from}"` : ''),
      keptBy: by,
      keptAt: new Date().toISOString(),
      ...(from ? { from } : {}),
    };
    this.save([...this.list().filter((b) => b.name !== name), entry]);
    return entry;
  }

  remove(name: string) {
    if (!/^[\w-]+$/.test(name)) return;
    rmSync(join(this.dir, `${name}.html`), { force: true });
    rmSync(join(this.dir, name), { recursive: true, force: true });
    this.save(this.list().filter((b) => b.name !== name));
  }

  /** One line for the agent's header, or '' when the library is empty. */
  summary(): string {
    const all = this.list();
    if (!all.length) return '';
    return `Block library (place with a \`\`\`block <name> fence, JSON data inside; don't rebuild these): ${all
      .map((b) => `${b.name}${b.about ? ` (${b.about})` : ''}`)
      .join('; ')}`;
  }

  private save(all: LibraryBlock[]) {
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(join(this.dir, 'index.json'), `${JSON.stringify(all, null, 2)}\n`);
  }
}

/** What the block says it is: its meta description, else its <title>. */
function describe(html: string): string {
  const meta = /<meta\s+name=["']description["']\s+content=["']([^"']*)["']/i.exec(html)?.[1];
  const title = /<title>([^<]*)<\/title>/i.exec(html)?.[1];
  return (meta ?? title ?? '').trim().slice(0, 140);
}
