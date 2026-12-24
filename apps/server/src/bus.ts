import type { ServerEvent } from '@lifeos/shared';

type Listener = (e: ServerEvent) => void;

/** Live events per person, sent to the app over SSE. The app refetches on resume, so nothing depends on it. */
export class Bus {
  private listeners = new Map<string, Set<Listener>>();

  on(personId: string, fn: Listener): () => void {
    let set = this.listeners.get(personId);
    if (!set) this.listeners.set(personId, (set = new Set()));
    set.add(fn);
    return () => set.delete(fn);
  }

  private taps: ((personId: string, e: ServerEvent) => void)[] = [];

  emit(personId: string, e: ServerEvent) {
    for (const fn of this.listeners.get(personId) ?? []) fn(e);
    for (const fn of this.taps) fn(personId, e);
  }

  /** Sees every event without counting as a device (notifications). */
  tap(fn: (personId: string, e: ServerEvent) => void) {
    this.taps.push(fn);
  }

  /** Whether any of this person's devices is connected (used to decide on alerts). */
  watching(personId: string) {
    return (this.listeners.get(personId)?.size ?? 0) > 0;
  }
}
