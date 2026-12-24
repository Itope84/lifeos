import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Speech } from './speech.ts';

/** A stand-in for lifeos-tts: the "sound" is the words said, "crash" ends it, and each request is logged. */
function fake(): { bin: string; log: () => string[] } {
  const dir = mkdtempSync(join(tmpdir(), 'lifeos-tts-'));
  const bin = join(dir, 'fake-tts');
  const file = join(dir, 'log');
  writeFileSync(file, '');
  writeFileSync(
    bin,
    `#!/usr/bin/env node
const fs = require('node:fs');
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
fs.appendFileSync(${JSON.stringify(file)}, 'start\\n');
out({ op: 'ready' });
require('node:readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l);
  fs.appendFileSync(${JSON.stringify(file)}, m.voice + ' ' + m.text + '\\n');
  if (m.text.includes('crash')) process.exit(1);
  if (m.text.includes('fail')) return out({ id: m.id, error: 'No good' });
  setTimeout(() => out({ id: m.id, pcm: Buffer.from(m.text).toString('base64') }), m.text.includes('slow') ? 300 : 5);
});
`,
  );
  chmodSync(bin, 0o755);
  return { bin, log: () => readFileSync(file, 'utf8').trim().split('\n') };
}

const para = (s: string) => `${s} ${'and on it goes '.repeat(6)}`.trim();
const text = (...p: string[]) => p.map(para).join('\n\n');
const words = (b: Buffer) => b.subarray(44).toString().split(' ')[0];

describe('Speech', () => {
  let s: Speech;
  afterEach(() => s?.stop());

  it('gives each paragraph as a WAV, making only the next one ahead', async () => {
    const f = fake();
    s = new Speech('/none', f.bin);
    const r = s.start('ana', text('One', 'Two', 'Three', 'Four'), 'george');
    expect(r.parts).toHaveLength(4);
    const first = await s.part('ana', r.id, 0);
    expect(first.subarray(0, 4).toString()).toBe('RIFF');
    expect(first.readUInt32LE(40)).toBe(first.length - 44);
    expect(words(first)).toBe('One');
    expect(words(await s.part('ana', r.id, 1))).toBe('Two');
    await new Promise((d) => setTimeout(d, 60));
    expect(f.log().map((l) => l.split(' ').slice(0, 2).join(' '))).toEqual([
      'start',
      'bm_george One',
      'bm_george Two',
      'bm_george Three',
    ]);
    // Back again after it was let go: made afresh.
    await s.part('ana', r.id, 3);
    expect(words(await s.part('ana', r.id, 0))).toBe('One');
  });

  it('says so when the voice is slow to start, and has it for the next try', async () => {
    const f = fake();
    s = new Speech('/none', f.bin, 60_000, 100);
    const r = s.start('ana', text('Rather slow'), 'emma');
    await expect(s.part('ana', r.id, 0)).rejects.toThrow('slow to start');
    const again = await vi.waitFor(() => s.part('ana', r.id, 0), { timeout: 4000 });
    expect(words(again)).toBe('Rather');
    expect(f.log()).toHaveLength(2);
  });

  it("keeps each person's reading their own, and ends it", async () => {
    s = new Speech('/none', fake().bin);
    const r = s.start('ana', text('One'), 'emma');
    await expect(s.part('ben', r.id, 0)).rejects.toThrow('ended');
    s.end('ben', r.id);
    expect(words(await s.part('ana', r.id, 0))).toBe('One');
    await expect(s.part('ana', r.id, 1)).rejects.toThrow('ended');
    s.end('ana', r.id);
    await expect(s.part('ana', r.id, 0)).rejects.toThrow('ended');
  });

  it('serves two people at once, each their own words', async () => {
    s = new Speech('/none', fake().bin);
    const a = s.start('ana', text('Ana1', 'Ana2'), 'emma');
    const b = s.start('ben', text('Ben1', 'Ben2'), 'fable');
    const got = await Promise.all([
      s.part('ana', a.id, 0),
      s.part('ben', b.id, 0),
      s.part('ana', a.id, 1),
      s.part('ben', b.id, 1),
    ]);
    expect(got.map(words)).toEqual(['Ana1', 'Ben1', 'Ana2', 'Ben2']);
  });

  it('carries on after the helper dies or refuses a paragraph', async () => {
    const f = fake();
    s = new Speech('/none', f.bin);
    const r = s.start('ana', text('crash', 'fail', 'Fine'), 'emma');
    await expect(s.part('ana', r.id, 0)).rejects.toThrow('stopped');
    await expect(s.part('ana', r.id, 1)).rejects.toThrow('No good');
    expect(words(await s.part('ana', r.id, 2))).toBe('Fine');
    expect(f.log().filter((l) => l === 'start').length).toBe(2);
  });

  it('stops the helper when idle and starts it again when asked', async () => {
    const f = fake();
    s = new Speech('/none', f.bin, 30);
    const r = s.start('ana', text('One', 'Two', 'Three'), 'emma');
    await s.part('ana', r.id, 0);
    await new Promise((d) => setTimeout(d, 200));
    expect(words(await s.part('ana', r.id, 2))).toBe('Three');
    expect(f.log().filter((l) => l === 'start').length).toBe(2);
  });

  it('makes way for dictation, finishing what it was saying, and comes back', async () => {
    const f = fake();
    s = new Speech('/none', f.bin);
    const r = s.start('ana', text('One', 'Two', 'Three'), 'emma');
    const first = s.part('ana', r.id, 0);
    s.rest();
    expect(words(await first)).toBe('One');
    await new Promise((d) => setTimeout(d, 200));
    expect(words(await s.part('ana', r.id, 2))).toBe('Three');
    expect(f.log().filter((l) => l === 'start').length).toBe(2);
  });

  it('says plainly when there is nothing to read or no helper', () => {
    s = new Speech('/none', '/nowhere/lifeos-tts');
    expect(() => s.start('ana', '```\ncode\n```', 'emma')).toThrow('nothing here');
    expect(() => s.start('ana', 'Words', 'emma')).toThrow('isn’t set up');
  });
});
