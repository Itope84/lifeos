import { type ChildProcess, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createWriteStream, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createOpencodeClient, type OpencodeClient } from '@opencode-ai/sdk';
import { Agent } from 'undici';
import { REPO_ROOT } from '../config.ts';
import {
  type CompactInput,
  type Engine,
  type EngineEvent,
  type TurnInput,
  toolTitle,
} from './types.ts';

/** LifeOS's own OpenCode (the repo's copy, never a global one). */
const BIN = join(REPO_ROOT, 'apps', 'server', 'node_modules', '.bin', 'opencode');

/**
 * Node's fetch gives up on a response that's silent for 5 minutes (headers or body). The event feed can be quiet
 * that long while a model thinks, and a dropped feed used to strand the turn on a permission nobody answered.
 */
const local = new Agent({ headersTimeout: 0, bodyTimeout: 0 });
const localFetch = (req: Request) => fetch(req, { dispatcher: local } as RequestInit);

/** How often a running turn double-checks OpenCode's own status, in case the feed missed the end. */
const STATUS_EVERY_MS = 30_000;

interface Active {
  turn: TurnInput;
  emitted: Set<string>;
  tools: Map<string, string>;
  textParts: Set<string>;
  /** Called when OpenCode says the session is idle again (the turn is over). */
  finish: () => void;
  /** The last error OpenCode reported for the session, if any. */
  error?: string;
}

/**
 * OpenCode Go through LifeOS's own `opencode serve`. One server for every chat; each chat turn is a session prompt,
 * streamed through the server's event feed and its permission requests routed to the Gate.
 */
export class OpencodeEngine implements Engine {
  readonly id = 'opencode' as const;
  private proc: ChildProcess | null = null;
  private client: OpencodeClient | null = null;
  private starting: Promise<OpencodeClient> | null = null;
  private active = new Map<string, Active>();
  /** Each model's context window in tokens, from OpenCode's model list. */
  private limits = new Map<string, number>();

  constructor(
    private port: number,
    private system: string,
    private logFile?: string,
    /** Its own config folder, so the machine's global OpenCode MCP servers and plugins stay out. */
    private configHome?: string,
    /** Extra environment for the agent's commands, e.g. the `life` command on PATH. */
    private extraEnv: Record<string, string> = {},
    /** Its own data folder (sessions database, logins), so it never shares the global OpenCode's database. */
    private dataHome?: string,
  ) {}

  async models() {
    const c = await this.ready();
    const res = await c.config.providers();
    const out: { id: string; label: string }[] = [];
    for (const p of res.data?.providers ?? [])
      if (p.id === 'opencode-go')
        for (const m of Object.values(p.models)) {
          out.push({ id: `${p.id}/${m.id}`, label: m.name ?? m.id });
          if (m.limit?.context) this.limits.set(`${p.id}/${m.id}`, m.limit.context);
        }
    return out.sort((a, b) => a.label.localeCompare(b.label));
  }

  private ready(): Promise<OpencodeClient> {
    if (this.client) return Promise.resolve(this.client);
    this.starting ??= this.start();
    return this.starting;
  }

  private async start(): Promise<OpencodeClient> {
    const password = randomBytes(24).toString('hex');
    if (this.configHome) mkdirSync(this.configHome, { recursive: true });
    if (this.dataHome) mkdirSync(this.dataHome, { recursive: true });
    const config = {
      autoupdate: false,
      share: 'disabled',
      permission: { edit: 'ask', bash: 'ask', webfetch: 'allow' },
      agent: {
        lifeos: {
          mode: 'primary',
          description: 'The LifeOS agent',
          prompt: this.system,
          tools: {
            todowrite: false,
            todoread: false,
            task: false,
            skill: false,
            question: false,
            apply_patch: false,
          },
        },
      },
    };
    this.proc = spawn(
      BIN,
      ['serve', '--print-logs', '--hostname', '127.0.0.1', '--port', String(this.port)],
      {
        env: {
          ...process.env,
          OPENCODE_CONFIG_CONTENT: JSON.stringify(config),
          OPENCODE_SERVER_PASSWORD: password,
          ...this.extraEnv,
          ...(this.configHome ? { XDG_CONFIG_HOME: this.configHome } : {}),
          ...(this.dataHome ? { XDG_DATA_HOME: this.dataHome } : {}),
          // Keep LifeOS's agent lean: none of the machine's global skills, Claude Code files or plugins.
          OPENCODE_DISABLE_CLAUDE_CODE: '1',
          OPENCODE_DISABLE_CLAUDE_CODE_PROMPT: '1',
          OPENCODE_DISABLE_CLAUDE_CODE_SKILLS: '1',
          OPENCODE_DISABLE_EXTERNAL_SKILLS: '1',
          OPENCODE_DISABLE_DEFAULT_PLUGINS: '1',
          OPENCODE_DISABLE_PROJECT_CONFIG: '1',
          OPENCODE_DISABLE_AUTOUPDATE: '1',
          OPENCODE_DISABLE_LSP_DOWNLOAD: '1',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    this.proc.on('exit', () => {
      this.proc = null;
      this.client = null;
      this.starting = null;
    });
    const baseUrl = `http://127.0.0.1:${this.port}`;
    await new Promise<void>((resolveStart, reject) => {
      const timer = setTimeout(() => reject(new Error('OpenCode did not start in 30 s')), 30_000);
      const onData = (b: Buffer) => {
        if (b.toString().includes('listening')) {
          clearTimeout(timer);
          resolveStart();
        }
      };
      this.proc?.stdout?.on('data', onData);
      this.proc?.stderr?.on('data', onData);
      if (this.logFile) {
        const log = createWriteStream(this.logFile, { flags: 'a' });
        this.proc?.stdout?.pipe(log);
        this.proc?.stderr?.pipe(log);
      }
    });
    const auth = `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}`;
    const client = createOpencodeClient({
      baseUrl,
      headers: { authorization: auth },
      fetch: localFetch,
    });
    this.client = client;
    return client;
  }

  stop() {
    this.proc?.kill('SIGTERM');
  }

  /**
   * OpenCode's event feed is per directory, so each turn listens on its own chat's folder. If the feed drops while
   * the turn runs, it reconnects; `connected` resolves once the first connection is up.
   */
  private async listen(
    client: OpencodeClient,
    directory: string,
    signal: AbortSignal,
    connected: () => void,
    reconnected: () => void,
  ) {
    let first = true;
    while (!signal.aborted) {
      try {
        const events = await client.event.subscribe({ query: { directory }, signal });
        for await (const e of events.stream) {
          if (signal.aborted) break;
          if (first) {
            first = false;
            connected();
          } else if ((e as OcEvent).type === 'server.connected') reconnected();
          this.onEvent(client, e as OcEvent);
        }
      } catch {
        // The feed dropped or the server went away; try again below unless the turn is over.
      }
      if (signal.aborted) break;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }

  private onEvent(client: OpencodeClient, e: OcEvent) {
    if (e.type === 'session.idle') {
      this.active.get(e.properties.sessionID)?.finish();
    } else if (e.type === 'session.status') {
      if (e.properties.status.type === 'idle') this.active.get(e.properties.sessionID)?.finish();
    } else if (e.type === 'session.error') {
      const a = e.properties.sessionID ? this.active.get(e.properties.sessionID) : undefined;
      if (a && e.properties.error) a.error = errorText(e.properties.error);
    } else if (e.type === 'message.part.updated') {
      const part = e.properties.part;
      const a = this.active.get(part.sessionID);
      if (!a) return;
      if (part.type === 'text') {
        a.textParts.add(part.id);
        if (e.properties.delta) a.turn.emit({ type: 'delta', text: e.properties.delta });
        if (part.time?.end && !a.emitted.has(part.id)) {
          a.emitted.add(part.id);
          if (part.text.trim()) a.turn.emit({ type: 'text', text: part.text });
        }
      } else if (part.type === 'tool') {
        const st = part.state;
        const input = (st.input ?? {}) as Record<string, unknown>;
        const status =
          st.status === 'completed' ? 'done' : st.status === 'error' ? 'failed' : 'running';
        const key = `${part.callID}:${status}`;
        if (a.emitted.has(key)) return;
        a.emitted.add(key);
        const ev: EngineEvent = {
          type: 'tool',
          id: part.callID,
          name: part.tool,
          title: toolTitle(part.tool, input),
          status,
          ...(st.status === 'completed' ? { output: st.output.slice(0, 4000) } : {}),
          ...(st.status === 'error' ? { output: st.error.slice(0, 4000) } : {}),
        };
        a.turn.emit(ev);
      }
    } else if (e.type === 'message.part.delta') {
      const p = e.properties;
      const a = this.active.get(p.sessionID);
      if (a?.textParts.has(p.partID) && p.field === 'text' && p.delta)
        a.turn.emit({ type: 'delta', text: p.delta });
    } else if (e.type === 'permission.asked' || e.type === 'permission.updated') {
      const p = e.properties;
      const a = this.active.get(p.sessionID);
      if (!a) return;
      const kind = 'permission' in p ? p.permission : p.type;
      const pattern = ('patterns' in p ? p.patterns : [])[0] ?? '';
      const meta = p.metadata ?? {};
      // OpenCode's permission kinds, in the Gate's (Claude-named) terms.
      const [tool, input]: [string, Record<string, unknown>] =
        kind === 'bash'
          ? ['Bash', { ...meta, command: meta.command ?? pattern }]
          : kind === 'edit'
            ? ['Edit', { ...meta, file_path: meta.filepath ?? meta.filePath ?? pattern }]
            : kind === 'external_directory' || kind === 'read'
              ? ['Read', { file_path: pattern }]
              : kind === 'webfetch' || kind === 'websearch'
                ? ['WebFetch', meta]
                : [kind, meta];
      if ('title' in p && p.title) input.description = p.title;
      void a.turn.check(tool, input).then((v) =>
        client.postSessionIdPermissionsPermissionId({
          path: { id: p.sessionID, permissionID: p.id },
          body: { response: v.allow ? 'once' : 'reject' },
        }),
      );
    }
  }

  async run(turn: TurnInput) {
    const client = await this.ready();
    let sessionId = turn.sessionId;
    if (!sessionId) {
      const s = await client.session.create({ query: { directory: turn.cwd } });
      if (!s.data) throw new Error('OpenCode could not start a session');
      sessionId = s.data.id;
      turn.emit({ type: 'session', sessionId });
    }
    const id = sessionId;
    const [providerID, ...rest] = turn.model.split('/');
    let finish!: () => void;
    const done = new Promise<void>((r) => {
      finish = r;
    });
    const active: Active = {
      turn,
      emitted: new Set(),
      tools: new Map(),
      textParts: new Set(),
      // An idle from before this prompt was accepted isn't this turn's end.
      finish: () => {
        if (started) finish();
      },
    };
    /** When OpenCode accepted the prompt (0: not yet). */
    let started = 0;
    this.active.set(id, active);
    const feed = new AbortController();
    // Over or not? Asked whenever the feed comes back and every so often, in case the feed missed the end.
    // Right after the prompt is accepted the session may not read busy yet, so idle only counts after a grace.
    const checkStatus = async () => {
      if (!started || Date.now() - started < 10_000) return;
      const st = await client.session.status({ query: { directory: turn.cwd } }).catch(() => null);
      if (st?.data && (st.data[id]?.type ?? 'idle') === 'idle') finish();
    };
    let connected!: () => void;
    const isConnected = new Promise<void>((r) => {
      connected = r;
    });
    void this.listen(client, turn.cwd, feed.signal, connected, () => void checkStatus());
    const poll = setInterval(() => void checkStatus(), STATUS_EVERY_MS);
    const onAbort = () => {
      void client.session.abort({ path: { id } }).catch(() => {});
      // Don't wait forever on OpenCode to confirm the stop.
      setTimeout(finish, 5000);
    };
    turn.signal.addEventListener('abort', onAbort, { once: true });
    // Listen before prompting, so the turn's first events (and its end) aren't missed.
    await Promise.race([isConnected, new Promise((r) => setTimeout(r, 5000))]);
    const since = Date.now() - 1000;
    try {
      const res = await client.session.promptAsync({
        path: { id },
        query: { directory: turn.cwd },
        body: {
          agent: 'lifeos',
          model: { providerID: providerID as string, modelID: rest.join('/') },
          parts: [
            { type: 'text', text: turn.prompt },
            ...(turn.files ?? []).map((f) => ({
              type: 'file' as const,
              mime: f.mime,
              url: `file://${f.path}`,
            })),
          ],
        },
      });
      if (res.error) throw new Error(JSON.stringify(res.error).slice(0, 400));
      started = Date.now();
      await done;
      await this.wrapUp(client, id, turn, active, since);
    } catch (err) {
      // Never leave OpenCode working on a turn LifeOS has given up on.
      await client.session.abort({ path: { id } }).catch(() => {});
      throw err;
    } finally {
      clearInterval(poll);
      feed.abort();
      turn.signal.removeEventListener('abort', onAbort);
      this.active.delete(id);
    }
  }

  /** OpenCode's own summarize: the session's history becomes a summary, on the chat's model. */
  async compact(c: CompactInput) {
    const client = await this.ready();
    const [providerID, ...rest] = c.model.split('/');
    const onAbort = () => void client.session.abort({ path: { id: c.sessionId } }).catch(() => {});
    c.signal.addEventListener('abort', onAbort, { once: true });
    try {
      const res = await client.session.summarize({
        path: { id: c.sessionId },
        query: { directory: c.cwd },
        body: { providerID: providerID as string, modelID: rest.join('/') },
      });
      if (res.error) throw new Error(JSON.stringify(res.error).slice(0, 300));
    } finally {
      c.signal.removeEventListener('abort', onAbort);
    }
    return { sessionId: c.sessionId };
  }

  /** After the turn: any finished text the feed missed, the turn's usage, and its error if it failed. */
  private async wrapUp(
    client: OpencodeClient,
    id: string,
    turn: TurnInput,
    active: Active,
    since: number,
  ) {
    // After a stop OpenCode can take a while to wind down; the summary isn't worth waiting for.
    const res = await client.session
      .messages({
        path: { id },
        query: { directory: turn.cwd, limit: 200 },
        signal: AbortSignal.timeout(turn.signal.aborted ? 3000 : 20_000),
      })
      .catch(() => null);
    const replies = (res?.data ?? []).filter(
      (m) => m.info.role === 'assistant' && m.info.time.created >= since,
    );
    const usage = {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      costUsd: 0,
    };
    let error = active.error;
    for (const m of replies) {
      if (m.info.role !== 'assistant') continue;
      usage.inputTokens += m.info.tokens.input;
      usage.outputTokens += m.info.tokens.output;
      usage.cacheReadTokens += m.info.tokens.cache.read;
      usage.cacheWriteTokens += m.info.tokens.cache.write;
      usage.costUsd += m.info.cost;
      if (m.info.error) error = errorText(m.info.error);
      for (const part of m.parts as { type: string; id: string; text?: string }[])
        if (part.type === 'text' && part.text?.trim() && !active.emitted.has(part.id)) {
          active.emitted.add(part.id);
          turn.emit({ type: 'text', text: part.text });
        }
    }
    if (replies.length) turn.emit({ type: 'usage', ...usage });
    // How full the context is: what the last call sent (fresh, cached and newly cached).
    const last = replies.at(-1)?.info;
    if (!this.limits.has(turn.model)) await this.models().catch(() => []);
    const limit = this.limits.get(turn.model);
    if (last?.role === 'assistant' && limit) {
      const tokens = last.tokens.input + last.tokens.cache.read + last.tokens.cache.write;
      if (tokens) turn.emit({ type: 'context', tokens, limit });
    }
    if (error && !turn.signal.aborted) turn.emit({ type: 'error', message: error });
  }
}

function errorText(err: unknown): string {
  const e = err as { data?: { message?: string }; name?: string };
  return e.data?.message ?? e.name ?? 'OpenCode failed';
}

// The SDK's event union, narrowed to what LifeOS reads.
type OcEvent =
  | {
      type: 'message.part.updated';
      properties: {
        delta?: string;
        part:
          | { type: 'text'; id: string; sessionID: string; text: string; time?: { end?: number } }
          | {
              type: 'tool';
              id: string;
              sessionID: string;
              callID: string;
              tool: string;
              state:
                | { status: 'pending' | 'running'; input: unknown }
                | { status: 'completed'; input: unknown; output: string }
                | { status: 'error'; input: unknown; error: string };
            }
          | { type: 'other'; sessionID: string };
      };
    }
  | {
      type: 'message.part.delta';
      properties: { sessionID: string; partID: string; field: string; delta: string };
    }
  | {
      type: 'permission.asked';
      properties: {
        id: string;
        sessionID: string;
        permission: string;
        patterns: string[];
        metadata?: Record<string, unknown>;
      };
    }
  | {
      type: 'permission.updated';
      properties: {
        id: string;
        type: string;
        sessionID: string;
        title: string;
        metadata: Record<string, unknown>;
      };
    }
  | { type: 'server.connected'; properties: Record<string, never> }
  | { type: 'session.idle'; properties: { sessionID: string } }
  | { type: 'session.status'; properties: { sessionID: string; status: { type: string } } }
  | { type: 'session.error'; properties: { sessionID?: string; error?: unknown } }
  | { type: 'other' };
