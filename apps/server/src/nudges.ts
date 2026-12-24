/** Weather (Open-Meteo, no key) and news (BBC + Google News RSS, no key) for the morning Home and for chats. */
import type { Briefing, Place } from '@lifeos/shared';

const cache = new Map<string, { at: number; v: unknown }>();
async function cached<T>(key: string, ms: number, get: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ms) return hit.v as T;
  const v = await get();
  cache.set(key, { at: Date.now(), v });
  return v;
}

async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`${new URL(url).host} said ${r.status}`);
  return (await r.json()) as T;
}

/** Places matching a name or address: OpenStreetMap's Nominatim (shops, streets, postcodes), then Open-Meteo's
 *  geocoder (towns) if that finds nothing. `near` biases the search towards where I am. */
export async function findPlaces(q: string, near?: { lat: number; lon: number }): Promise<Place[]> {
  if (!q.trim()) return [];
  try {
    const box = near
      ? `&viewbox=${near.lon - 0.3},${near.lat + 0.2},${near.lon + 0.3},${near.lat - 0.2}`
      : '';
    const r = await fetch(
      `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&countrycodes=gb${box}&q=${encodeURIComponent(q.trim())}`,
      { headers: { 'user-agent': 'LifeOS/1.0 (personal app)' }, signal: AbortSignal.timeout(8000) },
    );
    const hits = r.ok
      ? ((await r.json()) as { display_name: string; lat: string; lon: string }[])
      : [];
    if (hits.length)
      return hits.map((h) => ({
        name: h.display_name.split(', ').slice(0, 4).join(', '),
        lat: Math.round(Number(h.lat) * 1e5) / 1e5,
        lon: Math.round(Number(h.lon) * 1e5) / 1e5,
      }));
  } catch {}
  const r = await getJson<{
    results?: {
      name: string;
      latitude: number;
      longitude: number;
      admin1?: string;
      country?: string;
    }[];
  }>(
    `https://geocoding-api.open-meteo.com/v1/search?count=6&language=en&name=${encodeURIComponent(q.trim())}`,
  );
  return (r.results ?? []).map((p) => ({
    name: [p.name, p.admin1, p.country].filter(Boolean).join(', '),
    lat: Math.round(p.latitude * 1e4) / 1e4,
    lon: Math.round(p.longitude * 1e4) / 1e4,
  }));
}

// WMO weather codes → words.
const CODES: [number, string][] = [
  [0, 'clear'],
  [1, 'mostly clear'],
  [2, 'partly cloudy'],
  [3, 'overcast'],
  [48, 'fog'],
  [55, 'drizzle'],
  [57, 'freezing drizzle'],
  [65, 'rain'],
  [67, 'freezing rain'],
  [75, 'snow'],
  [77, 'snow grains'],
  [82, 'rain showers'],
  [86, 'snow showers'],
  [99, 'thunderstorms'],
];
export const sky = (code: number) => CODES.find(([c]) => code <= c)?.[1] ?? 'unsettled';

interface Forecast {
  timezone: string;
  hourly: {
    time: string[];
    temperature_2m: number[];
    apparent_temperature: number[];
    precipitation_probability: number[];
    precipitation: number[];
    weather_code: number[];
    wind_speed_10m: number[];
    wind_gusts_10m: number[];
  };
  daily: {
    time: string[];
    weather_code: number[];
    temperature_2m_max: number[];
    temperature_2m_min: number[];
    precipitation_sum: number[];
    precipitation_probability_max: number[];
    sunrise: string[];
    sunset: string[];
    wind_gusts_10m_max: number[];
  };
}

export async function forecast(p: Place): Promise<Forecast> {
  return cached(`wx:${p.lat},${p.lon}`, 30 * 60_000, () =>
    getJson<Forecast>(
      `https://api.open-meteo.com/v1/forecast?latitude=${p.lat}&longitude=${p.lon}&timezone=auto&forecast_days=3` +
        '&hourly=temperature_2m,apparent_temperature,precipitation_probability,precipitation,weather_code,wind_speed_10m,wind_gusts_10m' +
        '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,sunrise,sunset,wind_gusts_10m_max',
    ),
  );
}

const r0 = (n: number | undefined) => Math.round(n ?? 0);
const hhmm = (iso: string | undefined) => (iso ?? '').slice(11, 16);

/** "4–9°C, overcast, rain likely 15:00–18:00 (up to 80%), gusts 45 km/h". */
function dayLine(f: Forecast, day: number): string {
  const d = f.daily;
  const date = d.time[day] ?? '';
  const hours = f.hourly.time.flatMap((t, i) => (t.startsWith(date) ? [i] : []));
  // The wet hours (≥50%) between 06:00 and 23:00, as ranges.
  const wet: string[] = [];
  let start: string | null = null;
  let peak = 0;
  for (const i of hours) {
    const h = Number(f.hourly.time[i]?.slice(11, 13));
    const p = f.hourly.precipitation_probability[i] ?? 0;
    const isWet = h >= 6 && p >= 50;
    if (isWet) {
      peak = Math.max(peak, p);
      start ??= hhmm(f.hourly.time[i]);
    }
    if (!isWet && start) {
      wet.push(`${start}–${hhmm(f.hourly.time[i])}`);
      start = null;
    }
  }
  if (start) wet.push(`${start}–24:00`);
  const parts = [
    `${r0(d.temperature_2m_min[day])}–${r0(d.temperature_2m_max[day])}°C`,
    sky(d.weather_code[day] ?? 0),
    wet.length ? `wet ${wet.join(', ')} (up to ${peak}%)` : 'dry',
  ];
  if ((d.wind_gusts_10m_max[day] ?? 0) >= 50)
    parts.push(`gusts ${r0(d.wind_gusts_10m_max[day])} km/h`);
  return parts.join(', ');
}

/** The hour nearest a "HH:MM" on a given day. */
function atTime(f: Forecast, date: string, time: string): string {
  const i = f.hourly.time.indexOf(`${date}T${time.slice(0, 2)}:00`);
  if (i < 0) return '';
  const h = f.hourly;
  return `${r0(h.temperature_2m[i])}°C (feels ${r0(h.apparent_temperature[i])}), ${sky(h.weather_code[i] ?? 0)}, ${h.precipitation_probability[i] ?? 0}% rain, wind ${r0(h.wind_speed_10m[i])} km/h`;
}

/** Plain lines about today's (and tomorrow's) weather where I am, and at commute times if today is a work day. */
export async function weatherBrief(b: Briefing, at = new Date(), here?: Place): Promise<string> {
  const place = here ?? b.home;
  if (!place) return '';
  const f = await forecast(place);
  const lines = [
    `Weather in ${place.name}, today: ${dayLine(f, 0)}. Sunrise ${hhmm(f.daily.sunrise[0])}, sunset ${hhmm(f.daily.sunset[0])}.`,
    `Tomorrow: ${dayLine(f, 1)}.`,
  ];
  const c = b.commute;
  const today = f.daily.time[0] ?? '';
  if (c?.days.includes(at.getDay())) {
    lines.push(`Leaving for work at ${c.leave}: ${atTime(f, today, c.leave)}.`);
    const w = b.work ? await forecast(b.work) : f;
    lines.push(
      `Coming back at ${c.back}${b.work ? ` from ${b.work.name}` : ''}: ${atTime(w, today, c.back)}.`,
    );
  }
  return lines.join('\n');
}

export interface Headline {
  title: string;
  source: string;
  at: string;
  link: string;
}

const decode = (s: string) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .trim();

/** Items from an RSS feed (title, link, date, source). */
export function parseRss(xml: string, fallbackSource = ''): Headline[] {
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, it = '']) => {
    const tag = (t: string) =>
      decode(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`).exec(it)?.[1] ?? '');
    let title = tag('title');
    const source = tag('source') || fallbackSource;
    // Google News puts " - Source" on the end of each title.
    if (source && title.endsWith(` - ${source}`)) title = title.slice(0, -(source.length + 3));
    const date = Date.parse(tag('pubDate'));
    return {
      title,
      source,
      at: Number.isFinite(date) ? new Date(date).toISOString() : '',
      link: tag('link'),
    };
  });
}

async function feed(url: string, source = ''): Promise<Headline[]> {
  return cached(`rss:${url}`, 30 * 60_000, async () => {
    const r = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!r.ok) throw new Error(`${new URL(url).host} said ${r.status}`);
    return parseRss(await r.text(), source);
  });
}

/** Headlines on a topic from the last two days (Google News search). */
export async function newsOn(topic: string, max = 4): Promise<Headline[]> {
  const items = await feed(
    `https://news.google.com/rss/search?hl=en-GB&gl=GB&ceid=GB:en&q=${encodeURIComponent(`${topic} when:2d`)}`,
  );
  return items.slice(0, max);
}

/** Top UK and world stories (BBC). */
export async function topNews(max = 8): Promise<Headline[]> {
  return (await feed('https://feeds.bbci.co.uk/news/rss.xml', 'BBC News')).slice(0, max);
}

/** The news part of the morning brief: top stories, then each watched topic. Failures drop their line. */
export async function newsBrief(b: Briefing): Promise<string> {
  const line = (h: Headline) => `- ${h.title} (${h.source}${h.at ? `, ${h.at.slice(0, 10)}` : ''})`;
  const out: string[] = [];
  try {
    const top = await topNews();
    if (top.length) out.push('Top stories:', ...top.map(line));
  } catch {}
  for (const t of b.news.slice(0, 12)) {
    try {
      const items = await newsOn(t);
      if (items.length) out.push(`On "${t}":`, ...items.map(line));
    } catch {}
  }
  return out.join('\n');
}

interface TflLeg {
  duration: number;
  mode: { id: string; name: string };
  instruction?: { summary?: string };
  routeOptions?: { name?: string; lineIdentifier?: { id: string; name: string } }[];
  isDisrupted?: boolean;
  disruptions?: { description?: string }[];
}
interface TflJourney {
  duration: number;
  startDateTime: string;
  arrivalDateTime: string;
  legs: TflLeg[];
}

/** One way, as words: "36 min, leaves 08:00: Northern line, walk 9 min". Disrupted legs say so. */
function journeyLine(j: TflJourney): string {
  const legs = j.legs
    .filter((l) => l.mode.id !== 'walking' || l.duration >= 8)
    .map((l) =>
      l.mode.id === 'walking'
        ? `walk ${l.duration} min`
        : `${l.routeOptions?.[0]?.lineIdentifier?.name ?? l.routeOptions?.[0]?.name ?? l.mode.name}${l.mode.id === 'bus' ? ' bus' : l.mode.id === 'tube' ? ' line' : ''}${l.isDisrupted ? ' (disrupted)' : ''}`,
    );
  return `${j.duration} min, leaves ${hhmm(j.startDateTime)}, arrives ${hhmm(j.arrivalDateTime)}: ${legs.join(', ')}`;
}

/** Journeys between two places leaving at a time today (TfL; London only, empty elsewhere). */
export async function journeys(
  from: Place,
  to: Place,
  time: string,
  at = new Date(),
): Promise<TflJourney[]> {
  const date = `${at.getFullYear()}${String(at.getMonth() + 1).padStart(2, '0')}${String(at.getDate()).padStart(2, '0')}`;
  const url = `https://api.tfl.gov.uk/Journey/JourneyResults/${from.lat},${from.lon}/to/${to.lat},${to.lon}?timeIs=Departing&date=${date}&time=${time.replace(':', '')}`;
  return cached(`tfl:${url}`, 10 * 60_000, async () => {
    const r = await fetch(url, { signal: AbortSignal.timeout(12_000) });
    if (!r.ok) return [];
    return ((await r.json()) as { journeys?: TflJourney[] }).journeys ?? [];
  });
}

/** Disruption on the given lines right now, as "Northern: Minor Delays (reason)". */
async function lineTrouble(ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  const r = await fetch(`https://api.tfl.gov.uk/Line/${ids.join(',')}/Status`, {
    signal: AbortSignal.timeout(10_000),
  });
  if (!r.ok) return [];
  const lines = (await r.json()) as {
    name: string;
    lineStatuses: { statusSeverity: number; statusSeverityDescription: string; reason?: string }[];
  }[];
  return lines.flatMap((l) =>
    l.lineStatuses
      .filter((s) => s.statusSeverity < 10)
      .map(
        (s) =>
          `${l.name}: ${s.statusSeverityDescription}${s.reason ? ` (${s.reason.replace(/\s+/g, ' ').slice(0, 200)})` : ''}`,
      ),
  );
}

/** On a work day: the way in and the way back, with any disruption on the lines they use. London (TfL) only. */
export async function travelBrief(b: Briefing, at = new Date()): Promise<string> {
  const c = b.commute;
  if (!c?.days.includes(at.getDay()) || !b.home || !b.work) return '';
  const [there, back] = await Promise.all([
    journeys(b.home, b.work, c.leave, at),
    journeys(b.work, b.home, c.back, at),
  ]);
  if (!there.length && !back.length) return '';
  const ids = [...there.slice(0, 2), ...back.slice(0, 2)]
    .flatMap((j) => j.legs)
    .map((l) => l.routeOptions?.[0]?.lineIdentifier?.id)
    .filter((x): x is string => !!x && !/^\d+$/.test(x));
  const trouble = await lineTrouble([...new Set(ids)]).catch(() => []);
  const notes = [
    ...new Set(
      [...there.slice(0, 2), ...back.slice(0, 2)]
        .flatMap((j) => j.legs)
        .flatMap((l) => l.disruptions ?? [])
        .map((d) => (d.description ?? '').replace(/\s+/g, ' ').trim().slice(0, 220))
        .filter(Boolean),
    ),
  ].slice(0, 3);
  const out = [];
  if (there.length)
    out.push(`To work (leaving ${c.leave}): ${there.slice(0, 2).map(journeyLine).join(' | or ')}.`);
  if (back.length)
    out.push(`Home (leaving ${c.back}): ${back.slice(0, 2).map(journeyLine).join(' | or ')}.`);
  out.push(
    trouble.length
      ? `Disruption now: ${trouble.join('; ')}.`
      : 'No disruption on those lines right now.',
  );
  if (notes.length) out.push(`Notices on the route: ${notes.join(' / ')}`);
  return out.join('\n');
}
