import { generateKeyPairSync, verify } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { Apns, apnsConfig, apnsPayload } from './apns.ts';
import { Db } from './db.ts';
import { Push } from './push.ts';

const dir = mkdtempSync(join(tmpdir(), 'lifeos-apns-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('Apple push', () => {
  it('is off until the key file, key id and team id are all set', () => {
    expect(apnsConfig({})).toBeNull();
    expect(apnsConfig({ LIFEOS_APNS_KEY_FILE: 'k', LIFEOS_APNS_KEY_ID: 'A' })).toBeNull();
    expect(
      apnsConfig({ LIFEOS_APNS_KEY_FILE: 'k', LIFEOS_APNS_KEY_ID: 'A', LIFEOS_APNS_TEAM_ID: 'T' })
        ?.topic,
    ).toBe('com.example.lifeos');
  });

  it('signs an ES256 token Apple can check, and reuses it for 40 minutes', () => {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const keyFile = join(dir, 'AuthKey_TEST.p8');
    writeFileSync(keyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }));
    const apns = new Apns({
      keyFile,
      keyId: 'KEY123',
      teamId: 'TEAM45',
      topic: 'com.example.lifeos',
    });
    const t = apns.token(1_000_000);
    const [h, c, s] = t.split('.');
    expect(JSON.parse(Buffer.from(h ?? '', 'base64url').toString())).toEqual({
      alg: 'ES256',
      kid: 'KEY123',
    });
    expect(JSON.parse(Buffer.from(c ?? '', 'base64url').toString())).toEqual({
      iss: 'TEAM45',
      iat: 1000,
    });
    const ok = verify(
      'sha256',
      Buffer.from(`${h}.${c}`),
      { key: publicKey, dsaEncoding: 'ieee-p1363' },
      Buffer.from(s ?? '', 'base64url'),
    );
    expect(ok).toBe(true);
    expect(apns.token(1_000_000 + 39 * 60_000)).toBe(t);
    expect(apns.token(1_000_000 + 41 * 60_000)).not.toBe(t);
    apns.close();
  });

  it('puts Allow / No on approvals and Reply on finished replies', () => {
    const a = apnsPayload({
      title: 'Needs you',
      body: 'x',
      approvalId: 'ap1',
      chatId: 'c1',
      tag: 'ap1',
    });
    expect(a.aps).toMatchObject({
      category: 'APPROVAL',
      'interruption-level': 'time-sensitive',
      'thread-id': 'c1',
    });
    expect(a).toMatchObject({ approvalId: 'ap1', chatId: 'c1' });
    expect(apnsPayload({ title: 't', body: 'b', chatId: 'c1' }).aps).toMatchObject({
      category: 'REPLY',
    });
  });

  it('sends to registered iPhones and drops ones Apple says are gone', async () => {
    const db = new Db(mkdtempSync(join(dir, 'db-')));
    const sent: string[] = [];
    const push = new Push(db, undefined, {
      send: async (_env, device) => {
        sent.push(device);
        return device === 'dead' ? { status: 410, reason: 'Unregistered' } : { status: 200 };
      },
    });
    push.addApns('p1', 'abc123', 'sandbox');
    push.addApns('p1', 'dead', 'production');
    const r = await push.toPerson('p1', { title: 't', body: 'b' });
    expect(sent.sort()).toEqual(['abc123', 'dead']);
    expect(r.sent).toBe(1);
    expect(db.pushSubs('p1').map((s) => s.endpoint)).toEqual(['apns:abc123']);
  });
});
