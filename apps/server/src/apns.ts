import { createPrivateKey, type KeyObject, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { type ClientHttp2Session, connect } from 'node:http2';

/** What a notification says; the same shape Web Push and the Android link get. */
export interface Note {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  alarm?: boolean;
  /** An agent waiting on an approval: the iPhone shows Allow / No on the notification. */
  approvalId?: string;
  chatId?: string;
}

export interface ApnsConfig {
  keyFile: string;
  keyId: string;
  teamId: string;
  topic: string;
}

/** The key file, key id and team id from .env; Apple push is off until all three are there. */
export function apnsConfig(env = process.env): ApnsConfig | null {
  const keyFile = env.LIFEOS_APNS_KEY_FILE;
  const keyId = env.LIFEOS_APNS_KEY_ID;
  const teamId = env.LIFEOS_APNS_TEAM_ID;
  if (!keyFile || !keyId || !teamId) return null;
  return { keyFile, keyId, teamId, topic: env.LIFEOS_APNS_TOPIC ?? 'com.example.lifeos' };
}

const HOSTS = {
  sandbox: 'https://api.sandbox.push.apple.com',
  production: 'https://api.push.apple.com',
} as const;
export type ApnsEnv = keyof typeof HOSTS;

/** The APNs payload for a note: alert, sound, grouping, and the action category for approvals. */
export function apnsPayload(n: Note) {
  return {
    aps: {
      alert: { title: n.title, body: n.body },
      sound: 'default',
      ...(n.tag ? { 'thread-id': n.chatId ?? n.tag } : {}),
      ...(n.approvalId ? { category: 'APPROVAL' } : {}),
      ...(n.approvalId || n.alarm ? { 'interruption-level': 'time-sensitive' } : {}),
      ...(!n.approvalId && n.chatId ? { category: 'REPLY' } : {}),
      'mutable-content': 1,
    },
    ...(n.url ? { url: n.url } : {}),
    ...(n.approvalId ? { approvalId: n.approvalId } : {}),
    ...(n.chatId ? { chatId: n.chatId } : {}),
  };
}

/** Apple push straight from the server: an ES256 token from the .p8 key over HTTP/2. No Firebase. */
export class Apns {
  private key: KeyObject;
  private jwt?: { token: string; at: number };
  private sessions = new Map<ApnsEnv, ClientHttp2Session>();

  constructor(private cfg: ApnsConfig) {
    this.key = createPrivateKey(readFileSync(cfg.keyFile, 'utf8'));
  }

  /** Apple wants a fresh token at most hourly and at least every 20 minutes apart; 40 minutes it is. */
  token(now = Date.now()): string {
    if (this.jwt && now - this.jwt.at < 40 * 60_000) return this.jwt.token;
    const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const head = `${b64({ alg: 'ES256', kid: this.cfg.keyId })}.${b64({ iss: this.cfg.teamId, iat: Math.floor(now / 1000) })}`;
    const sig = sign('sha256', Buffer.from(head), { key: this.key, dsaEncoding: 'ieee-p1363' });
    this.jwt = { token: `${head}.${sig.toString('base64url')}`, at: now };
    return this.jwt.token;
  }

  private session(env: ApnsEnv) {
    let s = this.sessions.get(env);
    if (!s || s.closed || s.destroyed) {
      s = connect(HOSTS[env]);
      s.on('error', () => this.sessions.delete(env));
      s.on('close', () => this.sessions.delete(env));
      s.unref();
      this.sessions.set(env, s);
    }
    return s;
  }

  /** Sends one note; resolves to the status and Apple's reason (410 / BadDeviceToken = drop the device). */
  send(env: ApnsEnv, device: string, n: Note): Promise<{ status: number; reason?: string }> {
    const body = JSON.stringify(apnsPayload(n));
    return new Promise((done, fail) => {
      const req = this.session(env).request({
        ':method': 'POST',
        ':path': `/3/device/${device}`,
        authorization: `bearer ${this.token()}`,
        'apns-topic': this.cfg.topic,
        'apns-push-type': 'alert',
        'apns-priority': '10',
        ...(n.tag ? { 'apns-collapse-id': n.tag.slice(0, 64) } : {}),
      });
      let status = 0;
      let text = '';
      req.setTimeout(15_000, () => req.close());
      req.on('response', (h) => {
        status = Number(h[':status']);
      });
      req.setEncoding('utf8');
      req.on('data', (d: string) => {
        text += d;
      });
      req.on('end', () => {
        let reason: string | undefined;
        try {
          reason = text ? (JSON.parse(text) as { reason?: string }).reason : undefined;
        } catch {
          reason = text;
        }
        done({ status, ...(reason ? { reason } : {}) });
      });
      req.on('error', fail);
      req.end(body);
    });
  }

  close() {
    for (const s of this.sessions.values()) s.close();
  }
}
