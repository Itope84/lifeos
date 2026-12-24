import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Notebooks } from './notebooks.ts';
import { PrivateError, PrivateNotebooks, privateIds, privateKey } from './private.ts';
import { MemoryStore } from './secrets.ts';

const setup = async () => {
  const root = mkdtempSync(join(tmpdir(), 'pn-'));
  const dir = join(root, 'p');
  const keys = new MemoryStore();
  const key = await privateKey(keys, 'p', dir);
  return { root, dir, keys, key, kept: new PrivateNotebooks(dir, key) };
};

/** Every byte and name under a folder, to look for anything readable. */
const everything = (dir: string) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .map((d) => {
      const f = join(d.parentPath, d.name);
      return d.isFile() ? `${f}\n${readFileSync(f, 'latin1')}` : f;
    })
    .join('\n');

describe('PrivateNotebooks', () => {
  it('keeps notes, sub-notes and files, with nothing readable on disk', async () => {
    const { dir, kept } = await setup();
    const id = kept.create('Marigold', 'The hidden word is saffron.');
    const sub = kept.create('Turmeric', 'Inside.', id);
    const text = kept.attach(id, 'cumin.pdf', 'cumin.pdf', Buffer.from('caraway'));
    expect(text).toContain('path: attachments/cumin.pdf');
    expect(kept.attach(id, 'cumin.pdf', 'cumin.pdf', Buffer.from('2'))).toContain('cumin-2.pdf');
    expect(kept.file(id, 'attachments/cumin.pdf')?.bytes().toString()).toBe('caraway');
    expect(kept.file(sub, './attachments/cumin.pdf')?.size).toBe(7);
    expect(kept.file(id, '../../x')).toBeUndefined();
    expect(kept.family(id).notes?.map((n) => n.title)).toEqual(['Turmeric']);
    expect(kept.family(sub).parent?.title).toBe('Marigold');
    expect(
      kept
        .all()
        .map((n) => n.title)
        .sort(),
    ).toEqual(['Marigold', 'Turmeric']);
    expect(everything(join(dir, 'private'))).not.toMatch(
      /marigold|saffron|turmeric|cumin|caraway/i,
    );
  });

  it('is nowhere in what agents list and search', async () => {
    const { root, dir, kept } = await setup();
    kept.create('Marigold', 'saffron');
    const nb = new Notebooks(dir, join(root, 'shared'), async () => 'x');
    nb.create('Garden', 'soil');
    expect(nb.list().map((n) => n.id)).toEqual(['mine/garden']);
    expect(nb.search('saffron')).toEqual([]);
  });

  it('moves a whole notebook in and out, leaving nothing behind', async () => {
    const { root, dir, kept } = await setup();
    const nb = new Notebooks(dir, join(root, 'shared'), async () => 'x');
    const slug = nb.create('Marigold', 'See ![](boards/w.jpg)');
    nb.create('Turmeric', 'inside', 'mine', slug);
    nb.attach('mine', slug, 'cumin.jpg', 'cumin.jpg', Buffer.from('caraway'));
    mkdirSync(join(dir, 'notebooks', 'boards'));
    writeFileSync(join(dir, 'notebooks', 'boards', 'w.jpg'), 'wide');
    const text = nb.read('mine', slug);
    const pack = nb.pack('mine', slug);
    if (!pack) throw new Error('no pack');
    const id = kept.take(pack);
    nb.erase('mine', slug);
    expect(nb.read('mine', slug)).toBeUndefined();
    expect(everything(join(dir, 'notebooks'))).not.toMatch(/marigold|turmeric|caraway/i);
    expect(kept.read(id)).toBe(text);
    expect(kept.file(id, 'boards/w.jpg')?.bytes().toString()).toBe('wide');

    const back = kept.pack(id);
    if (!back) throw new Error('no pack');
    const now = nb.unpack(back);
    kept.erase(id);
    expect(now).toBe('marigold');
    expect(nb.read('mine', now)).toBe(text);
    expect(nb.family('mine', now).notes?.map((n) => n.id)).toEqual(['mine/marigold~turmeric']);
    expect(nb.file('mine', 'attachments/cumin.jpg', now)).toBeDefined();
    expect(nb.file('mine', 'boards/w.jpg', now)).toBeDefined();
    expect(privateIds(dir)).toEqual([]);
  });

  it('never replaces a missing key while something needs it', async () => {
    const { dir, keys, key, kept } = await setup();
    const id = kept.create('Marigold', '');
    expect((await privateKey(keys, 'p', dir)).equals(key)).toBe(true);
    await keys.delete('private-notebooks:p');
    await expect(privateKey(keys, 'p', dir)).rejects.toThrow(PrivateError);
    expect(() => new PrivateNotebooks(dir, Buffer.alloc(32)).read(id)).toThrow(PrivateError);
    // Deleted ones still count for nothing: the bin isn't a notebook.
    kept.remove(id);
    expect(privateIds(dir)).toEqual([]);
    expect(existsSync(join(dir, 'private', '.trash'))).toBe(true);
  });
});
