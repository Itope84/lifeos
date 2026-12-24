import { execFile } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
  type Chat,
  type ChatItem,
  type ChatKind,
  type EngineId,
  emptyUsage,
  type Trust,
} from '@lifeos/shared';
import { newId } from './db.ts';
import { hideKeys } from './engines/types.ts';

const run = promisify(execFile);

/** How long an untouched scratch folder is kept. */
export const SCRATCH_MAX_AGE_MS = 14 * 86_400_000;

/** The latest change to anything under a folder. */
function newestChange(path: string): number {
  const st = statSync(path);
  if (!st.isDirectory()) return st.mtimeMs;
  let newest = st.mtimeMs;
  for (const name of readdirSync(path)) newest = Math.max(newest, newestChange(join(path, name)));
  return newest;
}

/**
 * Each person's data is one folder and one git repo: chats/<id>/ holds chat.json (meta), items.jsonl (the
 * transcript in LifeOS's own form, whichever engine ran it), log.md (facts) and any pages. Files are memory.
 */
export class Store {
  constructor(readonly dir: string) {
    mkdirSync(join(dir, 'chats'), { recursive: true });
    const ignore = join(dir, '.gitignore');
    if (!existsSync(join(dir, '.git'))) {
      writeFileSync(ignore, 'attachments/\nartifacts/\nscratch/\n*.tmp\n');
      void git(dir, ['init', '-q', '-b', 'main']).then(() => this.commit('Start LifeOS data'));
    } else if (existsSync(ignore) && !readFileSync(ignore, 'utf8').includes('artifacts/')) {
      // Made before artifacts: keep their (often large, binary) files out of the data repo too.
      appendFileSync(ignore, 'artifacts/\n');
    }
    // Agents' scratch files (downloads, clips, throwaway scripts) stay out of the data repo too.
    if (existsSync(ignore) && !readFileSync(ignore, 'utf8').includes('scratch/'))
      appendFileSync(ignore, 'scratch/\n');
  }

  /** Deletes chats' scratch folders nobody has touched for maxAgeMs; returns how many went. */
  sweepScratch(maxAgeMs = SCRATCH_MAX_AGE_MS, now = Date.now()): number {
    let gone = 0;
    for (const id of readdirSync(join(this.dir, 'chats'))) {
      const dir = join(this.chatDir(id), 'scratch');
      if (!existsSync(dir) || now - newestChange(dir) < maxAgeMs) continue;
      rmSync(dir, { recursive: true, force: true });
      gone++;
    }
    return gone;
  }

  chatDir(id: string) {
    return join(this.dir, 'chats', id);
  }

  list(): Chat[] {
    const root = join(this.dir, 'chats');
    return readdirSync(root)
      .map((id) => this.get(id))
      .filter((c): c is Chat => !!c)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  get(id: string): Chat | undefined {
    if (!/^[\w-]+$/.test(id)) return undefined;
    const file = join(this.chatDir(id), 'chat.json');
    return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Chat) : undefined;
  }

  create(input: {
    title: string;
    engine: EngineId;
    model: string;
    kind?: ChatKind;
    trust?: Trust;
    cwd?: string;
    id?: string;
  }): Chat {
    const now = new Date().toISOString();
    const slug = input.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, 32)
      .replace(/^-|-$/g, '');
    const id =
      input.id ??
      `${slug || 'chat'}-${newId(3)
        .toLowerCase()
        .replace(/[^a-z0-9]/g, 'x')}`;
    const chat: Chat = {
      id,
      title: input.title,
      kind: input.kind ?? 'chat',
      engine: input.engine,
      model: input.model,
      trust: input.trust ?? 'normal',
      ...(input.cwd ? { cwd: input.cwd } : {}),
      status: 'active',
      sessions: [],
      usage: emptyUsage(),
      createdAt: now,
      updatedAt: now,
    };
    mkdirSync(this.chatDir(id), { recursive: true });
    writeFileSync(join(this.chatDir(id), 'log.md'), `# ${input.title}\n\n`);
    this.save(chat);
    return chat;
  }

  save(chat: Chat) {
    writeFileSync(join(this.chatDir(chat.id), 'chat.json'), `${JSON.stringify(chat, null, 2)}\n`);
  }

  update(id: string, patch: Partial<Chat>): Chat {
    const chat = this.get(id);
    if (!chat) throw new Error('No such chat');
    const next = { ...chat, ...patch, updatedAt: new Date().toISOString() };
    this.save(next);
    return next;
  }

  deleteChat(id: string): boolean {
    if (this.get(id)?.kind !== 'chat') return false;
    rmSync(this.chatDir(id), { recursive: true, force: true });
    return true;
  }

  items(id: string): ChatItem[] {
    const file = join(this.chatDir(id), 'items.jsonl');
    if (!existsSync(file)) return [];
    return readFileSync(file, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as ChatItem)
      .map((i) =>
        i.tool?.title ? { ...i, tool: { ...i.tool, title: hideKeys(i.tool.title) } } : i,
      );
  }

  append(id: string, item: ChatItem) {
    appendFileSync(join(this.chatDir(id), 'items.jsonl'), `${JSON.stringify(item)}\n`);
  }

  /** The transcript as plain text, for handing a chat to the other engine. */
  writeTranscript(id: string): string {
    const lines = this.items(id)
      .filter((i) => i.role === 'user' || i.role === 'assistant')
      .map((i) => `${i.role === 'user' ? 'User' : 'Agent'} (${i.at.slice(0, 16)}): ${i.text}`);
    const file = join(this.chatDir(id), 'transcript.md');
    writeFileSync(file, `${lines.join('\n\n')}\n`);
    return file;
  }

  async commit(message: string) {
    try {
      await git(this.dir, ['add', '-A']);
      await git(this.dir, ['commit', '-q', '--allow-empty-message', '-m', message]);
    } catch {
      // Nothing to commit.
    }
  }
}

const git = (cwd: string, args: string[]) =>
  run('git', ['-c', 'user.name=LifeOS', '-c', 'user.email=lifeos@localhost', ...args], { cwd });
