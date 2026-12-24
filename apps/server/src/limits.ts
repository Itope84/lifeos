import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { EngineId } from '@lifeos/shared';
import { resolveModel } from './catalog.ts';

/** The two subscriptions LifeOS runs on. */
export type Side = 'claude' | 'codex';
export const SIDES: Side[] = ['claude', 'codex'];
export const SIDE_NAMES: Record<Side, string> = { claude: 'Claude', codex: 'ChatGPT' };

/** One usage window as the provider reports it. */
export interface UsageWindow {
  /** 0 to 100. */
  usedPercent: number;
  /** When it resets (ms since 1970), if known. */
  resetsAt?: number;
  /** The window's length in minutes (300 = 5 hours, 10080 = a week). */
  minutes?: number;
}

export interface SideLimits {
  fiveHour?: UsageWindow;
  week?: UsageWindow;
  plan?: string;
  /** When the provider last told us (ms). */
  at?: number;
  /** The provider refused a turn for usage until then (ms). */
  blockedUntil?: number;
}

/** Past this much of either window, a side takes only quick work (the 90% guard). */
export const GUARD_PERCENT = 90;

/**
 * How much of each subscription is left, from what the engines report as they run: Claude's rate_limit_event on
 * every turn, Codex's account/rateLimits. Shared by the meters, failover and (later) Auto routing.
 */
export class Limits {
  state: Record<Side, SideLimits> = { claude: {}, codex: {} };
  private listeners: (() => void)[] = [];
  private file?: string;

  /** Keeps the state in a file, so a restart doesn't forget how much is left (Auto routing would be blind). */
  keepIn(file: string) {
    this.file = file;
    try {
      if (existsSync(file))
        this.state = { claude: {}, codex: {}, ...JSON.parse(readFileSync(file, 'utf8')) };
    } catch {}
  }

  onChange(fn: () => void) {
    this.listeners.push(fn);
  }

  update(side: Side, patch: Partial<SideLimits>) {
    const was = this.state[side];
    this.state[side] = { ...was, ...patch, at: Date.now() };
    if (this.file)
      try {
        writeFileSync(this.file, JSON.stringify(this.state));
      } catch {}
    for (const fn of this.listeners) fn();
  }

  /** The provider refused a turn for usage; until when, if it said (else the soonest reset we know, else 30 min). */
  block(side: Side, until?: number) {
    const s = this.state[side];
    const full = [s.fiveHour, s.week].filter((w) => w && w.usedPercent >= 100 && w.resetsAt);
    const known = full.map((w) => w?.resetsAt ?? 0);
    const when = until ?? (known.length ? Math.max(...known) : Date.now() + 30 * 60_000);
    this.update(side, { blockedUntil: when });
  }

  blocked(side: Side, now = Date.now()): boolean {
    const s = this.state[side];
    if (s.blockedUntil && s.blockedUntil > now) return true;
    return [s.fiveHour, s.week].some(
      (w) => w && w.usedPercent >= 100 && (w.resetsAt ?? Number.POSITIVE_INFINITY) > now,
    );
  }

  /** The higher of the two windows' use, 0–100 (a window that has reset counts as 0). */
  used(side: Side, now = Date.now()): number {
    const s = this.state[side];
    return Math.max(
      0,
      ...[s.fiveHour, s.week].map((w) =>
        w && (w.resetsAt ?? Number.POSITIVE_INFINITY) > now ? w.usedPercent : 0,
      ),
    );
  }

  /**
   * Headroom: what's left per hour until it resets, the tighter of the two windows. A side we know nothing about
   * counts as half full over five hours.
   */
  headroom(side: Side, now = Date.now()): number {
    if (this.blocked(side, now)) return 0;
    const s = this.state[side];
    const rates = [s.fiveHour, s.week]
      .filter((w): w is UsageWindow => !!w)
      .map((w) => {
        if (w.resetsAt && w.resetsAt <= now) return 100 / ((w.minutes ?? 300) / 60);
        const hours = w.resetsAt ? Math.max(0.25, (w.resetsAt - now) / 3_600_000) : 5;
        return (100 - w.usedPercent) / hours;
      });
    return rates.length ? Math.min(...rates) : 10;
  }

  /** When a blocked side is free again (ms), if known. */
  freeAt(side: Side): number | undefined {
    const s = this.state[side];
    const times = [
      s.blockedUntil,
      ...[s.fiveHour, s.week].filter((w) => w && w.usedPercent >= 100).map((w) => w?.resetsAt),
    ].filter((t): t is number => !!t && t > Date.now());
    return times.length ? Math.max(...times) : undefined;
  }
}

/** One per server: both engines report into it. */
export const limits = new Limits();

/** A side's subscription is used up: the caller can try the other side. */
export class LimitError extends Error {
  constructor(readonly side: Side) {
    const until = limits.freeAt(side);
    super(`${SIDE_NAMES[side]} usage is used up${until ? ` until ${when(until)}` : ''}.`);
  }
}

export const sideOf = (engine: EngineId): Side | null =>
  engine === 'claude' || engine === 'codex' ? engine : null;

/**
 * The model tiers: the same kind of work on either side. `model@effort`.
 * 4 hardest, 3 hard, 2 normal, 1 quick. Claude's are families, resolved to the newest version in the
 * live catalog by `tierModel`; ChatGPT's are exact models (OpenAI names versions, not families).
 */
export const TIERS: Record<1 | 2 | 3 | 4, Record<Side, string>> = {
  4: { claude: 'opus@high', codex: 'gpt-6.3-astra@medium' },
  3: { claude: 'opus@medium', codex: 'gpt-6.3-astra@low' },
  2: { claude: 'sonnet@medium', codex: 'gpt-6.2-sol@medium' },
  // Claude's quick tier is Sonnet, not Haiku. Terra on the default effort.
  1: { claude: 'sonnet@medium', codex: 'gpt-6.1-terra' },
};

/** A tier's model on a side, as an exact model ("opus@high" → "claude-opus-5-6@high"). */
export const tierModel = (tier: 1 | 2 | 3 | 4, side: Side) => resolveModel(TIERS[tier][side]);

/** A model string's tier, by name and effort: Opus and Astra hard, Sol and Terra on high effort hard, Sonnet and Sol normal, Haiku, Luna and Terra quick. */
export function tierOf(model: string): 1 | 2 | 3 | 4 {
  const [name = '', effort] = model.split('@');
  if (/opus/.test(name)) return ['high', 'xhigh', 'max'].includes(effort ?? '') ? 4 : 3;
  if (/astra/.test(name)) return effort === 'low' ? 3 : 4;
  if (/haiku|luna/.test(name)) return 1;
  if (/sol|terra/.test(name) && ['high', 'xhigh', 'max'].includes(effort ?? '')) return 3;
  if (/terra/.test(name)) return 1;
  return 2;
}

/** The same tier on the other side, for failover. */
export function equivalent(model: string, to: Side): string {
  return tierModel(tierOf(model), to);
}

/** "19:00" today, or "Tue 19:00" later in the week. */
export function when(ms: number): string {
  const d = new Date(ms);
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString()
    ? time
    : `${d.toLocaleDateString('en-GB', { weekday: 'short' })} ${time}`;
}

/** "gpt-6.2-sol@medium" → "GPT 6.2 Sol", "claude-opus-5-5@high" → "Opus 5.5 (high effort)". */
export function modelName(model: string): string {
  const [name = model, effort] = model.split('@');
  const gpt = /^gpt-([\d.]+)-(\w+)$/.exec(name);
  const base = gpt
    ? `GPT ${gpt[1]} ${gpt[2]?.[0]?.toUpperCase()}${gpt[2]?.slice(1)}`
    : name
        .replace(/^claude-/, '')
        .replace(/-(\d+)-(\d+)$/, ' $1.$2')
        .replace(/^./, (x) => x.toUpperCase());
  return effort && effort !== 'medium' ? `${base} (${effort} effort)` : base;
}
