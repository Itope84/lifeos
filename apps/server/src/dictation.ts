import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { REPO_ROOT } from './config.ts';
import { newId } from './db.ts';

/** The Mac's speech helper (apps/asr): Parakeet Unified English 0.6B on the Neural Engine. */
export const ASR_BIN =
  process.env.LIFEOS_ASR_BIN ?? join(REPO_ROOT, 'apps/asr/.build/release/lifeos-asr');

/** The helper stays up this long after the last dictation, so the next one starts at once. */
const IDLE_MS = 10 * 60_000;
/** A dictation left open (the phone went away) is dropped after this long. */
const STALE_MS = 5 * 60_000;

interface Reply {
  partial?: string;
  text?: string;
  error?: string;
}

/**
 * Dictation on the phones: the app streams 16 kHz mono 16-bit audio here a second at a time and shows the words
 * so far; when you stop, the final words go back (then the helper model tidies them, see `TIDY_PROMPT`). The
 * helper process starts on the first dictation and stops after ten idle minutes. Its replies come in the order
 * asked, so each request waits its turn.
 */
export class Dictation {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private ready: Promise<void> | null = null;
  private waiting: ((r: Reply) => void)[] = [];
  private sessions = new Map<string, { personId: string; at: number }>();
  private idle: ReturnType<typeof setTimeout> | null = null;

  constructor(private bin = ASR_BIN) {}

  async start(personId: string): Promise<string> {
    this.sweep();
    const id = newId();
    await this.ask({ op: 'start', id });
    this.sessions.set(id, { personId, at: Date.now() });
    return id;
  }

  /** Add audio; the words so far. */
  async audio(personId: string, id: string, pcm: Buffer): Promise<string> {
    this.own(personId, id);
    const r = await this.ask({ op: 'audio', id, pcm: pcm.toString('base64') });
    return r.partial ?? '';
  }

  /** The final words, and the dictation ends. */
  async finish(personId: string, id: string): Promise<string> {
    this.own(personId, id);
    this.sessions.delete(id);
    return (await this.ask({ op: 'finish', id })).text ?? '';
  }

  async cancel(personId: string, id: string) {
    const s = this.sessions.get(id);
    if (!s || s.personId !== personId) return;
    this.sessions.delete(id);
    await this.ask({ op: 'cancel', id }).catch(() => {});
  }

  stop() {
    this.proc?.kill();
    this.proc = null;
    this.ready = null;
  }

  private own(personId: string, id: string) {
    const s = this.sessions.get(id);
    if (!s || s.personId !== personId) throw new DictationError('That dictation has ended.', 404);
    s.at = Date.now();
  }

  /** Drop dictations nobody finished. */
  private sweep() {
    const cut = Date.now() - STALE_MS;
    for (const [id, s] of this.sessions)
      if (s.at < cut) {
        this.sessions.delete(id);
        void this.ask({ op: 'cancel', id }).catch(() => {});
      }
  }

  private async ask(msg: Record<string, string>): Promise<Reply> {
    await this.launch();
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => {
      if (!this.sessions.size) this.stop();
    }, IDLE_MS);
    const proc = this.proc;
    if (!proc) throw new DictationError('Dictation stopped on the Mac.', 502);
    const reply = new Promise<Reply>((resolve) => this.waiting.push(resolve));
    proc.stdin.write(`${JSON.stringify(msg)}\n`);
    const r = await reply;
    if (r.error) throw new DictationError(r.error, 502);
    return r;
  }

  private launch(): Promise<void> {
    if (this.ready) return this.ready;
    if (!existsSync(this.bin))
      return Promise.reject(
        new DictationError(
          'Dictation isn’t set up on the Mac (build apps/asr: swift build -c release).',
          503,
        ),
      );
    this.ready = new Promise<void>((resolve, reject) => {
      const proc = spawn(this.bin, [], { stdio: ['pipe', 'pipe', 'pipe'] });
      this.proc = proc;
      proc.stderr.resume();
      createInterface({ input: proc.stdout }).on('line', (line) => {
        let m: Reply & { op?: string };
        try {
          m = JSON.parse(line);
        } catch {
          return;
        }
        if (m.op === 'ready') resolve();
        else if (m.op === 'failed')
          reject(new DictationError(m.error ?? 'Dictation failed to start.', 502));
        else this.waiting.shift()?.(m);
      });
      proc.on('exit', () => {
        if (this.proc !== proc) return;
        this.proc = null;
        this.ready = null;
        this.sessions.clear();
        for (const w of this.waiting.splice(0)) w({ error: 'Dictation stopped on the Mac.' });
        reject(new DictationError('Dictation stopped on the Mac.', 502));
      });
    });
    this.ready.catch(() => {
      this.ready = null;
    });
    return this.ready;
  }
}

export class DictationError extends Error {
  constructor(
    message: string,
    readonly status: 404 | 502 | 503,
  ) {
    super(message);
  }
}

/** What the helper model does with dictated words (on by default; Settings › Dictation). */
export const TIDY_PROMPT = `You tidy dictated messages: the person spoke to their assistant app and speech recognition wrote it down. Return what they meant to write. Fix misheard words using the context (names, places and terms below), drop fillers (um, uh, you know) and false starts, apply spoken corrections ("Tuesday, no, Wednesday" → Wednesday), and fix punctuation and capitals. Keep their own words, tone and meaning: don't add, explain, summarise, answer or reorder. When unsure, leave it as said. Reply with the tidied text only.`;

/** The tidy request: names and titles the person is likely to say, then the words. */
export function tidyInput(
  text: string,
  context: { people: string[]; notebooks: string[]; chat?: string },
) {
  const lines = [
    `People: ${context.people.join(', ')}`,
    context.notebooks.length ? `Notebooks: ${context.notebooks.slice(0, 60).join(', ')}` : '',
    context.chat ? `This chat: ${context.chat}` : '',
  ].filter(Boolean);
  return `Context:\n${lines.join('\n')}\n\nDictated:\n${text}`;
}
