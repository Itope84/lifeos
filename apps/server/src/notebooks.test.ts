import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hostOf, Notebooks, noteHost, noteLink, noteRef } from './notebooks.ts';

const setup = () => {
  const root = mkdtempSync(join(tmpdir(), 'nb-'));
  const calls: string[] = [];
  const nb = new Notebooks(join(root, 'p'), join(root, 'shared'), async (title) => {
    calls.push(title);
    return `About ${title}`;
  });
  return { root, nb, calls };
};

describe('Notebooks', () => {
  it('lists mine and shared notes, summarising each once per change', async () => {
    const { nb, calls } = setup();
    nb.create('Garden plans', 'Plant garlic in October.');
    nb.create('Holiday ideas', 'Lisbon in May.', 'shared');
    const first = nb.list();
    expect(first.map((n) => n.id).sort()).toEqual(['mine/garden-plans', 'shared/holiday-ideas']);
    expect(first.find((n) => n.slug === 'garden-plans')?.summary).toBe('Plant garlic in October.');
    await new Promise((r) => setTimeout(r, 10));
    expect(nb.list().find((n) => n.slug === 'garden-plans')?.summary).toBe('About Garden plans');
    expect(calls.sort()).toEqual(['Garden plans', 'Holiday ideas']);
  });

  it('finds files beside the notes, never outside the folder or hidden ones', () => {
    const { root, nb } = setup();
    nb.create('Mood boards', '![Wide](boards/wide.jpg)', 'shared');
    mkdirSync(join(root, 'shared', 'notebooks', 'boards'), { recursive: true });
    writeFileSync(join(root, 'shared', 'notebooks', 'boards', 'wide.jpg'), 'jpg');
    writeFileSync(join(root, 'shared', 'secret.txt'), 'no');
    expect(nb.file('shared', 'boards/wide.jpg')).toBe(
      join(root, 'shared', 'notebooks', 'boards', 'wide.jpg'),
    );
    expect(nb.file('shared', './boards/wide.jpg')).toBeDefined();
    expect(nb.file('mine', 'boards/wide.jpg')).toBeUndefined();
    expect(nb.file('shared', '../secret.txt')).toBeUndefined();
    expect(nb.file('shared', '.summaries.json')).toBeUndefined();
    expect(nb.file('shared', 'boards')).toBeUndefined();
    expect(nb.file('shared', '')).toBeUndefined();
  });

  it('keeps dumps in the inbox, one line each', () => {
    const { nb } = setup();
    nb.dump('Call the plumber\nabout the leak');
    nb.dump('Ask Sam for the recipe');
    const text = nb.read('mine', 'inbox') ?? '';
    expect(text.match(/^- /gm)).toHaveLength(2);
    expect(text).toContain('Call the plumber about the leak');
  });

  it('searches notes and past chats, best first', () => {
    const { root, nb } = setup();
    nb.create('Garden plans', 'Garlic in October. More garlic in spring.');
    const chat = join(root, 'p', 'chats', 'veg-1');
    mkdirSync(chat, { recursive: true });
    writeFileSync(join(chat, 'chat.json'), JSON.stringify({ title: 'Veg patch' }));
    writeFileSync(
      join(chat, 'items.jsonl'),
      `${JSON.stringify({ role: 'user', text: 'When should I plant garlic?' })}\n`,
    );
    const hits = nb.search('garlic', join(root, 'p', 'chats'));
    expect(hits.map((h) => h.title)).toEqual(['Garden plans', 'Veg patch']);
    expect(hits[1]?.snippet).toContain('plant garlic');
  });

  it('removes a note into the trash, out of the list', () => {
    const { nb } = setup();
    const slug = nb.create('Old plan', 'Gone soon.');
    expect(nb.remove('mine', slug)).toBe(true);
    expect(nb.list().map((n) => n.slug)).not.toContain(slug);
    expect(nb.read('mine', slug)).toBeUndefined();
    expect(nb.remove('mine', slug)).toBe(false);
  });

  it('keeps sub-notes in the notebook’s folder, listed with where they belong', () => {
    const { root, nb } = setup();
    nb.create('Garden', 'Clay soil.');
    const slug = nb.create('Tools to buy', 'A hori hori.', 'mine', 'garden');
    expect(slug).toBe('garden~tools-to-buy');
    expect(existsSync(join(root, 'p', 'notebooks', 'garden', 'tools-to-buy.md'))).toBe(true);
    expect(nb.create('Tools to buy', '', 'mine', 'garden')).toBe('garden~tools-to-buy-2');
    const sub = nb.list().find((n) => n.slug === slug);
    expect(sub).toMatchObject({ id: `mine/${slug}`, title: 'Tools to buy', parent: 'mine/garden' });
    expect(nb.list().find((n) => n.slug === 'garden')?.parent).toBeUndefined();
    expect(nb.family('mine', 'garden').notes).toHaveLength(2);
    expect(nb.family('mine', slug)).toEqual({
      parent: expect.objectContaining({ title: 'Garden' }),
    });
    expect(nb.search('hori').map((h) => h.where)).toEqual([`notebook mine/${slug}`]);
    // Its files are found from its own folder or the notebooks'.
    writeFileSync(join(root, 'p', 'notebooks', 'garden', 'bed.jpg'), 'jpg');
    expect(nb.file('mine', 'bed.jpg', 'garden')).toBe(nb.file('mine', 'garden/bed.jpg'));
    expect(nb.file('mine', 'bed.jpg')).toBeUndefined();
    expect(nb.file('mine', '../../shared/x', 'garden')).toBeUndefined();
    // One goes alone; the notebook takes the rest with it, and leaves its other files.
    nb.remove('mine', slug);
    expect(
      nb
        .list()
        .map((n) => n.slug)
        .sort(),
    ).toEqual(['garden', 'garden~tools-to-buy-2']);
    nb.remove('mine', 'garden');
    expect(nb.list()).toEqual([]);
    expect(nb.file('mine', 'garden/bed.jpg')).toBeDefined();
  });

  it('reads the ways a note is named', () => {
    const tools = { scope: 'mine', slug: 'garden~tools' };
    for (const s of ['mine/garden/tools', 'mine/garden~tools', 'mine/garden/tools.md'])
      expect(noteRef(s)).toEqual(tools);
    expect(noteRef(noteLink('mine', 'garden~tools'))).toEqual(tools);
    expect(noteRef('shared/garden')).toEqual({ scope: 'shared', slug: 'garden' });
    for (const s of ['garden', 'mine/../x', 'mine/a/b/c', 'mine/a/../b', undefined])
      expect(noteRef(s)).toBeUndefined();
    expect(noteHost(hostOf(tools))).toEqual({ scope: 'mine', slug: 'garden' });
    expect(noteHost('trip-ab12')).toBeUndefined();
    expect(noteHost('note~mine~../x')).toBeUndefined();
  });

  it('refuses note names that would leave the folder', () => {
    const { nb } = setup();
    expect(() => nb.read('mine', '../../etc/passwd')).toThrow();
  });
});
