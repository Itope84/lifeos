import { execFile } from 'node:child_process';
import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';

/**
 * Reading files for panel agents, who can also open web pages: a page that tricks one must find nothing worth
 * leaking. So only the chat's folder and, in a coding chat, the files its repo keeps in git; never keys or secrets,
 * the chat's own transcript, or what the other panel members said.
 */
export interface Root {
  /** How agents name it: "chat/notes.md", "repo/src/app.ts". */
  name: 'chat' | 'repo';
  dir: string;
}

const run = promisify(execFile);
const SECRET =
  /(^|\/)(\.git|\.ssh|\.aws|\.gnupg|secrets?|keys|private)(\/|$)|(^|\/)(\.env[^/]*|\.netrc|\.npmrc|\.pypirc|auth\.json|id_(rsa|dsa|ecdsa|ed25519)[^/]*|[^/]*(credential|oauth-token)[^/]*|[^/]*\.(pem|key|p8|p12|pfx|keystore|jks|mobileprovision))$/i;
const OWN =
  /^(chat\.json|items\.jsonl|transcript\.md|learn\.json|panels(\/.*)?|artifacts\/panel-[^/]*)$/i;
const SKIP = new Set(['node_modules', 'dist', 'build', '.git', 'scratch']);
const MAX_FILES = 20_000;
const MAX_BYTES = 2_000_000;
const PAGE_CHARS = 24_000;

const hidden = (root: Root, rel: string) =>
  SECRET.test(rel) || (root.name === 'chat' && OWN.test(rel));

/** The files a root offers, relative to it. */
async function offered(root: Root): Promise<string[]> {
  let all: string[] = [];
  if (root.name === 'repo')
    try {
      // What git knows or would add: ignored files (builds, .env) are left out.
      const { stdout } = await run('git', ['ls-files', '-co', '--exclude-standard', '-z'], {
        cwd: root.dir,
        maxBuffer: 50_000_000,
      });
      all = stdout.split('\0').filter(Boolean);
    } catch {
      // Not a git repo: nothing says which files are private, so none are offered.
    }
  else {
    const walk = async (dir: string, depth: number) => {
      for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
        if (all.length >= MAX_FILES) return;
        const path = join(dir, e.name);
        if (e.isDirectory() && depth < 6 && !SKIP.has(e.name)) await walk(path, depth + 1);
        else if (e.isFile()) all.push(relative(root.dir, path));
      }
    };
    await walk(root.dir, 0);
  }
  return [...new Set(all)].filter((f) => !hidden(root, f)).slice(0, MAX_FILES);
}

/** "repo/src/a.ts", "src/a.ts" or a full path → a file a root offers. */
async function find(roots: Root[], input: string) {
  const path = input.trim();
  for (const root of roots) {
    const rel = isAbsolute(path)
      ? relative(root.dir, resolve(path))
      : relative(
          root.dir,
          resolve(root.dir, path.startsWith(`${root.name}/`) ? path.slice(5) : path),
        );
    if (!rel || rel.startsWith('..') || isAbsolute(rel) || hidden(root, rel)) continue;
    if (!(await offered(root)).includes(rel)) continue;
    // Through a link, the real file must be inside and allowed too.
    const base = await realpath(root.dir);
    const real = await realpath(join(root.dir, rel)).catch(() => '');
    if (!real.startsWith(base + sep) || hidden(root, relative(base, real))) continue;
    return { file: real, name: `${root.name}/${rel}` };
  }
  throw new Error(
    `There is no file "${path}" you can read. You can read this chat's files${roots.some((r) => r.name === 'repo') ? " and the repo's (those kept in git)" : ''}, not keys or secrets. See files_list.`,
  );
}

async function text(file: string): Promise<string | null> {
  if ((await stat(file)).size > MAX_BYTES) return null;
  const buf = await readFile(file);
  return buf.subarray(0, 8000).includes(0) ? null : buf.toString('utf8');
}

export async function listFiles(roots: Root[], match = ''): Promise<string> {
  const want = match.trim().toLowerCase();
  const names = (
    await Promise.all(roots.map(async (r) => (await offered(r)).map((f) => `${r.name}/${f}`)))
  )
    .flat()
    .filter((f) => f.toLowerCase().includes(want));
  if (!names.length) return want ? `No file has "${match}" in its path.` : 'There are no files.';
  return `${names.slice(0, 200).join('\n')}${names.length > 200 ? `\n…and ${names.length - 200} more: narrow it with match.` : ''}`;
}

export async function searchFiles(roots: Root[], query: string, match = ''): Promise<string> {
  const q = query.trim().toLowerCase();
  if (q.length < 2) throw new Error('Search for at least two characters.');
  const out: string[] = [];
  for (const root of roots)
    for (const rel of await offered(root)) {
      const name = `${root.name}/${rel}`;
      if (!name.toLowerCase().includes(match.trim().toLowerCase())) continue;
      const base = await realpath(root.dir);
      const real = await realpath(join(root.dir, rel)).catch(() => '');
      if (!real.startsWith(base + sep) || hidden(root, relative(base, real))) continue;
      const body = await text(real).catch(() => null);
      if (!body?.toLowerCase().includes(q)) continue;
      for (const [i, line] of body.split('\n').entries()) {
        if (!line.toLowerCase().includes(q)) continue;
        out.push(`${name}:${i + 1}: ${line.trim().slice(0, 200)}`);
        if (out.length >= 60) return `${out.join('\n')}\n…stopped at 60 lines: be more specific.`;
      }
    }
  return out.join('\n') || `Nothing has "${query}" in it.`;
}

export async function readFileFor(roots: Root[], path: string, from = 1): Promise<string> {
  const f = await find(roots, path);
  const body = await text(f.file);
  if (body === null) throw new Error(`${f.name} isn't text, or is too big to read here.`);
  const lines = body.split('\n');
  const start = Math.max(1, Math.floor(from) || 1);
  const page: string[] = [];
  let size = 0;
  for (const line of lines.slice(start - 1)) {
    size += line.length + 1;
    if (page.length && size > PAGE_CHARS) break;
    page.push(line.slice(0, PAGE_CHARS));
  }
  const end = start + page.length - 1;
  return `${f.name}, lines ${start} to ${end} of ${lines.length}${end < lines.length ? ` (more: from_line ${end + 1})` : ''}\n\n${page.join('\n')}`;
}
