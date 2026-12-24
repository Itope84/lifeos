import { appendFileSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** One agent turn, for Ops: what it cost, how long it took, and how it ended. */
export interface TurnRecord {
  at: string;
  endedAt: string;
  chatId: string;
  title: string;
  kind: string;
  engine: string;
  model: string;
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  ok: boolean;
  stopped?: boolean;
  error?: string;
  /** What started it when nobody typed it: "home" (the 3am run) or "schedule:<id>". */
  by?: string;
}

/** turns.jsonl in each person's folder; trimmed to the newest 5,000 when it passes 2 MB. */
export function recordTurn(dir: string, t: TurnRecord) {
  const file = join(dir, 'turns.jsonl');
  appendFileSync(file, `${JSON.stringify(t)}\n`);
  try {
    if (statSync(file).size > 2_000_000) {
      const lines = readFileSync(file, 'utf8').trim().split('\n');
      writeFileSync(file, `${lines.slice(-5000).join('\n')}\n`);
    }
  } catch {}
}

export function readTurns(dir: string, sinceMs = 0): TurnRecord[] {
  const file = join(dir, 'turns.jsonl');
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .trim()
    .split('\n')
    .flatMap((l) => {
      try {
        return [JSON.parse(l) as TurnRecord];
      } catch {
        return [];
      }
    })
    .filter((t) => Date.parse(t.at) >= sinceMs);
}

/** Spend over a window: total, by engine and model, and the costliest chats. */
export function usageSummary(turns: TurnRecord[]) {
  const sum = { costUsd: 0, turns: 0, inputTokens: 0, outputTokens: 0 };
  const models = new Map<
    string,
    { model: string; engine: string; costUsd: number; turns: number }
  >();
  const chats = new Map<
    string,
    { chatId: string; title: string; costUsd: number; turns: number }
  >();
  for (const t of turns) {
    sum.costUsd += t.costUsd;
    sum.turns += 1;
    sum.inputTokens += t.inputTokens;
    sum.outputTokens += t.outputTokens;
    const m = models.get(t.model) ?? { model: t.model, engine: t.engine, costUsd: 0, turns: 0 };
    m.costUsd += t.costUsd;
    m.turns += 1;
    models.set(t.model, m);
    const c = chats.get(t.chatId) ?? { chatId: t.chatId, title: t.title, costUsd: 0, turns: 0 };
    c.costUsd += t.costUsd;
    c.turns += 1;
    c.title = t.title;
    chats.set(t.chatId, c);
  }
  return {
    ...sum,
    models: [...models.values()].sort((a, b) => b.costUsd - a.costUsd),
    chats: [...chats.values()].sort((a, b) => b.costUsd - a.costUsd).slice(0, 10),
  };
}
