import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

/** Reads `.env` at the repo root into process.env (values already set win). */
export function loadDotEnv() {
  const file = join(REPO_ROOT, '.env');
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m && process.env[m[1] as string] === undefined)
      process.env[m[1] as string] = (m[2] as string).replace(/^["']|["']$/g, '');
  }
}

/**
 * The Claude login for unattended turns: a `claude setup-token` token, read from CLAUDE_TOKEN_FILE (default
 * ~/.config/claude/oauth-token) into CLAUDE_CODE_OAUTH_TOKEN. Without it, Claude Code falls back to the Mac's Keychain login,
 * which a background service can't renew once it reaches its time limit. A value already set wins.
 */
export function loadClaudeToken(env: NodeJS.ProcessEnv = process.env) {
  if (env.CLAUDE_CODE_OAUTH_TOKEN) return;
  const file = env.CLAUDE_TOKEN_FILE ?? join(homedir(), '.config', 'claude', 'oauth-token');
  if (!existsSync(file)) return;
  const token = readFileSync(file, 'utf8').trim();
  if (token) env.CLAUDE_CODE_OAUTH_TOKEN = token;
}

export interface Config {
  port: number;
  host: string;
  /** Holds lifeos.db and one folder (a git repo) per person. */
  dataDir: string;
  webDir: string;
  /** Port for LifeOS's own OpenCode server. */
  opencodePort: number;
  /** Loopback only: the `life` command's door into LifeOS. */
  internalPort: number;
  reposDir: string;
  tls: { cert: string; key: string } | null;
}

export function config(): Config {
  const cert = process.env.LIFEOS_TLS_CERT;
  const key = process.env.LIFEOS_TLS_KEY;
  return {
    port: Number(process.env.LIFEOS_PORT ?? 8860),
    host: process.env.LIFEOS_HOST ?? '0.0.0.0',
    dataDir: process.env.LIFEOS_HOME ?? join(homedir(), 'lifeos-data'),
    webDir: process.env.LIFEOS_WEB ?? join(REPO_ROOT, 'apps', 'app', 'dist'),
    opencodePort: Number(process.env.LIFEOS_OPENCODE_PORT ?? 8862),
    internalPort: Number(process.env.LIFEOS_INTERNAL_PORT ?? 8861),
    reposDir: process.env.LIFEOS_REPOS ?? join(homedir(), 'repos'),
    tls: cert && key ? { cert, key } : null,
  };
}
