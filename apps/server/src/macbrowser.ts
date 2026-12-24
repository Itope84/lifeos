/**
 * The Mac browser on the phone: a live picture of one tab of the agents' Chrome (CDP screencast) with taps, typing,
 * scrolling and navigation sent back, so the person can sign in to sites once from wherever they are. Ported from
 * a remote view of the page; it talks to the same Chrome's DevTools endpoint on loopback.
 */
import { MAC_CHROME } from './caps.ts';

interface TargetInfo {
  id: string;
  type: string;
  title: string;
  url: string;
  webSocketDebuggerUrl?: string;
}

export async function tabs(): Promise<TargetInfo[]> {
  const r = await fetch(`${MAC_CHROME}/json/list`, { signal: AbortSignal.timeout(4000) });
  if (!r.ok) throw new Error(`devtools ${r.status}`);
  const list = ((await r.json()) as TargetInfo[]).map((t) => ({ ...t, title: unescape(t.title) }));
  return list.filter(
    (t) =>
      t.type === 'page' &&
      !t.url.startsWith('chrome-extension://') &&
      !t.url.startsWith('chrome://omnibox'),
  );
}

/** DevTools hands titles back HTML-escaped. */
const unescape = (s: string) =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

/** Opens a tab in the agents' Chrome. */
export async function openTab(url: string) {
  touch();
  const r = await fetch(`${MAC_CHROME}/json/new?${encodeURI(url)}`, {
    method: 'PUT',
    signal: AbortSignal.timeout(5000),
  });
  if (!r.ok) throw new Error(`devtools ${r.status}`);
  const t = (await r.json()) as TargetInfo;
  return { id: t.id, title: t.title, url: t.url };
}

export async function closeTab(id: string) {
  if (!/^[A-F0-9]{16,64}$/i.test(id)) return false;
  const r = await fetch(`${MAC_CHROME}/json/close/${id}`, {
    signal: AbortSignal.timeout(4000),
  }).catch(() => null);
  return !!r?.ok;
}

/** When the agents or a person last used the Mac browser; an open stream counts as use for as long as it lasts. */
let lastUse = Date.now();
let watching = 0;
export function touch(now = Date.now()) {
  lastUse = now;
}

/**
 * Agents open tabs in the background and rarely close them, and a forgotten page keeps running (one shopping
 * page held 18% of a core for 32 hours). Once nobody has used the browser for idleMs, every tab but one blank
 * one is closed. Sign-ins live in the profile, so nothing is lost.
 */
export async function closeIdleTabs(idleMs: number, now = Date.now()): Promise<number> {
  if (watching > 0 || now - lastUse < idleMs) return 0;
  const open = await tabs();
  const blank = open.find((t) => t.url === 'about:blank');
  const rest = open.filter((t) => t !== blank);
  if (!rest.length) return 0;
  if (!blank) await openTab('about:blank');
  let closed = 0;
  for (const t of rest) if (await closeTab(t.id)) closed++;
  return closed;
}

type Listener = (method: string, params: Record<string, unknown>) => void;

/** One CDP connection to a page, shared by its stream and input; closed when idle. */
class PageLink {
  private ws: WebSocket;
  private seq = 0;
  private waiting = new Map<number, { ok: (v: unknown) => void; fail: (e: Error) => void }>();
  private listeners = new Set<Listener>();
  readonly ready: Promise<void>;
  closed = false;
  /** The page's size in CSS pixels at the last frame (input maps fractions onto it). */
  view = { w: 390, h: 844 };
  streams = 0;
  idle: ReturnType<typeof setTimeout> | null = null;

  constructor(
    readonly target: string,
    url: string,
  ) {
    this.ws = new WebSocket(url);
    this.ready = new Promise((ok, fail) => {
      this.ws.addEventListener('open', () => ok(), { once: true });
      this.ws.addEventListener('error', () => fail(new Error('devtools connection failed')), {
        once: true,
      });
    });
    this.ws.addEventListener('message', (ev) => {
      let m: {
        id?: number;
        result?: unknown;
        error?: { message: string };
        method?: string;
        params?: Record<string, unknown>;
      };
      try {
        m = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (m.id != null) {
        const w = this.waiting.get(m.id);
        this.waiting.delete(m.id);
        if (m.error) w?.fail(new Error(m.error.message));
        else w?.ok(m.result);
      } else if (m.method) for (const fn of this.listeners) fn(m.method, m.params ?? {});
    });
    this.ws.addEventListener('close', () => {
      this.closed = true;
      for (const w of this.waiting.values()) w.fail(new Error('closed'));
      this.waiting.clear();
      for (const fn of this.listeners) fn('Link.closed', {});
      links.delete(this.target);
    });
  }

  async send<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    await this.ready;
    const id = ++this.seq;
    return new Promise<T>((ok, fail) => {
      this.waiting.set(id, { ok: ok as (v: unknown) => void, fail });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => {
        if (this.waiting.delete(id)) fail(new Error(`${method} timed out`));
      }, 10_000).unref?.();
    });
  }

  on(fn: Listener) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  touch() {
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => {
      if (this.streams === 0) this.close();
    }, 120_000);
    this.idle.unref?.();
  }

  close() {
    try {
      this.ws.close();
    } catch {}
    links.delete(this.target);
  }
}

const links = new Map<string, PageLink>();

async function link(target: string): Promise<PageLink> {
  const have = links.get(target);
  if (have && !have.closed) {
    have.touch();
    return have;
  }
  const t = (await tabs()).find((x) => x.id === target);
  if (!t?.webSocketDebuggerUrl) throw new Error('That tab is gone.');
  const l = new PageLink(target, t.webSocketDebuggerUrl);
  links.set(target, l);
  await l.ready;
  l.touch();
  return l;
}

/** A tap at fractions of the picture → CSS pixels on the page. */
export function tapPoint(x: unknown, y: unknown, view: { w: number; h: number }) {
  const fx = Number(x);
  const fy = Number(y);
  if (!Number.isFinite(fx) || !Number.isFinite(fy) || fx < 0 || fx > 1 || fy < 0 || fy > 1)
    return null;
  return { x: Math.round(fx * view.w), y: Math.round(fy * view.h) };
}

const KEYS: Record<string, { code: string; vk: number; text?: string }> = {
  Enter: { code: 'Enter', vk: 13, text: '\r' },
  Backspace: { code: 'Backspace', vk: 8 },
  Tab: { code: 'Tab', vk: 9 },
  Escape: { code: 'Escape', vk: 27 },
  ArrowDown: { code: 'ArrowDown', vk: 40 },
  ArrowUp: { code: 'ArrowUp', vk: 38 },
};

/**
 * Streams one tab: frames ({type:'frame', data, w, h}), navigation ({type:'nav', url, title}) and the end
 * ({type:'gone'}). The page lays out at the phone's own size while it's being watched. Returns a stop function.
 */
export async function watch(
  target: string,
  size: { w: number; h: number },
  send: (msg: Record<string, unknown>) => void | Promise<unknown>,
): Promise<() => void> {
  const l = await link(target);
  l.streams++;
  watching++;
  touch();
  // Chrome only screencasts while it paints; with its window hidden or minimised it sends nothing. Then a
  // screenshot every so often stands in (that works for a tab in the background).
  let lastFrame = 0;
  let shooting = false;
  const still = setInterval(async () => {
    if (shooting || Date.now() - lastFrame < 1500) return;
    shooting = true;
    try {
      const shot = await l.send<{ data: string }>('Page.captureScreenshot', {
        format: 'jpeg',
        quality: 60,
      });
      if (Date.now() - lastFrame >= 1500) send({ type: 'frame', data: shot.data, ...l.view });
    } catch {}
    shooting = false;
  }, 900);
  const off = l.on((method, p) => {
    if (method === 'Page.screencastFrame') {
      lastFrame = Date.now();
      const meta = p.metadata as { deviceWidth?: number; deviceHeight?: number } | undefined;
      if (meta?.deviceWidth && meta.deviceHeight)
        l.view = { w: meta.deviceWidth, h: meta.deviceHeight };
      // Ack once the frame is on its way to the phone: Chrome sends the next only then, so a slow link gets
      // fresh frames rather than a queue of stale ones.
      void Promise.resolve(send({ type: 'frame', data: p.data, w: l.view.w, h: l.view.h }))
        .catch(() => {})
        .then(() => l.send('Page.screencastFrameAck', { sessionId: p.sessionId }))
        .catch(() => {});
    } else if (method === 'Page.frameNavigated' && !(p.frame as { parentId?: string })?.parentId) {
      send({ type: 'nav', url: (p.frame as { url: string }).url });
    } else if (method === 'Link.closed') send({ type: 'gone' });
  });
  try {
    await l.send('Page.enable');
    await l.send('Emulation.setDeviceMetricsOverride', {
      width: size.w,
      height: size.h,
      deviceScaleFactor: 2,
      mobile: true,
    });
    await l.send('Page.bringToFront').catch(() => {});
    await l.send('Page.startScreencast', {
      format: 'jpeg',
      quality: 65,
      maxWidth: size.w * 2,
      maxHeight: size.h * 2,
      everyNthFrame: 1,
    });
    const t = (await tabs()).find((x) => x.id === target);
    if (t) send({ type: 'nav', url: t.url, title: t.title });
  } catch (e) {
    send({ type: 'error', error: (e as Error).message });
  }
  l.view = { w: size.w, h: size.h };
  return () => {
    watching = Math.max(0, watching - 1);
    touch();
    clearInterval(still);
    off();
    l.streams = Math.max(0, l.streams - 1);
    if (l.streams === 0 && !l.closed) {
      void l.send('Page.stopScreencast').catch(() => {});
      void l.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
    }
    l.touch();
  };
}

export async function input(b: Record<string, unknown>): Promise<string | null> {
  touch();
  const l = await link(String(b.target ?? ''));
  switch (b.kind) {
    case 'tap': {
      const pt = tapPoint(b.x, b.y, l.view);
      if (!pt) return 'bad point';
      await l.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...pt });
      await l.send('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        ...pt,
        button: 'left',
        clickCount: 1,
      });
      await l.send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        ...pt,
        button: 'left',
        clickCount: 1,
      });
      return null;
    }
    case 'text':
      if (typeof b.text !== 'string' || !b.text) return 'no text';
      await l.send('Input.insertText', { text: b.text.slice(0, 2000) });
      return null;
    case 'key': {
      const k = KEYS[String(b.key)];
      if (!k) return 'bad key';
      const base = {
        key: String(b.key),
        code: k.code,
        windowsVirtualKeyCode: k.vk,
        nativeVirtualKeyCode: k.vk,
      };
      await l.send('Input.dispatchKeyEvent', {
        type: 'keyDown',
        ...base,
        ...(k.text ? { text: k.text } : {}),
      });
      await l.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
      return null;
    }
    case 'scroll': {
      const pt = tapPoint(b.x ?? 0.5, b.y ?? 0.5, l.view) ?? { x: 10, y: 10 };
      await l.send('Input.dispatchMouseEvent', {
        type: 'mouseWheel',
        ...pt,
        deltaX: 0,
        deltaY: Math.max(-3000, Math.min(3000, Number(b.dy) || 0)),
      });
      return null;
    }
    case 'go': {
      let url = String(b.url ?? '').trim();
      if (url && !/^[a-z]+:\/\//i.test(url)) url = `https://${url}`;
      if (!/^https?:\/\//i.test(url)) return 'http(s) only';
      await l.send('Page.navigate', { url });
      return null;
    }
    case 'back':
    case 'forward': {
      const h = await l.send<{ currentIndex: number; entries: { id: number }[] }>(
        'Page.getNavigationHistory',
      );
      const e = h.entries[h.currentIndex + (b.kind === 'back' ? -1 : 1)];
      if (e) await l.send('Page.navigateToHistoryEntry', { entryId: e.id });
      return null;
    }
    case 'reload':
      await l.send('Page.reload');
      return null;
    default:
      return 'bad kind';
  }
}

/** What has focus in a page, looking inside shadow roots; null when nothing does. Runs in the page. */
const FOCUS_JS = `(() => {
  let el = document.activeElement;
  while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
  if (!el || el === document.body || el === document.documentElement) return null;
  return { tag: el.tagName, type: (el.type || '').toLowerCase(), editable: !!el.isContentEditable,
    disabled: !!el.disabled || !!el.readOnly, focused: document.hasFocus() };
})()`;

interface Focus {
  tag: string;
  type: string;
  editable: boolean;
  disabled: boolean;
  focused: boolean;
}

const TEXT_TYPES = new Set([
  '',
  'text',
  'tel',
  'number',
  'email',
  'password',
  'search',
  'url',
  'date',
]);

/**
 * Types a secret into the box that has focus in the agents' Chrome, only in a tab on `site` (https). The agent
 * clicks the box first. A box inside a frame (card fields from a payment provider) is typed into as the page
 * routes keys to it. Answers what happened, never the value.
 */
export async function typeSecret(
  site: string,
  value: string,
  opts: {
    password: boolean;
    onSite: (url: string) => boolean;
    /** For a dropdown: picks the option (an address, whatever the site's format); else exact matching. */
    match?: (options: string[]) => { index: number } | { matched: number };
  },
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  touch();
  const candidates = (await tabs()).filter((t) => opts.onSite(t.url));
  if (!candidates.length)
    return { ok: false, error: `No tab is open on ${site} (https). Open the page first.` };
  const found: { t: TargetInfo; l: PageLink; f: Focus }[] = [];
  for (const t of candidates) {
    try {
      const l = await link(t.id);
      const r = await l.send<{ result: { value?: Focus | null } }>('Runtime.evaluate', {
        expression: FOCUS_JS,
        returnByValue: true,
      });
      const f = r.result.value;
      if (f) found.push({ t, l, f });
    } catch {}
  }
  const pick =
    found.length === 1
      ? found[0]
      : found.filter((x) => x.f.focused).length === 1
        ? found.find((x) => x.f.focused)
        : undefined;
  if (!pick)
    return {
      ok: false,
      error: found.length
        ? `More than one tab on ${site} has a box selected; close the others.`
        : `Nothing is selected on ${site}: click the box first, then fill.`,
    };
  const { l, f, t } = pick;
  if (f.disabled) return { ok: false, error: 'That box is read-only.' };
  const inFrame = f.tag === 'IFRAME';
  const box =
    inFrame ||
    f.editable ||
    f.tag === 'TEXTAREA' ||
    f.tag === 'SELECT' ||
    (f.tag === 'INPUT' && TEXT_TYPES.has(f.type));
  if (!box)
    return { ok: false, error: `The selected element (${f.tag.toLowerCase()}) isn't a text box.` };
  if (opts.password && !inFrame && f.type !== 'password')
    return { ok: false, error: 'A password only goes into a password box; click that one first.' };
  if (f.tag === 'INPUT' && f.type === 'date') {
    // A date picker takes YYYY-MM-DD, set directly (typing into one doesn't work).
    const uk = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
    const iso = uk ? `${uk[3]}-${uk[2]}-${uk[1]}` : value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return { ok: false, error: 'A date box needs a date.' };
    await l.send('Runtime.evaluate', {
      expression: `(() => { let el = document.activeElement;
        while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
        el.value = ${JSON.stringify(iso)}; el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true })); })()`,
    });
    return { ok: true, url: t.url };
  }
  if (f.tag === 'SELECT' && opts.match) {
    // A list of addresses: the options' text comes back to the server only (never to the agent).
    const FOCUSED = `let el = document.activeElement;
      while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;`;
    const r = await l.send<{ result: { value?: string[] } }>('Runtime.evaluate', {
      expression: `(() => { ${FOCUSED} return [...el.options].map((o) => o.text); })()`,
      returnByValue: true,
    });
    const m = opts.match(r.result.value ?? []);
    if (!('index' in m))
      return {
        ok: false,
        error: m.matched
          ? `${m.matched} of the list's addresses fit equally well; ask the person to pick theirs on the Mac tab.`
          : 'None of the list’s addresses fit; check the postcode, or ask the person to pick theirs on the Mac tab.',
      };
    await l.send('Runtime.evaluate', {
      expression: `(() => { ${FOCUSED} el.selectedIndex = ${m.index};
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true })); })()`,
    });
    return { ok: true, url: t.url };
  }
  if (f.tag === 'SELECT') {
    // A dropdown (expiry month or year): choose the option whose value or text matches.
    const r = await l.send<{ result: { value?: boolean } }>('Runtime.evaluate', {
      expression: `(() => { let el = document.activeElement;
        while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
        const want = ${JSON.stringify(value)}; const n = (s) => String(s).trim().replace(/^0+(?=\\d)/, '');
        const o = [...el.options].find((o) => n(o.value) === n(want) || n(o.text) === n(want)
          || (want.length === 2 && (n(o.value) === '20' + want || n(o.text) === '20' + want)));
        if (!o) return false;
        el.value = o.value; el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`,
      returnByValue: true,
    });
    return r.result.value
      ? { ok: true, url: t.url }
      : { ok: false, error: 'None of the dropdown’s options matched.' };
  }
  if (!inFrame)
    await l
      .send('Runtime.evaluate', {
        expression: `(() => { let el = document.activeElement;
          while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
          if (el.select) el.select(); })()`,
      })
      .catch(() => undefined);
  await l.send('Input.insertText', { text: value });
  return { ok: true, url: t.url };
}
