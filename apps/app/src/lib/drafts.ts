import { useEffect, useState } from 'react';
import { useSession } from './session';

/**
 * What you've typed in a writing box but not sent, kept in this browser only (text, not attachments) so leaving a
 * screen doesn't lose it. One draft per box (`home`, `chat:<id>`, …) and per person: the key carries a hash of the
 * sign-in, so another person signing in here sees their own. Mirrors Drafts.kt and Drafts.swift.
 */
function key(box: string, token: string | null) {
  // djb2, as on the iPhone.
  let h = 5381;
  for (const ch of new TextEncoder().encode(token ?? '')) h = (Math.imul(h, 33) ^ ch) >>> 0;
  return `lifeos.draft.${h.toString(16)}.${box}`;
}

function read(box: string | undefined, token: string | null) {
  if (!box) return '';
  try {
    return globalThis.localStorage?.getItem(key(box, token)) ?? '';
  } catch {
    return '';
  }
}

function write(box: string | undefined, token: string | null, text: string) {
  if (!box) return;
  try {
    if (text.trim()) globalThis.localStorage?.setItem(key(box, token), text);
    else globalThis.localStorage?.removeItem(key(box, token));
  } catch {
    // Storage full or unavailable: the draft just isn't kept.
  }
}

/** Words waiting in a box before it's opened. What was typed there and not sent stays instead. */
export function leaveDraft(box: string, text: string) {
  const { token } = useSession.getState();
  if (!read(box, token)) write(box, token, text);
}

/** The words were sent: forget them now, as the box may already be gone from the screen. */
export function dropDraft(box: string | undefined) {
  write(box, useSession.getState().token, '');
}

/** A box's text, kept as a draft under `box` (none: not kept). Swapping `box` swaps in that box's draft. */
export function useDraft(box: string | undefined) {
  const token = useSession((s) => s.token);
  const [state, setState] = useState(() => ({ box, text: read(box, token) }));
  // Another box (a new chat got its id): load its draft before drawing.
  if (state.box !== box) setState({ box, text: read(box, token) });
  const text = state.box === box ? state.text : read(box, token);
  useEffect(() => write(state.box, token, state.text), [state, token]);
  const setText = (next: string | ((t: string) => string)) =>
    setState((s) => ({ ...s, text: typeof next === 'function' ? next(s.text) : next }));
  return [text, setText] as const;
}
