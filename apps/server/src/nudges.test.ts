import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { distance, Location } from './location.ts';
import { parseRss, sky } from './nudges.ts';

describe('news', () => {
  it('reads RSS items and strips Google News source suffixes', () => {
    const xml = `<rss><channel><item><title>Cloudflare shares jump &amp; more - Reuters</title><link>https://x/1</link><pubDate>Thu, 03 Dec 2026 10:00:00 GMT</pubDate><source url="https://reuters.com">Reuters</source></item><item><title><![CDATA[Storm warning]]></title><link>https://x/2</link></item></channel></rss>`;
    const items = parseRss(xml, 'BBC News');
    expect(items[0]).toMatchObject({ title: 'Cloudflare shares jump & more', source: 'Reuters' });
    expect(items[0]?.at).toBe('2026-12-03T10:00:00.000Z');
    expect(items[1]).toMatchObject({ title: 'Storm warning', source: 'BBC News', at: '' });
  });
  it('names weather codes', () => {
    expect(sky(0)).toBe('clear');
    expect(sky(63)).toBe('rain');
    expect(sky(95)).toBe('thunderstorms');
  });
});

describe('location', () => {
  it('measures distance', () => {
    const d = distance({ lat: 51.5007, lon: -0.1246 }, { lat: 51.5014, lon: -0.1419 });
    expect(d).toBeGreaterThan(1150);
    expect(d).toBeLessThan(1250);
  });
  it('fires a watch once when near, and keeps repeating ones', () => {
    const l = new Location(mkdtempSync(join(tmpdir(), 'lifeos-loc-')));
    const shop = { name: 'Tesco', lat: 51.4662, lon: -0.15 };
    l.addWatch({ text: 'Buy stamps', place: shop, radius: 150 });
    l.addWatch({ text: 'Gym bag', place: shop, radius: 150, repeat: true });
    const far = { lat: 51.48, lon: -0.15, at: new Date().toISOString() };
    expect(l.report(far)).toEqual([]);
    const near = { lat: 51.4665, lon: -0.1502, at: new Date().toISOString() };
    expect(l.report(near).map((w) => w.text)).toEqual(['Buy stamps', 'Gym bag']);
    expect(l.watches().map((w) => w.text)).toEqual(['Gym bag']);
    expect(l.report(near)).toEqual([]); // rested: not again within 6 hours
    expect(l.last()?.lat).toBe(51.4665);
  });
});
