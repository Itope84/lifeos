import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { EngineId, Person } from '@lifeos/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { Agents } from './agents.ts';
import { Bus } from './bus.ts';
import type { Engine, TurnInput } from './engines/types.ts';
import { Gate } from './gate.ts';
import { equivalent, Limits, limits, modelName, tierOf } from './limits.ts';
import { Store } from './store.ts';

const HOUR = 3_600_000;

describe('limits', () => {
  it('ranks models into the four tiers and finds the same tier on the other side', () => {
    expect(tierOf('claude-opus-5-6@high')).toBe(4);
    expect(tierOf('claude-opus-5-6')).toBe(3);
    expect(tierOf('gpt-6.3-astra')).toBe(4);
    expect(tierOf('gpt-6.3-astra@low')).toBe(3);
    expect(tierOf('claude-sonnet-5-6')).toBe(2);
    expect(tierOf('gpt-6.2-sol@high')).toBe(3);
    expect(equivalent('claude-opus-5-6', 'codex')).toBe('gpt-6.3-astra@low');
    expect(tierOf('gpt-6-luna@low')).toBe(1);
    expect(tierOf('gpt-6.1-terra')).toBe(1);
    expect(tierOf('gpt-6.1-terra@high')).toBe(3);
    expect(equivalent('gpt-6.1-terra', 'claude')).toBe('claude-sonnet-5-6@medium');
    expect(equivalent('claude-sonnet-5-6', 'codex')).toBe('gpt-6.2-sol@medium');
    expect(equivalent('gpt-6.3-astra@medium', 'claude')).toBe('claude-opus-5-6@high');
    expect(modelName('gpt-6.2-sol@medium')).toBe('GPT 6.2 Sol');
    expect(modelName('claude-opus-5-6@high')).toBe('Opus 5.6 (high effort)');
  });

  it('counts headroom per hour to reset, and a used-up window as blocked until it resets', () => {
    const l = new Limits();
    const now = Date.now();
    l.update('claude', { fiveHour: { usedPercent: 60, resetsAt: now + 2 * HOUR, minutes: 300 } });
    l.update('codex', { fiveHour: { usedPercent: 20, resetsAt: now + 4 * HOUR, minutes: 300 } });
    expect(l.headroom('claude', now)).toBeCloseTo(20);
    expect(l.headroom('codex', now)).toBeCloseTo(20);
    l.update('claude', { week: { usedPercent: 100, resetsAt: now + HOUR, minutes: 10080 } });
    expect(l.blocked('claude', now)).toBe(true);
    expect(l.headroom('claude', now)).toBe(0);
    expect(l.blocked('claude', now + 2 * HOUR)).toBe(false);
    l.block('codex', now + HOUR);
    expect(l.freeAt('codex')).toBe(now + HOUR);
  });
});

describe('failover', () => {
  const person = { id: 'p', name: 'Tester', admin: true, shell: false } as unknown as Person;
  beforeEach(() => {
    limits.state = { claude: {}, codex: {} };
  });

  /** Claude refuses for usage; Codex answers (unless it's used up too). */
  async function run(codexUsedUp = false) {
    const ran: { engine: EngineId; model: string; prompt: string }[] = [];
    const engine = (id: EngineId): Engine => ({
      id,
      models: async () => [],
      compact: async (c) => ({ sessionId: c.sessionId }),
      async run(t: TurnInput) {
        ran.push({ engine: id, model: t.model, prompt: t.prompt });
        if (id === 'claude' || codexUsedUp) {
          limits.block(id as 'claude' | 'codex', Date.now() + HOUR);
          t.emit({ type: 'limited', message: 'Used up.' });
          return;
        }
        t.emit({ type: 'session', sessionId: `${id}-1` });
        t.emit({ type: 'text', text: 'Carried on.' });
      },
    });
    const bus = new Bus();
    const agents = new Agents(
      { claude: engine('claude'), codex: engine('codex'), opencode: engine('opencode') },
      new Gate(bus),
      bus,
    );
    const store = new Store(mkdtempSync(join(tmpdir(), 'lifeos-failover-')));
    const chat = store.create({ title: 'T', engine: 'claude', model: 'claude-sonnet-5-6' });
    const idle = () =>
      new Promise<void>((done) => bus.on('p', (e) => e.type === 'chat.busy' && !e.busy && done()));
    let wait = idle();
    agents.send(person, store, chat.id, 'Plan my week');
    await wait;
    return {
      ran,
      store,
      chat,
      agents,
      send: async (text: string) => {
        wait = idle();
        agents.send(person, store, chat.id, text);
        await wait;
      },
    };
  }

  it('carries the turn on to the same tier on the other subscription, and the chat stays there', async () => {
    const { ran, store, chat, send } = await run();
    expect(ran.map((r) => r.engine)).toEqual(['claude', 'codex']);
    expect(ran[1]?.model).toBe('gpt-6.2-sol@medium');
    expect(ran[1]?.prompt).toContain('Plan my week');
    expect(store.get(chat.id)?.engine).toBe('codex');
    const items = store.items(chat.id);
    expect(items.find((i) => i.role === 'notice')?.text).toContain('carries on with GPT 6.2 Sol');
    expect(items.filter((i) => i.role === 'error')).toHaveLength(0);
    expect(items.at(-1)?.text).toBe('Carried on.');
    await send('And next week?');
    expect(ran.map((r) => r.engine)).toEqual(['claude', 'codex', 'codex']);
  });

  it('says when both are used up instead of looping', async () => {
    const { ran, store, chat } = await run(true);
    expect(ran.map((r) => r.engine)).toEqual(['claude', 'codex']);
    const errors = store.items(chat.id).filter((i) => i.role === 'error');
    expect(errors).toHaveLength(1);
    expect(errors[0]?.text).toContain('Both subscriptions');
  });

  it('moves before the turn when the side is already known to be used up', async () => {
    limits.block('claude', Date.now() + HOUR);
    const store = new Store(mkdtempSync(join(tmpdir(), 'lifeos-failover-')));
    const ran: EngineId[] = [];
    const engine = (id: EngineId): Engine => ({
      id,
      models: async () => [],
      compact: async (c) => ({ sessionId: c.sessionId }),
      async run(t: TurnInput) {
        ran.push(id);
        t.emit({ type: 'text', text: 'ok' });
      },
    });
    const bus = new Bus();
    const agents = new Agents(
      { claude: engine('claude'), codex: engine('codex'), opencode: engine('opencode') },
      new Gate(bus),
      bus,
    );
    const chat = store.create({ title: 'T', engine: 'claude', model: 'claude-opus-5-6@high' });
    const idle = new Promise<void>((done) =>
      bus.on('p', (e) => e.type === 'chat.busy' && !e.busy && done()),
    );
    agents.send(person, store, chat.id, 'hi');
    await idle;
    expect(ran).toEqual(['codex']);
    expect(store.get(chat.id)?.model).toBe('gpt-6.3-astra@medium');
  });
});
