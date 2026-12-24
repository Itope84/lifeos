/** Where the phone last said it was (location.json in the person's folder), and places to be told about when near. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Place } from '@lifeos/shared';

export interface Fix {
  lat: number;
  lon: number;
  /** Metres. */
  accuracy?: number;
  at: string;
}

export interface Watch {
  id: string;
  /** What to say when I get there ("Buy stamps"). */
  text: string;
  place: Place;
  /** Metres. */
  radius: number;
  createdAt: string;
  firedAt?: string;
  /** Keep it after it fires (every visit), or drop it (once). */
  repeat?: boolean;
}

/** Great-circle distance in metres. */
export function distance(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const R = 6371e3;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export class Location {
  private file: string;
  private watchFile: string;
  constructor(dir: string) {
    this.file = join(dir, 'location.json');
    this.watchFile = join(dir, 'watches.json');
  }

  last(): Fix | null {
    try {
      return existsSync(this.file) ? (JSON.parse(readFileSync(this.file, 'utf8')) as Fix) : null;
    } catch {
      return null;
    }
  }

  /** The last fix if it's newer than `maxAgeMs`. */
  fresh(maxAgeMs: number): Fix | null {
    const f = this.last();
    return f && Date.now() - Date.parse(f.at) < maxAgeMs ? f : null;
  }

  /** Save a fix; returns the watches it sets off (and marks them fired, or drops the one-off ones). */
  report(fix: Fix): Watch[] {
    writeFileSync(this.file, `${JSON.stringify(fix)}\n`);
    const hit: Watch[] = [];
    const keep: Watch[] = [];
    for (const w of this.watches()) {
      const near = distance(fix, w.place) <= w.radius + Math.min(fix.accuracy ?? 0, 200);
      // A repeating watch fires again only after you've left and come back (6 hours apart at least).
      const rested = !w.firedAt || Date.now() - Date.parse(w.firedAt) > 6 * 3600_000;
      if (near && rested) {
        hit.push(w);
        if (w.repeat) keep.push({ ...w, firedAt: fix.at });
      } else keep.push(w);
    }
    if (hit.length) this.saveWatches(keep);
    return hit;
  }

  watches(): Watch[] {
    try {
      return existsSync(this.watchFile)
        ? (JSON.parse(readFileSync(this.watchFile, 'utf8')) as Watch[])
        : [];
    } catch {
      return [];
    }
  }

  addWatch(w: Omit<Watch, 'id' | 'createdAt'>): Watch {
    if (
      !w.text?.trim() ||
      !w.place ||
      !Number.isFinite(w.place.lat) ||
      !Number.isFinite(w.place.lon)
    )
      throw new Error('A watch needs text and a place with lat and lon.');
    const out: Watch = {
      ...w,
      radius: Math.max(50, Math.min(w.radius || 200, 5000)),
      id: Math.random().toString(36).slice(2, 8),
      createdAt: new Date().toISOString(),
    };
    this.saveWatches([...this.watches(), out]);
    return out;
  }

  removeWatch(id: string): boolean {
    const all = this.watches();
    this.saveWatches(all.filter((w) => w.id !== id));
    return all.some((w) => w.id === id);
  }

  private saveWatches(all: Watch[]) {
    writeFileSync(this.watchFile, `${JSON.stringify(all, null, 2)}\n`);
  }
}
