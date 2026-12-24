// The parts views are built from (Preact + htm, no build step). See guide.ts for how an agent uses them.
(() => {
  const P = window.htmPreact;
  const {
    html,
    render,
    useState,
    useEffect,
    useRef,
    useMemo,
    useLayoutEffect,
    useCallback,
    useReducer,
  } = P;
  const { act, read, save, suggest, open, haptic, awake, img, refresh, send, file, chat } = VIEW;

  /* ---------- the view itself ---------- */
  /** view(({data, status, state, prefs, given, chats, mode}) => html`…`): draws now and again on every update, keeping what's in use. */
  const view = (fn) => {
    const Root = () => {
      const [, again] = useReducer((n) => n + 1, 0);
      // Before the first paint: the app's answers can arrive while it's still drawing.
      useLayoutEffect(() => VIEW.listen(again), []);
      const { data, status, state, prefs, given, chats, mode } = VIEW;
      return fn({ data, status, state, prefs, given, chats, mode });
    };
    const go = () => render(html`<${Root} />`, document.getElementById('app'));
    document.readyState === 'loading' ? addEventListener('DOMContentLoaded', go) : go();
  };
  /** Shows its children (a function of the answer) once a read has one; else what's wrong, in words. */
  const Need = ({ read: id, what = 'this', height = 120, children }) => {
    const d = VIEW.data[id];
    const s = VIEW.status[id];
    const fn = Array.isArray(children) ? children.find((c) => typeof c === 'function') : children;
    if (d !== undefined && d !== null) return fn(d);
    if (!s || s.state === 'loading')
      return html`<div class="wait" style=${{ height }} aria-label="Loading"></div>`;
    return html`<div class="card stack appear">
      <div class="row"><${Icon} name=${s.state === 'denied' ? 'lock-simple' : 'plugs'} class="amber" />
        <b class="grow">${s.state === 'denied' ? `Not allowed to read ${what}` : `Couldn't read ${what}`}</b></div>
      <p class="note">${s.message ?? ''}</p>
      ${s.state === 'failed' && html`<${Button} onPress=${() => refresh(id)}>Try again<//>`}
    </div>`;
  };

  /* ---------- hooks ---------- */
  /** A value you can change at once: yours shows until the app's own catches up (or `hold` ms pass). */
  const useLive = (value, hold = 6000) => {
    const [mine, setMine] = useState(null);
    const t = useRef();
    const key = JSON.stringify(value);
    useEffect(() => setMine(null), [key]);
    const set = (v) => {
      setMine({ v });
      clearTimeout(t.current);
      t.current = setTimeout(() => setMine(null), hold);
    };
    return [mine ? mine.v : value, set];
  };
  const useNow = (ms = 1000) => {
    const [now, set] = useState(Date.now());
    useEffect(() => {
      const t = setInterval(() => set(Date.now()), ms);
      return () => clearInterval(t);
    }, [ms]);
    return now;
  };
  const useSize = () => {
    const ref = useRef();
    const [w, set] = useState(0);
    useLayoutEffect(() => {
      const ro = new ResizeObserver(() => ref.current && set(ref.current.clientWidth));
      ro.observe(ref.current);
      set(ref.current.clientWidth);
      return () => ro.disconnect();
    }, []);
    return [ref, w];
  };

  /* ---------- words ---------- */
  const SIGN = { GBP: '£', USD: '$', EUR: '€', NGN: '₦' };
  /** Money as the apps send it: {amount: pence, currency}, or pence and a currency. */
  const money = (m, { pence = 'auto', sign = false, currency = 'GBP', short = false } = {}) => {
    if (m === null || m === undefined) return '–';
    const amount = typeof m === 'number' ? m : m.amount;
    const cur = typeof m === 'number' ? currency : m.currency;
    const v = Math.abs(amount) / 100;
    const s =
      short && v >= 1e6
        ? `${(v / 1e6).toFixed(v >= 1e7 ? 0 : 1)}m`
        : short && v >= 1e4
          ? `${Math.round(v / 1e3)}k`
          : short && v >= 1000
            ? `${(v / 1e3).toFixed(1).replace('.0', '')}k`
            : v.toLocaleString('en-GB', {
                minimumFractionDigits:
                  pence === true || (pence === 'auto' && v < 100 && amount % 100) ? 2 : 0,
                maximumFractionDigits: pence === true || (pence === 'auto' && v < 100) ? 2 : 0,
              });
    return `${amount < 0 ? '−' : sign && amount > 0 ? '+' : ''}${SIGN[cur] ?? `${cur} `}${s}`;
  };
  const asDate = (d) =>
    d instanceof Date
      ? d
      : /^\d{4}-\d\d$/.test(d)
        ? new Date(`${d}-01T12:00`)
        : /^\d{4}-\d\d-\d\d$/.test(d)
          ? new Date(`${d}T12:00`)
          : new Date(d);
  const ymd = (d = new Date()) => {
    const x = asDate(d);
    return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  };
  const day = (d, o = { weekday: 'short', day: 'numeric', month: 'short' }) =>
    asDate(d).toLocaleDateString('en-GB', o);
  const month = (d, long) =>
    asDate(d).toLocaleDateString('en-GB', {
      month: long ? 'long' : 'short',
      ...(long ? { year: 'numeric' } : {}),
    });
  const time = (d) => asDate(d).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const days = (a, b = new Date()) => Math.round((asDate(ymd(a)) - asDate(ymd(b))) / 864e5);
  const when = (d) => {
    const n = days(d);
    return n === 0
      ? 'today'
      : n === 1
        ? 'tomorrow'
        : n === -1
          ? 'yesterday'
          : n > 1 && n < 7
            ? day(d, { weekday: 'long' })
            : n < 0 && n > -14
              ? `${-n} days ago`
              : day(d);
  };
  const ago = (d) => {
    const m = Math.round((Date.now() - asDate(d)) / 6e4);
    return m < 1
      ? 'just now'
      : m < 60
        ? `${m} min ago`
        : m < 1440
          ? `${Math.round(m / 60)} h ago`
          : `${Math.round(m / 1440)} days ago`;
  };
  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  /* ---------- parts ---------- */
  const Icon = ({ name, size = 24, weight, color, class: cls = '' }) => {
    // Marks (a tick, a cross) filled in would be boxes; everything else is drawn solid.
    weight ??= /^(check|x|plus|minus|power|caret-.*|arrow-.*)$/.test(name) ? 'bold' : 'fill';
    const set = window.__icons ?? {};
    const svg =
      set[`${name}/${weight}`] ??
      set[`${name}/bold`] ??
      set[`${name}/fill`] ??
      set[`${name}/regular`] ??
      set['circle/fill'] ??
      '';
    return html`<span class=${`ic ${cls}`} style=${{ width: size, height: size, ...(color ? { color } : {}) }} aria-hidden="true" dangerouslySetInnerHTML=${{ __html: svg }}></span>`;
  };
  /** onPress may return a promise: the button shows it's working until it settles. */
  const Button = ({
    onPress,
    tone = '',
    big,
    wide,
    round,
    icon,
    disabled,
    label,
    class: cls = '',
    children,
    ...rest
  }) => {
    const [busy, setBusy] = useState(false);
    const press = async () => {
      if (busy) return;
      haptic(big || tone === 'main' ? 'medium' : 'light');
      const r = onPress?.();
      if (r?.then) {
        const t = setTimeout(() => setBusy(true), 180);
        try {
          await r;
        } finally {
          clearTimeout(t);
          setBusy(false);
        }
      }
    };
    return html`<button type="button" ...${rest} aria-label=${label} disabled=${disabled} onClick=${press} class=${`btn ${tone} ${big ? 'big' : ''} ${wide ? 'wide' : ''} ${round ? 'round' : ''} ${cls}`}>
      ${busy ? html`<span class="spin"></span>` : icon && html`<${Icon} name=${icon} size=${big ? 28 : 21} />`}${children}</button>`;
  };
  /** A thing that's on or off. Shows the tap at once; goes back if the action didn't happen. */
  const Tile = ({ icon, title, sub, on, onPress, color, disabled, children }) => {
    const [live, setLive] = useLive(!!on);
    const press = async () => {
      if (!onPress) return;
      haptic('light');
      setLive(!live);
      const r = await onPress(!live);
      if (r && ['failed', 'refused', 'practice'].includes(r.status)) setLive(!!on);
    };
    return html`<button type="button" class=${`tile ${live ? 'on' : ''}`} aria-pressed=${live} disabled=${disabled} onClick=${press} style=${color ? { '--c': color } : {}}>
      <${Icon} name=${icon} size=${30} weight=${live ? 'fill' : 'regular'} /><span><b class="lines2">${title}</b><small class="lines2">${sub ?? (live ? 'On' : 'Off')}</small>${children}</span></button>`;
  };
  /** A slider you drag anywhere on, like Control Centre. onCommit runs on release (and as you drag, with `live`). */
  const Fill = ({
    value,
    min = 0,
    max = 100,
    step = 1,
    icon,
    label,
    say,
    format,
    vertical,
    color,
    onChange,
    onCommit,
    live: asYouGo,
    disabled,
    height,
    class: cls = '',
  }) => {
    const [v, setV] = useLive(value ?? min);
    const [drag, setDrag] = useState(false);
    const ref = useRef();
    const s = useRef({});
    const snap = (x) => clamp(Math.round((x - min) / step) * step + min, min, max);
    const put = (x) => {
      const n = Number(snap(x).toFixed(4));
      if (n === s.current.v) return;
      const notch = Math.round(((n - min) / (max - min)) * 12);
      if (notch !== s.current.notch || n === min || n === max)
        haptic(n === min || n === max ? 'rigid' : 'tick');
      s.current.notch = notch;
      s.current.v = n;
      setV(n);
      onChange?.(n);
      if (asYouGo) {
        clearTimeout(s.current.t);
        s.current.t = setTimeout(() => onCommit?.(n), 220);
      }
    };
    const move = (e) => {
      const r = ref.current.getBoundingClientRect();
      const d = vertical
        ? (s.current.y - e.clientY) / r.height
        : (e.clientX - s.current.x) / r.width;
      if (
        !s.current.on &&
        Math.abs(vertical ? s.current.y - e.clientY : e.clientX - s.current.x) < 6
      )
        return;
      s.current.on = true;
      setDrag(true);
      put(s.current.from + d * (max - min));
    };
    const up = (e) => {
      const r = ref.current.getBoundingClientRect();
      if (!s.current.down) return;
      if (!s.current.on && e.type === 'pointerup')
        put(
          min +
            (vertical ? (r.bottom - e.clientY) / r.height : (e.clientX - r.left) / r.width) *
              (max - min),
        );
      const moved = s.current.v !== s.current.start;
      s.current.down = s.current.on = false;
      setDrag(false);
      clearTimeout(s.current.t);
      if (moved && e.type === 'pointerup')
        Promise.resolve(onCommit?.(s.current.v)).then(
          (x) => x && ['failed', 'refused', 'practice'].includes(x.status) && setV(value ?? min),
        );
    };
    const down = (e) => {
      ref.current.setPointerCapture?.(e.pointerId);
      Object.assign(s.current, {
        x: e.clientX,
        y: e.clientY,
        from: v,
        v,
        start: v,
        down: true,
        on: false,
      });
    };
    const key = (e) => {
      const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
      if (d) {
        e.preventDefault();
        s.current.v = v;
        put(v + d * step);
        onCommit?.(snap(v + d * step));
      }
    };
    const f = clamp((v - min) / (max - min || 1), 0, 1);
    return html`<div ref=${ref} class=${`fill ${vertical ? 'v' : ''} ${drag ? 'drag' : ''} ${disabled ? 'off' : ''} ${f > 0.17 ? 'over' : ''} ${cls}`} style=${{ ...(color ? { '--c': color } : {}), ...(height ? { minHeight: height, height } : {}) }}
      role="slider" tabindex="0" aria-label=${say ?? label} aria-valuemin=${min} aria-valuemax=${max} aria-valuenow=${v} aria-valuetext=${format ? format(v) : undefined}
      onPointerDown=${down} onPointerMove=${(e) => s.current.down && move(e)} onPointerUp=${up} onPointerCancel=${up} onKeyDown=${key}>
      <i style=${{ transform: vertical ? `translateY(${(1 - f) * 100}%)` : `translateX(${(f - 1) * 100}%)` }}></i>
      <div>${icon && html`<${Icon} name=${icon} size=${24} />`}${label && html`<span class="grow clip">${label}</span>`}<span class="num">${format ? format(v) : v}</span></div></div>`;
  };
  const Stepper = ({
    value,
    step = 1,
    min = -Infinity,
    max = Infinity,
    unit,
    format,
    big,
    onChange,
    label,
  }) => {
    const go = (d) => {
      const n = Number(clamp(value + d * step, min, max).toFixed(3));
      if (n !== value) {
        haptic('tick');
        onChange(n);
      } else haptic('rigid');
    };
    return html`<div class=${`stepper ${big ? 'big' : ''}`} role="group" aria-label=${label}>
      <button type="button" aria-label=${`Less ${label ?? ''}`} onClick=${() => go(-1)}><${Icon} name="minus" weight="bold" /></button>
      <span class=${`val ${big ? 'hero' : 'big'}`} aria-live="polite">${format ? format(value) : value}${unit && html`<small>${unit}</small>`}</span>
      <button type="button" aria-label=${`More ${label ?? ''}`} onClick=${() => go(1)}><${Icon} name="plus" weight="bold" /></button></div>`;
  };
  const Check = ({ on, label, sub, right, onPress }) => {
    const [live, setLive] = useLive(!!on);
    const press = async () => {
      haptic(live ? 'light' : 'success');
      setLive(!live);
      const r = await onPress?.(!live);
      if (r && ['failed', 'refused', 'practice'].includes(r.status)) setLive(!!on);
    };
    return html`<button type="button" class=${`check ${live ? 'on' : ''}`} role="checkbox" aria-checked=${live} onClick=${press}><span class="box"><${Icon} name="check" weight="bold" size=${16} /></span>
      <span class="grow txt"><span style="font-size:1.06em">${label}</span>${sub && html`<br /><span class="note">${sub}</span>`}</span>${right && html`<span class="note num">${right}</span>`}</button>`;
  };
  const Segments = ({ options, value, onChange, label }) =>
    html`<div class="segs" role="group" aria-label=${label}>${options.map((o) => {
      const [k, t] = Array.isArray(o) ? o : [o, o];
      return html`<button type="button" key=${k} aria-pressed=${k === value} onClick=${() => {
        haptic('tick');
        onChange(k);
      }}>${t}</button>`;
    })}</div>`;
  const Ring = ({ value, size = 120, width = 11, color = 'var(--tint)', children }) => {
    const r = (size - width) / 2,
      c = 2 * Math.PI * r;
    return html`<div class="ring" style=${{ width: size, height: size }}><svg viewBox=${`0 0 ${size} ${size}`}><circle cx=${size / 2} cy=${size / 2} r=${r} stroke="var(--fill2)" stroke-width=${width} />
      <circle cx=${size / 2} cy=${size / 2} r=${r} stroke=${color} stroke-width=${width} stroke-dasharray=${c} stroke-dashoffset=${c * (1 - clamp(value || 0, 0.0001, 1))} /></svg><div class="center">${children}</div></div>`;
  };
  const Bar = ({ value, color }) =>
    html`<div class="bar" style=${color ? { '--c': color } : {}}><i style=${{ width: `${clamp(value || 0, 0, 1) * 100}%` }}></i></div>`;
  /** A number that counts to its new value. */
  const Num = ({ value, format = (v) => Math.round(v).toLocaleString('en-GB'), ms = 500 }) => {
    const [shown, set] = useState(value);
    const from = useRef(value);
    useEffect(() => {
      const a = from.current,
        t0 = performance.now();
      let id;
      const f = (t) => {
        const k = clamp((t - t0) / ms, 0, 1),
          v = a + (value - a) * (1 - (1 - k) ** 3);
        from.current = v;
        set(k === 1 ? value : v);
        if (k < 1) id = requestAnimationFrame(f);
      };
      id = requestAnimationFrame(f);
      return () => cancelAnimationFrame(id);
    }, [value]);
    return html`<span class="num">${format(shown)}</span>`;
  };
  /** Lines you can run a finger along. series: [{points:[number|null], color, dashed, area, width}], labels: one per point. */
  const Line = ({
    series,
    labels = [],
    format = (v) => v,
    height = 200,
    zero = false,
    mark,
    onScrub,
    bubble,
  }) => {
    const [ref, w] = useSize();
    const [at, setAt] = useState(null);
    const n = Math.max(...series.map((s) => s.points.length), 1);
    const all = series.flatMap((s) => s.points).filter((v) => v !== null && v !== undefined);
    let lo = Math.min(...all, ...(zero ? [0] : [])),
      hi = Math.max(...all, ...(zero ? [0] : []));
    if (!all.length) {
      lo = 0;
      hi = 1;
    }
    if (hi === lo) {
      hi += 1;
      lo -= 1;
    }
    const pad = (hi - lo) * 0.08;
    const top = hi + pad,
      bot = zero && lo === 0 ? 0 : lo - pad;
    const x = (i) => (n === 1 ? w / 2 : (i / (n - 1)) * w),
      y = (v) => 6 + (1 - (v - bot) / (top - bot)) * (height - 12);
    const d = (pts) => {
      let s = '',
        pen = false;
      pts.forEach((v, i) => {
        if (v === null || v === undefined) {
          pen = false;
          return;
        }
        s += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
        pen = true;
      });
      return s;
    };
    const scrub = (e) => {
      const r = ref.current.getBoundingClientRect();
      const i = clamp(Math.round(((e.clientX - r.left) / (w || 1)) * (n - 1)), 0, n - 1);
      if (i !== at) {
        haptic('tick');
        setAt(i);
        onScrub?.(i);
      }
    };
    const end = () => {
      setAt(null);
      onScrub?.(null);
    };
    const s0 = series[0]?.points ?? [];
    return html`<div class="chart" ref=${ref} onPointerDown=${scrub} onPointerMove=${(e) => (e.pointerType === 'mouse' || at !== null) && scrub(e)} onPointerUp=${end} onPointerLeave=${end} onPointerCancel=${end} role="img" aria-label=${labels.length ? `From ${labels[0]} to ${labels[labels.length - 1]}` : 'Chart'}>
      ${at !== null && html`<div class="bub" style=${{ left: clamp(x(at), 60, Math.max(60, w - 60)) }}>${bubble ? bubble(at) : `${labels[at] ?? ''} ${s0[at] == null ? '' : format(s0[at])}`}</div>`}
      <svg width="100%" height=${height}>${zero && lo < 0 && html`<line x1="0" x2=${w} y1=${y(0)} y2=${y(0)} stroke="var(--ink4)" stroke-dasharray="3 5" />`}
        ${series.map((s, k) => {
          const c = s.color ?? 'var(--tint)',
            p = d(s.points),
            last = s.points.length - 1;
          return html`<g key=${k}>${s.area && p && html`<path d=${`${p}L${x(last)},${height}L${x(0)},${height}Z`} fill=${c} opacity=".13" />`}
          <path d=${p} fill="none" stroke=${c} stroke-width=${s.width ?? 3} stroke-linejoin="round" stroke-linecap="round" stroke-dasharray=${s.dashed ? '2 7' : undefined} />
          ${at !== null && s.points[at] != null && html`<circle cx=${x(at)} cy=${y(s.points[at])} r="6" fill=${c} stroke="var(--card)" stroke-width="3" />`}</g>`;
        })}
        ${mark && mark.at != null && html`<line x1=${x(mark.at)} x2=${x(mark.at)} y1="0" y2=${height} stroke=${mark.color ?? 'var(--ink3)'} stroke-width="2" stroke-dasharray="2 5" />`}</svg>
      ${labels.length > 1 && html`<div class="axis"><span>${labels[0]}</span>${n > 6 && html`<span>${labels[Math.floor((n - 1) / 2)]}</span>`}<span>${labels[n - 1]}</span></div>`}</div>`;
  };
  /** Rectangles sized by value, filling the space. items: [{id, value, …}]; children: (item, {w, h}) => what's inside. */
  const Treemap = ({ items, height = 420, gap = 5, color, onPress, children }) => {
    const [ref, w] = useSize();
    const fn = Array.isArray(children) ? children.find((c) => typeof c === 'function') : children;
    const list = items.filter((i) => i.value > 0).sort((a, b) => b.value - a.value);
    const boxes = useMemo(() => {
      const out = [];
      let x = 0,
        y = 0,
        W = w,
        H = height,
        rest = list.reduce((s, i) => s + i.value, 0),
        k = 0;
      while (k < list.length && W > 1 && H > 1) {
        const side = Math.min(W, H),
          area = (v) => (v / rest) * W * H;
        let row = [],
          best = Infinity;
        for (let j = k; j < list.length; j++) {
          const r = [...row, list[j]],
            s = r.reduce((a, i) => a + area(i.value), 0),
            t = s / side,
            worst = Math.max(
              ...r.map((i) => {
                const l = area(i.value) / t;
                return Math.max(l / t, t / l);
              }),
            );
          if (worst > best) break;
          best = worst;
          row = r;
        }
        const s = row.reduce((a, i) => a + area(i.value), 0),
          t = s / side;
        let o = 0;
        for (const i of row) {
          const l = area(i.value) / t;
          out.push(W >= H ? { i, x, y: y + o, w: t, h: l } : { i, x: x + o, y, w: l, h: t });
          o += l;
        }
        rest -= row.reduce((a, i) => a + i.value, 0);
        if (W >= H) {
          x += t;
          W -= t;
        } else {
          y += t;
          H -= t;
        }
        k += row.length;
      }
      return out;
    }, [w, height, JSON.stringify(list.map((i) => [i.id, i.value]))]);
    return html`<div class="map" ref=${ref} style=${{ height }}>${boxes.map((b) => {
      const item = list.find((i) => i.id === b.i.id) ?? b.i;
      return html`<button type="button" key=${item.id} class="pressable" onClick=${() => {
        haptic('light');
        onPress?.(item);
      }}
      style=${{ left: b.x, top: b.y, width: Math.max(0, b.w - gap), height: Math.max(0, b.h - gap), background: color?.(item) ?? 'var(--soft)', textAlign: 'left', display: 'flex', flexDirection: 'column', ...(b.w < 46 || b.h < 34 ? { padding: 0 } : {}) }} aria-label=${item.label ?? item.id}>${fn?.(item, { w: b.w, h: b.h })}</button>`;
    })}</div>`;
  };
  const Sheet = ({ open: on, onClose, title, children }) => {
    useEffect(() => {
      // In a chat it opens in place, so nothing is locked.
      if (!document.documentElement.dataset.inline)
        document.body.style.overflow = on ? 'hidden' : '';
      if (on) haptic('light');
      return () => {
        document.body.style.overflow = '';
      };
    }, [on]);
    if (!on) return null;
    return html`<div class="scrim" onClick=${onClose}></div><div class="sheet stack" role="dialog" aria-modal="true" aria-label=${title}>
      ${title && html`<div class="row"><h2 class="grow">${title}</h2><${Button} round tone="" label="Close" icon="x" onPress=${onClose} style="width:44px;height:44px" /></div>`}${children}</div>`;
  };
  /** One card at a time, swiped left or right (or the same two choices as buttons under it). */
  const Deck = ({ item, id, left, right, onLeft, onRight, children }) => {
    const ref = useRef(),
      s = useRef({}),
      [dx, setDx] = useState(0),
      [gone, setGone] = useState(0);
    useEffect(() => {
      setDx(0);
      setGone(0);
    }, [id]);
    const throwIt = async (dir) => {
      haptic('medium');
      setGone(dir);
      await new Promise((r) => setTimeout(r, 230));
      const r = await (dir < 0 ? onLeft : onRight)?.(item);
      if (r && ['failed', 'refused', 'practice'].includes(r.status)) {
        setGone(0);
        setDx(0);
      }
    };
    const move = (e) => {
      if (!s.current.down) return;
      const x = e.clientX - s.current.x;
      if (!s.current.on && Math.abs(x) < 9) return;
      s.current.on = true;
      const over = Math.abs(x) > 96;
      if (over !== s.current.over) {
        haptic('tick');
        s.current.over = over;
      }
      setDx(x);
    };
    const up = () => {
      if (!s.current.down) return;
      s.current.down = false;
      if (s.current.on && s.current.over) throwIt(dx < 0 ? -1 : 1);
      else setDx(0);
      s.current = {};
    };
    const X = gone ? gone * 520 : dx;
    return html`<div class="deck"><div ref=${ref} class="top" onPointerDown=${(e) => {
      s.current = { x: e.clientX, down: true };
    }} onPointerMove=${move} onPointerUp=${up} onPointerCancel=${up} onPointerLeave=${up}
      style=${{ transform: `translateX(${X}px) rotate(${X / 26}deg)`, opacity: gone ? 0 : 1, transition: s.current.on ? 'none' : 'transform .4s var(--spring), opacity .25s' }}>
      <span class="verdict" style=${{ left: 20, background: right?.color ?? 'var(--green)', opacity: clamp(dx / 96, 0, 1) }}>${right?.label}</span><span class="verdict" style=${{ right: 20, background: left?.color ?? 'var(--red)', opacity: clamp(-dx / 96, 0, 1) }}>${left?.label}</span>${children}</div></div>
      <div class="row"><${Button} class="grow" icon=${left?.icon ?? 'x'} onPress=${() => throwIt(-1)}>${left?.label}<//><${Button} class="grow" tone="main" icon=${right?.icon ?? 'check'} onPress=${() => throwIt(1)}>${right?.label}<//></div>`;
  };
  /** Press and hold to do it, for things you shouldn't start by accident. */
  const Hold = ({ onDone, ms = 900, tone = 'main', big, icon, children }) => {
    const [down, set] = useState(false),
      t = useRef();
    const go = () => {
        haptic('light');
        set(true);
        t.current = setTimeout(() => {
          set(false);
          haptic('success');
          onDone();
        }, ms);
      },
      stop = () => {
        clearTimeout(t.current);
        set(false);
      };
    return html`<button type="button" class=${`btn hold ${tone} ${big ? 'big' : 'wide'} ${down ? 'down' : ''}`} style=${{ '--t': `${ms}ms` }} onPointerDown=${go} onPointerUp=${stop} onPointerLeave=${stop} onPointerCancel=${stop} onKeyDown=${(e) => e.key === 'Enter' && onDone()}><i></i>${icon && html`<${Icon} name=${icon} />`}<span style="position:relative">${children}</span></button>`;
  };
  const Empty = ({ icon = 'check-circle', title, text, children }) =>
    html`<div class="empty appear"><${Icon} name=${icon} size=${54} weight="duotone" /><h2>${title}</h2>${text && html`<p class="dim">${text}</p>`}${children}</div>`;

  Object.assign(window, {
    html,
    useState,
    useEffect,
    useRef,
    useMemo,
    useLayoutEffect,
    useCallback,
    useReducer,
    view,
    Need,
    act,
    read,
    save,
    suggest,
    openLink: open,
    haptic,
    awake,
    img,
    file,
    send,
    chat,
    refresh,
    useLive,
    useNow,
    useSize,
    money,
    day,
    month,
    time,
    days,
    when,
    ago,
    ymd,
    plural,
    clamp,
    Icon,
    Button,
    Tile,
    Fill,
    Stepper,
    Check,
    Segments,
    Ring,
    Bar,
    Num,
    Line,
    Treemap,
    Sheet,
    Deck,
    Hold,
    Empty,
  });
})();
