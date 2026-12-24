import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Person } from '@lifeos/shared';
import { describe, expect, it } from 'vitest';
import { Agents } from './agents.ts';
import { Bus } from './bus.ts';
import type { CompactInput, Engine, TurnInput } from './engines/types.ts';
import { Gate } from './gate.ts';
import { Store } from './store.ts';

/** An engine that answers every turn with the given context fullness and records compactions. */
function fake(tokens: number, limit: number) {
  const compacted: CompactInput[] = [];
  const engine: Engine = {
    id: 'claude',
    models: async () => [],
    async run(t: TurnInput) {
      if (!t.sessionId) t.emit({ type: 'session', sessionId: 's1' });
      t.emit({ type: 'text', text: 'Done.' });
      t.emit({ type: 'context', tokens, limit });
    },
    async compact(c) {
      compacted.push(c);
      return { sessionId: c.sessionId, tokens: 100 };
    },
  };
  return { engine, compacted };
}

const person = { id: 'p', name: 'Tester', admin: true, shell: false } as unknown as Person;

async function turn(
  tokens: number,
  compactAt = 80,
  { limit = 1000, view = false }: { limit?: number; view?: boolean } = {},
) {
  const { engine, compacted } = fake(tokens, limit);
  const bus = new Bus();
  const agents = new Agents(
    { claude: engine, codex: engine, opencode: engine },
    new Gate(bus),
    bus,
  );
  agents.compactAt = () => compactAt;
  const store = new Store(mkdtempSync(join(tmpdir(), 'lifeos-compact-')));
  const chat = store.create({ title: 'T', engine: 'claude', model: 'claude-sonnet-5-5' });
  if (view) store.update(chat.id, { view: { id: 'jobs', name: 'Jobs' } });
  const idle = new Promise<void>((done) =>
    bus.on('p', (e) => e.type === 'chat.busy' && !e.busy && done()),
  );
  agents.send(person, store, chat.id, 'hi');
  await idle;
  return { agents, store, chat, compacted, bus };
}

describe('compaction', () => {
  it('compacts on its own once the context passes the threshold', async () => {
    const { store, chat, compacted } = await turn(850);
    expect(compacted).toHaveLength(1);
    expect(compacted[0]?.sessionId).toBe('s1');
    const notes = store
      .items(chat.id)
      .filter((i) => i.role === 'notice')
      .map((i) => i.text);
    expect(notes[0]).toContain('85%');
    expect(notes[1]).toContain('85% → 10% full');
    expect(store.get(chat.id)?.context).toEqual({ tokens: 100, limit: 1000 });
  });

  it('leaves it alone below the threshold, or when turned off', async () => {
    expect((await turn(700)).compacted).toHaveLength(0);
    expect((await turn(990, 0)).compacted).toHaveLength(0);
    const { store, chat } = await turn(700);
    expect(store.get(chat.id)?.context).toEqual({ tokens: 700, limit: 1000 });
  });

  it('compacts a view’s chats at 250,000 tokens, however much the model holds', async () => {
    const million = { limit: 1_000_000, view: true };
    expect((await turn(249_000, 80, million)).compacted).toHaveLength(0);
    expect((await turn(250_000, 80, million)).compacted).toHaveLength(1);
    expect((await turn(250_000, 80, { limit: 1_000_000 })).compacted).toHaveLength(0);
    // Sooner on a smaller model, and never when that's the setting.
    expect((await turn(210_000, 80, { limit: 258_400, view: true })).compacted).toHaveLength(1);
    expect((await turn(300_000, 0, million)).compacted).toHaveLength(0);
  });

  it('compacts on request, and refuses a chat with no conversation yet', async () => {
    const { agents, store, chat, compacted, bus } = await turn(300);
    const idle = new Promise<void>((done) =>
      bus.on('p', (e) => e.type === 'chat.busy' && !e.busy && done()),
    );
    agents.compact(person, store, chat.id);
    await idle;
    expect(compacted).toHaveLength(1);
    const empty = store.create({ title: 'E', engine: 'claude', model: 'claude-sonnet-5-5' });
    expect(() => agents.compact(person, store, empty.id)).toThrow(/Nothing to compact/);
  });
});
