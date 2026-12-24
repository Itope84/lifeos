import { createElement, useEffect, useMemo, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { Polyline } from 'react-native-svg';
import { evalExpr, parseExpr } from '@/lib/expr.js';
import { type CasesModel, type ExprValue, fmt, type SimModel, type StepsModel } from '@/lib/lesson';
import { useSession } from '@/lib/session';
import { c, f, scheme, themeCss } from '@/lib/theme';
import { WebHtml } from './WebHtml';

/** SVG attributes can't read CSS variables, so charts use the accent colour itself. */
const ACCENT = '#e07a52';

// ---------- Loading KaTeX and Mermaid (web only, on first use) ----------

const loads: Record<string, Promise<void>> = {};
function load(src: string, css = false): Promise<void> {
  if (typeof document === 'undefined') return Promise.reject(new Error('no document'));
  loads[src] ??= new Promise<void>((done, fail) => {
    const el = css ? document.createElement('link') : document.createElement('script');
    if (el instanceof HTMLLinkElement) {
      el.rel = 'stylesheet';
      el.href = src;
    } else (el as HTMLScriptElement).src = src;
    el.onload = () => done();
    el.onerror = () => {
      delete loads[src];
      fail(new Error(`could not load ${src}`));
    };
    document.head.appendChild(el);
  });
  return loads[src];
}

interface Katex {
  renderToString(tex: string, o: { displayMode: boolean; throwOnError: boolean }): string;
}
interface Mermaid {
  initialize(o: object): void;
  render(id: string, src: string): Promise<{ svg: string }>;
}
const win = () => globalThis as unknown as { katex?: Katex; mermaid?: Mermaid };

async function katex(): Promise<Katex> {
  await Promise.all([
    load('/vendor/katex/katex.min.css', true),
    load('/vendor/katex/katex.min.js'),
  ]);
  if (!document.getElementById('lifeos-katex')) {
    const tweak = document.createElement('style');
    tweak.id = 'lifeos-katex';
    tweak.textContent = '.katex-display{margin:0}.katex{font-size:1.08em}';
    document.head.appendChild(tweak);
  }
  const k = win().katex;
  if (!k) throw new Error('no katex');
  return k;
}

let mermaidFor: string | null = null;
async function mermaid(): Promise<Mermaid> {
  await load('/vendor/mermaid.min.js');
  const m = win().mermaid;
  if (!m) throw new Error('no mermaid');
  const mode = scheme();
  if (mermaidFor !== mode) {
    m.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme: mode === 'dark' ? 'dark' : 'neutral',
      fontFamily: f.ui,
      themeVariables: { fontFamily: f.ui, fontSize: '14px' },
    });
    mermaidFor = mode;
  }
  return m;
}

/** Raw HTML from KaTeX or Mermaid, inside the page (web). */
const html = (markup: string, display: boolean) =>
  createElement(display ? 'div' : 'span', { dangerouslySetInnerHTML: { __html: markup } });

// ---------- Maths ----------

/** In the Android app: a small page that loads KaTeX or Mermaid from the server and draws one thing. */
function NativeDraw({ kind, src }: { kind: 'math' | 'mermaid'; src: string }) {
  const server = useSession((s) => s.server);
  const body =
    kind === 'math'
      ? `<link rel="stylesheet" href="/vendor/katex/katex.min.css"><script src="/vendor/katex/katex.min.js"></script><div id="out" style="overflow-x:auto"></div><script>katex.render(${JSON.stringify(src)},document.getElementById('out'),{displayMode:true,throwOnError:false})</script>`
      : `<script src="/vendor/mermaid.min.js"></script><div id="out" style="overflow-x:auto;text-align:center"></div><script>mermaid.initialize({startOnLoad:false,securityLevel:'strict',theme:${JSON.stringify(scheme() === 'dark' ? 'dark' : 'neutral')}});mermaid.render('d',${JSON.stringify(src)}).then(function(r){document.getElementById('out').innerHTML=r.svg})</script>`;
  const doc = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>:root{${themeCss()}color-scheme:${scheme()}}html,body{margin:0;background:transparent;color:var(--ink);font:15px system-ui,sans-serif}svg{max-width:none}</style></head><body>${body}</body></html>`;
  return <WebHtml doc={doc} title={kind} baseUrl={server} initial={kind === 'math' ? 60 : 200} />;
}

/** TeX, drawn by KaTeX; the source in mono until it loads (and for inline maths in the Android app). */
export function MathTex({ tex, display }: { tex: string; display?: boolean }) {
  const [markup, setMarkup] = useState<string | null>(null);
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    let live = true;
    katex()
      .then((k) => {
        if (live) setMarkup(k.renderToString(tex, { displayMode: !!display, throwOnError: false }));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [tex, display]);
  if (display && Platform.OS !== 'web') return <NativeDraw kind="math" src={tex} />;
  if (!markup)
    return display ? (
      <Text style={x.texSrc} selectable>
        {tex}
      </Text>
    ) : (
      <Text style={x.texSrc}>{tex}</Text>
    );
  if (!display) return <Text style={{ color: c.ink }}>{html(markup, false)}</Text>;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={x.displayMath}>
      <View style={{ color: c.ink, fontSize: 17 } as never}>{html(markup, true)}</View>
    </ScrollView>
  );
}

// ---------- Diagrams ----------

let diagramN = 0;
/** A Mermaid diagram; the source as code until it draws (or if it can't). */
export function Diagram({ src }: { src: string }) {
  const [svg, setSvg] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    let live = true;
    mermaid()
      .then((m) => m.render(`lifeos-mermaid-${++diagramN}`, src))
      .then((r) => {
        if (live) setSvg(r.svg);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [src]);
  if (Platform.OS !== 'web') return <NativeDraw kind="mermaid" src={src} />;
  if (!svg)
    return (
      <ScrollView horizontal style={x.code}>
        <Text style={x.codeText} selectable>
          {failed ? src : 'Drawing the diagram…'}
        </Text>
      </ScrollView>
    );
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={x.diagram}>
      <View style={{ minWidth: '100%', alignItems: 'center' }}>{html(svg, true)}</View>
    </ScrollView>
  );
}

// ---------- Steps ----------

type Md = (text: string) => React.ReactNode;

/** A walk-through, one frame at a time: caption above, the frame's code, maths, diagram, table or text. */
export function Steps({ model, md }: { model: StepsModel; md: Md }) {
  const [at, setAt] = useState(0);
  const frame = model.frames[at];
  if (!frame) return null;
  const n = model.frames.length;
  return (
    <View style={x.box}>
      <Text style={x.kicker}>Steps</Text>
      {model.title ? <Text style={x.title}>{model.title}</Text> : null}
      <View style={x.dots}>
        {model.frames.map((_, i) => (
          <Pressable
            key={String(i)}
            onPress={() => setAt(i)}
            hitSlop={6}
            style={[x.dot, i <= at && { backgroundColor: c.accent }]}
          />
        ))}
      </View>
      {md(frame.caption)}
      {frame.kind === 'math' ? (
        <MathTex tex={frame.content} display />
      ) : frame.kind === 'mermaid' ? (
        <Diagram src={frame.content} />
      ) : frame.kind === 'code' ? (
        <ScrollView horizontal style={x.code}>
          <Text style={x.codeText} selectable>
            {frame.content.split('\n').map((l, i) => (
              <Text
                key={String(i)}
                style={frame.highlight.includes(i + 1) && { color: c.ink, fontWeight: '700' }}
              >
                {`${l}\n`}
              </Text>
            ))}
          </Text>
        </ScrollView>
      ) : frame.kind ? (
        md(frame.content)
      ) : null}
      <View style={x.nav}>
        <Pressable
          onPress={() => setAt(Math.max(0, at - 1))}
          disabled={at === 0}
          style={[x.btn, at === 0 && { opacity: 0.4 }]}
        >
          <Text style={x.btnText}>Back</Text>
        </Pressable>
        <Text style={x.count}>
          {at + 1} of {n}
        </Text>
        <Pressable
          onPress={() => setAt(Math.min(n - 1, at + 1))}
          disabled={at === n - 1}
          style={[x.btn, x.btnHot, at === n - 1 && { opacity: 0.4 }]}
        >
          <Text style={[x.btnText, { color: c.onAccent }]}>Next</Text>
        </Pressable>
      </View>
    </View>
  );
}

// ---------- Cases ----------

/** The same idea in a few situations: pick one to read it. */
export function Cases({ model, md }: { model: CasesModel; md: Md }) {
  const [at, setAt] = useState(0);
  const cur = model.cases[at];
  return (
    <View style={x.box}>
      <Text style={x.kicker}>Cases</Text>
      {model.title ? <Text style={x.title}>{model.title}</Text> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {model.cases.map((k, i) => (
          <Pressable
            key={k.name}
            onPress={() => setAt(i)}
            style={[x.chip, i === at && { backgroundColor: c.accent, borderColor: c.accent }]}
          >
            <Text style={[x.chipText, i === at && { color: c.onAccent }]}>{k.name}</Text>
          </Pressable>
        ))}
      </View>
      {cur ? md(cur.body) : null}
    </View>
  );
}

// ---------- Sim ----------

const exprs: Record<string, ReturnType<typeof parseExpr>> = {};
const calc = (src: string, scope: Record<string, ExprValue>): ExprValue => {
  try {
    exprs[src] ??= parseExpr(src);
    return evalExpr(exprs[src], scope);
  } catch {
    return Number.NaN;
  }
};

/** A small model to play with: inputs, worked-out outputs, and presets that set the inputs. */
export function Sim({ model }: { model: SimModel }) {
  const start = useMemo(
    () => Object.fromEntries(model.inputs.map((i) => [i.id, i.value])) as Record<string, ExprValue>,
    [model],
  );
  const [vals, setVals] = useState(start);
  const [note, setNote] = useState('');
  const scope: Record<string, ExprValue> = { ...vals };
  for (const k of model.compute) scope[k.name] = calc(k.expr, scope);
  const set = (id: string, v: ExprValue) => setVals((o) => ({ ...o, [id]: v }));
  return (
    <View style={x.box}>
      <Text style={x.kicker}>Try it</Text>
      {model.title ? <Text style={x.title}>{model.title}</Text> : null}
      {model.describe && model.describe !== model.title ? (
        <Text style={x.body}>{model.describe}</Text>
      ) : null}
      {model.inputs.map((i) => (
        <View key={i.id} style={{ gap: 6 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text style={x.label}>{i.label}</Text>
            {i.kind === 'slider' ? (
              <Text style={x.value}>{fmt(Number(vals[i.id]), 6, i.unit)}</Text>
            ) : null}
          </View>
          {i.kind === 'slider' ? (
            <Slider
              min={i.min}
              max={i.max}
              step={i.step}
              value={Number(vals[i.id])}
              onChange={(v) => set(i.id, v)}
            />
          ) : i.kind === 'choice' ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {i.options.map((o) => {
                const on = vals[i.id] === o.value;
                return (
                  <Pressable
                    key={String(o.value)}
                    onPress={() => set(i.id, o.value)}
                    style={[x.chip, on && { backgroundColor: c.accent, borderColor: c.accent }]}
                  >
                    <Text style={[x.chipText, on && { color: c.onAccent }]}>{o.label}</Text>
                  </Pressable>
                );
              })}
            </View>
          ) : (
            <Pressable
              onPress={() => set(i.id, !vals[i.id])}
              style={[x.chip, vals[i.id] === true && { backgroundColor: c.accent }]}
            >
              <Text style={[x.chipText, vals[i.id] === true && { color: c.onAccent }]}>
                {vals[i.id] ? 'On' : 'Off'}
              </Text>
            </Pressable>
          )}
        </View>
      ))}
      {model.outputs.map((o) => (
        <View key={o.label} style={x.out}>
          <Text style={x.label}>{o.label}</Text>
          {o.kind === 'number' ? (
            <Text style={x.big}>{fmt(calc(o.value, scope), o.digits, o.unit)}</Text>
          ) : o.kind === 'bar' ? (
            <Bar v={Number(calc(o.value, scope))} m={Number(calc(o.max, scope))} />
          ) : o.kind === 'table' ? (
            <SimTable o={o} scope={scope} />
          ) : (
            <SimLine o={o} scope={scope} />
          )}
        </View>
      ))}
      {model.presets.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {model.presets.map((p) => (
            <Pressable
              key={p.name}
              onPress={() => {
                setVals((o) => ({ ...o, ...p.set }));
                setNote(p.note);
              }}
              style={[x.chip, p.surprise && { borderColor: c.accent }]}
            >
              <Text style={x.chipText}>{p.name}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {note ? <Text style={x.body}>{note}</Text> : null}
    </View>
  );
}

function Slider(p: {
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (v: number) => void;
}) {
  if (Platform.OS === 'web')
    return createElement('input', {
      type: 'range',
      min: p.min,
      max: p.max,
      step: p.step,
      value: p.value,
      style: { width: '100%', accentColor: 'var(--accent)' },
      onChange: (e: { target: { value: string } }) => p.onChange(Number(e.target.value)),
    });
  // Native: step buttons until there's a slider.
  return (
    <View style={{ flexDirection: 'row', gap: 8 }}>
      <Pressable style={x.chip} onPress={() => p.onChange(Math.max(p.min, p.value - p.step))}>
        <Text style={x.chipText}>−</Text>
      </Pressable>
      <Pressable style={x.chip} onPress={() => p.onChange(Math.min(p.max, p.value + p.step))}>
        <Text style={x.chipText}>+</Text>
      </Pressable>
    </View>
  );
}

function Bar({ v, m }: { v: number; m: number }) {
  const pct =
    Number.isFinite(v) && Number.isFinite(m) && m > 0
      ? Math.min(100, Math.max(0, (v / m) * 100))
      : 0;
  return (
    <View style={{ gap: 4 }}>
      <View style={x.track}>
        <View style={[x.fill, { width: `${pct}%` }]} />
      </View>
      <Text style={x.value}>
        {fmt(v)} of {fmt(m)}
      </Text>
    </View>
  );
}

function SimTable({
  o,
  scope,
}: {
  o: Extract<SimModel['outputs'][number], { kind: 'table' }>;
  scope: Record<string, ExprValue>;
}) {
  const rows: string[][] = [];
  for (let v = o.rows.from; v <= o.rows.to + 1e-9 && rows.length < 20; v += o.rows.step)
    rows.push([fmt(v), ...o.columns.map((k) => fmt(calc(k.value, { ...scope, [o.rows.var]: v })))]);
  const head = [o.rows.var, ...o.columns.map((k) => k.label)];
  return (
    <ScrollView horizontal>
      <View>
        {[head, ...rows].map((r, ri) => (
          <View key={String(ri)} style={{ flexDirection: 'row' }}>
            {r.map((cell, ci) => (
              <Text
                key={String(ci)}
                style={[x.td, ri === 0 && { color: c.ink, fontFamily: f.medium }]}
              >
                {cell}
              </Text>
            ))}
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

function SimLine({
  o,
  scope,
}: {
  o: Extract<SimModel['outputs'][number], { kind: 'line' }>;
  scope: Record<string, ExprValue>;
}) {
  const pts: [number, number][] = [];
  for (let k = 0; k <= o.x.steps; k++) {
    const xv = o.x.from + ((o.x.to - o.x.from) * k) / o.x.steps;
    const yv = Number(calc(o.y, { ...scope, [o.x.var]: xv }));
    if (Number.isFinite(yv)) pts.push([xv, yv]);
  }
  if (pts.length < 2) return <Text style={x.value}>—</Text>;
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  let y0 = Math.min(...ys);
  let y1 = Math.max(...ys);
  if (y1 === y0) {
    y1 += 1;
    y0 -= 1;
  }
  const points = pts
    .map(
      (p) =>
        `${(10 + ((p[0] - x0) / (x1 - x0 || 1)) * 280).toFixed(1)},${(105 - ((p[1] - y0) / (y1 - y0)) * 90).toFixed(1)}`,
    )
    .join(' ');
  return (
    <View style={{ gap: 4 }}>
      <Svg viewBox="0 0 300 120" width="100%" style={{ aspectRatio: 300 / 120 }}>
        <Polyline points={points} fill="none" stroke={ACCENT} strokeWidth={2} />
      </Svg>
      <Text style={x.value}>
        {o.x.label || o.x.var}: {fmt(x0)} to {fmt(x1)}
        {o.yLabel ? `; ${o.yLabel}` : ''}: {fmt(y0)} to {fmt(y1)}
      </Text>
    </View>
  );
}

const x = StyleSheet.create({
  texSrc: { fontFamily: f.mono, fontSize: 14, color: c.ink2 },
  displayMath: { paddingVertical: 4 },
  diagram: { backgroundColor: c.surface, borderRadius: 10, padding: 12 },
  code: { backgroundColor: c.surface, borderRadius: 10, padding: 12 },
  codeText: { fontFamily: f.mono, fontSize: 13, lineHeight: 19, color: c.ink2 },
  box: {
    backgroundColor: c.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: c.rule,
    padding: 14,
    gap: 10,
  },
  kicker: {
    fontFamily: f.ui,
    fontSize: 12,
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    color: c.accent,
  },
  title: { fontFamily: f.head, fontSize: 17, color: c.ink },
  body: { fontFamily: f.body, fontSize: 15, lineHeight: 22, color: c.ink2 },
  dots: { flexDirection: 'row', gap: 4 },
  dot: { flex: 1, height: 3, borderRadius: 2, backgroundColor: c.select },
  nav: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  btn: {
    paddingVertical: 7,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: c.ruleStrong,
  },
  btnHot: { backgroundColor: c.accent, borderColor: c.accent },
  btnText: { fontFamily: f.ui, fontSize: 14, color: c.ink2 },
  count: { fontFamily: f.mono, fontSize: 12, color: c.ink3 },
  chip: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: c.ruleStrong,
  },
  chipText: { fontFamily: f.ui, fontSize: 14, color: c.ink2 },
  label: { fontFamily: f.ui, fontSize: 13, color: c.ink3 },
  value: { fontFamily: f.mono, fontSize: 13, color: c.ink2 },
  big: { fontFamily: f.head, fontSize: 22, color: c.ink },
  out: { gap: 6, paddingTop: 4 },
  track: { height: 6, borderRadius: 3, backgroundColor: c.select },
  fill: { height: 6, borderRadius: 3, backgroundColor: c.accent },
  td: {
    fontFamily: f.mono,
    fontSize: 13,
    color: c.ink2,
    paddingVertical: 4,
    paddingHorizontal: 10,
    minWidth: 70,
  },
});
