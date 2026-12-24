import type { HomeBoard, Person, Place, Task } from '@lifeos/shared';
import type { Accounts } from '../accounts.ts';
import { calendarEvents } from '../accounts.ts';
import type { Tasks } from '../home.ts';
import { forecast, type Headline, journeys, newsOn, sky, topNews } from '../nudges.ts';
import type { Own } from './run.ts';

export interface OwnDeps {
  tasks(p: Person): Tasks;
  accounts(p: Person): Accounts;
  /** Where to give the weather for: the phone, else home. */
  here(p: Person): Place | undefined;
  places(p: Person): { home?: Place | null; work?: Place | null };
  find(p: Person, q: string): Promise<Place | undefined>;
  board(p: Person): HomeBoard | null;
  courses(p: Person): unknown[];
  schedules(p: Person): unknown[];
  changed(p: Person): void;
}

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const count = (v: unknown, or: number, max: number) => {
  const n = Math.round(Number(v ?? or));
  return Number.isFinite(n) ? Math.min(max, Math.max(1, n)) : or;
};

/** LifeOS's own data for views, as data: the tools agents use answer in sentences. */
export function ownData(d: OwnDeps): Own {
  return {
    tasks: (p) =>
      d
        .tasks(p)
        .open()
        .map(({ id, text, kind, due, remindAt, done, note }) => ({
          id,
          text,
          kind,
          due,
          remindAt,
          done,
          note,
        })),
    calendar: async (p, a) => {
      const ical = d.accounts(p).get().ical;
      if (!ical) throw new Error('Your calendar isn’t connected. Add it in Settings › Briefing.');
      return { events: await calendarEvents(ical, count(a.days, 1, 31)) };
    },
    weather: async (p) => {
      const at = d.here(p);
      if (!at)
        throw new Error('No place to give the weather for. Set your home in Settings › Briefing.');
      const f = await forecast(at);
      const now = f.hourly.time.findIndex((t) => t >= localHour(f.timezone));
      const i = Math.max(0, now);
      const hour = (k: number) => ({
        time: f.hourly.time[k],
        tempC: Math.round(f.hourly.temperature_2m[k] ?? 0),
        feelsC: Math.round(f.hourly.apparent_temperature[k] ?? 0),
        rainPct: f.hourly.precipitation_probability[k] ?? 0,
        sky: sky(f.hourly.weather_code[k] ?? 0),
      });
      return {
        place: at.name,
        now: hour(i),
        hours: Array.from({ length: Math.min(24, f.hourly.time.length - i) }, (_, k) =>
          hour(i + k),
        ),
        days: f.daily.time.map((date, k) => ({
          date,
          minC: Math.round(f.daily.temperature_2m_min[k] ?? 0),
          maxC: Math.round(f.daily.temperature_2m_max[k] ?? 0),
          rainPct: f.daily.precipitation_probability_max[k] ?? 0,
          sky: sky(f.daily.weather_code[k] ?? 0),
          sunrise: f.daily.sunrise[k],
          sunset: f.daily.sunset[k],
        })),
      };
    },
    travel: async (p, a) => {
      const set = d.places(p);
      const place = async (v: unknown, or?: Place | null) => {
        const s = str(v);
        if (!s) return or ?? undefined;
        if (s === 'home') return set.home ?? undefined;
        if (s === 'work') return set.work ?? undefined;
        return d.find(p, s);
      };
      const from = await place(a.from, d.here(p));
      const to = await place(a.to, set.work);
      if (!from || !to) throw new Error('Set your home and work in Settings › Briefing first.');
      const now = new Date();
      const time = /^\d\d:\d\d$/.test(String(a.time ?? ''))
        ? String(a.time)
        : `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      const js = await journeys(from, to, time);
      return {
        from: from.name,
        to: to.name,
        journeys: js.slice(0, 5).map((j) => ({
          minutes: j.duration,
          leaves: j.startDateTime,
          arrives: j.arrivalDateTime,
          disrupted: j.legs.some((l) => l.isDisrupted),
          legs: j.legs.map((l) => ({
            mode: l.mode.name,
            line: l.routeOptions?.[0]?.name ?? null,
            minutes: l.duration,
          })),
        })),
      };
    },
    news: async (_p, a) => {
      const topic = str(a.topic);
      const list: Headline[] = topic ? await newsOn(topic, 10) : await topNews(10);
      return { items: list };
    },
    home: (p) => d.board(p),
    courses: (p) => d.courses(p),
    schedules: (p) => d.schedules(p),
    task_add: (p, a) => {
      const text = str(a.text);
      if (!text) throw new Error('A task needs some words.');
      const t = d.tasks(p).add({
        text: text.slice(0, 500),
        ...(str(a.due) ? { due: str(a.due) as string } : {}),
        ...(str(a.remindAt) ? { remindAt: str(a.remindAt) as string } : {}),
        ...(str(a.note) ? { note: str(a.note) as string } : {}),
      });
      d.changed(p);
      return t;
    },
    task_update: (p, a) => {
      const patch: Partial<Task> = {};
      for (const k of ['text', 'due', 'remindAt', 'note'] as const)
        if (str(a[k])) patch[k] = str(a[k]) as string;
      if (typeof a.done === 'boolean') patch.done = a.done;
      const t = d.tasks(p).update(String(a.id ?? ''), patch);
      if (!t) throw new Error('That task has gone.');
      d.changed(p);
      return t;
    },
  };
}

/** This hour where the forecast is, as Open-Meteo writes it ("2026-12-23T07:00"). */
function localHour(timeZone: string): string {
  const s = new Date().toLocaleString('sv-SE', { timeZone });
  return `${s.slice(0, 10)}T${s.slice(11, 13)}:00`;
}
