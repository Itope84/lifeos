import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { newId } from './db.ts';

/** A recurring agent job: at each time its cron names, its prompt runs in its own chat, unattended. */
export interface Schedule {
  id: string;
  name: string;
  prompt: string;
  /** Five fields, local time: minute hour day-of-month month day-of-week (e.g. "30 7 * * 1-5"). */
  cron: string;
  enabled: boolean;
  createdAt: string;
  lastRunAt?: string;
}

const FIELDS: [number, number][] = [
  [0, 59],
  [0, 23],
  [1, 31],
  [1, 12],
  [0, 7],
];

/** One cron field ("*", "5", "1-5", "*\/15", "1,3,5") as the set of values it allows. Throws if malformed. */
function field(src: string, [lo, hi]: [number, number]): Set<number> {
  const out = new Set<number>();
  for (const part of src.split(',')) {
    const m = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(part.trim());
    if (!m) throw new Error(`"${part}" is not a cron field`);
    const step = m[2] ? Number(m[2]) : 1;
    const [a, b] =
      m[1] === '*'
        ? [lo, hi]
        : (m[1] ?? '').includes('-')
          ? (m[1] ?? '').split('-').map(Number)
          : [Number(m[1]), m[2] ? hi : Number(m[1])];
    if (a === undefined || b === undefined || a < lo || b > hi || a > b || step < 1)
      throw new Error(`"${part}" is out of range`);
    for (let v = a; v <= b; v += step) out.add(v);
  }
  return out;
}

/** Does this cron fire in the minute of `d` (local time)? Throws if the cron is malformed. */
export function cronMatches(cron: string, d: Date): boolean {
  const parts = cron.trim().split(/\s+/);
  if (parts.length !== 5)
    throw new Error('A cron needs five fields: minute hour day month weekday');
  const [mi, h, dom, mo, dow] = parts.map((p, i) => field(p, FIELDS[i] as [number, number]));
  const day = d.getDay();
  const domAny = parts[2] === '*';
  const dowAny = parts[4] === '*';
  const dayOk = (dom as Set<number>).has(d.getDate());
  const wdOk = (dow as Set<number>).has(day) || (day === 0 && (dow as Set<number>).has(7));
  // Cron's rule: when both day fields are restricted, either one matching is enough.
  const days = domAny || dowAny ? dayOk && wdOk : dayOk || wdOk;
  return (
    (mi as Set<number>).has(d.getMinutes()) &&
    (h as Set<number>).has(d.getHours()) &&
    (mo as Set<number>).has(d.getMonth() + 1) &&
    days
  );
}

/** The next time the cron fires after `from` (checked minute by minute, up to a year). */
export function nextRun(cron: string, from = new Date()): Date | null {
  const d = new Date(from);
  d.setSeconds(0, 0);
  for (let i = 0; i < 366 * 24 * 60; i++) {
    d.setMinutes(d.getMinutes() + 1);
    if (cronMatches(cron, d)) return new Date(d);
  }
  return null;
}

/** A person's schedules, in schedules.json in their folder. */
export class Schedules {
  private file: string;
  constructor(dir: string) {
    this.file = join(dir, 'schedules.json');
  }

  all(): Schedule[] {
    return existsSync(this.file) ? (JSON.parse(readFileSync(this.file, 'utf8')) as Schedule[]) : [];
  }

  get(id: string) {
    return this.all().find((s) => s.id === id);
  }

  add(input: { name: string; prompt: string; cron: string; enabled?: boolean }): Schedule {
    cronMatches(input.cron, new Date());
    if (!input.name?.trim() || !input.prompt?.trim())
      throw new Error('A schedule needs a name and a prompt.');
    const s: Schedule = {
      id: newId(5).replace(/[^\w]/g, 'x'),
      name: input.name.trim().slice(0, 80),
      prompt: input.prompt.trim(),
      cron: input.cron.trim(),
      enabled: input.enabled ?? true,
      createdAt: new Date().toISOString(),
    };
    this.save([...this.all(), s]);
    return s;
  }

  update(id: string, patch: Partial<Omit<Schedule, 'id' | 'createdAt'>>): Schedule | undefined {
    if (patch.cron) cronMatches(patch.cron, new Date());
    let out: Schedule | undefined;
    this.save(
      this.all().map((s) => {
        if (s.id !== id) return s;
        out = { ...s, ...patch };
        return out;
      }),
    );
    return out;
  }

  remove(id: string): boolean {
    const all = this.all();
    this.save(all.filter((s) => s.id !== id));
    return all.some((s) => s.id === id);
  }

  /** The ones to start now: enabled, matching this minute, not yet run in it. */
  due(now: Date): Schedule[] {
    const minute = new Date(now);
    minute.setSeconds(0, 0);
    return this.all().filter((s) => {
      if (!s.enabled) return false;
      try {
        if (!cronMatches(s.cron, now)) return false;
      } catch {
        return false;
      }
      return !s.lastRunAt || new Date(s.lastRunAt) < minute;
    });
  }

  private save(all: Schedule[]) {
    writeFileSync(this.file, `${JSON.stringify(all, null, 2)}\n`);
  }
}
