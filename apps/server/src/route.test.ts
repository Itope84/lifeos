import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { EngineId, Person } from '@lifeos/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { Agents } from './agents.ts';
import { Bus } from './bus.ts';
import type { Engine, TurnInput } from './engines/types.ts';
import { Gate } from './gate.ts';
import { type Kind, tierFromProbs, type Verdict } from './judge/judge.ts';
import { Limits, limits } from './limits.ts';
import { decide, pick, relabel } from './route.ts';
import { Store } from './store.ts';

const HOUR = 3_600_000;
const now = Date.now();
/** Limits where each side has used this much of a 5-hour window resetting in 4 hours. */
const at = (claude: number, codex: number) => {
  const l = new Limits();
  l.update('claude', { fiveHour: { usedPercent: claude, resetsAt: now + 4 * HOUR, minutes: 300 } });
  l.update('codex', { fiveHour: { usedPercent: codex, resetsAt: now + 4 * HOUR, minutes: 300 } });
  return l;
};
const verdict = (tier: 1 | 2 | 3 | 4, kind: Kind, decide: number): Verdict => ({
  tier,
  tierProbs: [0, 0, 0, 0],
  kind,
  kindProbs: {} as Verdict['kindProbs'],
  decide,
  ms: 200,
});

describe('routing rules', () => {
  it('maps tier to model on the chosen side', () => {
    expect(pick(4, 'code', 'claude', at(10, 10), now)?.model).toBe('claude-opus-5-6@high');
    expect(pick(3, 'general', 'codex', at(10, 10), now)?.model).toBe('gpt-6.3-astra@low');
    expect(pick(1, 'general', 'codex', at(10, 10), now)?.model).toBe('gpt-6.1-terra');
  });

  it('sends pictures and long material to ChatGPT', () => {
    expect(pick(2, 'image', 'claude', at(10, 50), now)?.side).toBe('codex');
    const long = pick(4, 'long', 'claude', at(10, 50), now);
    expect(long?.model).toBe('gpt-6.2-sol@high');
  });

  it('stays on its side unless the other has at least twice the headroom', () => {
    expect(pick(2, 'general', 'claude', at(50, 20), now)?.side).toBe('claude');
    const moved = pick(2, 'general', 'claude', at(80, 10), now);
    expect(moved?.side).toBe('codex');
    expect(moved?.reason).toContain('much more usage left');
  });

  it('keeps a side past 90% for quick work only', () => {
    expect(pick(3, 'code', 'claude', at(92, 50), now)?.side).toBe('codex');
    expect(pick(1, 'general', 'claude', at(92, 91), now)?.side).toBe('claude');
    // Both past 90%: still somewhere to go.
    expect(pick(3, 'code', 'claude', at(95, 93), now)).not.toBeNull();
  });

  it('decides on a clear opener, waits on a vague one, and always by the third message', () => {
    expect(
      decide(['Refactor the gate'], verdict(4, 'code', 0.5), 'claude', at(10, 10)).route.decided,
    ).toBe(true);
    const wait = decide(['hey'], verdict(1, 'general', 0.03), 'claude', at(10, 10));
    expect(wait.route.decided).toBe(false);
    // Waiting runs the judge's tier, capped at normal.
    expect(wait.pick?.model).toBe('claude-sonnet-5-6@medium');
    const hardGuess = decide(['hmm'], verdict(4, 'general', 0.03), 'claude', at(10, 10));
    expect(hardGuess.route).toMatchObject({ decided: false, tier: 2 });
    expect(hardGuess.pick?.model).toBe('claude-sonnet-5-6@medium');
    expect(
      decide(['a', 'b', 'c'], verdict(3, 'code', 0.03), 'claude', at(10, 10)).route,
    ).toMatchObject({
      decided: true,
      tier: 3,
    });
  });
});

describe('correcting Auto', () => {
  const auto = { decided: true, tier: 2 as const, kind: 'code' as const };

  it('fixes the chat at the level the person set', () => {
    const r = relabel(auto, { tier: 3, wait: false }, 4, 'claude', at(10, 10));
    expect(r.route).toMatchObject({ decided: true, tier: 3, label: { tier: 3, wait: false } });
    expect(r.route.from).toBeUndefined();
    expect(r.pick?.model).toBe('claude-opus-5-6@medium');
  });

  it('waits for the judge from the next message, on their level as a floor', () => {
    const r = relabel(auto, { tier: 3, wait: true }, 4, 'claude', at(10, 10));
    expect(r.route).toMatchObject({ decided: false, tier: 3, from: 4 });
    expect(r.pick?.model).toBe('claude-opus-5-6@medium');
  });

  it('never goes below their waiting level, and goes above it when the judge says so', () => {
    const label = { tier: 3 as const, wait: true };
    // They said hard and wait; a vague "build it" judged normal still runs hard.
    const still = decide(['build it'], verdict(2, 'code', 0.08), 'claude', at(10, 10), label);
    expect(still.route).toMatchObject({ decided: false, tier: 3 });
    expect(still.pick?.model).toBe('claude-opus-5-6@medium');
    const lower = decide(['build it'], verdict(2, 'code', 0.9), 'claude', at(10, 10), label);
    expect(lower.route).toMatchObject({ decided: true, tier: 3 });
    const higher = decide(['rebuild it all'], verdict(4, 'code', 0.9), 'claude', at(10, 10), label);
    expect(higher.route).toMatchObject({ decided: true, tier: 4 });
  });

  it("keeps their level while the judge still says wait, and takes the judge's once it decides", () => {
    const label = { tier: 2 as const, wait: true };
    const still = decide(['more'], verdict(1, 'code', 0.03), 'claude', at(10, 10), label);
    expect(still.route).toMatchObject({ decided: false, tier: 2 });
    const done = decide(['now build it'], verdict(3, 'code', 0.8), 'claude', at(10, 10), label);
    expect(done.route).toMatchObject({ decided: true, tier: 3 });
  });
});

describe('tierFromProbs', () => {
  it('makes hard and hardest together above half hard, and nothing else', () => {
    expect(tierFromProbs([0.08, 0.4, 0.26, 0.26])).toBe(3); // a vague "build it"
    expect(tierFromProbs([0.15, 0.48, 0.25, 0.12])).toBe(2);
    expect(tierFromProbs([0.07, 0.19, 0.29, 0.45])).toBe(4); // never lowers a hardest guess
    expect(tierFromProbs([0.48, 0.45, 0.04, 0.03])).toBe(1); // no rule at the quick/normal edge
  });
});

describe('Auto chats', () => {
  const person = { id: 'p', name: 'Tester', admin: true, shell: true } as unknown as Person;
  beforeEach(() => {
    limits.state = { claude: {}, codex: {} };
  });

  it('judges each message until decided, then stops asking', async () => {
    const ran: { engine: EngineId; model: string }[] = [];
    const engine = (id: EngineId): Engine => ({
      id,
      models: async () => [],
      compact: async (c) => ({ sessionId: c.sessionId }),
      async run(t: TurnInput) {
        ran.push({ engine: id, model: t.model });
        if (!t.sessionId) t.emit({ type: 'session', sessionId: `${id}-s` });
        t.emit({ type: 'text', text: 'ok' });
      },
    });
    const bus = new Bus();
    const agents = new Agents(
      { claude: engine('claude'), codex: engine('codex'), opencode: engine('opencode') },
      new Gate(bus),
      bus,
    );
    const answers = [verdict(1, 'general', 0.03), verdict(3, 'code', 0.6)];
    let asked = 0;
    agents.judge = async () => answers[asked++] ?? verdict(1, 'general', 0.9);
    const store = new Store(mkdtempSync(join(tmpdir(), 'lifeos-route-')));
    const chat = store.create({ title: 'T', engine: 'claude', model: 'claude-sonnet-5-6@medium' });
    store.update(chat.id, { auto: { decided: false } });
    const send = async (text: string) => {
      const idle = new Promise<void>((done) =>
        bus.on('p', (e) => e.type === 'chat.busy' && !e.busy && done()),
      );
      agents.send(person, store, chat.id, text);
      await idle;
    };
    await send('hey');
    expect(store.get(chat.id)?.auto?.decided).toBe(false);
    await send('The Android app crashes when I open a PDF, logs attached');
    expect(store.get(chat.id)?.auto).toMatchObject({ decided: true, tier: 3, kind: 'code' });
    await send('and the iPhone too');
    expect(asked).toBe(2);
    expect(ran.map((r) => r.model)).toEqual([
      'claude-sonnet-5-6@medium',
      'claude-opus-5-6@medium',
      'claude-opus-5-6@medium',
    ]);
    const log = readFileSync(join(store.dir, 'routing.jsonl'), 'utf8').trim().split('\n');
    expect(log).toHaveLength(2);
    expect(JSON.parse(log[1] ?? '{}')).toMatchObject({ decided: true, tier: 3 });
  });

  it('moves Auto chats off Haiku and Luna low on their next turn, and leaves a hand-picked one', async () => {
    const ran: string[] = [];
    const engine = (id: EngineId): Engine => ({
      id,
      models: async () => [],
      compact: async (c) => ({ sessionId: c.sessionId }),
      async run(t: TurnInput) {
        ran.push(t.model);
        t.emit({ type: 'text', text: 'ok' });
      },
    });
    const bus = new Bus();
    const agents = new Agents(
      { claude: engine('claude'), codex: engine('codex'), opencode: engine('opencode') },
      new Gate(bus),
      bus,
    );
    const store = new Store(mkdtempSync(join(tmpdir(), 'lifeos-route-')));
    const auto = { decided: true, tier: 1 as const };
    for (const [engine, model, auto_] of [
      ['claude', 'claude-haiku-5-5@low', auto],
      ['codex', 'gpt-6-luna@low', auto],
      ['claude', 'claude-haiku-5-5@low', undefined],
    ] as const) {
      const chat = store.create({ title: 'T', engine, model });
      store.update(chat.id, { auto: auto_ });
      const idle = new Promise<void>((done) =>
        bus.on('p', (e) => e.type === 'chat.busy' && e.chatId === chat.id && !e.busy && done()),
      );
      agents.send(person, store, chat.id, 'hello');
      await idle;
    }
    expect(ran).toEqual(['claude-sonnet-5-6@medium', 'gpt-6.1-terra', 'claude-haiku-5-5@low']);
  });

  it('judges again from the next message after a "wait" correction', async () => {
    const seen: string[][] = [];
    const engine = (id: EngineId): Engine => ({
      id,
      models: async () => [],
      compact: async (c) => ({ sessionId: c.sessionId }),
      async run(t: TurnInput) {
        if (!t.sessionId) t.emit({ type: 'session', sessionId: `${id}-s` });
        t.emit({ type: 'text', text: 'ok' });
      },
    });
    const bus = new Bus();
    const agents = new Agents(
      { claude: engine('claude'), codex: engine('codex'), opencode: engine('opencode') },
      new Gate(bus),
      bus,
    );
    agents.judge = async (m) => {
      seen.push(m);
      return verdict(4, 'code', 0.9);
    };
    const store = new Store(mkdtempSync(join(tmpdir(), 'lifeos-route-')));
    const chat = store.create({ title: 'T', engine: 'claude', model: 'claude-sonnet-5-6@medium' });
    for (const text of ['one', 'two', 'three', 'four'])
      store.append(chat.id, { id: text, role: 'user', text, at: new Date().toISOString() });
    store.update(chat.id, {
      auto: { decided: false, tier: 2, label: { tier: 2, wait: true }, from: 4 },
    });
    const idle = new Promise<void>((done) =>
      bus.on('p', (e) => e.type === 'chat.busy' && !e.busy && done()),
    );
    agents.send(person, store, chat.id, 'now the big refactor');
    await idle;
    // The judge reads the three messages before the wait as context, then the new one.
    expect(seen).toEqual([['two', 'three', 'four', 'now the big refactor']]);
    expect(store.get(chat.id)?.auto).toMatchObject({ decided: true, tier: 4 });
    expect(store.get(chat.id)?.model).toBe('claude-opus-5-6@high');
  });
});
