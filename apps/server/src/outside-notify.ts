import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { Note } from './apns.ts';

/**
 * Notifications from other services on this Mac (a backup job, say), sent to the owner's devices the
 * same way LifeOS sends its own. Served on the loopback door only (`POST /notify` on the internal port), and each
 * call carries the token kept in `<data>/notify-token` (made on first start, readable by this user only), since
 * anything running on the Mac can reach the loopback port.
 *
 * Body: { source, title, body, tag? }. A tag replaces the earlier notification with the same tag on the phone.
 * At most HOURLY_LIMIT a rolling hour, so a service stuck in a loop can't flood the phone.
 */
export const HOURLY_LIMIT = 30;
const MAX_TITLE = 120;
const MAX_BODY = 1000;

export function notifyToken(file: string): string {
  if (existsSync(file)) {
    const t = readFileSync(file, 'utf8').trim();
    if (t.length >= 32) return t;
  }
  const t = randomBytes(32).toString('hex');
  writeFileSync(file, `${t}\n`, { mode: 0o600 });
  chmodSync(file, 0o600);
  return t;
}

export interface OutsideNotifyDeps {
  token: string;
  /** The owner's person id, or undefined when there is no owner yet. */
  owner: () => string | undefined;
  notify: (personId: string, msg: Note) => void;
  now?: () => number;
}

export type Answer = { status: 200 | 400 | 401 | 429 | 503; body: Record<string, unknown> };

const text = (v: unknown, max: number) =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;

export function outsideNotify(deps: OutsideNotifyDeps) {
  const sent: number[] = [];
  const now = deps.now ?? Date.now;
  return (authorization: string | undefined, body: unknown): Answer => {
    if (authorization !== `Bearer ${deps.token}`)
      return { status: 401, body: { error: 'bad token' } };
    const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const source = text(b.source, 40);
    const title = text(b.title, MAX_TITLE);
    const msg = text(b.body, MAX_BODY);
    if (!source || !title || !msg)
      return { status: 400, body: { error: 'source, title and body are required' } };
    const tag = text(b.tag, 80);
    const owner = deps.owner();
    if (!owner) return { status: 503, body: { error: 'no owner yet' } };
    const t = now();
    while (sent.length && (sent[0] as number) < t - 3_600_000) sent.shift();
    if (sent.length >= HOURLY_LIMIT) return { status: 429, body: { error: 'too many this hour' } };
    sent.push(t);
    deps.notify(owner, {
      title: `${source}: ${title}`,
      body: msg,
      tag: `outside-${source}-${tag ?? 'note'}`,
    });
    return { status: 200, body: { ok: true } };
  };
}
