import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AutoRoute } from '@lifeos/shared';
import { DECIDE_AT, type Kind, type Verdict } from './judge/judge.ts';
import {
  GUARD_PERCENT,
  type Limits,
  modelName,
  SIDE_NAMES,
  SIDES,
  type Side,
  limits as shared,
  tierModel,
} from './limits.ts';

/** How much more headroom the other side needs before a chat leaves the side it's on for no other reason. */
export const SWITCH_FACTOR = 2;

/** The kinds of work one side does better: pictures are made on ChatGPT; long material reads on Sol. */
const SPECIALIST: Partial<Record<Kind, { side: Side; why: string }>> = {
  image: { side: 'codex', why: 'pictures are made on ChatGPT' },
  long: { side: 'codex', why: 'long material reads best on GPT 6.2 Sol' },
};

export interface Pick {
  side: Side;
  model: string;
  reason: string;
}

/**
 * Which side and model for this much work of this kind. Rules: a specialised kind goes to its side;
 * a side past 90% takes only quick work; otherwise stay on the chat's side unless the other has much more headroom
 * (headroom = what's left per hour until it resets). Null when both are used up.
 */
export function pick(
  tier: 1 | 2 | 3 | 4,
  kind: Kind,
  current: Side | null,
  l: Limits = shared,
  now = Date.now(),
): Pick | null {
  const ok = (s: Side) => !l.blocked(s, now) && (tier === 1 || l.used(s, now) < GUARD_PERCENT);
  let open = SIDES.filter(ok);
  // Both past 90%: quick-only would leave nowhere to go, so take whichever isn't used up.
  if (!open.length) open = SIDES.filter((s) => !l.blocked(s, now));
  if (!open.length) return null;
  const room = (s: Side) => l.headroom(s, now);
  const best = [...open].sort((a, b) => room(b) - room(a))[0] as Side;
  const special = SPECIALIST[kind];
  let side: Side;
  let reason: string;
  if (special && open.includes(special.side)) {
    side = special.side;
    reason = special.why;
  } else if (current && open.includes(current)) {
    const other = open.find((s) => s !== current);
    const move = other && room(other) >= SWITCH_FACTOR * Math.max(room(current), 0.01);
    side = move && other ? other : current;
    reason = move
      ? `${SIDE_NAMES[side]} has much more usage left`
      : `staying on ${SIDE_NAMES[side]}`;
  } else {
    side = best;
    reason = current
      ? `${SIDE_NAMES[current]} is near its limit`
      : `${SIDE_NAMES[side]} has more usage left`;
  }
  const model =
    kind === 'long' && side === 'codex'
      ? tier >= 3
        ? 'gpt-6.2-sol@high'
        : 'gpt-6.2-sol@medium'
      : tierModel(tier, side);
  return { side, model, reason };
}

const TIER_WORDS = { 1: 'quick', 2: 'normal', 3: 'hard', 4: 'hardest' } as const;

/**
 * Auto routing for one turn: the judge reads the chat's first messages (up to three) and the chat's model is set
 * from its verdict. Decided once the judge says the opening is clear, or at the third message; then fixed.
 */
export function decide(
  messages: string[],
  verdict: Verdict | null,
  current: Side | null,
  l: Limits = shared,
  label?: AutoRoute['label'],
): { route: AutoRoute; pick: Pick | null } {
  const decided = (verdict ? verdict.decide >= DECIDE_AT : false) || messages.length >= 3;
  // Still deciding: the judge's tier, but never above normal (a hard guess waits on tier 2; a quick one runs quick).
  // After the person said "wait" with a level, their level is a floor, before and after the judge
  // decides: Wait means "look again", never "go lower than I said".
  const guess = verdict?.tier ?? 2;
  const judged: 1 | 2 | 3 | 4 = decided && verdict ? verdict.tier : guess === 1 ? 1 : 2;
  const tier = (label ? Math.max(judged, label.tier) : judged) as 1 | 2 | 3 | 4;
  const kind: Kind = verdict?.kind ?? 'general';
  const p = pick(tier, kind, current, l);
  const why = p
    ? `${TIER_WORDS[tier]} ${kind === 'general' ? 'work' : kind}${decided ? '' : ' (still deciding)'}: ${modelName(p.model)}, ${p.reason}`
    : 'both subscriptions are used up';
  return {
    route: {
      decided,
      tier,
      kind,
      reason: verdict ? why : `the judge didn't answer, so ${p ? modelName(p.model) : 'no model'}`,
    },
    pick: p,
  };
}

/**
 * The person's correction of an Auto chat ("Auto model: wrong choice"): their level, and whether the chat should wait
 * for the judge to look again from the next message. Not waiting fixes the chat at that level now.
 */
export function relabel(
  auto: AutoRoute,
  label: { tier: 1 | 2 | 3 | 4; wait: boolean },
  userMessages: number,
  current: Side | null,
  l: Limits = shared,
): { route: AutoRoute; pick: Pick | null } {
  const kind = auto.kind ?? 'general';
  const tier = label.tier;
  const p = pick(tier, kind, current, l);
  const model = p ? modelName(p.model) : 'no model';
  return {
    route: {
      decided: !label.wait,
      tier,
      kind,
      label,
      ...(label.wait ? { from: userMessages } : {}),
      reason: label.wait
        ? `you said wait: at least ${model} while Auto looks again from the next message`
        : `you set it to ${TIER_WORDS[label.tier]}: ${model}${p && p.side !== current ? `, ${p.reason}` : ''}`,
    },
    pick: p,
  };
}

/** One line per decision in the person's folder (routing.jsonl), for tuning (step 6). */
export function logRoute(dir: string, entry: Record<string, unknown>) {
  try {
    appendFileSync(
      join(dir, 'routing.jsonl'),
      `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`,
    );
  } catch {}
}
