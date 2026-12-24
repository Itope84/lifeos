import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cronMatches, nextRun, Schedules } from './schedules.ts';

const at = (s: string) => new Date(s);

describe('cron', () => {
  it('matches minutes, hours and weekdays', () => {
    expect(cronMatches('30 7 * * 1-5', at('2026-12-04T07:30:00'))).toBe(true); // Friday
    expect(cronMatches('30 7 * * 1-5', at('2026-12-05T07:30:00'))).toBe(false); // Saturday
    expect(cronMatches('*/15 * * * *', at('2026-12-05T10:45:00'))).toBe(true);
    expect(cronMatches('*/15 * * * *', at('2026-12-05T10:46:00'))).toBe(false);
    expect(cronMatches('0 9 * * 7', at('2026-12-06T09:00:00'))).toBe(true); // Sunday as 7
    expect(cronMatches('0 9 1,15 * *', at('2026-12-15T09:00:00'))).toBe(true);
  });
  it('rejects bad crons', () => {
    expect(() => cronMatches('61 * * * *', new Date())).toThrow();
    expect(() => cronMatches('* * *', new Date())).toThrow();
  });
  it('finds the next run', () => {
    expect(nextRun('30 7 * * 1-5', at('2026-12-04T08:00:00'))?.toString()).toBe(
      at('2026-12-07T07:30:00').toString(),
    );
  });
  it('stores schedules and says which are due once a minute', () => {
    const s = new Schedules(mkdtempSync(join(tmpdir(), 'lifeos-sched-')));
    const a = s.add({ name: 'Weather', prompt: 'Check the weather', cron: '0 7 * * *' });
    expect(s.due(at('2026-12-04T07:00:20')).map((x) => x.id)).toEqual([a.id]);
    s.update(a.id, { lastRunAt: at('2026-12-04T07:00:20').toISOString() });
    expect(s.due(at('2026-12-04T07:00:40'))).toEqual([]);
    s.update(a.id, { enabled: false });
    expect(s.due(at('2026-12-05T07:00:10'))).toEqual([]);
  });
});
