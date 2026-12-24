import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { blockDoc, viewDoc } from './doc.ts';
import type { ReadResult } from './run.ts';
import type { Files } from './store.ts';

const CHROME =
  process.env.LIFEOS_PDF_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

/** Something to do before the last picture: tap words (or a label), drag a slider to a share of its width, type. */
export type Step = { tap?: string; drag?: string; to?: number; type?: string; wait?: number };
export interface Checked {
  shots: string[];
  errors: string[];
  warnings: string[];
  /** The actions, saves and links it asked for while the steps ran. */
  asked: string[];
  text: string;
  /** The saved entries it read while drawing. */
  used: string[];
}
interface Opts {
  state?: unknown;
  prefs?: unknown;
  steps?: Step[];
  width?: number;
  /** A live block: drawn as part of a chat, with the data its fence gives it. */
  inline?: { given: unknown };
  /** The chat buttons its recipe has. */
  chats?: string[];
}
/** The chat's own ground, which shows through a block. */
const GROUND = { light: '#faf9f7', dark: '#161614' };

/**
 * Draws a view the way the phone will (393 × 852, light and dark) in a throwaway Chrome with no network, runs any
 * steps, and reports what broke or wouldn't work for a thumb. The agent looks at the pictures before handing over.
 */
/** One Chrome at a time (the Mac has little memory); a second try when it dies on the way up. */
let line: Promise<unknown> = Promise.resolve();
export function drawView(...a: Parameters<typeof drawOnce>): Promise<Checked> {
  const next = line.then(() => drawOnce(...a)).catch(() => drawOnce(...a));
  line = next.catch(() => {});
  return next;
}

async function drawOnce(
  f: Files,
  results: Record<string, ReadResult>,
  out: string,
  opts: Opts = {},
): Promise<Checked> {
  if (!existsSync(CHROME)) throw new Error('No Chrome on this Mac to draw the view with.');
  const tmp = mkdtempSync(join(tmpdir(), 'view-'));
  const width = opts.width ?? (opts.inline ? 353 : 393);
  let chrome: ChildProcess | undefined;
  try {
    chrome = spawn(
      CHROME,
      [
        '--headless=new',
        '--remote-debugging-port=0',
        `--user-data-dir=${join(tmp, 'profile')}`,
        '--no-first-run',
        '--disable-gpu',
        '--disable-extensions',
        '--disable-background-networking',
        '--host-resolver-rules=MAP * ~NOTFOUND',
        'about:blank',
      ],
      { stdio: 'ignore' },
    );
    const portFile = join(tmp, 'profile', 'DevToolsActivePort');
    for (let i = 0; i < 150 && !existsSync(portFile); i++) await sleep(100);
    const [port, path] = readFileSync(portFile, 'utf8').trim().split('\n');
    const cdp = await connect(`ws://127.0.0.1:${port}${path}`);
    try {
      return await draw(cdp, f, results, out, tmp, width, opts);
    } finally {
      cdp.close();
    }
  } finally {
    const gone = chrome && new Promise((r) => chrome?.once('exit', r));
    chrome?.kill('SIGKILL');
    await Promise.race([gone, sleep(2000)]);
    rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Cdp {
  send<T = Record<string, unknown>>(method: string, params?: object, session?: string): Promise<T>;
  close(): void;
}
async function connect(url: string): Promise<Cdp> {
  const ws = new WebSocket(url);
  let n = 0;
  const waiting = new Map<number, { ok: (v: never) => void; no: (e: Error) => void }>();
  await new Promise((ok, no) => {
    ws.onopen = ok;
    ws.onerror = () => no(new Error("Chrome didn't answer."));
    setTimeout(() => no(new Error("Chrome didn't answer.")), 10_000).unref();
  });
  ws.onclose = () => {
    for (const w of waiting.values()) w.no(new Error('Chrome closed.'));
    waiting.clear();
  };
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data)) as {
      id?: number;
      result?: never;
      error?: { message: string };
    };
    const w = m.id ? waiting.get(m.id) : undefined;
    if (!w) return;
    waiting.delete(m.id as number);
    if (m.error) w.no(new Error(m.error.message));
    else w.ok(m.result as never);
  };
  return {
    send: (method, params = {}, sessionId) =>
      new Promise((ok, no) => {
        const id = ++n;
        waiting.set(id, { ok, no });
        ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
        setTimeout(
          () => waiting.delete(id) && no(new Error(`Chrome was too slow (${method}).`)),
          20_000,
        ).unref();
      }),
    close: () => ws.close(),
  };
}

/** Stands in for the app around the view: gives it the answers and notes what it asks for. */
const host = (
  results: Record<string, ReadResult>,
  { state, prefs, inline, chats }: Pick<Opts, 'state' | 'prefs' | 'inline' | 'chats'>,
) => {
  const data = Object.fromEntries(
    Object.entries(results).flatMap(([k, r]) => (r.state === 'ok' ? [[k, r.data]] : [])),
  );
  const status = Object.fromEntries(
    Object.entries(results).map(([k, { data: _d, ...s }]) => [k, s]),
  );
  return `(() => { const log = window.__asked = [], errs = window.__errs = [];
  const data = ${JSON.stringify(data)}, status = ${JSON.stringify(status)};
  addEventListener('message', (e) => { const m = e.data; if (m?.lifeosView !== 1) return;
    if (m.type === 'ready') { __view({ type: 'insets', top: 106, bottom: 34 }); __view({ type: 'update', data, status, state: ${JSON.stringify(state ?? {})}, prefs: ${JSON.stringify(prefs ?? {})}, given: ${JSON.stringify(inline?.given ?? null)}, mode: 'practice' }); }
    else if (m.type === 'broke') errs.push(m.message + (m.where ? '\\n' + m.where : ''));
    else if (m.type === 'act') { log.push('act ' + m.id + ' ' + JSON.stringify(m.inputs)); setTimeout(() => __view({ type: 'result', call: m.call, result: { status: 'done', message: 'Done' } }), 60); }
    else if (m.type === 'read') { log.push('read ' + m.id + ' ' + JSON.stringify(m.inputs)); setTimeout(() => __view({ type: 'result', call: m.call, result: m.id in data ? { state: 'ok', data: data[m.id] } : { state: 'failed', message: 'Not run in a check.' } }), 60); }
    else if (m.type === 'send') { log.push('send ' + JSON.stringify(m.text).slice(0, 300)); __view({ type: 'result', call: m.call, result: { status: 'done', message: 'Sent' } }); }
    else if (m.type === 'chat') { const known = ${JSON.stringify(chats ?? [])}; if (!known.includes(m.id)) errs.push('chat("' + m.id + '") is not in recipe.json chats.'); log.push('chat ' + m.id + ' ' + JSON.stringify(m.inputs).slice(0, 300)); __view({ type: 'result', call: m.call, result: { status: 'practice', message: 'Opened' } }); }
    else if (['save', 'open', 'suggest', 'awake'].includes(m.type)) { const { lifeosView, type, key, ...rest } = m; if (type === 'save' && log.at(-1)?.startsWith('save ')) log.pop(); log.push(type + ' ' + JSON.stringify(rest).slice(0, 300)); } });
  })();`.replace(/</g, '\\u003c');
};

const AUDIT = `(() => { const w = []; const de = document.documentElement;
  if (de.scrollWidth > innerWidth + 1) { const wide = [...document.querySelectorAll('#app *')].filter((e) => !e.closest('.scroll') && !e.closest('svg') && e.getBoundingClientRect().right > innerWidth + 2).slice(-3).map((e) => (e.className || e.tagName) + ' "' + (e.innerText || '').slice(0, 30) + '"'); w.push('Wider than the screen by ' + (de.scrollWidth - innerWidth) + 'px: ' + wide.join('; ')); }
  const seen = new Set();
  for (const b of document.querySelectorAll('button, input, [role=slider]')) { const r = b.getBoundingClientRect(); if (!r.width || b.closest('.map')) continue; if (r.height < 40 || r.width < 36) { const s = 'Too small to tap (' + Math.round(r.width) + '×' + Math.round(r.height) + '): ' + (b.getAttribute('aria-label') || b.innerText || b.className).trim().slice(0, 40); if (!seen.has(s)) { seen.add(s); w.push(s); } }
    if (!(b.getAttribute('aria-label') || b.innerText || b.placeholder || '').trim()) w.push('A control with no name for VoiceOver: ' + b.className); }
  for (const s of document.querySelectorAll('.screen')) if (s.scrollHeight > s.clientHeight + 2) w.push('.screen content is ' + (s.scrollHeight - s.clientHeight) + 'px taller than the screen, so the bottom is cut off.');
  for (const e of document.querySelectorAll('#app *')) if (!e.children.length && /\\b(undefined|NaN|\\[object Object\\]|Invalid Date)\\b/.test(e.textContent)) w.push('Shows "' + e.textContent.slice(0, 60) + '"');
  return JSON.stringify({ warnings: [...new Set(w)].slice(0, 14), height: de.dataset.inline ? Math.ceil(document.getElementById('app').getBoundingClientRect().height) : Math.max(de.scrollHeight, document.body.scrollHeight), text: document.getElementById('app').innerText.slice(0, 1500), asked: window.__asked, errs: window.__errs, used: [...(window.__used ?? [])] }); })()`;

const find = (
  q: string,
) => `(() => { const q = ${JSON.stringify(q.toLowerCase())}; const all = [...document.querySelectorAll('button, [role], input, a, .card, .tile, .fill, h1, h2, h3, p, span, b')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.height && getComputedStyle(e).opacity > 0.05; }).sort((a, b) => b.matches('button, [role], input') - a.matches('button, [role], input'));
  const name = (e) => (e.getAttribute('aria-label') || e.innerText || e.placeholder || '').trim().toLowerCase();
  const e = all.find((x) => name(x) === q) ?? all.filter((x) => name(x).includes(q)).sort((a, b) => name(a).length - name(b).length)[0]; if (!e) return null;
  e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return JSON.stringify({ x: r.left, y: r.top, w: r.width, h: r.height, tall: r.height > r.width }); })()`;

async function draw(
  cdp: Cdp,
  f: Files,
  results: Record<string, ReadResult>,
  out: string,
  tmp: string,
  width: number,
  opts: Opts,
): Promise<Checked> {
  // Pictures can't be fetched here: a plain shade stands in. Notes which saved entries the page asks for.
  const stand = (doc: string) =>
    doc.replace(
      '<script>window.__icons',
      `<script>window.__used = new Set(); { let now = VIEW.state; const watch = (o) => new Proxy(o, { get: (t, k) => (typeof k === 'string' && window.__used.add(k), t[k]) }); Object.defineProperty(VIEW, 'state', { get: () => watch(now), set: (v) => { now = v; } }); }
      VIEW.img = VIEW.file = (id, i) => 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 3"><rect width="2" height="3" fill="hsl(' + ([...(JSON.stringify(i) ?? String(id))].reduce((a, c) => a * 31 + c.charCodeAt(0) | 0, 7) >>> 0) % 360 + ' 30% 45%)"/></svg>');</script><script>window.__icons`,
    );
  const page = (scheme: 'light' | 'dark') => {
    const file = join(tmp, `view-${scheme}.html`);
    writeFileSync(
      file,
      stand(
        opts.inline
          ? blockDoc(f, scheme, `<style>html{background:${GROUND[scheme]}!important}</style>`)
          : viewDoc(f),
      ),
    );
    return `file://${file}`;
  };
  const { targetId } = await cdp.send<{ targetId: string }>('Target.createTarget', {
    url: 'about:blank',
  });
  const { sessionId: s } = await cdp.send<{ sessionId: string }>('Target.attachToTarget', {
    targetId,
    flatten: true,
  });
  const ev = async (expression: string) => {
    const r = await cdp.send<{ result: { value?: unknown } }>(
      'Runtime.evaluate',
      { expression, returnByValue: true },
      s,
    );
    return r.result.value as string | undefined;
  };
  await cdp.send('Page.enable', {}, s);
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: host(results, opts) }, s);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true }, s);
  const shots: string[] = [];
  const shoot = async (name: string, height: number) => {
    await cdp.send(
      'Emulation.setDeviceMetricsOverride',
      { width, height, deviceScaleFactor: 1.5, mobile: true },
      s,
    );
    await sleep(350);
    const { data } = await cdp.send<{ data: string }>(
      'Page.captureScreenshot',
      { format: 'png' },
      s,
    );
    const file = join(out, `${name}.png`);
    writeFileSync(file, Buffer.from(data, 'base64'));
    shots.push(file);
  };
  // A block is as tall as what's in it; a view fills the phone.
  const tall = (h: number, max: number) =>
    opts.inline ? Math.min(max, Math.max(60, h)) : Math.min(max, Math.max(852, h));
  let first:
    | {
        warnings: string[];
        height: number;
        text: string;
        errs: string[];
        asked: string[];
        used: string[];
      }
    | undefined;
  for (const scheme of ['light', 'dark'] as const) {
    await cdp.send(
      'Emulation.setEmulatedMedia',
      { features: [{ name: 'prefers-color-scheme', value: scheme }] },
      s,
    );
    await cdp.send(
      'Emulation.setDeviceMetricsOverride',
      { width, height: 852, deviceScaleFactor: 1.5, mobile: true },
      s,
    );
    await cdp.send('Page.navigate', { url: page(scheme) }, s);
    await sleep(1100);
    const a = JSON.parse((await ev(AUDIT)) ?? '{}') as NonNullable<typeof first>;
    first ??= a;
    await shoot(`view-${scheme}`, scheme === 'light' || opts.inline ? tall(a.height, 2400) : 852);
  }
  const warnings = [...(first?.warnings ?? [])];
  if (opts.inline && (first?.height ?? 0) > 760)
    warnings.push(
      `${first?.height} points tall: more than a phone's worth of chat. Show less at once, or make it a view.`,
    );
  let last = first;
  if (opts.steps?.length) {
    await cdp.send(
      'Emulation.setDeviceMetricsOverride',
      { width, height: 852, deviceScaleFactor: 1.5, mobile: true },
      s,
    );
    await sleep(200);
    const mouse = (type: string, x: number, y: number) =>
      cdp.send(
        'Input.dispatchMouseEvent',
        { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 },
        s,
      );
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false }, s);
    for (const step of opts.steps.slice(0, 20)) {
      if (step.type !== undefined) await cdp.send('Input.insertText', { text: step.type }, s);
      const q = step.tap ?? step.drag;
      if (q) {
        const at = await ev(find(q));
        if (!at) {
          warnings.push(`Nothing on screen called "${q}" to ${step.tap ? 'tap' : 'drag'}.`);
          continue;
        }
        const b = JSON.parse(at) as { x: number; y: number; w: number; h: number; tall: boolean };
        const [cx, cy] = [b.x + b.w / 2, b.y + b.h / 2];
        await mouse('mousePressed', cx, cy);
        if (step.drag) {
          const to = step.to ?? 0.8;
          for (let i = 1; i <= 8; i++)
            await mouse(
              'mouseMoved',
              b.tall ? cx : cx + (b.w * (to - 0.5) * i) / 8,
              b.tall ? cy - (b.h * (to - 0.5) * i) / 8 : cy,
            );
          await mouse(
            'mouseReleased',
            b.tall ? cx : b.x + b.w * to,
            b.tall ? b.y + b.h * (1 - to) : cy,
          );
        } else await mouse('mouseReleased', cx, cy);
      }
      await sleep(step.wait ? Math.min(step.wait, 5000) : 450);
    }
    last = JSON.parse((await ev(AUDIT)) ?? '{}') as NonNullable<typeof first>;
    for (const w of last.warnings)
      if (!warnings.includes(w)) warnings.push(`After the steps: ${w}`);
    await shoot('view-steps', tall(last.height, opts.inline ? 2400 : 852));
  }
  return {
    shots,
    errors: [...new Set([...(first?.errs ?? []), ...(last?.errs ?? [])])],
    warnings,
    asked: last?.asked ?? [],
    text: first?.text ?? '',
    used: first?.used ?? [],
  };
}
