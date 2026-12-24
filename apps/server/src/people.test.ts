import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Db } from './db.ts';
import { BlockLibrary } from './library.ts';

describe('People and devices', () => {
  it('signs a new person in with a one-use code, lists and signs out their devices', () => {
    const db = new Db(mkdtempSync(join(tmpdir(), 'people-')));
    const p = db.addPerson('Grace');
    const code = db.invite(p.id);
    const first = db.redeem(code, 'iPhone · Safari');
    expect(first?.person.id).toBe('grace');
    expect(db.redeem(code, 'again')).toBeNull();
    const second = db.redeem(db.invite(p.id), 'Mac · Chrome');
    const devices = db.devices(p.id);
    expect(devices.map((d) => d.label).sort()).toEqual(['Mac · Chrome', 'iPhone · Safari']);
    const mac = devices.find((d) => d.label === 'Mac · Chrome');
    db.dropDevice(p.id, mac?.id ?? '');
    expect(db.personForToken(second?.token ?? '')).toBeUndefined();
    expect(db.personForToken(first?.token ?? '')?.id).toBe('grace');
    db.dropDevice(p.id, '*');
    expect(db.devices(p.id)).toEqual([]);
  });
});

describe('Block library', () => {
  it('keeps a block with its description, replaces it on a second keep, removes it', () => {
    const lib = new BlockLibrary(mkdtempSync(join(tmpdir(), 'lib-')));
    expect(lib.summary()).toBe('');
    lib.keep('primes', '<title>Prime grid</title><div></div>', 'Ada', 'Primes');
    lib.keep(
      'primes',
      '<meta name="description" content="Sieve of primes up to N"><div></div>',
      'Ada',
    );
    expect(lib.list()).toHaveLength(1);
    expect(lib.list()[0]?.about).toBe('Sieve of primes up to N');
    expect(lib.summary()).toContain('primes (Sieve of primes up to N)');
    expect(lib.file('primes')).toBeTruthy();
    expect(lib.file('../x')).toBeUndefined();
    lib.remove('primes');
    expect(lib.list()).toEqual([]);
  });
});
