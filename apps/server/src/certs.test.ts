import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { certsConfig, looksLikeCsr } from './certs.ts';
import { Db } from './db.ts';

describe('Device certificates', () => {
  it('enrols with a long one-use code, records the certificate, and hands it back on sign-out', () => {
    const db = new Db(mkdtempSync(join(tmpdir(), 'certs-')));
    const p = db.addPerson('Grace');
    const { code, expiresAt } = db.enrolCode(p.id);
    expect(code.length).toBeGreaterThanOrEqual(30);
    expect(new Date(expiresAt).getTime()).toBeGreaterThan(Date.now());
    expect(db.enrolmentFor(code)).toBe('grace');
    expect(db.enrolmentFor('123456')).toBeUndefined();
    const res = db.takeEnrolment(code, 'iPhone', 'cert-1');
    expect(res?.person.id).toBe('grace');
    expect(db.takeEnrolment(code, 'again', 'cert-2')).toBeNull();
    expect(db.devices(p.id)[0]?.certificate).toBe(true);
    expect(db.setDeviceCert(res?.token ?? '', 'cert-3')).toBe('cert-1');
    expect(db.dropDevice(p.id, '*')).toEqual(['cert-3']);
  });

  it('accepts a real CSR and nothing else', () => {
    const dir = mkdtempSync(join(tmpdir(), 'csr-'));
    execFileSync('openssl', [
      'ecparam',
      '-name',
      'prime256v1',
      '-genkey',
      '-noout',
      '-out',
      join(dir, 'k.pem'),
    ]);
    execFileSync('openssl', [
      'req',
      '-new',
      '-key',
      join(dir, 'k.pem'),
      '-subj',
      '/CN=t',
      '-out',
      join(dir, 'c.csr'),
    ]);
    expect(looksLikeCsr(readFileSync(join(dir, 'c.csr'), 'utf8'))).toBe(true);
    expect(looksLikeCsr('hello')).toBe(false);
    expect(
      looksLikeCsr(
        `-----BEGIN CERTIFICATE REQUEST-----\n<script>\n-----END CERTIFICATE REQUEST-----`,
      ),
    ).toBe(false);
  });

  it('is off unless all three settings are there', () => {
    expect(certsConfig({})).toBeNull();
    expect(
      certsConfig({ LIFEOS_CF_TOKEN_FILE: 'f', LIFEOS_CF_ZONE: 'z', LIFEOS_PUBLIC_URL: 'u' }),
    ).toEqual({
      tokenFile: 'f',
      zone: 'z',
      publicUrl: 'u',
    });
  });
});
