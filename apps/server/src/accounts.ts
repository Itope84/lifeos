/**
 * Mail (Gmail over IMAP with an app password) and calendar (a secret iCal address), read only. The password and the
 * address are secrets: they live in secrets.json in the person's folder (mode 600), never in settings or replies.
 */
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ImapFlow } from 'imapflow';
import ical from 'node-ical';

export interface Secrets {
  gmail?: { user: string; pass: string };
  ical?: string;
}

export class Accounts {
  private file: string;
  constructor(dir: string) {
    this.file = join(dir, 'secrets.json');
  }
  get(): Secrets {
    try {
      return existsSync(this.file) ? (JSON.parse(readFileSync(this.file, 'utf8')) as Secrets) : {};
    } catch {
      return {};
    }
  }
  set(patch: Partial<Secrets>) {
    const next = { ...this.get(), ...patch };
    for (const k of Object.keys(patch) as (keyof Secrets)[])
      if (patch[k] === undefined) delete next[k];
    writeFileSync(this.file, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
    chmodSync(this.file, 0o600);
  }
  /** What Settings may show: which are set, never the secrets. */
  status() {
    const s = this.get();
    return { gmail: s.gmail?.user ?? null, calendar: !!s.ical };
  }
}

// ---- Mail ----

export interface Mail {
  id: number;
  from: string;
  subject: string;
  date: string;
  unread: boolean;
  important: boolean;
}

async function withInbox<T>(
  acc: { user: string; pass: string },
  fn: (c: ImapFlow) => Promise<T>,
): Promise<T> {
  const client = new ImapFlow({
    host: 'imap.gmail.com',
    port: 993,
    secure: true,
    auth: { user: acc.user, pass: acc.pass.replace(/\s+/g, '') },
    logger: false,
    socketTimeout: 30_000,
  });
  await client.connect();
  try {
    const lock = await client.getMailboxLock('INBOX', { readOnly: true });
    try {
      return await fn(client);
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }
}

/** Messages matching a Gmail search (default: the last day's inbox, not promotions or social), newest first. */
export async function searchMail(
  acc: { user: string; pass: string },
  query = 'newer_than:1d -category:promotions -category:social',
  max = 25,
): Promise<Mail[]> {
  return withInbox(acc, async (c) => {
    const uids = (await c.search({ gmraw: query }, { uid: true })) || [];
    const pick = uids.slice(-max);
    if (!pick.length) return [];
    const out: Mail[] = [];
    for await (const m of c.fetch(
      pick,
      { uid: true, envelope: true, flags: true, labels: true },
      { uid: true },
    )) {
      const from = m.envelope?.from?.[0];
      out.push({
        id: m.uid,
        from: from ? (from.name ? `${from.name} <${from.address}>` : (from.address ?? '')) : '',
        subject: m.envelope?.subject ?? '(no subject)',
        date: new Date(m.envelope?.date ?? Date.now()).toISOString(),
        unread: !m.flags?.has('\\Seen'),
        important: !!m.labels?.has('\\Important'),
      });
    }
    return out.reverse();
  });
}

/** One message as plain text (headers that matter, then the body, cut to 12k characters). */
export async function readMail(acc: { user: string; pass: string }, uid: number): Promise<string> {
  return withInbox(acc, async (c) => {
    const m = await c.fetchOne(
      String(uid),
      { uid: true, envelope: true, source: true },
      { uid: true },
    );
    if (!m || !m.source) return 'No such message.';
    return `From: ${m.envelope?.from?.map((a) => a.address).join(', ')}\nTo: ${m.envelope?.to?.map((a) => a.address).join(', ')}\nDate: ${m.envelope?.date ? new Date(m.envelope.date).toISOString() : ''}\nSubject: ${m.envelope?.subject}\n\n${plainBody(m.source.toString('utf8')).slice(0, 12_000)}`;
  });
}

/** The readable text of a raw message: the first text/plain part, else text/html without tags. Rough but safe. */
export function plainBody(raw: string): string {
  const parts = raw.split(/\r?\n--[^\r\n]+\r?\n/);
  const pick = (type: string) =>
    parts.find((p) => new RegExp(`^content-type:\\s*${type}`, 'im').test(p.slice(0, 800)));
  const part = pick('text/plain') ?? pick('text/html') ?? raw;
  const split = part.search(/\r?\n\r?\n/);
  const head = split >= 0 ? part.slice(0, split) : '';
  let body = split >= 0 ? part.slice(split).trim() : part;
  if (/content-transfer-encoding:\s*base64/i.test(head))
    body = Buffer.from(body.replace(/\s+/g, ''), 'base64').toString('utf8');
  else if (/content-transfer-encoding:\s*quoted-printable/i.test(head))
    body = Buffer.from(
      body
        .replace(/=\r?\n/g, '')
        .replace(/=([0-9A-F]{2})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16))),
      'latin1',
    ).toString('utf8');
  if (/text\/html/i.test(head) || /<html|<div|<p[ >]/i.test(body))
    body = body
      .replace(/<(style|script)[\s\S]*?<\/\1>/gi, '')
      .replace(/<br\s*\/?>|<\/p>|<\/div>|<\/tr>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&quot;/g, '"');
  return body
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function mailBrief(acc: { user: string; pass: string }): Promise<string> {
  const mail = await searchMail(acc);
  if (!mail.length) return 'No new mail in the last day (promotions and social left out).';
  return mail
    .map(
      (m) =>
        `- [${m.id}] ${m.unread ? 'UNREAD ' : ''}${m.important ? 'IMPORTANT ' : ''}${m.date.slice(5, 16).replace('T', ' ')} from ${m.from}: ${m.subject}`,
    )
    .join('\n');
}

// ---- Calendar ----

export interface CalEvent {
  start: string;
  end: string;
  allDay: boolean;
  summary: string;
  location?: string;
}

const icsCache = new Map<string, { at: number; text: string }>();

async function ics(url: string): Promise<string> {
  const hit = icsCache.get(url);
  if (hit && Date.now() - hit.at < 15 * 60_000) return hit.text;
  const r = await fetch(url.replace(/^webcal:/, 'https:'), { signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`The calendar address said ${r.status}.`);
  const text = await r.text();
  if (!text.includes('BEGIN:VCALENDAR')) throw new Error('That address is not an iCal calendar.');
  icsCache.set(url, { at: Date.now(), text });
  return text;
}

/** Events overlapping [from, to), recurring ones expanded, in order. */
export function eventsBetween(text: string, from: Date, to: Date): CalEvent[] {
  const cal = ical.parseICS(text);
  const out: CalEvent[] = [];
  for (const c of Object.values(cal)) {
    if (!c || c.type !== 'VEVENT') continue;
    const instances = c.rrule
      ? ical.expandRecurringEvent(c, { from, to, expandOngoing: true })
      : [
          {
            start: c.start,
            end: c.end ?? c.start,
            isFullDay: c.datetype === 'date',
            summary: c.summary,
          },
        ];
    for (const i of instances) {
      const s = new Date(i.start as Date);
      const e = new Date((i.end as Date | undefined) ?? s);
      if (e <= from && +e !== +s) continue;
      if (s >= to || (+e === +s && s < from)) continue;
      out.push({
        start: s.toISOString(),
        end: e.toISOString(),
        allDay: !!i.isFullDay,
        summary: String((i as { summary?: unknown }).summary ?? c.summary ?? '(busy)'),
        ...(c.location ? { location: String(c.location) } : {}),
      });
    }
  }
  return out.sort((a, b) => a.start.localeCompare(b.start));
}

export async function calendarEvents(url: string, days = 1, at = new Date()): Promise<CalEvent[]> {
  const from = new Date(at);
  from.setHours(0, 0, 0, 0);
  const to = new Date(from);
  to.setDate(to.getDate() + days);
  return eventsBetween(await ics(url), from, to);
}

const hm = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

export function eventLine(e: CalEvent): string {
  const day = new Date(e.start).toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
  return `- ${day} ${e.allDay ? 'all day' : `${hm(e.start)}–${hm(e.end)}`}: ${e.summary}${e.location ? ` (${e.location})` : ''}`;
}

export async function calendarBrief(url: string): Promise<string> {
  const ev = await calendarEvents(url, 2);
  return ev.length ? ev.map(eventLine).join('\n') : 'Nothing on the calendar today or tomorrow.';
}
