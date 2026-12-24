// What LifeOS puts ahead of every view: the only way out of the sealed page. The view names a read, an action or a
// link from its recipe; the app around it (iPhone, Android, web) does the work. Nothing here can reach a network.
(() => {
  // WebRTC is the one way out that a content policy doesn't close everywhere.
  for (const k of [
    'RTCPeerConnection',
    'webkitRTCPeerConnection',
    'RTCDataChannel',
    'WebTransport',
  ])
    try {
      Object.defineProperty(window, k, { value: undefined, configurable: false, writable: false });
    } catch {}
  // A live block sits in a chat: as tall as what's in it, and always inside the web page that draws the chat's blocks.
  const inline = document.documentElement.dataset.inline === '1';
  // Its messages carry a word only this script was told, so the block's own code can't act without going through here.
  const me = document.currentScript;
  const key = me?.dataset.key;
  if (key) me.remove();
  const ios = inline ? undefined : window.webkit?.messageHandlers?.view;
  const android = inline ? undefined : window.LifeOSView;
  const up = parent.postMessage.bind(parent);
  const post = (type, body = {}) => {
    const m = { type, ...body };
    if (ios) ios.postMessage(m);
    else if (android) android.post(JSON.stringify(m));
    else up({ lifeosView: 1, ...m, ...(key ? { key } : {}) }, '*');
  };
  // Doing something needs the person: a real touch or key a moment before (scripts can't fake these).
  let hand = 0;
  for (const t of ['pointerdown', 'pointerup', 'click', 'keydown', 'input'])
    addEventListener(t, (e) => e.isTrusted && (hand = Date.now()), {
      capture: true,
      passive: true,
    });
  // (The iPhone and Android apps watch for the touch themselves.)
  const byHand = () => ios || android || (!inline && !key) || Date.now() - hand < 8000;
  const waiting = new Map();
  let n = 0;
  const ask = (type, body) =>
    new Promise((done) => {
      const call = `${Date.now().toString(36)}-${++n}`;
      waiting.set(call, done);
      post(type, { call, ...body });
    });
  const listeners = new Set();
  const VIEW = {
    data: {},
    status: {},
    state: {},
    prefs: {},
    given: null,
    /** The chats its items have, by key: {id, title, last, busy, updatedAt}. */
    chats: {},
    mode: 'live',
    host: ios ? 'iphone' : android ? 'android' : 'web',
    onChange: () => {},
    listen: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
    act: (id, inputs = {}, opts = {}) =>
      byHand()
        ? ask('act', {
            id,
            inputs,
            ...(opts.undo ? { undo: { id: opts.undo[0], inputs: opts.undo[1] ?? {} } } : {}),
          })
        : Promise.resolve({ status: 'refused', message: 'Only a tap can do that.' }),
    read: (id, inputs = {}) => ask('read', { id, inputs }),
    refresh: (...ids) => post('refresh', { ids }),
    /** `words`: how the chat hears it ("hotel £120 a night"), one text for the patch or one per name. */
    save: (patch, words) => {
      const state = { ...VIEW.state, ...patch };
      VIEW.state = state;
      changed();
      const keys = Object.keys(patch);
      const say =
        typeof words === 'string' ? Object.fromEntries(keys.map((k) => [k, words])) : (words ?? {});
      post('save', { state, keys, words: say });
    },
    /** Live blocks: puts a message in the chat, as the person. */
    send: (text) =>
      !inline
        ? Promise.resolve({ status: 'refused', message: 'Only in a chat.' })
        : byHand()
          ? ask('send', { text: String(text) })
          : Promise.resolve({ status: 'refused', message: 'Only a tap can do that.' }),
    /** Opens the chat a button in the recipe stands for: {key, title, about, …values for its message}. */
    chat: (id, inputs = {}) =>
      inline
        ? Promise.resolve({ status: 'refused', message: 'Only in a view.' })
        : byHand()
          ? ask('chat', { id, inputs })
          : Promise.resolve({ status: 'refused', message: 'Only a tap can do that.' }),
    suggest: (key, value, text) => post('suggest', { key, value, text }),
    open: (id, inputs = {}) => byHand() && post('open', { id, inputs }),
    haptic: (kind = 'light') => post('haptic', { kind }),
    awake: (on = true) => post('awake', { on: !!on }),
    img: (id, inputs = {}) => {
      // Only the iPhone app can answer an address of its own; elsewhere pictures are handed in.
      if (key) return picture('img', { id, inputs });
      const q = new URLSearchParams(Object.entries(inputs).map(([k, v]) => [k, String(v)]));
      return `lifeos-img://view/${encodeURIComponent(id)}?${q}`;
    },
    /** Live blocks: a picture in the chat's folder ("photos/lisbon.jpg"). */
    file: (path) => picture('file', { path: String(path) }),
  };
  // Pictures are handed in once fetched: an empty one stands there until then.
  const pictures = new Map();
  const picture = (type, body) => {
    const k = JSON.stringify([type, body]);
    if (!pictures.has(k)) {
      pictures.set(
        k,
        'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 3 2"/%3E',
      );
      ask(type, body).then((r) => {
        if (!r?.src) return;
        pictures.set(k, r.src);
        changed();
      });
    }
    return pictures.get(k);
  };
  const changed = () => {
    try {
      VIEW.onChange();
    } catch (e) {
      broke(e);
    }
    for (const fn of listeners) fn();
  };
  const seen = new Set();
  const broke = (e) => {
    const message = String(e?.message ?? e).slice(0, 300);
    if (seen.has(message)) return;
    seen.add(message);
    post('broke', {
      message,
      where: String(e?.stack ?? '')
        .split('\n')
        .slice(0, 4)
        .join('\n')
        .slice(0, 600),
    });
  };
  addEventListener('error', (e) => broke(e.error ?? e.message));
  addEventListener('unhandledrejection', (e) => broke(e.reason));
  VIEW.broke = broke;

  /** Pointing: while on, a tap picks a part of the screen instead of using it, so a change can be about "this". */
  let ring = null;
  let pointing = false;
  const label = (el) =>
    (
      el.getAttribute('aria-label') ||
      el.dataset.name ||
      el.innerText ||
      el.getAttribute('alt') ||
      el.tagName
    )
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, 80);
  const path = (el) => {
    const out = [];
    for (let e = el; e && e !== document.body && out.length < 6; e = e.parentElement) {
      const cls =
        typeof e.className === 'string' && e.className
          ? `.${e.className.trim().split(/\s+/).slice(0, 2).join('.')}`
          : '';
      const i = e.parentElement ? [...e.parentElement.children].indexOf(e) + 1 : 1;
      out.unshift(`${e.tagName.toLowerCase()}${cls}:nth-child(${i})`);
    }
    return out.join(' > ');
  };
  const pick = (e) => {
    if (!pointing) return;
    e.stopImmediatePropagation();
    // Only on the click: a prevented touchstart means the phone never sends one.
    if (e.type !== 'click') return;
    e.preventDefault();
    let el = document.elementFromPoint(e.clientX, e.clientY);
    if (!el || el === document.documentElement || el === document.body || el.id === 'app')
      return mark(null);
    el = el.closest('button,[role=button],[role=slider],.card,.tile,.fill,img,h1,h2,h3,p,li') ?? el;
    mark(el);
    post('pointed', { label: label(el), path: path(el) });
  };
  const mark = (el) => {
    ring?.remove();
    ring = null;
    if (!el) return;
    const r = el.getBoundingClientRect();
    ring = document.createElement('div');
    ring.className = 'pointed';
    Object.assign(ring.style, {
      left: `${r.left + scrollX - 5}px`,
      top: `${r.top + scrollY - 5}px`,
      width: `${r.width + 10}px`,
      height: `${r.height + 10}px`,
      borderRadius: `${Math.min(30, (Number.parseFloat(getComputedStyle(el).borderTopLeftRadius) || 8) + 5)}px`,
    });
    document.body.append(ring);
  };
  for (const t of ['click', 'pointerdown', 'pointerup', 'touchstart', 'touchend'])
    addEventListener(t, pick, { capture: true, passive: false });

  /** The app's door in. */
  const receive = (m) => {
    if (m.type === 'result') {
      waiting.get(m.call)?.(m.result);
      waiting.delete(m.call);
    } else if (m.type === 'update') {
      for (const k of ['data', 'status']) if (m[k]) VIEW[k] = { ...VIEW[k], ...m[k] };
      // A read that can no longer be trusted loses its answer, so its controls go too.
      for (const k of m.gone ?? []) delete VIEW.data[k];
      for (const k of ['state', 'prefs', 'mode', 'given', 'chats']) if (k in m) VIEW[k] = m[k];
      changed();
    } else if (m.type === 'insets') {
      document.documentElement.style.setProperty('--top', `${m.top}px`);
      document.documentElement.style.setProperty('--bottom', `${m.bottom}px`);
    } else if (m.type === 'screen') {
      // For the view's own chat: what's in front of the person as they ask.
      post('screen', { text: document.getElementById('app').innerText.slice(0, 1500) });
    } else if (m.type === 'point') {
      pointing = !!m.on;
      document.documentElement.classList.toggle('pointing', pointing);
      if (!pointing) mark(null);
    }
  };
  Object.defineProperty(window, '__view', { value: receive });
  if (!ios && !android)
    addEventListener('message', (e) => {
      if (e.source === parent && e.data?.lifeosView === 1) receive(e.data);
    });
  // A picture that won't load leaves its space empty rather than the browser's broken mark.
  for (const [t, v] of [
    ['error', 'hidden'],
    ['load', ''],
  ])
    addEventListener(
      t,
      (e) => {
        if (e.target instanceof HTMLImageElement) e.target.style.visibility = v;
      },
      true,
    );
  addEventListener('DOMContentLoaded', () => {
    post('ready');
    if (!inline) return;
    let last = 0;
    const size = () => {
      const height = Math.ceil(document.getElementById('app').getBoundingClientRect().height);
      if (height && height !== last) post('size', { height: (last = height) });
    };
    new ResizeObserver(size).observe(document.getElementById('app'));
    size();
  });
  window.VIEW = VIEW;
})();
