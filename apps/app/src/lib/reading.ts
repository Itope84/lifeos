import type { ReadingVoice } from '@lifeos/shared';
import { create } from 'zustand';
import { ApiError, call } from './api';
import { useSession } from './session';

/** Something to read aloud: a reply, a page, a note. */
export interface Source {
  /** Which button shows it's the one playing. */
  key: string;
  title: string;
  /** Where it is in the app, for a tap on the player. */
  path?: string;
  /** The markdown as written; the server turns it into words to say. */
  text: string;
  /** From a private notebook. */
  private?: boolean;
  /** Another voice than the one in Settings, to try it. */
  voice?: ReadingVoice;
  /** Where to start, when it isn't the top: the words as shown from there on, and those just before. */
  from?: { text: string; before: string };
}

interface Reading {
  source: Source | null;
  state: 'loading' | 'playing' | 'paused' | 'failed';
  /** How long each paragraph is, in characters, and the one being said. */
  parts: number[];
  part: number;
  /** Where Next goes from each: past a whole table. */
  next: number[];
  /** How far through it all, 0 to 1. */
  at: number;
  speed: number;
  error: string;
}

export const SPEEDS = [1, 1.25, 1.5, 1.75] as const;
const SPEED_KEY = 'lifeos.readingSpeed';
const savedSpeed = () => {
  const v = typeof localStorage === 'undefined' ? 1 : Number(localStorage.getItem(SPEED_KEY));
  return SPEEDS.find((x) => x === v) ?? 1;
};

export const useReading = create<Reading>(() => ({
  source: null,
  state: 'paused',
  parts: [],
  part: 0,
  next: [],
  at: 0,
  speed: savedSpeed(),
  error: '',
}));

/** A moment of silence: played inside the tap, so the browser lets the same element play what arrives after it. */
const SILENCE =
  'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAwF0AAIC7AAACABAAZGF0YQAAAAA=';

let audio: HTMLAudioElement | null = null;
/** Goes up with each new source or jump; what was on its way for an older one is dropped. */
let run = 0;
let id = '';
let sounds = new Map<number, Promise<string>>();
/** A reading the server no longer has is started again once, not for ever. */
let retried = false;

const set = useReading.setState;
const get = useReading.getState;

function player(): HTMLAudioElement {
  if (audio) return audio;
  const a = new Audio();
  a.ontimeupdate = () => {
    const { parts, part, state } = get();
    if (state !== 'playing' || !a.duration) return;
    const all = parts.reduce((x, y) => x + y, 0);
    const before = parts.slice(0, part).reduce((x, y) => x + y, 0);
    set({ at: (before + (parts[part] ?? 0) * (a.currentTime / a.duration)) / all });
  };
  a.onended = () => {
    if (a.src.startsWith('data:')) return;
    const { part, parts } = get();
    if (part + 1 < parts.length) void say(part + 1);
    else close();
  };
  // Paused from outside: headphones out, a call, another tab.
  a.onpause = () => {
    if (!a.ended && !a.src.startsWith('data:') && get().state === 'playing')
      set({ state: 'paused' });
  };
  a.onplay = () => {
    if (!a.src.startsWith('data:') && get().state === 'paused') set({ state: 'playing' });
  };
  audio = a;
  return a;
}

/** Starts reading, from the top. Call it from the tap itself. */
export function read(source: Source) {
  if (typeof Audio === 'undefined') return;
  drop();
  // One thing talks at a time: a lesson's own audio stops.
  window.dispatchEvent(new Event('lifeos:reading'));
  const a = player();
  a.src = SILENCE;
  void a.play().catch(() => {});
  set({ source, state: 'loading', parts: [], part: 0, at: 0, error: '' });
  media(source);
  void begin();
}

/** `part`: the paragraph it had got to; none at first, for wherever it starts. */
async function begin(part?: number) {
  const mine = ++run;
  const { source } = get();
  if (!source) return;
  set({ state: 'loading', error: '' });
  try {
    const { text, voice, from } = source;
    const r = await call<{ id: string; parts: number[]; start: number; next?: number[] }>(
      'POST',
      '/speech',
      {
        text,
        ...(voice ? { voice } : {}),
        ...(source.private ? { private: true } : {}),
        ...(from ? { from } : {}),
      },
    );
    if (mine !== run) return void end(r.id);
    id = r.id;
    set({ parts: r.parts, next: r.next ?? [] });
    await say(Math.min(part ?? r.start, r.parts.length - 1));
  } catch (e) {
    if (mine === run) set({ state: 'failed', error: (e as Error).message });
  }
}

function sound(n: number): Promise<string> {
  const had = sounds.get(n);
  if (had) return had;
  const { token, server } = useSession.getState();
  const got = fetch(`${server}/api/speech/${id}/${n}`, {
    headers: { authorization: `Bearer ${token}` },
  }).then(async (res) => {
    if (res.ok) return URL.createObjectURL(await res.blob());
    const said = (await res.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(res.status, said.error ?? `LifeOS said ${res.status}`);
  });
  sounds.set(n, got);
  got.catch(() => sounds.get(n) === got && sounds.delete(n));
  return got;
}

/** Says paragraph `n`, having the next one fetched meanwhile. */
async function say(n: number) {
  const mine = ++run;
  const a = player();
  const { parts } = get();
  const all = parts.reduce((x, y) => x + y, 0) || 1;
  set({
    part: n,
    at: parts.slice(0, n).reduce((x, y) => x + y, 0) / all,
    error: '',
    // Shown as waiting only if it does wait.
    ...(sounds.has(n) ? {} : { state: 'loading' as const }),
  });
  try {
    const url = await sound(n);
    if (mine !== run) return;
    a.src = url;
    a.playbackRate = get().speed;
    await a.play();
    if (mine !== run) return;
    set({ state: 'playing' });
    for (const [k, s] of sounds)
      if (k < n - 1) {
        sounds.delete(k);
        void s.then(URL.revokeObjectURL, () => {});
      }
    if (n + 1 < parts.length) void sound(n + 1).catch(() => {});
  } catch (e) {
    if (mine !== run) return;
    // Paused for hours, or LifeOS restarted: start again where it was.
    if (e instanceof ApiError && e.status === 404 && !retried) {
      retried = true;
      forget();
      return begin(n);
    }
    set({ state: 'failed', error: (e as Error).message });
  }
  retried = false;
}

export function toggle() {
  const { state, part, parts } = get();
  if (state === 'playing') {
    set({ state: 'paused' });
    audio?.pause();
  } else if (state === 'paused') {
    set({ state: 'playing' });
    void audio?.play().catch(() => set({ state: 'paused' }));
  } else if (state === 'failed') void (parts.length ? say(part) : begin());
}

/** On a paragraph, or past a table; back to the start of this one, or the one before if it has only just begun. */
export function skip(by: 1 | -1) {
  const { part, parts, next } = get();
  if (!parts.length) return;
  const n = by === 1 ? (next[part] ?? part + 1) : (audio?.currentTime ?? 0) > 3 ? part : part - 1;
  if (n >= parts.length) return close();
  audio?.pause();
  void say(Math.max(0, n));
}

export function nextSpeed() {
  const i = SPEEDS.findIndex((x) => x === get().speed);
  const speed = SPEEDS[(i + 1) % SPEEDS.length] ?? 1;
  if (audio) audio.playbackRate = speed;
  localStorage.setItem(SPEED_KEY, String(speed));
  set({ speed });
}

export function close() {
  drop();
  set({ source: null, state: 'paused', parts: [], part: 0, at: 0, error: '' });
  if (typeof navigator !== 'undefined' && navigator.mediaSession)
    navigator.mediaSession.metadata = null;
}

/** The button beside something: starts it, or pauses and carries on when it's the one playing. */
export function press(source: Source) {
  if (get().source?.key === source.key) toggle();
  else read(source);
}

function end(reading: string) {
  return call('DELETE', `/speech/${reading}`).catch(() => {});
}

function forget() {
  for (const s of sounds.values()) void s.then(URL.revokeObjectURL, () => {});
  sounds = new Map();
}

function drop() {
  run++;
  audio?.pause();
  forget();
  if (id) void end(id);
  id = '';
}

/** The keyboard's media keys, and a phone's lock screen. */
function media(source: Source) {
  const m = typeof navigator === 'undefined' ? undefined : navigator.mediaSession;
  if (!m) return;
  m.metadata = new MediaMetadata({
    title: source.private ? 'Private note' : source.title,
    artist: 'LifeOS',
  });
  m.setActionHandler('play', toggle);
  m.setActionHandler('pause', toggle);
  m.setActionHandler('nexttrack', () => skip(1));
  m.setActionHandler('previoustrack', () => skip(-1));
}
