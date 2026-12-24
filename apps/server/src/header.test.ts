import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { header } from './agents.ts';
import { Store } from './store.ts';

describe('the context header', () => {
  const person = { id: 'p', name: 'Pat', shell: true, admin: true } as never;

  it("gives Home its preferences notebook, making it if it's missing", () => {
    const store = new Store(mkdtempSync(join(tmpdir(), 'lifeos-header-')));
    const home = store.create({
      id: 'home-2026-12-04',
      title: 'Home',
      kind: 'home',
      engine: 'claude',
      model: 'm',
    });
    const h = header(person, home, store);
    const prefs = join(store.dir, 'notebooks', 'home-preferences.md');
    expect(h).toContain(`Home preferences: ${prefs}`);
    expect(readFileSync(prefs, 'utf8')).toContain('# Home preferences');
  });

  it('leaves it out of other chats', () => {
    const store = new Store(mkdtempSync(join(tmpdir(), 'lifeos-header-')));
    const chat = store.create({ title: 'Plans', engine: 'claude', model: 'm' });
    expect(header(person, chat, store)).not.toContain('Home preferences');
    expect(existsSync(join(store.dir, 'notebooks', 'home-preferences.md'))).toBe(false);
  });
});
