import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { chatsToFind, type Findable, find, plainNote } from './find.ts';

const doc = (title: string, text: string, at = '2026-01-01'): Findable => ({
  where: `notebook mine/${title}`,
  kind: 'note',
  title,
  text,
  at,
});

describe('find', () => {
  it('puts names first, then the newest, and wants every word', () => {
    const docs = [
      doc('Trips', 'garden visit, long ago', '2025-01-01'),
      doc('Diary', 'garden visit', '2026-02-01'),
      doc('Garden', 'soil', '2024-01-01'),
    ];
    expect(find('garden', docs).map((h) => h.title)).toEqual(['Garden', 'Diary', 'Trips']);
    expect(find('garden visit', docs).map((h) => h.title)).toEqual(['Diary', 'Trips']);
    expect(find('soil visit', docs)).toHaveLength(3);
    expect(find('zebra', docs)).toEqual([]);
    expect(find(' a ', docs)).toEqual([]);
  });

  it('shows plain words around the match', () => {
    const [h] = find('trowel', [
      doc('X', `${'intro '.repeat(40)}\n\n## Tools\n\n- **trowel** and fork`),
    ]);
    expect(h?.snippet).toMatch(/^…/);
    expect(h?.snippet).toContain('trowel and fork');
    expect(h?.snippet).not.toMatch(/[#*]/);
  });

  it('reads a note without its name or how files are written', () => {
    const note =
      '# Trip\n\nBook it.\n\n![](attachments/a.jpg)\n\n```file\npath: attachments/b.pdf\ntitle: Tickets.pdf\n```\n';
    expect(plainNote(note).replace(/\s+/g, ' ').trim()).toBe('Book it. Tickets.pdf');
  });

  it('finds a chat by its title or what was said, once each', () => {
    const chats = mkdtempSync(join(tmpdir(), 'fc-'));
    const make = (id: string, title: string, text: string) => {
      mkdirSync(join(chats, id));
      writeFileSync(
        join(chats, id, 'chat.json'),
        JSON.stringify({ id, title, kind: 'chat', updatedAt: '2026-01-01' }),
      );
      writeFileSync(
        join(chats, id, 'items.jsonl'),
        `${JSON.stringify({ role: 'user', text })}\n${JSON.stringify({ role: 'tool', text: 'zebra' })}\n`,
      );
      writeFileSync(join(chats, id, 'log.md'), text);
    };
    make('a', 'Boiler', 'It leaks');
    make('b', 'Other', 'the boiler again');
    const hits = find('boiler', chatsToFind(chats, 'boiler'));
    expect(hits.map((h) => h.where)).toEqual(['chat a', 'chat b']);
    expect(hits[0]?.kind).toBe('chat');
    // Tool output isn't what was said.
    expect(find('zebra', chatsToFind(chats, 'zebra'))).toEqual([]);
  });
});
