import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SCRATCH_MAX_AGE_MS, Store } from './store.ts';

describe('Store scratch folders', () => {
  it('keeps scratch out of git and drops folders untouched for two weeks', () => {
    const store = new Store(mkdtempSync(join(tmpdir(), 'lifeos-store-')));
    expect(readFileSync(join(store.dir, '.gitignore'), 'utf8')).toContain('scratch/');
    const old = join(store.chatDir('old-chat'), 'scratch');
    const fresh = join(store.chatDir('new-chat'), 'scratch');
    for (const d of [old, fresh]) {
      mkdirSync(join(d, 'clips'), { recursive: true });
      writeFileSync(join(d, 'clips', 'a.mp3'), 'x');
    }
    const now = Date.now();
    const longAgo = (now - SCRATCH_MAX_AGE_MS - 86_400_000) / 1000;
    for (const p of [join(old, 'clips', 'a.mp3'), join(old, 'clips'), old])
      utimesSync(p, longAgo, longAgo);
    expect(store.sweepScratch(SCRATCH_MAX_AGE_MS, now)).toBe(1);
    expect(existsSync(old)).toBe(false);
    expect(existsSync(fresh)).toBe(true);
  });
});
