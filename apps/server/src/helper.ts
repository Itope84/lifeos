import { oneShot } from './engines/claude.ts';
import type { CodexEngine } from './engines/codex.ts';
import { equivalent, LimitError, type Limits, limits, SIDES, type Side } from './limits.ts';
import { pick } from './route.ts';

/** The side a quick helper call goes to first: whichever has more room for it, then the other. */
export function helperOrder(l: Limits = limits, now = Date.now()): Side[] {
  const first = pick(1, 'general', null, l, now)?.side ?? 'claude';
  return [first, ...SIDES.filter((s) => s !== first)];
}

/** One call on a side, with no tools (or reading files under cwd). */
export async function callSide(
  side: Side,
  model: string,
  system: string,
  prompt: string,
  codex: CodexEngine | undefined,
  opts: { cwd?: string; read?: boolean } = {},
): Promise<string> {
  if (side === 'claude') return oneShot(model, system, prompt, opts);
  if (!codex) throw new Error('ChatGPT is not set up on this Mac.');
  return (await codex.oneShot(model, system, prompt, opts.cwd ? { cwd: opts.cwd } : {})).text;
}

/**
 * The helper model (titles, summaries, the Gate's judge, commit messages, dictation tidy-up) on whichever side has
 * more room; if that side is used up or fails, the other side's helper.
 */
export async function helper(
  models: Partial<Record<Side, string>>,
  system: string,
  prompt: string,
  codex: CodexEngine | undefined,
): Promise<string> {
  let last: unknown;
  for (const side of helperOrder()) {
    const model = models[side];
    if (!model || (side === 'codex' && !codex)) continue;
    try {
      return await callSide(side, model, system, prompt, codex);
    } catch (e) {
      last = e;
    }
  }
  throw last ?? new Error('No helper model is set up.');
}

export const CONSULT_SYSTEM =
  "Another AI agent working with a person asks you for a second opinion. Answer its question directly: say what you'd do and why, point out mistakes or risks it may have missed, and say plainly when you agree. You can read files in the working folder to check; you can't change anything. Be brief: a few short paragraphs or bullets.";

/** A second opinion from the other side's model at the same tier as the asking chat's model. */
export async function consult(
  chat: { engine: string; model: string },
  question: string,
  cwd: string,
  codex: CodexEngine | undefined,
): Promise<{ side: Side; model: string; text: string }> {
  const side: Side = chat.engine === 'codex' ? 'claude' : 'codex';
  if (limits.blocked(side)) throw new LimitError(side);
  const model = equivalent(chat.model, side);
  const text = await callSide(side, model, CONSULT_SYSTEM, question, codex, { cwd, read: true });
  return { side, model, text };
}
