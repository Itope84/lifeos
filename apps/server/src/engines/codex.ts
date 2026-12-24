import { type ChildProcess, spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { LimitError, limits, type UsageWindow } from '../limits.ts';
import { type CompactInput, type Engine, type TurnInput, toolTitle } from './types.ts';

/** What `account/rateLimits/read` and `account/rateLimits/updated` carry (the parts LifeOS uses). */
interface RateLimits {
  primary: {
    usedPercent: number;
    windowDurationMins: number | null;
    resetsAt: number | null;
  } | null;
  secondary: {
    usedPercent: number;
    windowDurationMins: number | null;
    resetsAt: number | null;
  } | null;
  planType?: string | null;
}

type Msg = {
  id?: number | string;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: { message?: string };
};

/** The reasoning effort LifeOS uses on Codex when a chat doesn't say. */
export const CODEX_DEFAULT_EFFORT = 'medium';

/** A chat's model string on Codex: the model id, optionally `@effort` (e.g. `gpt-6.2-sol@medium`). */
export function splitModel(model: string): { model: string; effort?: string } {
  const at = model.lastIndexOf('@');
  return at > 0 ? { model: model.slice(0, at), effort: model.slice(at + 1) } : { model };
}

interface Active {
  threadId: string;
  turn: TurnInput;
  turnId?: string;
  /** The files each file-change item will touch, by item id (the approval request doesn't name them). */
  changes: Map<string, string[]>;
  /** Text already shown for each agent message item (deltas), so the final text isn't doubled. */
  started: Set<string>;
  context?: { tokens: number; limit: number };
  usage: { input: number; cached: number; output: number };
  finish: () => void;
  failed?: string;
  /** Refused because the ChatGPT plan's usage is used up. */
  limited?: boolean;
}

type TurnError = { message?: string; codexErrorInfo?: unknown };

/** ChatGPT's own usage cap (not a passing rate limit, which Codex retries itself). */
/**
 * Everything Codex can do besides think, search the web and use the panel's own tools, switched off for a walled-off
 * turn (tried against Codex 0.179: no file reading, no shell, no apps, no sub-agents, no local addresses).
 */
const WALLED = {
  web_search: 'live',
  project_doc_max_bytes: 0,
  agents: { enabled: false },
  features: Object.fromEntries(
    [
      'shell_tool',
      'unified_exec',
      'shell_snapshot',
      'view_image',
      'image_generation',
      'apps',
      'plugins',
      'remote_plugin',
      'tool_suggest',
      'browser_use',
      'browser_use_external',
      'in_app_browser',
      'computer_use',
      'multi_agent',
      'multi_agent_v2',
      'goals',
      'hooks',
      'memories',
      'sleep_tool',
      'skill_mcp_dependency_install',
      'workspace_dependencies',
    ].map((f) => [f, false]),
  ),
};

/** An item that a walled-off turn should never produce: a later Codex has grown a way around the switches. */
const escapes = (i: Item) =>
  i.type === 'commandExecution' ||
  i.type.startsWith('collab') ||
  (i.type === 'mcpToolCall' && i.server !== 'panel' && i.server !== 'codex');

const isUsageLimit = (e?: TurnError | null) =>
  e?.codexErrorInfo === 'usageLimitExceeded' || /usage limit/i.test(e?.message ?? '');

/**
 * Codex through `codex app-server` on the owner's ChatGPT login (~/.codex). One process for every chat; each chat is
 * a thread. Every command and file change asks first (approval policy "untrusted"), and LifeOS's Gate answers, the
 * same as the Claude engine's canUseTool, so the two engines run under the same rules. No sandbox of Codex's own:
 * like Claude in LifeOS, the gate is what stands between the agent and the Mac.
 */
export class CodexEngine implements Engine {
  readonly id = 'codex' as const;
  private proc: ChildProcess | null = null;
  private starting: Promise<void> | null = null;
  private nextId = 0;
  private pending = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: Error) => void }
  >();
  /** Running turns, by thread id. */
  private active = new Map<string, Active>();
  /** Waiting for a thread's compaction to finish, by thread id (it runs as a turn of its own). */
  private compacting = new Map<string, () => void>();
  private modelCache: { id: string; label: string }[] | null = null;

  constructor(
    private bin = 'codex',
    private logFile?: string,
    /** Extra environment for the agent's commands (the `life` command on PATH). */
    private extraEnv: Record<string, string> = {},
  ) {}

  async models() {
    if (this.modelCache) return this.modelCache;
    await this.ready();
    const res = (await this.call('model/list', {})) as {
      data: { id: string; displayName: string; hidden: boolean }[];
    };
    this.modelCache = res.data
      .filter((m) => !m.hidden)
      .map((m) => ({
        id: m.id,
        label: m.displayName.replace(/^GPT-/, 'GPT ').replace(/-/g, ' '),
      }));
    return this.modelCache;
  }

  /** Reads the usage windows now (also arrives after every turn). */
  async readLimits() {
    await this.ready();
    const r = (await this.call('account/rateLimits/read', {})) as {
      rateLimits: RateLimits;
    };
    this.setLimits(r.rateLimits);
    return limits.state.codex;
  }

  private setLimits(r: RateLimits) {
    const win = (w: RateLimits['primary']): UsageWindow | undefined =>
      w
        ? {
            usedPercent: w.usedPercent,
            ...(w.resetsAt ? { resetsAt: w.resetsAt * 1000 } : {}),
            ...(w.windowDurationMins ? { minutes: w.windowDurationMins } : {}),
          }
        : undefined;
    const windows = [win(r.primary), win(r.secondary)].filter((w): w is UsageWindow => !!w);
    const fiveHour = windows.find((w) => (w.minutes ?? 0) <= 600);
    const week = windows.find((w) => (w.minutes ?? 0) > 600);
    limits.update('codex', {
      ...(fiveHour ? { fiveHour } : {}),
      ...(week ? { week } : {}),
      ...(r.planType ? { plan: r.planType } : {}),
    });
  }

  private ready(): Promise<void> {
    if (this.proc) return Promise.resolve();
    this.starting ??= this.start().catch((e) => {
      this.starting = null;
      throw e;
    });
    return this.starting;
  }

  private async start() {
    const proc = spawn(this.bin, ['app-server'], {
      env: process.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.proc = proc;
    if (this.logFile) {
      const { createWriteStream } = await import('node:fs');
      const log = createWriteStream(this.logFile, { flags: 'a' });
      proc.stderr?.pipe(log);
    } else proc.stderr?.resume();
    proc.on('exit', () => {
      this.proc = null;
      this.starting = null;
      for (const p of this.pending.values()) p.reject(new Error('Codex stopped'));
      this.pending.clear();
      for (const a of this.active.values()) {
        a.failed ??= 'Codex stopped unexpectedly.';
        a.finish();
      }
      this.active.clear();
    });
    proc.on('error', () => {});
    createInterface({ input: proc.stdout as NodeJS.ReadableStream }).on('line', (line) => {
      let m: Msg;
      try {
        m = JSON.parse(line) as Msg;
      } catch {
        return;
      }
      void this.onMessage(m);
    });
    await this.call('initialize', {
      clientInfo: { name: 'lifeos', title: 'LifeOS', version: '0.1.0' },
    });
    this.notify('initialized', {});
  }

  private call(method: string, params: unknown): Promise<unknown> {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.proc?.stdin?.write(`${JSON.stringify({ id, method, params })}\n`);
    });
  }

  private notify(method: string, params: unknown) {
    this.proc?.stdin?.write(`${JSON.stringify({ method, params })}\n`);
  }

  private reply(id: number | string, result: unknown) {
    this.proc?.stdin?.write(`${JSON.stringify({ id, result })}\n`);
  }

  private async onMessage(m: Msg) {
    // A reply to one of our requests.
    if (m.id !== undefined && !m.method) {
      const p = this.pending.get(Number(m.id));
      if (!p) return;
      this.pending.delete(Number(m.id));
      if (m.error) p.reject(new Error(m.error.message ?? 'Codex refused the request'));
      else p.resolve(m.result);
      return;
    }
    const params = (m.params ?? {}) as Record<string, unknown>;
    const threadId = params.threadId as string | undefined;
    const a = threadId ? this.active.get(threadId) : undefined;
    // A request from Codex (an approval): answer it.
    if (m.id !== undefined && m.method) {
      this.reply(m.id, await this.answer(m.method, params, a));
      return;
    }
    switch (m.method) {
      case 'account/rateLimits/updated':
        this.setLimits(params.rateLimits as RateLimits);
        return;
      case 'turn/started':
        if (a) a.turnId = (params.turn as { id: string }).id;
        return;
      case 'item/agentMessage/delta':
        if (a) {
          a.started.add(params.itemId as string);
          a.turn.emit({ type: 'delta', text: params.delta as string });
        }
        return;
      case 'item/started':
        if (a) this.itemStarted(a, params.item as Item);
        return;
      case 'item/completed':
        if (a) this.itemCompleted(a, params.item as Item);
        return;
      case 'thread/tokenUsage/updated': {
        const u = params.tokenUsage as {
          last: {
            inputTokens: number;
            cachedInputTokens: number;
            outputTokens: number;
          };
          modelContextWindow: number | null;
        };
        if (a) {
          a.usage.input += u.last.inputTokens;
          a.usage.cached += u.last.cachedInputTokens;
          a.usage.output += u.last.outputTokens;
          if (u.modelContextWindow)
            a.context = {
              tokens: u.last.inputTokens,
              limit: u.modelContextWindow,
            };
        }
        return;
      }
      case 'error': {
        const e = params as { error?: TurnError; willRetry?: boolean };
        if (a && !e.willRetry) {
          a.failed = e.error?.message ?? 'Codex reported an error.';
          if (isUsageLimit(e.error)) a.limited = true;
        }
        return;
      }
      case 'turn/completed': {
        const t = params.turn as {
          status: string;
          error: TurnError | null;
        };
        if (a) {
          if (t.error && t.status !== 'interrupted') {
            a.failed ??= t.error.message ?? 'Codex reported an error.';
            if (isUsageLimit(t.error)) a.limited = true;
          }
          a.finish();
        } else if (threadId) this.compacting.get(threadId)?.();
        return;
      }
    }
  }

  /** Approvals go to LifeOS's Gate, mapped to the tool names it knows (Bash, Edit). */
  private async answer(method: string, params: Record<string, unknown>, a?: Active) {
    if (!a) return { decision: 'decline' };
    if (method === 'item/commandExecution/requestApproval' || method === 'execCommandApproval') {
      const command = unwrapShell(String(params.command ?? ''));
      const v = await a.turn.check('Bash', {
        command,
        ...(params.reason ? { description: params.reason } : {}),
      });
      return { decision: v.allow ? 'accept' : 'decline' };
    }
    if (method === 'item/fileChange/requestApproval' || method === 'applyPatchApproval') {
      const paths = a.changes.get(String(params.itemId)) ?? [];
      for (const file_path of paths.length ? paths : ['']) {
        const v = await a.turn.check('Edit', { file_path });
        if (!v.allow) return { decision: 'decline' };
      }
      return { decision: 'accept' };
    }
    if (method === 'item/permissions/requestApproval') {
      // Wider access for the rest of the turn (network, folders): the Gate decides like any other unusual ask.
      const v = await a.turn.check('Permissions', {
        command: `Allow more access: ${String(params.reason ?? JSON.stringify(params.permissions))}`,
      });
      return v.allow
        ? { permissions: params.permissions, scope: 'turn' }
        : { permissions: {}, scope: 'turn' };
    }
    // Questions for the user and MCP elicitations: LifeOS has no way to show these mid-turn yet.
    return { decision: 'cancel', action: 'decline' };
  }

  private itemStarted(a: Active, item: Item) {
    if (a.turn.only && escapes(item)) {
      a.failed = 'ChatGPT used a tool that is off for panels, so it was stopped.';
      console.error(`Codex left the panel's walls: ${item.type} ${item.server ?? ''}`);
      if (a.turnId)
        void this.call('turn/interrupt', { threadId: a.threadId, turnId: a.turnId }).catch(
          () => {},
        );
      a.finish();
      return;
    }
    if (item.type === 'fileChange')
      a.changes.set(
        item.id,
        (item.changes ?? []).map((c) => c.path),
      );
    const tool = toolOf(item);
    if (tool)
      a.turn.emit({
        type: 'tool',
        id: item.id,
        name: tool.name,
        title: tool.title,
        status: 'running',
      });
  }

  private itemCompleted(a: Active, item: Item) {
    if (item.type === 'agentMessage') {
      if (item.text?.trim()) a.turn.emit({ type: 'text', text: item.text });
      return;
    }
    if (item.type === 'imageGeneration') {
      const shown = this.keepImage(a, item);
      if (shown) a.turn.emit({ type: 'text', text: shown });
    }
    const tool = toolOf(item);
    if (!tool) return;
    const failed =
      item.status === 'failed' ||
      item.status === 'declined' ||
      (item.type === 'commandExecution' && item.exitCode !== null && item.exitCode !== 0) ||
      !!item.failure;
    a.turn.emit({
      type: 'tool',
      id: item.id,
      name: tool.name,
      title: tool.title,
      status: failed ? 'failed' : 'done',
      ...(item.aggregatedOutput ? { output: item.aggregatedOutput.slice(0, 4000) } : {}),
    });
  }

  /** A generated image is copied into the chat folder's artifacts and shown in the reply. */
  private keepImage(a: Active, item: Item): string {
    if (!item.savedPath || !existsSync(item.savedPath)) return '';
    const dir = join(a.turn.folder ?? a.turn.cwd, 'artifacts');
    mkdirSync(dir, { recursive: true });
    const name = `image-${Date.now().toString(36)}${extname(item.savedPath) || '.png'}`;
    copyFileSync(item.savedPath, join(dir, name));
    const title = (item.revisedPrompt ?? 'Generated image')
      .replace(/\s+/g, ' ')
      .replace(/^(.{0,80})\s.*$/, '$1…');
    return `\`\`\`file\npath: artifacts/${name}\ntitle: ${title}\n\`\`\``;
  }

  private threadParams(turn: {
    model: string;
    cwd: string;
    system: string;
    env?: Record<string, string>;
  }) {
    const { model } = splitModel(turn.model);
    return {
      model,
      cwd: turn.cwd,
      approvalPolicy: 'untrusted',
      sandbox: 'danger-full-access',
      developerInstructions: `${turn.system}\n\nImages you generate are copied into the chat's artifacts/ and shown to the person automatically: don't copy them yourself or add a file card for them.`,
      // LifeOS brings its own apps (Code Mode): none of the terminal's MCP servers ride along.
      config: {
        // The chat's `life` key for the agent's commands (Codex hides variables named *KEY* unless set here).
        shell_environment_policy: {
          set: { ...this.extraEnv, ...(turn.env ?? {}) },
        },
        // The Mac may have a "notebook" skill of its own: LifeOS's notebooks are other files, and it says how they work.
        skills: { config: [{ name: 'notebook', enabled: false }] },
      },
    };
  }

  async run(turn: TurnInput, quiet?: { sandbox: 'read-only' | 'workspace-write' }) {
    await this.ready();
    const only = turn.only;
    if (only) {
      const mine = (await this.call('config/read', {})) as {
        config?: { mcp_servers?: Record<string, unknown> };
      };
      const off = Object.keys(mine.config?.mcp_servers ?? {}).map((k) => [k, { enabled: false }]);
      return this.runThread(
        turn,
        {
          ...this.threadParams(turn),
          approvalPolicy: 'never',
          sandbox: 'read-only',
          ephemeral: true,
          developerInstructions: turn.system,
          config: {
            ...WALLED,
            mcp_servers: {
              ...Object.fromEntries(off),
              panel: { url: only.mcp, required: true, default_tools_approval_mode: 'approve' },
            },
          },
        },
        true,
      );
    }
    // A quiet turn (helper, consult, image): a throwaway thread that asks nothing and keeps no history.
    const params = quiet
      ? {
          ...this.threadParams(turn),
          approvalPolicy: 'never',
          sandbox: quiet.sandbox,
          ephemeral: true,
          developerInstructions: turn.system,
        }
      : this.threadParams(turn);
    return this.runThread(turn, params, !!quiet);
  }

  private async runThread(
    turn: TurnInput,
    params: { model: string } & Record<string, unknown>,
    quiet: boolean,
  ) {
    let threadId = turn.sessionId;
    if (threadId) {
      try {
        await this.call('thread/resume', { threadId, ...params });
      } catch {
        threadId = undefined;
      }
    }
    if (!threadId) {
      const t = (await this.call('thread/start', params)) as {
        thread: { id: string };
      };
      threadId = t.thread.id;
    }
    if (!quiet) turn.emit({ type: 'session', sessionId: threadId });

    let finish = () => {};
    const done = new Promise<void>((r) => {
      finish = r;
    });
    const a: Active = {
      threadId,
      turn,
      changes: new Map(),
      started: new Set(),
      usage: { input: 0, cached: 0, output: 0 },
      finish,
    };
    this.active.set(threadId, a);
    const tid = threadId;
    const onAbort = () => {
      if (a.turnId)
        void this.call('turn/interrupt', {
          threadId: tid,
          turnId: a.turnId,
        }).catch(() => {});
      else finish();
    };
    turn.signal.addEventListener('abort', onAbort, { once: true });

    const input: unknown[] = [{ type: 'text', text: turn.prompt, text_elements: [] }];
    for (const f of turn.files ?? [])
      if (f.mime.startsWith('image/'))
        input.push({
          type: 'localImage',
          path: resolve(turn.folder ?? turn.cwd, f.path),
        });
    const { effort } = splitModel(turn.model);
    try {
      await this.call('turn/start', {
        threadId,
        input,
        model: params.model,
        effort: effort ?? CODEX_DEFAULT_EFFORT,
      });
      await done;
    } catch (e) {
      a.failed ??= (e as Error).message;
    } finally {
      turn.signal.removeEventListener('abort', onAbort);
      this.active.delete(threadId);
    }
    turn.emit({
      type: 'usage',
      inputTokens: a.usage.input - a.usage.cached,
      outputTokens: a.usage.output,
      cacheReadTokens: a.usage.cached,
      cacheWriteTokens: 0,
      costUsd: 0,
    });
    if (a.context)
      turn.emit({
        type: 'context',
        tokens: a.context.tokens,
        limit: a.context.limit,
      });
    if (a.limited && !turn.signal.aborted) {
      limits.block('codex');
      const until = limits.freeAt('codex');
      turn.emit({
        type: 'limited',
        message: a.failed ?? 'ChatGPT usage limit reached.',
        ...(until ? { until } : {}),
      });
    } else if (a.failed && !turn.signal.aborted) turn.emit({ type: 'error', message: a.failed });
  }

  /** Codex's own compaction on the thread; the thread stays the same. The next turn reports the new size. */
  async compact(c: CompactInput) {
    await this.ready();
    await this.call('thread/resume', {
      threadId: c.sessionId,
      ...this.threadParams({ model: c.model, cwd: c.cwd, system: c.system }),
    });
    const done = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('Codex took too long to compact')),
        10 * 60_000,
      );
      this.compacting.set(c.sessionId, () => {
        clearTimeout(timer);
        resolve();
      });
      c.signal.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(new Error('Stopped'));
      });
    });
    try {
      await this.call('thread/compact/start', { threadId: c.sessionId });
      await done;
    } finally {
      this.compacting.delete(c.sessionId);
    }
    return { sessionId: c.sessionId };
  }

  /**
   * One small turn on a throwaway thread: the text it wrote and any images it made (as file cards, copied into
   * `folder`/artifacts). Nothing asks the Gate: it can't change files (read-only sandbox) or ask for approval.
   */
  async oneShot(
    model: string,
    system: string,
    prompt: string,
    opts: Pick<TurnInput, 'folder' | 'files'> & { cwd?: string; signal?: AbortSignal } = {},
  ): Promise<{ text: string; files: string[] }> {
    if (limits.blocked('codex')) throw new LimitError('codex');
    const texts: string[] = [];
    const files: string[] = [];
    let failed: string | undefined;
    let limited = false;
    await this.run(
      {
        prompt,
        system,
        model,
        cwd: opts.cwd ?? opts.folder ?? process.cwd(),
        ...(opts.folder ? { folder: opts.folder } : {}),
        ...(opts.files ? { files: opts.files } : {}),
        roots: [],
        projectInstructions: false,
        signal: opts.signal ?? new AbortController().signal,
        check: async () => ({ allow: false, message: 'Not in a quick call.' }),
        emit: (e) => {
          if (e.type === 'text') (e.text.startsWith('```file') ? files : texts).push(e.text);
          else if (e.type === 'error') failed = e.message;
          else if (e.type === 'limited') limited = true;
        },
      },
      { sandbox: 'read-only' },
    );
    if (limited) throw new LimitError('codex');
    if (failed) throw new Error(failed);
    return { text: texts.join('\n\n').trim(), files };
  }

  stop() {
    this.proc?.kill();
    this.proc = null;
  }
}

type Item = {
  type: string;
  id: string;
  text?: string;
  command?: string;
  changes?: { path: string }[];
  status?: string;
  exitCode?: number | null;
  aggregatedOutput?: string | null;
  query?: string;
  server?: string;
  tool?: string;
  savedPath?: string;
  revisedPrompt?: string | null;
  failure?: unknown;
};

/** Codex runs commands as `/bin/zsh -lc '<command>'`; the Gate and the chat want the command itself. */
export function unwrapShell(command: string): string {
  const m = /^\/bin\/(?:zsh|bash|sh) -lc ([\s\S]+)$/.exec(command.trim());
  return (m && oneWord(m[1] as string)) ?? command;
}

/**
 * The text of one quoted shell word ('…', "…" or both joined), or null when it's more than one word or the outer
 * shell would expand something in it: then the caller judges the whole command as it stands.
 */
function oneWord(word: string): string | null {
  let out = '';
  let i = 0;
  while (i < word.length) {
    const ch = word[i];
    if (ch === "'") {
      const end = word.indexOf("'", i + 1);
      if (end < 0) return null;
      out += word.slice(i + 1, end);
      i = end + 1;
    } else if (ch === '"') {
      i++;
      while (word[i] !== '"') {
        const c = word[i];
        if (c === undefined || c === '$' || c === '`') return null;
        const next = word[i + 1];
        if (c === '\\' && next !== undefined && '$`"\\'.includes(next)) {
          out += next;
          i += 2;
        } else if (c === '\\' && next === '\n') return null;
        else {
          out += c;
          i++;
        }
      }
      i++;
    } else if (ch === '\\' && word[i + 1] === "'") {
      out += "'";
      i += 2;
    } else return null;
  }
  return out;
}

/** A Codex item as a LifeOS tool line, named like Claude's tools so the app shows them the same way. */
function toolOf(item: Item): { name: string; title: string } | null {
  switch (item.type) {
    case 'commandExecution': {
      const command = unwrapShell(item.command ?? '');
      return { name: 'Bash', title: toolTitle('Bash', { command }) };
    }
    case 'fileChange': {
      const paths = (item.changes ?? []).map((c) => c.path);
      return {
        name: 'Edit',
        title: paths.map((p) => basename(p)).join(', ') || 'Edit files',
      };
    }
    case 'webSearch':
      return { name: 'WebSearch', title: item.query || 'Web search' };
    case 'mcpToolCall':
      return {
        name: `${item.server}.${item.tool}`,
        title: `${item.server} ${item.tool}`,
      };
    case 'imageGeneration':
      return { name: 'ImageGeneration', title: 'Generating an image' };
    case 'imageView':
      return { name: 'Read', title: 'Looking at an image' };
    default:
      return null;
  }
}
