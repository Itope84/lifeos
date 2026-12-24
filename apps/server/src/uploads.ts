import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { extname, join } from 'node:path';
import { newId } from './db.ts';

export const MAX_UPLOAD = 30 * 1024 * 1024;

/** A file the person attached, waiting in their uploads folder until a message takes it. */
export interface Upload {
  id: string;
  name: string;
  mime: string;
  size: number;
}

/** What a message carries once its uploads have moved into the chat folder. */
export interface Attached {
  /** Absolute, for the engine. */
  path: string;
  /** Relative to the chat folder, for the app (attachments/…). */
  rel: string;
  name: string;
  mime: string;
}

const safeName = (name: string) =>
  name
    .replace(/[/\\]/g, '_')
    .replace(/[^\w.\- ()]+/g, '_')
    .replace(/^\.+/, '')
    .slice(-100) || 'file';

/**
 * Attachments: the app uploads each file as it's picked (before the chat may exist); the message that sends it
 * moves it into the chat's attachments/ folder. Unclaimed uploads go after a day.
 */
export class Uploads {
  constructor(private dir: string) {}

  save(name: string, mime: string, bytes: Uint8Array): Upload {
    if (bytes.byteLength > MAX_UPLOAD) throw new Error('That file is over 30 MB.');
    mkdirSync(this.dir, { recursive: true });
    this.sweep();
    const up: Upload = {
      id: newId(10),
      name: safeName(name),
      mime: mime || 'application/octet-stream',
      size: bytes.byteLength,
    };
    writeFileSync(join(this.dir, up.id), bytes);
    writeFileSync(join(this.dir, `${up.id}.json`), JSON.stringify(up));
    return up;
  }

  /** Moves these uploads into the chat folder's attachments/, renaming on a clash. Unknown ids are skipped. */
  claim(ids: string[], chatDir: string): Attached[] {
    const out: Attached[] = [];
    for (const id of ids) {
      if (!/^[\w-]+$/.test(id)) continue;
      const meta = join(this.dir, `${id}.json`);
      if (!existsSync(meta)) continue;
      const up = JSON.parse(readFileSync(meta, 'utf8')) as Upload;
      const folder = join(chatDir, 'attachments');
      mkdirSync(folder, { recursive: true });
      const ext = extname(up.name);
      const base = up.name.slice(0, up.name.length - ext.length);
      let name = up.name;
      for (let n = 2; existsSync(join(folder, name)); n++) name = `${base} (${n})${ext}`;
      renameSync(join(this.dir, id), join(folder, name));
      rmSync(meta, { force: true });
      out.push({ path: join(folder, name), rel: `attachments/${name}`, name, mime: up.mime });
    }
    return out;
  }

  private sweep() {
    const old = Date.now() - 24 * 3600_000;
    for (const f of readdirSync(this.dir))
      try {
        if (statSync(join(this.dir, f)).mtimeMs < old) rmSync(join(this.dir, f), { force: true });
      } catch {}
  }
}
