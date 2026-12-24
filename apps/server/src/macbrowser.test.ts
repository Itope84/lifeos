import { afterEach, describe, expect, it, vi } from 'vitest';
import { closeIdleTabs, tapPoint, touch } from './macbrowser.ts';

describe('Mac browser taps', () => {
  it('maps fractions of the picture onto the page', () => {
    expect(tapPoint(0.5, 0.25, { w: 390, h: 844 })).toEqual({ x: 195, y: 211 });
  });
  it('refuses points outside the picture', () => {
    expect(tapPoint(1.2, 0.5, { w: 390, h: 844 })).toBeNull();
    expect(tapPoint('x', 0.5, { w: 390, h: 844 })).toBeNull();
  });
});

describe('Mac browser idle tabs', () => {
  afterEach(() => vi.unstubAllGlobals());
  const page = (id: string, url: string) => ({ id, type: 'page', title: '', url });

  it('leaves the tabs alone while the browser is in use', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    touch(1_000);
    expect(await closeIdleTabs(60_000, 30_000)).toBe(0);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('closes every tab but one blank one once idle', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      calls.push(url);
      if (url.endsWith('/json/list'))
        return new Response(
          JSON.stringify([
            page('AAAAAAAAAAAAAAAA', 'https://shop.example/item'),
            page('BBBBBBBBBBBBBBBB', 'about:blank'),
            page('CCCCCCCCCCCCCCCC', 'https://news.example'),
          ]),
        );
      return new Response('Target is closing');
    });
    touch(0);
    expect(await closeIdleTabs(60_000, 120_000)).toBe(2);
    expect(calls.filter((u) => u.includes('/json/close/'))).toEqual([
      expect.stringContaining('AAAAAAAAAAAAAAAA'),
      expect.stringContaining('CCCCCCCCCCCCCCCC'),
    ]);
    expect(calls.some((u) => u.includes('/json/new'))).toBe(false);
  });
});
