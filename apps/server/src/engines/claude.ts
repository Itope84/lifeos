import { query } from '@anthropic-ai/claude-agent-sdk';
import { claudeModels, setClaudeCatalog } from '../catalog.ts';
import { LimitError, limits, type UsageWindow } from '../limits.ts';
import { PromptChannel } from './channel.ts';
import { type CompactInput, type Engine, type TurnInput, toolTitle } from './types.ts';

/** What a compaction keeps besides the conversation's gist. */
export const COMPACT_FOCUS =
  "Keep the chat's page (page.md, pages/*.md) and anything the person ticked, entered or edited on it, the decisions made, and what is still open.";

type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
const EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max']);

/** "claude-opus-5-5@high" → the model and its effort (the SDK's default when none is given). */
export function claudeModel(model: string): { model: string; effort?: Effort } {
  const [name = model, effort] = model.split('@');
  return effort && EFFORTS.has(effort)
    ? { model: name, effort: effort as Effort }
    : { model: name };
}

/**
 * The subscription's usage windows, from the rate_limit_event Claude Code sends during a turn. The event names the
 * window that matters now; recent CLIs also carry every window (unifiedWindows), utilisation as 0–1.
 */
export function readRateLimit(info: Record<string, unknown>): {
  rejected: boolean;
  until?: number;
} {
  const win = (w: unknown): UsageWindow | undefined => {
    const x = w as { utilization?: number; resetsAt?: number } | undefined;
    if (typeof x?.utilization !== 'number') return undefined;
    return {
      usedPercent: Math.round(x.utilization * 1000) / 10,
      ...(x.resetsAt ? { resetsAt: x.resetsAt * 1000 } : {}),
    };
  };
  const all = (info.unifiedWindows ?? {}) as Record<string, unknown>;
  const type = info.rateLimitType as string | undefined;
  const own = win(info);
  const fiveHour = win(all.five_hour) ?? (type === 'five_hour' ? own : undefined);
  const week = win(all.seven_day) ?? (type === 'seven_day' ? own : undefined);
  if (fiveHour || week)
    limits.update('claude', {
      ...(fiveHour ? { fiveHour: { ...fiveHour, minutes: 300 } } : {}),
      ...(week ? { week: { ...week, minutes: 10080 } } : {}),
    });
  const rejected = info.status === 'rejected';
  const until = typeof info.resetsAt === 'number' ? info.resetsAt * 1000 : undefined;
  if (rejected) limits.block('claude', until);
  return { rejected, ...(until ? { until } : {}) };
}

/** The tools a LifeOS agent gets on Claude. Fewer tools = fewer tokens on every turn. */
const TOOLS = ['Read', 'Write', 'Edit', 'Bash', 'Glob', 'Grep', 'WebFetch', 'WebSearch'];

const CATALOG_EVERY = 6 * 3_600_000;
let catalogRead: { at: number; done: Promise<void> } | null = null;

/**
 * Reads Claude Code's model catalog (supportedModels) into catalog.ts, at most every six hours; no turn is run. A
 * failure keeps the last list (or the built-in one) and tries again next time.
 */
export function readClaudeCatalog(): Promise<void> {
  if (catalogRead && Date.now() - catalogRead.at < CATALOG_EVERY) return catalogRead.done;
  const abort = new AbortController();
  const done = (async () => {
    // A prompt that never sends: the session starts, answers the catalog request, and is stopped.
    async function* idle(): AsyncGenerator<never> {
      await new Promise((resolve) =>
        abort.signal.addEventListener('abort', resolve, { once: true }),
      );
    }
    const timer = setTimeout(() => abort.abort(), 30_000);
    try {
      const q = query({ prompt: idle(), options: { abortController: abort } });
      setClaudeCatalog(await q.supportedModels());
    } catch {
      catalogRead = null;
    } finally {
      clearTimeout(timer);
      abort.abort();
    }
  })();
  catalogRead = { at: Date.now(), done };
  return done;
}

/** Claude Code through the Agent SDK, on the owner's Claude subscription login. */
export const claudeEngine: Engine = {
  id: 'claude',

  async models() {
    await readClaudeCatalog();
    return claudeModels();
  },

  compact: compactClaude,

  async run(turn: TurnInput) {
    const abort = new AbortController();
    turn.signal.addEventListener('abort', () => abort.abort(), { once: true });
    const textByBlock = new Map<string, string>();
    // How full the context is: the last main-agent call's input (fresh, cached and newly cached).
    let context = 0;
    let limited: { until?: number } | null = null;
    const { model, effort } = claudeModel(turn.model);
    // Stays open while background jobs run, so the tools the agent uses afterwards can still ask the Gate.
    const channel = new PromptChannel(turn.prompt);
    turn.signal.addEventListener('abort', () => channel.close(), { once: true });

    const messages = query({
      prompt: channel.prompt(),
      options: {
        model,
        ...(effort ? { effort } : {}),
        cwd: turn.cwd,
        additionalDirectories: turn.roots.filter((r) => r !== turn.cwd),
        ...(turn.sessionId ? { resume: turn.sessionId } : {}),
        systemPrompt: turn.system,
        // No user/global settings, skills or plugins: the terminal's skills would be loaded on every turn otherwise.
        settingSources: turn.projectInstructions ? ['project'] : [],
        tools: turn.only?.tools ?? TOOLS,
        ...(turn.only ? { persistSession: false } : {}),
        // The account's claude.ai connectors (Drive, Gamma, Stitch…) would otherwise ride along after the first tool
        // call: ~54k tokens a turn. LifeOS brings its own capabilities.
        env: { ...process.env, ...turn.env, ENABLE_CLAUDEAI_MCP_SERVERS: 'false' },
        mcpServers: turn.only ? { panel: { type: 'http', url: turn.only.mcp } } : {},
        strictMcpConfig: true,
        includePartialMessages: true,
        abortController: abort,
        canUseTool: async (name, input) => {
          const v = await turn.check(name, input);
          return v.allow
            ? { behavior: 'allow', updatedInput: input }
            : { behavior: 'deny', message: v.message };
        },
      },
    });

    try {
      for await (const m of messages) {
        channel.see(m);
        if (m.type === 'system' && m.subtype === 'init')
          turn.emit({ type: 'session', sessionId: m.session_id });
        else if (m.type === 'rate_limit_event') {
          const r = readRateLimit(m.rate_limit_info as unknown as Record<string, unknown>);
          if (r.rejected) limited = r.until ? { until: r.until } : {};
        } else if (m.type === 'assistant' && m.error === 'rate_limit' && !m.parent_tool_use_id) {
          limited ??= {};
        } else if (m.type === 'stream_event' && !m.parent_tool_use_id) {
          const e = m.event;
          if (e.type === 'content_block_delta' && e.delta.type === 'text_delta') {
            turn.emit({ type: 'delta', text: e.delta.text });
          }
        } else if (m.type === 'assistant' && !m.parent_tool_use_id) {
          const u = m.message.usage;
          if (u)
            context =
              (u.input_tokens ?? 0) +
              (u.cache_read_input_tokens ?? 0) +
              (u.cache_creation_input_tokens ?? 0);
          for (const block of m.message.content) {
            if (block.type === 'text' && block.text.trim()) {
              const key = `${m.message.id}:${block.text.length}`;
              if (!textByBlock.has(key)) {
                textByBlock.set(key, block.text);
                turn.emit({ type: 'text', text: block.text });
              }
            } else if (block.type === 'tool_use') {
              const input = (block.input ?? {}) as Record<string, unknown>;
              turn.emit({
                type: 'tool',
                id: block.id,
                name: block.name,
                title: toolTitle(block.name, input),
                status: 'running',
              });
            }
          }
        } else if (m.type === 'user' && !m.parent_tool_use_id && Array.isArray(m.message.content)) {
          for (const block of m.message.content) {
            if (typeof block === 'object' && block.type === 'tool_result') {
              const out =
                typeof block.content === 'string'
                  ? block.content
                  : (block.content ?? []).map((c) => ('text' in c ? c.text : '')).join('\n');
              turn.emit({
                type: 'tool',
                id: block.tool_use_id,
                name: '',
                title: '',
                status: block.is_error ? 'failed' : 'done',
                output: out.slice(0, 4000),
              });
            }
          }
        } else if (m.type === 'result') {
          const u = m.usage;
          turn.emit({
            type: 'usage',
            inputTokens: u.input_tokens ?? 0,
            outputTokens: u.output_tokens ?? 0,
            cacheReadTokens: u.cache_read_input_tokens ?? 0,
            cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
            costUsd: m.total_cost_usd ?? 0,
          });
          const windows = Object.entries(m.modelUsage ?? {});
          const limit =
            windows.find(([k]) => k.includes(turn.model))?.[1].contextWindow ??
            Math.max(0, ...windows.map(([, v]) => v.contextWindow ?? 0));
          if (context && limit) turn.emit({ type: 'context', tokens: context, limit });
          if (limited) {
            channel.close();
            continue;
          }
          if (m.is_error && m.subtype !== 'success')
            turn.emit({ type: 'error', message: `The turn ended early (${m.subtype}).` });
        }
      }
    } catch (err) {
      if (!turn.signal.aborted && !limited)
        turn.emit({ type: 'error', message: (err as Error).message });
    } finally {
      channel.close();
    }
    if (limited && !turn.signal.aborted) {
      const l = limited as { until?: number };
      if (!limits.blocked('claude')) limits.block('claude', l.until);
      const until = l.until ?? limits.freeAt('claude');
      turn.emit({
        type: 'limited',
        message: 'Claude usage limit reached.',
        ...(until ? { until } : {}),
      });
    }
  },
};

/** Compacting is Claude Code's own /compact on the resumed session. */
async function compactClaude(c: CompactInput) {
  const abort = new AbortController();
  c.signal.addEventListener('abort', () => abort.abort(), { once: true });
  let sessionId = c.sessionId;
  let tokens: number | undefined;
  let failed = '';
  for await (const m of query({
    prompt: `/compact ${COMPACT_FOCUS}`,
    options: {
      model: claudeModel(c.model).model,
      cwd: c.cwd,
      resume: c.sessionId,
      systemPrompt: c.system,
      settingSources: [],
      tools: [],
      env: { ...process.env, ENABLE_CLAUDEAI_MCP_SERVERS: 'false' },
      mcpServers: {},
      strictMcpConfig: true,
      abortController: abort,
    },
  })) {
    if (m.type === 'system' && m.subtype === 'init') sessionId = m.session_id;
    else if (m.type === 'system' && m.subtype === 'compact_boundary')
      tokens = m.compact_metadata.post_tokens;
    else if (m.type === 'result' && m.is_error) failed = `Claude Code said ${m.subtype}`;
  }
  if (failed) throw new Error(failed);
  return { sessionId, ...(tokens ? { tokens } : {}) };
}

/**
 * One small call (summaries, titles, a second opinion) on the Claude subscription. No tools, or with `read`, only
 * reading files under `cwd` (Read, Glob, Grep).
 */
export async function oneShot(
  model: string,
  system: string,
  prompt: string,
  opts: { cwd?: string; read?: boolean } = {},
): Promise<string> {
  if (limits.blocked('claude')) throw new LimitError('claude');
  let out = '';
  const m0 = claudeModel(model);
  for await (const m of query({
    prompt,
    options: {
      model: m0.model,
      ...(m0.effort ? { effort: m0.effort } : {}),
      ...(opts.cwd ? { cwd: opts.cwd } : {}),
      systemPrompt: system,
      settingSources: [],
      tools: opts.read ? ['Read', 'Glob', 'Grep'] : [],
      ...(opts.read ? { allowedTools: ['Read', 'Glob', 'Grep'] } : {}),
      mcpServers: {},
      strictMcpConfig: true,
      env: { ...process.env, ENABLE_CLAUDEAI_MCP_SERVERS: 'false' },
      persistSession: false,
    },
  })) {
    if (m.type === 'result' && m.subtype === 'success') out = m.result;
    else if (m.type === 'rate_limit_event')
      readRateLimit(m.rate_limit_info as unknown as Record<string, unknown>);
  }
  if (!out.trim() && limits.blocked('claude')) throw new LimitError('claude');
  return out.trim();
}
