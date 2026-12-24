import type { EngineId } from '@lifeos/shared';
import type { Verdict } from '../gate.ts';

export type EngineEvent =
  | { type: 'session'; sessionId: string }
  | { type: 'delta'; text: string }
  | { type: 'text'; text: string }
  | {
      type: 'tool';
      id: string;
      name: string;
      title: string;
      status: 'running' | 'done' | 'failed';
      output?: string;
    }
  | {
      type: 'usage';
      inputTokens: number;
      outputTokens: number;
      cacheReadTokens: number;
      cacheWriteTokens: number;
      costUsd: number;
    }
  /** How full the model's context is after the turn, in tokens, and the model's window. */
  | { type: 'context'; tokens: number; limit: number }
  /** The provider refused for usage (the subscription's window is used up), until then if it said. */
  | { type: 'limited'; until?: number; message: string }
  | { type: 'error'; message: string };

export interface TurnInput {
  /** The message as the agent sees it: context header + what the person typed. */
  prompt: string;
  system: string;
  model: string;
  sessionId?: string;
  /** Where the agent works: the chat folder, or a repo for coding chats. */
  cwd: string;
  /** The chat's own folder (attachments and artifacts live here; the same as cwd unless it's a coding chat). */
  folder?: string;
  /** Extra folders it may read and edit (the chat folder, notebooks). */
  roots: string[];
  /** Load the folder's own CLAUDE.md/AGENTS.md (coding chats only: it costs tokens). */
  projectInstructions: boolean;
  files?: { path: string; mime: string }[];
  /**
   * A walled-off turn (panels): only these built-in tools (WebSearch, WebFetch) and one MCP server of LifeOS's own,
   * named "panel". No shell, no files, no apps, nothing kept afterwards.
   */
  only?: { tools: ('WebSearch' | 'WebFetch')[]; mcp: string };
  signal: AbortSignal;
  /** Extra environment for the agent's commands (the `life` command's address and key). */
  env?: Record<string, string>;
  check: (tool: string, input: Record<string, unknown>) => Promise<Verdict>;
  emit: (e: EngineEvent) => void;
}

/** Compacting a session: its history becomes a summary, so a long chat can keep going. */
export interface CompactInput {
  sessionId: string;
  model: string;
  cwd: string;
  system: string;
  signal: AbortSignal;
}

export interface Engine {
  id: EngineId;
  run(turn: TurnInput): Promise<void>;
  /** Compacts the session; the session to resume afterwards (the same one unless the engine started another). */
  compact(input: CompactInput): Promise<{ sessionId: string; tokens?: number }>;
  models(): Promise<{ id: string; label: string }[]>;
}

/** One-line title for a tool step (pure). */
/** App keys (LIFE_KEY=…) never shown in a tool line or an approval: they're per chat, but still secrets. */
export const hideKeys = (s: string) => s.replace(/\b(LIFE_KEY=)(['"]?)[^\s'"]+\2/g, '$1…');

export function toolTitle(name: string, input: Record<string, unknown>): string {
  for (const k of [
    'command',
    'file_path',
    'filePath',
    'path',
    'pattern',
    'url',
    'query',
    'description',
  ])
    if (typeof input[k] === 'string' && input[k]) return hideKeys(String(input[k])).slice(0, 200);
  return name;
}
