import { execFile } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { RepoState } from '@lifeos/shared';

const run = promisify(execFile);
const git = async (cwd: string, args: string[]) =>
  (await run('git', args, { cwd, maxBuffer: 20 * 1024 * 1024 })).stdout;

/** Folders in ~/repos that are git repositories, most recently changed first. */
export function listRepos(reposDir: string): string[] {
  if (!existsSync(reposDir)) return [];
  return readdirSync(reposDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(reposDir, d.name, '.git')))
    .map((d) => d.name)
    .sort((a, b) => a.localeCompare(b));
}

/** What a coding chat's repo looks like now: branch, changed files, the diff (cut short), commits not pushed. */
export async function repoState(cwd: string): Promise<RepoState> {
  const branch = (await git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
  const status = await git(cwd, ['status', '--porcelain=v1', '-uall']);
  const files = status
    .split('\n')
    .filter(Boolean)
    .map((l) => ({ status: l.slice(0, 2).trim() || '?', path: l.slice(3) }));
  let ahead = 0;
  let upstream = true;
  try {
    ahead = Number((await git(cwd, ['rev-list', '--count', '@{upstream}..HEAD'])).trim());
  } catch {
    upstream = false;
  }
  // Tracked changes as a diff; new files listed by name (their contents can be long).
  let diff = '';
  try {
    diff = await git(cwd, ['diff', 'HEAD', '--no-color', '--stat', '--patch']);
  } catch {
    diff = await git(cwd, ['diff', '--no-color', '--stat', '--patch']).catch(() => '');
  }
  const limit = 60_000;
  return {
    branch,
    files,
    ahead,
    upstream,
    diff: diff.length > limit ? `${diff.slice(0, limit)}\n… (diff cut short)` : diff,
  };
}

export async function commitAll(cwd: string, message: string): Promise<string> {
  await git(cwd, ['add', '-A']);
  await git(cwd, ['commit', '-q', '-m', message]);
  return (await git(cwd, ['log', '-1', '--format=%h %s'])).trim();
}

/** Push the current branch, setting its upstream the first time. */
export async function push(cwd: string): Promise<string> {
  const branch = (await git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
  try {
    await git(cwd, ['rev-parse', '--abbrev-ref', '@{upstream}']);
    const { stderr } = await run('git', ['push'], { cwd });
    return stderr.trim().split('\n').pop() ?? 'Pushed.';
  } catch (e) {
    if (/no upstream|unknown revision|ambiguous argument/i.test((e as Error).message)) {
      const { stderr } = await run('git', ['push', '-u', 'origin', branch], { cwd });
      return stderr.trim().split('\n').pop() ?? 'Pushed.';
    }
    throw e;
  }
}
