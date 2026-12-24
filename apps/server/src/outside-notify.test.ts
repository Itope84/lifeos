import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Note } from './apns.ts';
import { HOURLY_LIMIT, notifyToken, outsideNotify } from './outside-notify.ts';

const setup = (owner: string | null = 'p1') => {
  const got: [string, Note][] = [];
  let t = 1_000_000;
  const h = outsideNotify({
    token: 'secret',
    owner: () => owner ?? undefined,
    notify: (p, m) => got.push([p, m]),
    now: () => t,
  });
  return { h, got, tick: (ms: number) => (t += ms) };
};

describe('outside notifications', () => {
  it('sends to the owner with the source in the title and a per-source tag', () => {
    const { h, got } = setup();
    const r = h('Bearer secret', {
      source: 'Backups',
      title: 'Drive unplugged',
      body: 'Nothing was saved.',
      tag: 'drive',
    });
    expect(r.status).toBe(200);
    expect(got).toEqual([
      [
        'p1',
        {
          title: 'Backups: Drive unplugged',
          body: 'Nothing was saved.',
          tag: 'outside-Backups-drive',
        },
      ],
    ]);
  });

  it('refuses a wrong or missing token and incomplete bodies', () => {
    const { h, got } = setup();
    expect(h(undefined, {}).status).toBe(401);
    expect(h('Bearer nope', { source: 'a', title: 'b', body: 'c' }).status).toBe(401);
    expect(h('Bearer secret', { source: 'a', title: '  ', body: 'c' }).status).toBe(400);
    expect(got).toHaveLength(0);
  });

  it('answers 503 with no owner', () => {
    expect(setup(null).h('Bearer secret', { source: 'a', title: 'b', body: 'c' }).status).toBe(503);
  });

  it('caps a rolling hour', () => {
    const { h, tick } = setup();
    const call = () => h('Bearer secret', { source: 'a', title: 'b', body: 'c' }).status;
    for (let i = 0; i < HOURLY_LIMIT; i++) expect(call()).toBe(200);
    expect(call()).toBe(429);
    tick(3_600_001);
    expect(call()).toBe(200);
  });

  it('makes the token once, readable by this user only', () => {
    const f = join(mkdtempSync(join(tmpdir(), 'notify-')), 'notify-token');
    const a = notifyToken(f);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(notifyToken(f)).toBe(a);
    expect(readFileSync(f, 'utf8').trim()).toBe(a);
    expect(statSync(f).mode & 0o777).toBe(0o600);
  });
});
