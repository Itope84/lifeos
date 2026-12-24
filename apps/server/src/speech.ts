import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { ReadingVoice } from '@lifeos/shared';
import { REPO_ROOT } from './config.ts';
import { newId } from './db.ts';
import { type From, onward, type Piece, reading } from './readable.ts';

/** The Mac's reading voice (apps/asr, lifeos-tts): Kokoro 82M. */
export const TTS_BIN =
  process.env.LIFEOS_TTS_BIN ?? join(REPO_ROOT, 'apps/asr/.build/release/lifeos-tts');

export const VOICES: Record<ReadingVoice, string> = {
  emma: 'bf_emma',
  george: 'bm_george',
  fable: 'bm_fable',
};

/** It holds about 1.5 GB of an 8 GB Mac, and is back in about 2 seconds: gone soon after the last words. */
const IDLE_MS = 2 * 60_000;
/** A paused reading is kept this long (its words only; the sound is made again if it's gone). */
const KEEP_MS = 3 * 60 * 60_000;
/**
 * How long a part is waited for: the phones give up at 30 seconds and would say LifeOS can't be reached. It goes on
 * being made, so trying again finds it. (After an update, or with the Mac short of memory, macOS builds the model again.)
 */
const WAIT_MS = 25_000;
/** A helper this long over one paragraph is stuck, and holds up everyone's. */
const STUCK_MS = 4 * 60_000;
/** Readings a person can have waiting; the oldest goes first. */
const MOST_EACH = 5;
const MOST_TEXT = 300_000;

interface Reading {
  personId: string;
  voice: string;
  pieces: Piece[];
  /** Made or being made. Only those near where they're listening are kept. */
  sound: Map<number, Promise<Buffer>>;
  at: number;
}

export interface Started {
  id: string;
  /** How long each part is, in characters: enough to show how far along it is before the sound exists. */
  parts: number[];
  /** The part to begin with: 0, or where `from` is. */
  start: number;
  /** For each part, the one that Next goes to: a table is passed over whole. */
  next: number[];
}

/**
 * Reading aloud: a reply, page or note becomes paragraphs (readable.ts), each its own WAV. Asking for one also starts
 * the next, so it's ready before the first is over and nothing is made that nobody hears. The text and the sound are
 * only ever in memory (a private note can be read), and the helper process stops two minutes after the last.
 */
export class Speech {
  private readings = new Map<string, Reading>();
  private proc: ChildProcessWithoutNullStreams | null = null;
  private ready: Promise<void> | null = null;
  /** One piece at a time, in turn: two people listening get theirs alternately. */
  private turn: Promise<unknown> = Promise.resolve();
  private waiting: ((r: { pcm?: string; error?: string }) => void) | null = null;
  private idle: ReturnType<typeof setTimeout> | null = null;

  constructor(
    /** The household's names and how they're said (JSON: word → Misaki phonemes). */
    private names: string,
    private bin = TTS_BIN,
    private idleMs = IDLE_MS,
    private waitMs = WAIT_MS,
  ) {}

  start(personId: string, text: string, voice: ReadingVoice, from?: From): Started {
    if (text.length > MOST_TEXT) throw new SpeechError('That’s too long to read aloud.', 400);
    const found = reading(text, from);
    if (!found)
      throw new SpeechError('That part isn’t read aloud. Highlight some words near it.', 400);
    const { pieces: list, start } = found;
    if (!list.length) throw new SpeechError('There’s nothing here to read aloud.', 400);
    if (!existsSync(this.bin))
      throw new SpeechError(
        'Reading aloud isn’t set up on the Mac (build apps/asr: swift build -c release).',
        503,
      );
    this.sweep(personId);
    const id = newId();
    const r: Reading = {
      personId,
      voice: VOICES[voice] ?? VOICES.emma,
      pieces: list,
      sound: new Map(),
      at: Date.now(),
    };
    this.readings.set(id, r);
    this.make(id, r, start);
    return { id, parts: list.map((p) => p.text.length), start, next: onward(list) };
  }

  /** Part `n` as a WAV, waiting while it's made. */
  async part(personId: string, id: string, n: number): Promise<Buffer> {
    const r = this.readings.get(id);
    if (!r || r.personId !== personId || !r.pieces[n])
      throw new SpeechError('That reading has ended.', 404);
    r.at = Date.now();
    for (const k of r.sound.keys()) if (k < n - 1 || k > n + 2) r.sound.delete(k);
    const sound = this.make(id, r, n);
    this.make(id, r, n + 1);
    let late: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        sound,
        new Promise<never>((_, reject) => {
          late = setTimeout(() => reject(new SpeechError(SLOW, 503)), this.waitMs);
        }),
      ]);
    } finally {
      clearTimeout(late);
    }
  }

  end(personId: string, id: string) {
    if (this.readings.get(id)?.personId === personId) this.readings.delete(id);
  }

  /**
   * Someone is about to dictate: with both models loaded the Mac swaps, so this one goes once it's said what it's on.
   * Anyone listening has the next paragraph already, and the one after starts it again.
   */
  rest() {
    const now = this.turn;
    void now.then(() => this.turn === now && this.stop());
  }

  stop() {
    if (this.idle) clearTimeout(this.idle);
    this.proc?.kill();
    this.proc = null;
    this.ready = null;
  }

  private sweep(personId: string) {
    const cut = Date.now() - KEEP_MS;
    for (const [id, r] of this.readings) if (r.at < cut) this.readings.delete(id);
    const mine = [...this.readings].filter(([, r]) => r.personId === personId);
    for (const [id] of mine.slice(0, Math.max(0, mine.length - MOST_EACH + 1)))
      this.readings.delete(id);
  }

  private make(id: string, r: Reading, n: number): Promise<Buffer> {
    const had = r.sound.get(n);
    if (had) return had;
    const piece = r.pieces[n];
    if (!piece) return Promise.resolve(Buffer.alloc(0));
    const sound = this.turn.then(async () => {
      // Closed, or moved well past it, while it waited its turn.
      if (this.readings.get(id) !== r || r.sound.get(n) !== sound)
        throw new SpeechError('That reading has ended.', 404);
      return wav(await this.ask(piece, r.voice));
    });
    this.turn = sound.catch(() => {
      // Not kept: asking again tries again.
      if (r.sound.get(n) === sound) r.sound.delete(n);
    });
    r.sound.set(n, sound);
    return sound;
  }

  private async ask(piece: Piece, voice: string): Promise<Buffer> {
    if (this.idle) clearTimeout(this.idle);
    const stuck = setTimeout(() => this.proc?.kill('SIGKILL'), STUCK_MS);
    try {
      await this.launch();
      const proc = this.proc;
      if (!proc) throw new SpeechError(STOPPED, 502);
      const r = await new Promise<{ pcm?: string; error?: string }>((resolve) => {
        this.waiting = resolve;
        proc.stdin.write(
          `${JSON.stringify({ id: newId(), text: piece.text, voice, gap: String(piece.gap) })}\n`,
        );
      });
      if (r.error || !r.pcm) throw new SpeechError(r.error ?? 'No sound came back.', 502);
      return Buffer.from(r.pcm, 'base64');
    } finally {
      clearTimeout(stuck);
      if (this.idle) clearTimeout(this.idle);
      this.idle = setTimeout(() => this.stop(), this.idleMs);
      this.idle.unref();
    }
  }

  private launch(): Promise<void> {
    if (this.ready) return this.ready;
    const ready = new Promise<void>((resolve, reject) => {
      const proc = spawn(this.bin, [], {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, LIFEOS_TTS_NAMES: this.names },
      });
      this.proc = proc;
      proc.stderr.resume();
      proc.stdin.on('error', () => {});
      createInterface({ input: proc.stdout }).on('line', (line) => {
        let m: { op?: string; pcm?: string; error?: string };
        try {
          m = JSON.parse(line);
        } catch {
          return;
        }
        if (m.op === 'ready') resolve();
        else if (m.op === 'failed')
          reject(new SpeechError(m.error ?? 'The reading voice failed to start.', 502));
        else {
          this.waiting?.(m);
          this.waiting = null;
        }
      });
      const gone = () => {
        reject(new SpeechError(STOPPED, 502));
        if (this.proc !== proc && this.proc) return;
        this.proc = null;
        this.ready = null;
        this.waiting?.({ error: STOPPED });
        this.waiting = null;
      };
      proc.on('error', gone);
      proc.on('exit', gone);
    });
    this.ready = ready;
    ready.catch(() => {
      if (this.ready === ready) this.ready = null;
    });
    return ready;
  }
}

const SLOW = 'The Mac is busy, so the voice is slow to start. Try again in a moment.';
const STOPPED = 'The reading voice stopped on the Mac. Try again.';

export class SpeechError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 502 | 503,
  ) {
    super(message);
  }
}

/** 16-bit mono PCM at Kokoro's 24 kHz in a WAV container. */
export function wav(pcm: Buffer): Buffer {
  const rate = 24_000;
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}
