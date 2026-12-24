import { readFileSync } from 'node:fs';

/**
 * Client certificates for reaching LifeOS from outside home (LIFEOS_PUBLIC_URL, behind a Cloudflare tunnel with a
 * rule that blocks anything without a valid certificate). Cloudflare's managed CA signs each phone's own CSR, so
 * the private key never leaves the phone; signing a device out revokes its certificate.
 */
export interface CertAuthority {
  sign(csr: string): Promise<{ id: string; pem: string }>;
  revoke(id: string): Promise<void>;
}

export function certsConfig(env: NodeJS.ProcessEnv = process.env) {
  const tokenFile = env.LIFEOS_CF_TOKEN_FILE;
  const zone = env.LIFEOS_CF_ZONE;
  const publicUrl = env.LIFEOS_PUBLIC_URL;
  if (!tokenFile || !zone || !publicUrl) return null;
  return { tokenFile, zone, publicUrl };
}

export class CloudflareCerts implements CertAuthority {
  constructor(private cfg: { tokenFile: string; zone: string }) {}

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const token = readFileSync(this.cfg.tokenFile, 'utf8').trim();
    const res = await fetch(
      `https://api.cloudflare.com/client/v4/zones/${this.cfg.zone}/client_certificates${path}`,
      {
        method,
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(20_000),
      },
    );
    const json = (await res.json()) as {
      success: boolean;
      result: T;
      errors?: { message: string }[];
    };
    if (!json.success)
      throw new Error(`Cloudflare: ${json.errors?.map((e) => e.message).join('; ') || res.status}`);
    return json.result;
  }

  async sign(csr: string) {
    // Ten years: the phone keeps working outside home until it's signed out (which revokes it).
    const r = await this.call<{ id: string; certificate: string }>('POST', '', {
      csr,
      validity_days: 3650,
    });
    return { id: r.id, pem: r.certificate };
  }

  async revoke(id: string) {
    await this.call('DELETE', `/${encodeURIComponent(id)}`);
  }
}

/** A PEM CSR of sane size; Cloudflare does the real checking. */
export function looksLikeCsr(csr: unknown): csr is string {
  return (
    typeof csr === 'string' &&
    csr.length < 8000 &&
    /^-----BEGIN CERTIFICATE REQUEST-----\r?\n[A-Za-z0-9+/=\r\n]+-----END CERTIFICATE REQUEST-----\s*$/.test(
      csr.trim() + '\n',
    )
  );
}
