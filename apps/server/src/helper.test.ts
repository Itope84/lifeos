import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sideResults } from './agents.ts';
import type { CodexEngine } from './engines/codex.ts';
import { LimitError, limits } from './limits.ts';
import { Store } from './store.ts';

const claudeCalls: string[] = [];
vi.mock('./engines/claude.ts', () => ({
  oneShot: async (model: string) => {
    claudeCalls.push(model);
    if (limits.blocked('claude')) throw new LimitError('claude');
    return 'from claude';
  },
}));
const { consult, helper, helperOrder } = await import('./helper.ts');

const HOUR = 3_600_000;
const codexCalls: string[] = [];
const codex = {
  oneShot: async (model: string) => {
    codexCalls.push(model);
    return { text: 'from chatgpt', files: [] };
  },
} as unknown as CodexEngine;
const models = { claude: 'claude-haiku-5-5@low', codex: 'gpt-6-luna@low' };
const used = (claude: number, codexUsed: number) => {
  const now = Date.now();
  limits.state = { claude: {}, codex: {} };
  limits.update('claude', {
    fiveHour: { usedPercent: claude, resetsAt: now + 4 * HOUR, minutes: 300 },
  });
  limits.update('codex', {
    fiveHour: { usedPercent: codexUsed, resetsAt: now + 4 * HOUR, minutes: 300 },
  });
};

describe('helper model', () => {
  beforeEach(() => {
    claudeCalls.length = 0;
    codexCalls.length = 0;
  });

  it('goes to the side with more room', async () => {
    used(80, 10);
    expect(helperOrder()).toEqual(['codex', 'claude']);
    expect(await helper(models, 's', 'p', codex)).toBe('from chatgpt');
    expect(codexCalls).toEqual(['gpt-6-luna@low']);
  });

  it('falls over to the other side when one is used up', async () => {
    used(10, 80);
    limits.block('claude');
    expect(await helper(models, 's', 'p', codex)).toBe('from chatgpt');
  });

  it('stays on Claude when ChatGPT is not set up', async () => {
    used(80, 10);
    expect(await helper(models, 's', 'p', undefined)).toBe('from claude');
  });

  it('asks the other side at the same level for a second opinion', async () => {
    used(10, 10);
    const r = await consult(
      { engine: 'claude', model: 'claude-opus-5-6@high' },
      'q',
      '/tmp',
      codex,
    );
    expect(r).toMatchObject({ side: 'codex', model: 'gpt-6.3-astra@medium' });
    const back = await consult(
      { engine: 'codex', model: 'gpt-6.2-sol@medium' },
      'q',
      '/tmp',
      codex,
    );
    expect(back.model).toBe('claude-sonnet-5-6@medium');
  });
});

describe('side chats', () => {
  it('passes each new result back once', () => {
    const store = new Store(mkdtempSync(join(tmpdir(), 'lifeos-side-')));
    const parent = store.create({ title: 'Plan', engine: 'claude', model: 'claude-sonnet-5-6' });
    const child = store.create({ title: 'Logo', engine: 'codex', model: 'gpt-6.2-sol' });
    store.update(parent.id, { spawned: [{ id: child.id, title: 'Logo' }] });
    expect(sideResults(store, store.get(parent.id)!)).toBe('');
    store.update(child.id, { lastReply: 'Made three logo options.' });
    expect(sideResults(store, store.get(parent.id)!)).toContain('"Logo": Made three logo options.');
    expect(sideResults(store, store.get(parent.id)!)).toBe('');
    store.update(child.id, { status: 'done', outcome: 'Picked the round mark.' });
    expect(sideResults(store, store.get(parent.id)!)).toContain(
      '"Logo" (done): Picked the round mark.',
    );
  });
});

describe('side chat result', () => {
  it('flattens a reply to one short line', async () => {
    const { oneLine } = await import('./agents.ts');
    expect(oneLine('- **Condor**, Gray’s Inn Road\n- **Brixton** cycles')).toBe(
      '- Condor, Gray’s Inn Road - Brixton cycles',
    );
    expect(oneLine('x'.repeat(300))).toHaveLength(240);
  });
});
