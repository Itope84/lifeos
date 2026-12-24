import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Dictation, tidyInput } from './dictation.ts';

/** A stand-in for apps/asr: each second of audio (32000 bytes) adds a word. */
function fakeHelper(): string {
  const dir = mkdtempSync(join(tmpdir(), 'lifeos-asr-'));
  const bin = join(dir, 'fake-asr');
  writeFileSync(
    bin,
    `#!/usr/bin/env node
const rl = require('node:readline').createInterface({ input: process.stdin });
const said = new Map();
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
out({ op: 'ready' });
rl.on('line', (l) => {
  const m = JSON.parse(l);
  if (m.op === 'start') { said.set(m.id, []); out({ id: m.id, partial: '' }); }
  else if (m.op === 'audio') {
    const w = said.get(m.id);
    if (!w) return out({ id: m.id, error: 'That dictation has ended.' });
    for (let n = Buffer.from(m.pcm, 'base64').length; n >= 32000; n -= 32000) w.push('word' + (w.length + 1));
    out({ id: m.id, partial: w.join(' ') });
  } else if (m.op === 'finish' || m.op === 'cancel') {
    const w = said.get(m.id) ?? []; said.delete(m.id);
    out({ id: m.id, text: m.op === 'finish' ? w.join(' ') + '.' : '' });
  }
});
`,
  );
  chmodSync(bin, 0o755);
  return bin;
}

describe('Dictation', () => {
  let d: Dictation;
  afterEach(() => d?.stop());

  it('streams audio, shows the words so far, and gives the final words', async () => {
    d = new Dictation(fakeHelper());
    const id = await d.start('ana');
    expect(await d.audio('ana', id, Buffer.alloc(32000))).toBe('word1');
    expect(await d.audio('ana', id, Buffer.alloc(64000))).toBe('word1 word2 word3');
    expect(await d.finish('ana', id)).toBe('word1 word2 word3.');
    await expect(d.audio('ana', id, Buffer.alloc(32000))).rejects.toThrow('ended');
  });

  it("keeps each person's dictation their own", async () => {
    d = new Dictation(fakeHelper());
    const id = await d.start('ana');
    await expect(d.audio('ben', id, Buffer.alloc(32000))).rejects.toThrow('ended');
    await expect(d.finish('ben', id)).rejects.toThrow('ended');
    await d.cancel('ben', id);
    expect(await d.audio('ana', id, Buffer.alloc(32000))).toBe('word1');
  });

  it('runs two dictations at once', async () => {
    d = new Dictation(fakeHelper());
    const [a, b] = await Promise.all([d.start('ana'), d.start('ben')]);
    const [pa, pb] = await Promise.all([
      d.audio('ana', a, Buffer.alloc(32000)),
      d.audio('ben', b, Buffer.alloc(64000)),
    ]);
    expect([pa, pb]).toEqual(['word1', 'word1 word2']);
  });

  it('says plainly when the helper is not built', async () => {
    d = new Dictation('/nowhere/lifeos-asr');
    await expect(d.start('ana')).rejects.toThrow('isn’t set up');
  });
});

describe('tidyInput', () => {
  it('gives the names, notebooks and chat, then the words', () => {
    const s = tidyInput('call oliinka', {
      people: ['Ada', 'Grace'],
      notebooks: ['App bugs'],
      chat: 'Church',
    });
    expect(s).toContain('People: Ada, Grace');
    expect(s).toContain('Notebooks: App bugs');
    expect(s).toContain('This chat: Church');
    expect(s.endsWith('Dictated:\ncall oliinka')).toBe(true);
  });
});
