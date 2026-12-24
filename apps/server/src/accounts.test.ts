import { mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Accounts, eventsBetween, plainBody } from './accounts.ts';

const ICS = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:test
BEGIN:VEVENT
UID:1
DTSTART:20261204T100000Z
DTEND:20261204T110000Z
SUMMARY:Dentist
LOCATION:High St
END:VEVENT
BEGIN:VEVENT
UID:2
DTSTART:20261201T090000Z
DTEND:20261201T091500Z
RRULE:FREQ=DAILY;COUNT=10
SUMMARY:Standup
END:VEVENT
BEGIN:VEVENT
UID:3
DTSTART;VALUE=DATE:20261205
DTEND;VALUE=DATE:20261206
SUMMARY:Holiday
END:VEVENT
BEGIN:VEVENT
UID:4
DTSTART:20261110T100000Z
DTEND:20261110T110000Z
SUMMARY:Old
END:VEVENT
END:VCALENDAR`;

describe('calendar', () => {
  it('lists the day’s events with recurring ones expanded', () => {
    const ev = eventsBetween(
      ICS,
      new Date('2026-12-04T00:00:00Z'),
      new Date('2026-12-05T00:00:00Z'),
    );
    expect(ev.map((e) => e.summary)).toEqual(['Standup', 'Dentist']);
    expect(ev[1]).toMatchObject({ location: 'High St', allDay: false });
  });
  it('includes all-day events on their day', () => {
    const ev = eventsBetween(
      ICS,
      new Date('2026-12-05T00:00:00Z'),
      new Date('2026-12-06T00:00:00Z'),
    );
    expect(ev.map((e) => e.summary)).toContain('Holiday');
  });
});

describe('mail', () => {
  it('reads the plain part of a multipart message', () => {
    const raw = `Subject: x\r\nContent-Type: multipart/alternative; boundary="b"\r\n\r\n--b\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\nHello =C2=A3=\r\n5 today\r\n--b\r\nContent-Type: text/html\r\n\r\n<p>Hello</p>\r\n--b--`;
    expect(plainBody(raw)).toBe('Hello £5 today');
  });
  it('strips html when there is no plain part', () => {
    const raw = `Content-Type: text/html\r\n\r\n<style>p{}</style><p>Your order&nbsp;has shipped</p>`;
    expect(plainBody(raw)).toBe('Your order has shipped');
  });
  it('keeps secrets in a private file and never shows them', () => {
    const a = new Accounts(mkdtempSync(join(tmpdir(), 'lifeos-acc-')));
    a.set({ gmail: { user: 'me@gmail.com', pass: 'abcd efgh' }, ical: 'https://x/basic.ics' });
    expect(a.status()).toEqual({ gmail: 'me@gmail.com', calendar: true });
    expect(statSync(join((a as unknown as { file: string }).file)).mode & 0o777).toBe(0o600);
    a.set({ ical: undefined });
    expect(a.status().calendar).toBe(false);
  });
});
