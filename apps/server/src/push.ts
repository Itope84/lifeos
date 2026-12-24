import webpush from 'web-push';
import { Apns, type ApnsEnv, apnsConfig, type Note } from './apns.ts';
import type { Db } from './db.ts';

export interface SendResult {
  devices: number;
  sent: number;
  errors: string[];
}

/**
 * Web Push to a person's browsers and installed web apps, and Apple push to the iPhone app (devices stored as
 * `apns:<token>`). The VAPID keys are made once and kept in the database. (The Android app gets the same messages
 * over its own live link instead; no Firebase, no ntfy.)
 */
export class Push {
  readonly publicKey: string;
  private apns: Pick<Apns, 'send'> | null = null;

  // Apple refuses a contact at localhost (403 BadJwtToken), so it's a neutral real-looking address.
  constructor(
    private db: Db,
    contact = process.env.LIFEOS_PUSH_CONTACT ?? 'mailto:push@example.com',
    apns?: Pick<Apns, 'send'>,
  ) {
    let keys = db.get<{ publicKey: string; privateKey: string }>('vapid');
    if (!keys) {
      keys = webpush.generateVAPIDKeys();
      db.set('vapid', keys);
    }
    webpush.setVapidDetails(contact, keys.publicKey, keys.privateKey);
    this.publicKey = keys.publicKey;
    const cfg = apnsConfig();
    if (apns) this.apns = apns;
    else if (cfg) {
      try {
        this.apns = new Apns(cfg);
      } catch (e) {
        console.error('Apple push is off:', (e as Error).message);
      }
    }
  }

  /** An iPhone's APNs device token. */
  addApns(personId: string, token: string, env: ApnsEnv) {
    this.db.addPushSub(personId, { endpoint: `apns:${token}`, apns: token, env } as {
      endpoint: string;
    });
  }

  async toPerson(personId: string, msg: Note): Promise<SendResult> {
    const subs = this.db.pushSubs(personId);
    const r: SendResult = { devices: subs.length, sent: 0, errors: [] };
    for (const s of subs) {
      if (s.endpoint.startsWith('apns:')) {
        await this.toIphone(s, msg, r);
        continue;
      }
      const host = new URL(s.endpoint).host;
      try {
        await webpush.sendNotification(JSON.parse(s.json), JSON.stringify(msg));
        r.sent++;
      } catch (err) {
        const e = err as { statusCode?: number; body?: string; message: string };
        if (e.statusCode === 404 || e.statusCode === 410) {
          this.db.dropPushSub(s.endpoint);
          r.errors.push(`${host}: this device's subscription expired (removed). Turn on again.`);
        } else {
          const why = `${host}: ${e.statusCode ?? ''} ${e.body?.trim() || e.message}`.trim();
          console.error('Push failed:', why);
          r.errors.push(why);
        }
      }
    }
    return r;
  }

  private async toIphone(s: { endpoint: string; json: string }, msg: Note, r: SendResult) {
    if (!this.apns) {
      r.errors.push('iPhone: Apple push is not set up on the server yet.');
      return;
    }
    const { apns: token, env } = JSON.parse(s.json) as { apns: string; env: ApnsEnv };
    try {
      const res = await this.apns.send(env, token, msg);
      if (res.status === 200) r.sent++;
      else if (
        res.status === 410 ||
        res.reason === 'BadDeviceToken' ||
        res.reason === 'Unregistered'
      ) {
        this.db.dropPushSub(s.endpoint);
        r.errors.push(
          'iPhone: this device is no longer registered (removed). Open the app to register again.',
        );
      } else {
        const why = `iPhone: ${res.status} ${res.reason ?? ''}`.trim();
        console.error('Push failed:', why);
        r.errors.push(why);
      }
    } catch (e) {
      r.errors.push(`iPhone: ${(e as Error).message}`);
    }
  }
}
