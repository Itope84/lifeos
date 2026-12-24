import { realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import type { Approval, Chat, Decision, Person } from '@lifeos/shared';
import type { Bus } from './bus.ts';
import { newId } from './db.ts';
import { hideKeys } from './engines/types.ts';

const OUTSIDE = 'You can only use files in your own folders.';

export type Verdict = { allow: true } | { allow: false; message: string };

const READ_TOOLS = new Set([
  'Read',
  'Glob',
  'Grep',
  'WebSearch',
  'WebFetch',
  'TodoWrite',
  'Task',
  'Agent',
]);
const EDIT_TOOLS = new Set(['Edit', 'Write', 'NotebookEdit', 'MultiEdit']);

/** Commands that only look. Anything else asks at trust "normal". */
const SAFE =
  /^(life|printf|ls|pwd|cat|head|tail|wc|grep|rg|find|echo|date|which|file|stat|du|df|tree|sort|uniq|cut|jq|diff|node -v|node --version|pnpm (test|typecheck|lint|run (test|typecheck|lint))|npm (test|run test)|git (status|diff|log|show|branch|rev-parse|ls-files|blame|remote -v))\b/;
/** Never run, whatever was allowed before. */
const HARD_STOP: [RegExp, string][] = [
  [/(^|[;&|]\s*)sudo\b/, 'sudo is never allowed.'],
  [/\bgit\s+push\b/, 'Pushing is a button you press in the app, never the agent.'],
  [/\brm\s+-[a-z]*r[a-z]*f?\s+(\/|~)(\s|$)/, 'Deleting a home or root folder is never allowed.'],
  [/\b(glab|gh)\s+(mr|pr)\s+(create|merge)\b/, 'Opening or merging a pull request is your button.'],
  // Cards and sign-ins given to agents (secrets.ts) are typed by LifeOS; agents never read them.
  [
    /lifeos-secret|\bdump-keychain\b|api\/secrets|\bcli(\.ts)?\s+token\b/,
    'Saved cards and sign-ins are never read by agents: use life lifeos secret_fill.',
  ],
  // Private notebooks (private.ts) are encrypted; there's nothing there for an agent, not even their number.
  [
    /lifeos-data\/[\w-]+\/private\b|\.\.\/private\b|private-notebooks:/,
    'Private notebooks are the person’s alone.',
  ],
  [
    /\b9222\b|remote-debugging|\/json\/(list|version|new)\b|devtools\/(page|browser)\//,
    'The Mac browser is only driven through life browser.',
  ],
];
/** Git commands that change work in progress: always ask, even on Autopilot. */
const GIT_CHANGE = /\bgit\s+(commit|reset|checkout|rebase|merge|stash|clean|restore|switch|tag)\b/;
/** Everyday build, test and run commands in a coding chat: they run the repo's own scripts, nothing global. */
const DEV =
  /^(pnpm|npm|yarn|bun)\s+(run\s+\S+|test|typecheck|lint|build|dev|gen|format|check)\b|^(npx|pnpm\s+exec)\s+(tsc|biome|vitest|expo\s+(export|lint|prebuild))\b|^(tsc|biome|vitest|pytest|swift\s+(build|test)|xcodebuild|xcodegen|cargo\s+(build|test|check|run|clippy|fmt)|go\s+(build|test|vet|run)|make|\.\/gradlew|gradle|git\s+(add|fetch|stash\s+list|worktree\s+list))\b/;
/** Install or remove packages: the judge looks (global installs ask). */
const INSTALL = /\b(install|add|remove|uninstall|i)\b/;

/** What the judge sees about one ask. */
export interface JudgeAsk {
  personId: string;
  trust: Chat['trust'];
  folders: string[];
  tool: string;
  input: string;
  reason?: string;
}
/** A small model's call on an ask: allow ordinary work, pass anything dangerous or unclear to the person. */
export type Judge = (ask: JudgeAsk) => Promise<{ allow: boolean; reason: string }>;

export const JUDGE_PROMPT = `You approve or pass on actions an AI agent wants to take on its owner's Mac, so the owner is only asked about things that could really hurt.

Allow (the usual case): reading anything; builds, tests, linters, type checks, code generators, dev servers; running the repo's own scripts; changing, creating, moving or deleting files inside the listed folders; making folders; local git commits, branches, stashes and checkouts inside the folders; installing a project's own dependencies (pnpm install, npm ci, pip install -r); curl or fetch that only reads; starting or restarting the owner's own LifeOS-style services with the repo's scripts; app actions that only add or change the owner's own notes, tasks, reminders, calendar entries or lists.

Pass to the owner: deleting or overwriting outside the folders; rm -rf of anything that isn't build output or temp files; git reset --hard, clean, rebase, force anything, or rewriting history; global installs (-g, brew, pip without a requirements file in the repo), system settings, launchctl or login items outside the repo's scripts, keychain or secrets access; sending data out (email, messages, posts, uploads, API calls that write to another service, payments, purchases, trades, bookings); deleting the owner's data in an app; sharing anything with other people; killing processes that aren't the agent's own; anything you can't tell is safe.

Judge the action only. You may be running in a read-only sandbox yourself: that is yours, not the agent's, and says nothing about the action.

Trust "autopilot" means the owner wants fewer questions: lean to allow, but still pass the dangerous list. Reply with JSON only: {"allow": true|false, "reason": "<under 15 words>"}.`;

/**
 * Decides tool calls for every engine. Reads run, edits inside the chat's own folders run, the rest follows the
 * chat's trust level; anything uncertain becomes an approval card on the person's phone.
 */
export class Gate {
  private pending = new Map<
    string,
    { approval: Approval; personId: string; done: (d: Decision) => void }
  >();
  /** chatId → tools allowed for the rest of that chat. */
  private grants = new Map<string, Set<string>>();
  /** chatId → exact asks the judge allowed (the same command again needs no second look). */
  private judged = new Map<string, Set<string>>();

  constructor(
    private bus: Bus,
    private judge?: Judge,
  ) {}

  async check(
    person: Person,
    chat: Chat,
    roots: string[],
    tool: string,
    input: Record<string, unknown>,
  ): Promise<Verdict> {
    const rule = this.rule(person, chat, roots, tool, input);
    if (rule !== 'ask') return rule;
    if (this.grants.get(chat.id)?.has(tool)) return { allow: true };
    if (await this.judges(person, chat, roots, tool, input)) return { allow: true };
    const decision = await this.ask(person.id, chat, tool, input);
    if (decision === 'no') return { allow: false, message: 'The owner said no.' };
    if (decision === 'chat') {
      const set = this.grants.get(chat.id) ?? new Set();
      set.add(tool);
      this.grants.set(chat.id, set);
    }
    return { allow: true };
  }

  /** The judge's look at an ask; false (ask the person) on Ask a lot, on errors and after 20 seconds. */
  private async judges(
    person: Person,
    chat: Chat,
    roots: string[],
    tool: string,
    input: Record<string, unknown>,
  ): Promise<boolean> {
    if (!this.judge || chat.trust === 'ask') return false;
    const shown = hideKeys(String(input.command ?? input.file_path ?? JSON.stringify(input))).slice(
      0,
      2000,
    );
    const key = `${tool}\n${shown}`;
    if (this.judged.get(chat.id)?.has(key)) return true;
    try {
      const v = await Promise.race([
        this.judge({
          personId: person.id,
          trust: chat.trust,
          folders: roots,
          tool,
          input: shown,
          ...(typeof input.description === 'string' ? { reason: input.description } : {}),
        }),
        new Promise<never>((_, no) => setTimeout(() => no(new Error('timeout')), 20_000)),
      ]);
      console.log(
        `[judge] ${v.allow ? 'allowed' : 'asked'} ${tool}: ${shown.slice(0, 120)} (${v.reason})`,
      );
      if (!v.allow) return false;
      const set = this.judged.get(chat.id) ?? new Set();
      set.add(key);
      this.judged.set(chat.id, set);
      return true;
    } catch (e) {
      console.log(`[judge] failed (${(e as Error).message}); asking`);
      return false;
    }
  }

  rule(
    person: Person,
    chat: Chat,
    roots: string[],
    tool: string,
    input: Record<string, unknown>,
  ): Verdict | 'ask' {
    // Someone without shell access (and not the owner) stays in their own folders: no reading or writing the
    // owner's or other people's data, and nobody to approve a way out.
    const fenced = !person.shell && !person.admin;
    // Private notebooks: unreadable anyway, and an edit would ruin one.
    if (
      (READ_TOOLS.has(tool) || EDIT_TOOLS.has(tool)) &&
      /lifeos-data\/[\w-]+\/private(\/|$)|(^|\/)\.\.\/private(\/|$)/.test(
        String(input.file_path ?? input.notebook_path ?? input.path ?? ''),
      )
    )
      return { allow: false, message: 'Private notebooks are the person’s alone.' };
    if (READ_TOOLS.has(tool)) {
      if (!fenced) return { allow: true };
      const p = String(input.file_path ?? input.path ?? '');
      const pat = tool === 'Glob' ? String(input.pattern ?? '') : '';
      for (const t of [p, isAbsolute(pat) || pat.startsWith('~') ? pat : '']) {
        if (t && !insideRoots(t, roots)) return { allow: false, message: OUTSIDE };
      }
      return { allow: true };
    }
    if (EDIT_TOOLS.has(tool)) {
      const path = String(input.file_path ?? input.notebook_path ?? input.path ?? '');
      const inside = insideRoots(path, roots);
      if (inside) return { allow: true };
      if (fenced) return { allow: false, message: OUTSIDE };
      return chat.trust === 'autopilot' ? { allow: true } : 'ask';
    }
    if (tool === 'Bash' || tool === 'bash') {
      const cmd = String(input.command ?? '');
      // The `life` command (the apps) is for everyone; its writes are asked about on the LifeOS side.
      if (!person.shell)
        return lifeOnly(cmd)
          ? { allow: true }
          : {
              allow: false,
              message: 'Shell access is off for this person: only the life command runs.',
            };
      for (const [re, message] of HARD_STOP) if (re.test(cmd)) return { allow: false, message };
      if (chat.trust === 'ask') return 'ask';
      if (GIT_CHANGE.test(cmd)) return 'ask';
      if (chat.trust === 'autopilot') return { allow: true };
      // In a coding chat, everyday build and test commands run (installs go to the judge).
      if (chat.cwd && devOnly(cmd, roots)) return { allow: true };
      // Look-only commands stop being look-only once they substitute or write a file outside the chat's folders.
      // A quoted heredoc's body is plain text (no expansion), so it's left out of the analysis.
      const plain = dropQuotedHeredocs(cmd);
      const bare = unquoted(plain);
      if (/\$\(|`/.test(bare)) return 'ask';
      // Relative paths are from the chat folder (where commands run), unless the command moves with cd.
      const here = (t: string) =>
        isAbsolute(t) || t.startsWith('~') || /(^|[\s;&|])cd\s/.test(bare) || !roots[0]
          ? t
          : join(roots[0], t);
      const targets = redirectTargets(plain);
      if (!targets.every((t) => insideRoots(here(t), roots))) return 'ask';
      const parts = splitCommand(stripRedirects(plain))
        .map((p) => p.trim())
        .filter(Boolean);
      return parts.every((raw) => {
        // Loop structure around look-only commands is fine: for x in …; do …; done.
        const p = raw.replace(/^(do|then|else)\s+/, '');
        if (/^(for\s+\w+\s+in\b[^`]*|done|(export\s+)?LIFE_KEY=\S+)$/.test(p)) return true;
        // Making folders inside the chat's own folders.
        const mk = /^mkdir(\s+-p)?((\s+[^\s;&|]+)+)$/.exec(p);
        if (mk)
          return (mk[2] ?? '')
            .trim()
            .split(/\s+/)
            .every((d) => insideRoots(here(d.replace(/^["']|["']$/g, '')), roots));
        return SAFE.test(p.replace(/^cd\s+\S+\s*$/, 'pwd').replace(/^LIFE_KEY=\S+\s+/, ''));
      })
        ? { allow: true }
        : 'ask';
    }
    return 'ask';
  }

  private ask(personId: string, chat: Chat, tool: string, input: Record<string, unknown>) {
    const write = tool !== 'Bash' && !EDIT_TOOLS.has(tool);
    const approval: Approval = {
      id: newId(6),
      chatId: chat.id,
      chatTitle: chat.title,
      action:
        tool === 'Bash' ? 'Run a command' : EDIT_TOOLS.has(tool) ? 'Change a file' : `Use ${tool}`,
      tool,
      input: String(input.command ?? input.file_path ?? JSON.stringify(input, null, 1)).slice(
        0,
        4000,
      ),
      ...(typeof input.description === 'string' ? { reason: input.description } : {}),
      write,
      at: new Date().toISOString(),
    };
    return new Promise<Decision>((done) => {
      this.pending.set(approval.id, { approval, personId, done });
      this.bus.emit(personId, { type: 'approval', approval });
    });
  }

  decide(personId: string, id: string, decision: Decision): boolean {
    const p = this.pending.get(id);
    if (!p || p.personId !== personId) return false;
    this.pending.delete(id);
    p.done(decision);
    this.bus.emit(personId, { type: 'approval.done', id, chatId: p.approval.chatId });
    return true;
  }

  /** Stop waiting on a chat's asks (the turn was stopped). */
  cancelChat(chatId: string) {
    for (const [id, p] of this.pending)
      if (p.approval.chatId === chatId) this.decide(p.personId, id, 'no');
  }

  waiting(personId: string): Approval[] {
    return [...this.pending.values()].filter((p) => p.personId === personId).map((p) => p.approval);
  }
}

/** The real path (macOS /tmp is /private/tmp), for files that may not exist yet. */
function realish(p: string): string {
  const abs = resolve(p);
  try {
    return realpathSync(abs);
  } catch {
    const parent = dirname(abs);
    return parent === abs ? abs : `${realish(parent)}/${abs.slice(parent.length + 1)}`;
  }
}

/** Every part is a build, test or look command, with no substitution and writes only inside the folders. */
function devOnly(cmd: string, roots: string[]): boolean {
  const plain = dropQuotedHeredocs(cmd);
  if (/\$\(|`/.test(unquoted(plain))) return false;
  if (
    !redirectTargets(plain).every((t) =>
      isAbsolute(t) ? insideRoots(t, roots) : !t.startsWith('~') && !t.includes('..'),
    )
  )
    return false;
  return splitCommand(stripRedirects(plain)).every((raw) => {
    const cd = /^cd\s+(\S+)\s*$/.exec(raw.trim());
    if (cd) return insideRoots((cd[1] ?? '').replace(/^["']|["']$/g, ''), roots);
    const p = raw.trim().replace(/^([A-Z_]+=\S+\s+)+/, '');
    if (/^(pnpm|npm|yarn|bun)\s/.test(p) && INSTALL.test(p.split(/\s+/)[1] ?? '')) return false;
    return DEV.test(p) || SAFE.test(p);
  });
}

/** Only `life` calls, with no redirection or substitution. */
function lifeOnly(cmd: string): boolean {
  if (writesOrSubstitutes(cmd) || /</.test(unquoted(cmd))) return false;
  const parts = splitCommand(cmd);
  return parts.every((p, i) => {
    if (/^\s*(LIFE_KEY=\S+\s+)?life(\s|$)/.test(p)) return true;
    // After a life call, jq/head/tail/grep may filter its output, but not open files: no path-like arguments,
    // no jq file options or module loading.
    if (i === 0 || !/^\s*(jq|head|tail|grep)\b/.test(p)) return false;
    if (
      /(^|\s)(-f|--from-file|--rawfile|--slurpfile|-r\S*R)\b|\b(import|include|input_filename)\b/.test(
        p,
      )
    )
      return false;
    return unquoted(p)
      .split(/\s+/)
      .every((t) => !t.includes('/') && !t.startsWith('~') && !t.startsWith('..'));
  });
}

/** The command with quoted text blanked out, so quoted `|`, `>` or `;` (a grep pattern, JSON) don't count. */
function unquoted(cmd: string): string {
  let out = '';
  let q: string | null = null;
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i] as string;
    // An escaped character (not in single quotes, where \ is plain) neither opens nor closes anything.
    if (ch === '\\' && q !== "'" && i + 1 < cmd.length) {
      out += '  ';
      i++;
    } else if (q) {
      if (ch === q) q = null;
      // Inside double quotes the shell still substitutes $( and backticks.
      out += q === '"' && (ch === '$' || ch === '`' || ch === '(') ? ch : ' ';
    } else {
      if (ch === "'" || ch === '"') q = ch;
      out += ch;
    }
  }
  return out;
}

/** Splits on unquoted &&, ||, ;, |, new lines and a lone & (not the one in 2>&1 or &>). */
export function splitCommand(cmd: string): string[] {
  const bare = unquoted(cmd);
  const parts: string[] = [];
  let start = 0;
  for (let i = 0; i < bare.length; i++) {
    const two = bare.slice(i, i + 2);
    const len =
      two === '&&' || two === '||'
        ? 2
        : bare[i] === ';' ||
            bare[i] === '|' ||
            bare[i] === '\n' ||
            (bare[i] === '&' && !/[<>]/.test(bare[i - 1] ?? '') && bare[i + 1] !== '>')
          ? 1
          : 0;
    if (!len) continue;
    parts.push(cmd.slice(start, i));
    i += len - 1;
    start = i + 1;
  }
  parts.push(cmd.slice(start));
  return parts.map((p) => p.trim()).filter(Boolean);
}

/** Writes a file (an unquoted > other than to /dev/null or 2>&1) or runs a substitution. */
function writesOrSubstitutes(cmd: string): boolean {
  const bare = unquoted(cmd);
  return /\$\(|`/.test(bare) || />(?!&)/.test(bare.replace(/\d?>\s*\/dev\/null|\d?>&\d/g, ''));
}

function insideRoots(path: string, roots: string[]): boolean {
  const real = realish(path.replace(/^~(?=\/|$)/, process.env.HOME ?? '~'));
  return roots.some((r) => real === realish(r) || real.startsWith(`${realish(r)}/`));
}

/** `cat > f <<'EOF'` … `EOF`: keep the first line, drop the body (quoted tags only: their body is never expanded). */
export function dropQuotedHeredocs(cmd: string): string {
  return cmd.replace(/(<<-?\s*(['"])(\w+)\2[^\n]*)\n[\s\S]*?\n\s*\3[ \t]*(?=\n|$)/g, '$1');
}

const REDIRECT = /(\d?>>?)\s*(?!&)("[^"]*"|'[^']*'|[^\s;&|]+)/g;

/** Files the command writes with > or >> (outside quotes), /dev/null and fd copies left out. */
function redirectTargets(cmd: string): string[] {
  const bare = unquoted(cmd);
  const out: string[] = [];
  for (const m of bare.matchAll(REDIRECT)) {
    const raw = cmd.slice((m.index ?? 0) + (m[1]?.length ?? 0)).trim();
    const t = /^("[^"]*"|'[^']*'|[^\s;&|]+)/.exec(raw)?.[1]?.replace(/^["']|["']$/g, '') ?? '';
    if (t && t !== '/dev/null') out.push(t);
  }
  return out;
}

function stripRedirects(cmd: string): string {
  const bare = unquoted(cmd);
  let out = '';
  let last = 0;
  for (const m of bare.matchAll(REDIRECT)) {
    out += cmd.slice(last, m.index);
    last = (m.index ?? 0) + m[0].length;
  }
  return (out + cmd.slice(last)).replace(/\d?>&\d/g, '');
}
