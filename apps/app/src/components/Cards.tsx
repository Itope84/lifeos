import { Ionicons } from '@expo/vector-icons';
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from 'react';
import {
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Svg, { Circle, Line, Path, Rect } from 'react-native-svg';
import { api } from '@/lib/api';
import { isNoteHome } from '@/lib/notes';
import { c, f, shape } from '@/lib/theme';
import { ImagesBody } from './Images';

/**
 * ```card blocks: one JSON object drawn as a card (the format the agents write: jobs, table,
 * chart, stats, kv, progress, list, files, controls, approval, images). Buttons "say" a message into the chat as you.
 */
type Obj = Record<string, unknown>;
type Action = { label: string; say?: string; url?: string; act?: string };

/** Where a card sits can hear what its buttons did: the phones' /embed tells the app, which opens the chat. */
export const CardHost = createContext<{
  said?: (text: string) => void;
  /** A tap you can feel, where the app can make one. */
  haptic?: (kind: string) => void;
}>({});

const str = (v: unknown) => (v === null || v === undefined ? '' : String(v));
const arr = (v: unknown) => (Array.isArray(v) ? (v as unknown[]) : []);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});

export function fmt(v: unknown, format?: unknown): string {
  if (typeof v !== 'number') return str(v);
  const cur = { gbp: 'GBP', usd: 'USD', eur: 'EUR' }[str(format)];
  if (cur)
    return new Intl.NumberFormat('en-GB', {
      style: 'currency',
      currency: cur,
      maximumFractionDigits: Number.isInteger(v) || Math.abs(v) >= 1000 ? 0 : 2,
    }).format(v);
  if (format === 'pct') return `${v}%`;
  return new Intl.NumberFormat('en-GB', { maximumFractionDigits: 2 }).format(v);
}

const toneOf = (d: unknown): string | undefined => {
  const o = obj(d);
  const t = typeof d === 'string' ? d : str(o.text);
  const dir = str(o.dir) || (/^\+/.test(t) ? 'up' : /^[−-]/.test(t) ? 'down' : '');
  return dir === 'up' ? c.green : dir === 'down' ? c.red : undefined;
};

export function Card({ data, chatId }: { data: unknown; chatId?: string | undefined }) {
  // Buttons that act in the app redraw the card with the app's answer; a live card refreshes until done.
  const [current, setCurrent] = useState<unknown>(data);
  const [err, setErr] = useState('');
  const d = obj(current);
  const liveRef = typeof d.live === 'string' ? d.live : '';
  useEffect(() => {
    if (!liveRef) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const r = await api.cardLive(liveRef);
        if (stop) return;
        if (r.card) setCurrent(r.card);
        if (!r.done) timer = setTimeout(tick, Math.max(3, r.every ?? 5) * 1000);
      } catch {
        // The app is down or the card is gone: keep the last version.
      }
    };
    timer = setTimeout(tick, 4000);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [liveRef]);
  // A button that says something shows that it went, and where (a page's chat isn't on screen).
  const host = useContext(CardHost);
  const [note, setNote] = useState('');
  const say = (text: string) => {
    setErr('');
    if (!chatId || isNoteHome(chatId)) {
      setNote('');
      setErr('This card isn’t in a chat, so its buttons have nowhere to send.');
      return;
    }
    setNote('Sending…');
    api
      .send(chatId, text)
      .then(() => {
        setNote(`Sent to the chat: “${text.length > 80 ? `${text.slice(0, 80)}…` : text}”`);
        host.said?.(text);
      })
      .catch((e: Error) => {
        setNote('');
        setErr(`Couldn’t send: ${e.message}`);
      });
  };
  const run = (a: Action) => {
    if (a.act) {
      setErr('');
      api
        .cardAct(a.act)
        .then((r) => (r.card ? setCurrent(r.card) : r.error ? setErr(r.error) : null))
        .catch((e: Error) => setErr(e.message));
    } else if (a.url && /^https?:/.test(a.url)) void Linking.openURL(a.url);
    else if (a.say) say(a.say);
  };
  const kind = str(d.kind);
  const body = (() => {
    switch (kind) {
      case 'jobs':
        return <Jobs d={d} say={say} run={run} />;
      case 'table':
        return <Table d={d} />;
      case 'chart':
        return <Chart d={d} />;
      case 'stats':
        return <Stats d={d} />;
      case 'kv':
        return <Kv d={d} say={say} />;
      case 'progress':
        return <Progress d={d} />;
      case 'list':
        return <List d={d} say={say} />;
      case 'files':
        return <Files d={d} />;
      case 'controls':
        return <Controls d={d} say={say} />;
      case 'approval':
        return <Approval d={d} />;
      case 'images':
        return (
          <ImagesBody d={d} chatId={chatId} say={say} openUrl={(u) => void Linking.openURL(u)} />
        );
      default:
        return <Text style={st.dim}>{JSON.stringify(d).slice(0, 300)}</Text>;
    }
  })();
  const actions = arr(d.actions).map(obj) as unknown as Action[];
  const link = obj(d.link);
  const empty = d.empty && !arr(d.items).length && !arr(d.rows).length;
  return (
    <View style={st.card}>
      {d.app || d.module || d.title ? (
        <View style={{ gap: 4 }}>
          {d.app || d.module ? (
            <View style={{ flexDirection: 'row', gap: 6 }}>
              {d.app ? <Text style={st.app}>{str(d.app)}</Text> : null}
              {d.module ? <Text style={st.module}>{str(d.module)}</Text> : null}
            </View>
          ) : null}
          {d.title ? <Text style={st.title}>{str(d.title)}</Text> : null}
          {d.subtitle ? <Text style={st.dim}>{str(d.subtitle)}</Text> : null}
        </View>
      ) : null}
      {empty ? <Text style={st.dim}>{str(d.empty)}</Text> : body}
      {actions.filter((a) => a.say || a.url || a.act).length && !d.state ? (
        <Buttons actions={actions} run={run} />
      ) : null}
      {note ? <Text style={st.dim}>{note}</Text> : null}
      {err ? <Text style={[st.dim, { color: c.red }]}>{err}</Text> : null}
      {link.url && /^https?:/.test(str(link.url)) ? (
        <Pressable onPress={() => void Linking.openURL(str(link.url))} hitSlop={6}>
          <Text style={st.link}>{str(link.label) || 'Open'} ›</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function Buttons({ actions, run }: { actions: Action[]; run: (a: Action) => void }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {actions
        .filter((a) => a.say || a.url || a.act)
        .map((a, i) => (
          <Pressable
            key={a.label}
            onPress={() => run(a)}
            style={[st.btn, i === 0 && { backgroundColor: c.accent, borderColor: c.accent }]}
          >
            <Text style={[st.btnText, i === 0 && { color: c.onAccent }]}>{a.label}</Text>
          </Pressable>
        ))}
    </View>
  );
}

function More<T>({
  items,
  show,
  render,
}: {
  items: T[];
  show?: unknown;
  render: (x: T, i: number) => ReactNode;
}) {
  const [all, setAll] = useState(false);
  const n = typeof show === 'number' ? show : items.length;
  const list = all ? items : items.slice(0, n);
  return (
    <>
      {list.map(render)}
      {items.length > n ? (
        <Pressable onPress={() => setAll(!all)} hitSlop={6}>
          <Text style={st.link}>{all ? 'Show fewer' : `Show ${items.length - n} more`}</Text>
        </Pressable>
      ) : null}
    </>
  );
}

function Jobs({ d, say, run }: { d: Obj; say: (t: string) => void; run: (a: Action) => void }) {
  const [open, setOpen] = useState<number>(typeof d.open === 'number' ? d.open : -1);
  const items = arr(d.items).map(obj);
  return (
    <View>
      <More
        items={items}
        show={d.show}
        render={(j, i) => {
          const on = open === i;
          const own = arr(j.actions).map(obj) as unknown as Action[];
          const name = `${str(j.title)} at ${str(j.company)} (${str(j.id)})`;
          const actions: Action[] = own.length
            ? own
            : [
                { label: 'Draft CV & letter', say: `Draft a CV and cover letter for ${name}` },
                { label: 'Not for me', say: `Not for me: ${name}` },
                ...(j.url ? [{ label: 'Posting', url: str(j.url) }] : []),
              ];
          return (
            <Pressable key={str(j.id) || i} onPress={() => setOpen(on ? -1 : i)} style={st.row}>
              <View style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={st.rowTitle}>{str(j.title)}</Text>
                  <Text style={st.dim}>
                    {[j.company, j.location, j.pay, j.terms, j.posted]
                      .filter(Boolean)
                      .map(str)
                      .join(' · ')}
                  </Text>
                </View>
                {typeof j.score === 'number' ? (
                  <View style={st.score}>
                    <Text style={st.scoreText}>{j.score.toFixed(1)}</Text>
                  </View>
                ) : null}
              </View>
              {j.reason ? <Text style={st.body}>{str(j.reason)}</Text> : null}
              {on ? (
                <View style={{ gap: 8, marginTop: 4 }}>
                  {Object.keys(obj(j.breakdown)).length ? (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                      {Object.entries(obj(j.breakdown)).map(([k, v]) => (
                        <Text key={k} style={st.chip}>
                          {k} {fmt(v)}
                        </Text>
                      ))}
                    </View>
                  ) : null}
                  {j.whyNot ? <Text style={st.dim}>Why not: {str(j.whyNot)}</Text> : null}
                  <Buttons actions={actions} run={(a) => (a.say ? say(a.say) : run(a))} />
                </View>
              ) : null}
            </Pressable>
          );
        }}
      />
    </View>
  );
}

function Table({ d }: { d: Obj }) {
  const columns = arr(d.columns).map(obj);
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const [q, setQ] = useState('');
  const [all, setAll] = useState(false);
  const rows = useMemo(() => {
    let r = arr(d.rows).map(obj);
    if (q)
      r = r.filter((x) =>
        Object.values(x).some((v) => str(v).toLowerCase().includes(q.toLowerCase())),
      );
    if (sort)
      r = [...r].sort((a, b) => {
        const x = a[sort.key];
        const y = b[sort.key];
        return (
          (typeof x === 'number' && typeof y === 'number' ? x - y : str(x).localeCompare(str(y))) *
          sort.dir
        );
      });
    return r;
  }, [d.rows, q, sort]);
  const n = typeof d.show === 'number' ? d.show : 8;
  const shown = all ? rows : rows.slice(0, n);
  const totals = obj(d.totals);
  const cell = (col: Obj, v: unknown, head = false) => {
    const num = typeof v === 'number';
    const tone = col.tone && num ? (v < 0 ? c.red : v > 0 ? c.green : undefined) : undefined;
    return (
      <Text
        style={[
          st.td,
          head && { color: c.ink, fontWeight: '600' },
          (col.align === 'right' || num) && { textAlign: 'right' },
          tone ? { color: tone } : null,
        ]}
        numberOfLines={2}
      >
        {fmt(v, col.format)}
      </Text>
    );
  };
  return (
    <View style={{ gap: 8 }}>
      {arr(d.rows).length > 8 ? (
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder="Search"
          placeholderTextColor={c.ink4}
          style={st.search}
        />
      ) : null}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ minWidth: '100%' }}
      >
        <View style={{ flex: 1 }}>
          <View style={[st.tr, { borderBottomColor: c.ruleStrong }]}>
            {columns.map((col) => (
              <Pressable
                key={str(col.key)}
                style={st.th}
                onPress={() =>
                  setSort((s) => ({
                    key: str(col.key),
                    dir: s?.key === col.key && s?.dir === 1 ? -1 : 1,
                  }))
                }
              >
                <Text
                  style={[
                    st.thText,
                    (col.align === 'right' ||
                      typeof obj(arr(d.rows)[0])[str(col.key)] === 'number') && {
                      textAlign: 'right',
                    },
                  ]}
                >
                  {str(col.label ?? col.key)}
                  {sort?.key === col.key ? (sort?.dir === 1 ? ' ↑' : ' ↓') : ''}
                </Text>
              </Pressable>
            ))}
          </View>
          {shown.map((r, i) => (
            <View key={i} style={st.tr}>
              {columns.map((col) => (
                <View key={str(col.key)} style={st.tdBox}>
                  {cell(col, r[str(col.key)])}
                </View>
              ))}
            </View>
          ))}
          {Object.keys(totals).length ? (
            <View style={[st.tr, { borderBottomWidth: 0 }]}>
              {columns.map((col, i) => (
                <View key={str(col.key)} style={st.tdBox}>
                  {cell(col, i === 0 ? (totals.label ?? 'Total') : totals[str(col.key)], true)}
                </View>
              ))}
            </View>
          ) : null}
        </View>
      </ScrollView>
      {rows.length > n ? (
        <Pressable onPress={() => setAll(!all)} hitSlop={6}>
          <Text style={st.link}>{all ? 'Show fewer' : `Show all ${rows.length}`}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const PALETTE = ['#e07a52', '#8db5a1', '#d6b36a', '#8fa6d6', '#c48bb5', '#9a9a8f'];

function Chart({ d }: { d: Obj }) {
  const type = str(d.type) || 'line';
  const ranges = obj(d.ranges);
  const names = Object.keys(ranges);
  const [range, setRange] = useState(str(d.range) || names[0] || '');
  const header =
    d.value !== undefined ? (
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
        <Text style={st.big}>{fmt(d.value, d.format)}</Text>
        {d.delta ? (
          <Text style={[st.dim, { color: toneOf(d.delta) ?? c.ink3 }]}>{str(d.delta)}</Text>
        ) : null}
      </View>
    ) : null;
  if (type === 'hbar' || type === 'donut') {
    const items = arr(d.items).map(obj);
    const total = items.reduce((s, x) => s + (Number(x.value) || 0), 0);
    const max = Math.max(
      ...items.map((x) =>
        Math.max(Number(x.value) || 0, Number(x.target) || 0, Number(x.max) || 0),
      ),
      1,
    );
    return (
      <View style={{ gap: 10 }}>
        {header}
        {items.map((x, i) => {
          const v = Number(x.value) || 0;
          const over = typeof x.max === 'number' && v > x.max;
          const w = type === 'donut' ? (100 * v) / (total || 1) : (100 * v) / max;
          return (
            <View key={str(x.label)} style={{ gap: 4 }}>
              <View style={{ flexDirection: 'row' }}>
                <Text style={[st.body, { flex: 1 }]}>{str(x.label)}</Text>
                <Text style={[st.body, over && { color: c.red }]}>
                  {fmt(v, d.format)}
                  {type === 'donut' ? `  ${Math.round(w)}%` : ''}
                </Text>
              </View>
              <View style={st.track}>
                <View
                  style={[
                    st.fill,
                    {
                      width: `${w}%`,
                      backgroundColor: over ? c.red : type === 'donut' ? PALETTE[i % 6] : c.accent,
                    },
                  ]}
                />
                {typeof x.target === 'number' ? (
                  <View style={[st.tick, { left: `${(100 * x.target) / max}%` }]} />
                ) : null}
              </View>
              {x.note ? <Text style={st.dim}>{str(x.note)}</Text> : null}
            </View>
          );
        })}
      </View>
    );
  }
  const rawSeries = range && ranges[range] ? ranges[range] : d.series;
  const series = (
    Array.isArray(rawSeries) && Array.isArray(rawSeries[0])
      ? [{ name: '', points: rawSeries }]
      : arr(rawSeries)
  ).map(obj);
  return (
    <View style={{ gap: 10 }}>
      {header}
      {names.length ? (
        <View style={{ flexDirection: 'row', gap: 6 }}>
          {names.map((n) => (
            <Pressable
              key={n}
              onPress={() => setRange(n)}
              style={[st.seg, range === n && { backgroundColor: c.select }]}
            >
              <Text style={[st.dim, range === n && { color: c.ink }]}>{n}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      <Plot series={series} type={type} d={d} />
      {series.length > 1 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
          {series.map((s, i) => (
            <View key={str(s.name)} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <View
                style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: PALETTE[i % 6] }}
              />
              <Text style={st.dim}>{str(s.name)}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** Line or bar chart, drawn as SVG (react-native-svg: the same on the web and in the app). */
function Plot({ series, type, d }: { series: Obj[]; type: string; d: Obj }) {
  const [tip, setTip] = useState<string>('');
  if (!series.length) return null;
  const pts = series.map((s) => arr(s.points).map((p) => arr(p)));
  const labels = (pts[0] ?? []).map((p) => str(p[0]));
  const values = pts
    .flat()
    .map((p) => p[1])
    .filter((v): v is number => typeof v === 'number');
  if (typeof d.target === 'number') values.push(d.target);
  let lo = Math.min(...values);
  const hi = Math.max(...values);
  if (type === 'bar' || d.zero) lo = Math.min(0, lo);
  const W = 600;
  const H = 180;
  const P = 8;
  const n = Math.max(labels.length, 1);
  const x = (i: number) =>
    type === 'bar' ? P + ((i + 0.5) * (W - 2 * P)) / n : P + (i * (W - 2 * P)) / Math.max(n - 1, 1);
  const y = (v: number) => H - P - ((v - lo) * (H - 2 * P)) / (hi - lo || 1);
  const kids: ReactNode[] = [];
  pts.forEach((sp, si) => {
    const color = PALETTE[si % 6];
    const dashed = !!obj(series[si]).projected;
    if (type === 'bar') {
      const bw = ((W - 2 * P) / n / pts.length) * 0.7;
      sp.forEach((p, i) => {
        if (typeof p[1] !== 'number') return;
        const last = d.highlightLast && i === sp.length - 1;
        const tipText = `${str(p[0])}: ${fmt(p[1], d.format)}`;
        kids.push(
          <Rect
            key={`${si}-${i}`}
            {...{
              x: x(i) - (bw * pts.length) / 2 + si * bw,
              y: Math.min(y(p[1]), y(0)),
              width: bw,
              height: Math.abs(y(p[1]) - y(0)),
              rx: 3,
              fill: color,
              opacity: d.highlightLast && !last ? 0.45 : 1,
            }}
            onPress={() => setTip(tipText)}
          />,
        );
      });
    } else {
      const path = sp
        .map((p, i) =>
          typeof p[1] === 'number'
            ? `${i && typeof sp[i - 1]?.[1] === 'number' ? 'L' : 'M'}${x(i)},${y(p[1])}`
            : '',
        )
        .join('');
      kids.push(
        <Path
          key={`l${si}`}
          d={path}
          fill="none"
          stroke={color}
          strokeWidth={2.5}
          {...(dashed ? { strokeDasharray: '6 5' } : {})}
          strokeLinejoin="round"
        />,
      );
      sp.forEach((p, i) => {
        if (typeof p[1] !== 'number') return;
        const tipText = `${str(p[0])}: ${fmt(p[1], d.format)}`;
        kids.push(
          <Circle
            key={`${si}-${i}`}
            cx={x(i)}
            cy={y(p[1])}
            r={9}
            fill="transparent"
            onPress={() => setTip(tipText)}
          />,
        );
      });
    }
  });
  if (typeof d.target === 'number')
    kids.push(
      <Line
        key="target"
        x1={P}
        x2={W - P}
        y1={y(d.target)}
        y2={y(d.target)}
        stroke="#8a877f"
        strokeDasharray="4 4"
        opacity={0.7}
      />,
    );
  return (
    <View style={{ gap: 4 }}>
      <Svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ aspectRatio: W / H }}>
        {kids}
      </Svg>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={st.axis}>{labels[0]}</Text>
        <Text style={st.axis}>{tip || (d.targetLabel ? str(d.targetLabel) : '')}</Text>
        <Text style={st.axis}>{labels[labels.length - 1]}</Text>
      </View>
    </View>
  );
}

function Stats({ d }: { d: Obj }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
      {arr(d.items)
        .map(obj)
        .map((s) => (
          <View key={str(s.label)} style={st.tile}>
            <Text style={st.dim}>{str(s.label)}</Text>
            <Text style={st.big}>{fmt(s.value, s.format ?? d.format)}</Text>
            {s.delta || s.sub ? (
              <Text style={[st.dim, { color: toneOf(s.delta) ?? c.ink4 }]}>
                {[typeof s.delta === 'object' ? str(obj(s.delta).text) : str(s.delta), str(s.sub)]
                  .filter(Boolean)
                  .join(' ')}
              </Text>
            ) : null}
          </View>
        ))}
    </View>
  );
}

function Kv({ d, say }: { d: Obj; say: (t: string) => void }) {
  const items = arr(d.items).map((x) =>
    Array.isArray(x) ? { label: x[0], value: x[1] } : obj(x),
  ) as Obj[];
  return (
    <View>
      <More
        items={items}
        show={d.show}
        render={(x, i) => (
          <Pressable
            key={`${str(x.label)}${i}`}
            disabled={!x.say}
            onPress={() => say(str(x.say))}
            style={[st.kv, i === items.length - 1 && { borderBottomWidth: 0 }]}
          >
            <Text style={[st.dim, { flex: 1 }]}>{str(x.label)}</Text>
            <Text style={[st.body, { color: c.ink, flexShrink: 1, textAlign: 'right' }]}>
              {fmt(x.value, x.format ?? d.format)}
            </Text>
            {x.say ? <Ionicons name="chevron-forward" size={14} color={c.ink4} /> : null}
          </Pressable>
        )}
      />
    </View>
  );
}

function Progress({ d }: { d: Obj }) {
  return (
    <View style={{ gap: 12 }}>
      {arr(d.items)
        .map(obj)
        .map((x) => {
          if (d.style === 'steps') {
            const steps = Number(x.steps) || 1;
            const cur = Number(x.current) || 0;
            return (
              <View key={str(x.label)} style={{ gap: 6 }}>
                <Text style={st.body}>
                  {str(x.label)} · {cur} of {steps}
                </Text>
                <View style={{ flexDirection: 'row', gap: 4 }}>
                  {Array.from({ length: steps }, (_, i) => (
                    <View
                      key={i}
                      style={[st.track, { flex: 1 }, i < cur && { backgroundColor: c.accent }]}
                    />
                  ))}
                </View>
              </View>
            );
          }
          const v = Number(x.value) || 0;
          const max = Number(x.max) || 1;
          const over = v > max;
          const format = x.format ?? d.format;
          return (
            <View key={str(x.label)} style={{ gap: 6 }}>
              <View style={{ flexDirection: 'row' }}>
                <Text style={[st.body, { flex: 1, color: c.ink }]}>{str(x.label)}</Text>
                <Text style={[st.body, over && { color: c.red }]}>
                  {fmt(v, format)} of {fmt(max, format)}
                  {x.suffix ? ` ${str(x.suffix)}` : ''}
                </Text>
              </View>
              <View style={st.track}>
                <View
                  style={[
                    st.fill,
                    { width: `${Math.min(100, (100 * v) / max)}%` },
                    over && { backgroundColor: c.red },
                  ]}
                />
              </View>
              {x.note ? <Text style={st.dim}>{str(x.note)}</Text> : null}
            </View>
          );
        })}
    </View>
  );
}

function List({ d, say }: { d: Obj; say: (t: string) => void }) {
  return (
    <View>
      <More
        items={arr(d.items).map(obj)}
        show={d.show}
        render={(x, i) => (
          <Pressable
            key={`${str(x.title)}${i}`}
            disabled={!x.say}
            onPress={() => say(str(x.say))}
            style={[st.kv, { gap: 12 }]}
          >
            <View style={st.initials}>
              <Text style={st.initialsText}>
                {str(x.initials) ||
                  str(x.title)
                    .split(/\s+/)
                    .slice(0, 2)
                    .map((w) => w[0])
                    .join('')
                    .toUpperCase()}
              </Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[st.body, { color: c.ink }]}>{str(x.title)}</Text>
              {x.subtitle ? <Text style={st.dim}>{str(x.subtitle)}</Text> : null}
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              {x.value !== undefined ? (
                <Text style={[st.body, { color: c.ink }]}>
                  {fmt(x.value, x.format ?? d.format)}
                </Text>
              ) : null}
              {x.sub ? <Text style={st.dim}>{str(x.sub)}</Text> : null}
            </View>
          </Pressable>
        )}
      />
    </View>
  );
}

function Files({ d }: { d: Obj }) {
  return (
    <View style={{ gap: 8 }}>
      <More
        items={arr(d.items).map(obj)}
        show={d.show}
        render={(x, i) => (
          <View key={`${str(x.name)}${i}`} style={[st.kv, { gap: 12 }]}>
            <Ionicons name="document-text-outline" size={22} color={c.ink3} />
            <View style={{ flex: 1 }}>
              <Text style={[st.body, { color: c.ink }]}>{str(x.name)}</Text>
              <Text style={st.dim}>
                {[x.type, x.size, x.meta].filter(Boolean).map(str).join(' · ')}
              </Text>
            </View>
            {x.url && /^https?:/.test(str(x.url)) ? (
              <Pressable onPress={() => void Linking.openURL(str(x.url))} hitSlop={6}>
                <Text style={st.link}>Open</Text>
              </Pressable>
            ) : null}
          </View>
        )}
      />
    </View>
  );
}

function Controls({ d, say }: { d: Obj; say: (t: string) => void }) {
  const fill = (tpl: unknown, value: string, raw: unknown, label: unknown) =>
    str(tpl)
      .replace(/\{value\}/g, value)
      .replace(/\{raw\}/g, str(raw))
      .replace(/\{label\}/g, str(label));
  return (
    <View style={{ gap: 14 }}>
      {arr(d.items)
        .map(obj)
        .map((x, i) => {
          const key = `${str(x.label)}${i}`;
          switch (x.type) {
            case 'toggle':
              return (
                <View key={key} style={[st.kv, { borderBottomWidth: 0 }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={[st.body, { color: c.ink }]}>{str(x.label)}</Text>
                    {x.sub ? <Text style={st.dim}>{str(x.sub)}</Text> : null}
                  </View>
                  <Pressable
                    onPress={() =>
                      say(
                        str(x.on ? x.sayOff : x.sayOn) ||
                          `Turn ${x.on ? 'off' : 'on'} ${str(x.label)}`,
                      )
                    }
                    style={[st.switch, !!x.on && { backgroundColor: c.accent }]}
                  >
                    <View style={[st.knob, !!x.on && { alignSelf: 'flex-end' }]} />
                  </Pressable>
                </View>
              );
            case 'segmented':
              return (
                <View key={key} style={{ gap: 6 }}>
                  <Text style={st.dim}>{str(x.label)}</Text>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    {arr(x.options).map((o) => (
                      <Pressable
                        key={str(o)}
                        onPress={() => say(fill(x.say, str(o), o, x.label))}
                        style={[st.seg, x.value === o && { backgroundColor: c.select }]}
                      >
                        <Text style={[st.dim, x.value === o && { color: c.ink }]}>{str(o)}</Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
              );
            case 'slider':
            case 'stepper':
              return (
                <Stepper
                  key={key}
                  x={x}
                  onSet={(v) => say(fill(x.say, `${fmt(v, x.format)}${str(x.unit)}`, v, x.label))}
                />
              );
            case 'checklist':
              return (
                <View key={key} style={{ gap: 6 }}>
                  {x.label ? <Text style={st.dim}>{str(x.label)}</Text> : null}
                  {arr(x.items)
                    .map(obj)
                    .map((it) => (
                      <Pressable
                        key={str(it.label)}
                        onPress={() => say(`${it.checked ? 'Untick' : 'Tick'} ${str(it.label)}`)}
                        style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}
                      >
                        <Ionicons
                          name={it.checked ? 'checkbox' : 'square-outline'}
                          size={20}
                          color={it.checked ? c.accent : c.ink3}
                        />
                        <Text style={st.body}>{str(it.label)}</Text>
                      </Pressable>
                    ))}
                </View>
              );
            default:
              return null;
          }
        })}
    </View>
  );
}

function Stepper({ x, onSet }: { x: Obj; onSet: (v: number) => void }) {
  const step = Number(x.step) || 1;
  const [v, setV] = useState(Number(x.value) || 0);
  const clamp = (n: number) =>
    Math.min(Number(x.max ?? Infinity), Math.max(Number(x.min ?? -Infinity), n));
  return (
    <View style={[st.kv, { borderBottomWidth: 0, gap: 10 }]}>
      <Text style={[st.body, { flex: 1, color: c.ink }]}>{str(x.label)}</Text>
      <Pressable onPress={() => setV(clamp(v - step))} hitSlop={6}>
        <Ionicons name="remove-circle-outline" size={24} color={c.ink3} />
      </Pressable>
      <Text style={[st.body, { color: c.ink, minWidth: 56, textAlign: 'center' }]}>
        {fmt(v, x.format)}
        {str(x.unit)}
      </Text>
      <Pressable onPress={() => setV(clamp(v + step))} hitSlop={6}>
        <Ionicons name="add-circle-outline" size={24} color={c.ink3} />
      </Pressable>
      <Pressable onPress={() => onSet(v)} style={st.btn}>
        <Text style={st.btnText}>Set</Text>
      </Pressable>
    </View>
  );
}

/** An app's approval: its facts; Approve / Deny (act buttons) decide it in the app and the card redraws. */
function Approval({ d }: { d: Obj }) {
  return (
    <View style={{ gap: 8 }}>
      {d.detail ? <Text style={st.body}>{str(d.detail)}</Text> : null}
      {arr(d.rows).map((r) => {
        const [k, v] = arr(r);
        return (
          <View key={str(k)} style={st.kv}>
            <Text style={[st.dim, { flex: 1 }]}>{str(k)}</Text>
            <Text style={[st.body, { color: c.ink }]}>{str(v)}</Text>
          </View>
        );
      })}
      {d.state ? (
        <Text style={[st.dim, { color: d.state === 'approved' ? c.green : c.red }]}>
          {d.state === 'approved' ? 'Approved' : 'Denied'}
        </Text>
      ) : d.expires ? (
        <Text style={st.dim}>Waiting for you · expires {str(d.expires)}</Text>
      ) : null}
    </View>
  );
}

const st = StyleSheet.create({
  card: {
    backgroundColor: c.card,
    borderWidth: shape.bw,
    borderColor: c.border,
    borderRadius: 18,
    padding: 16,
    gap: 12,
  },
  app: {
    fontFamily: f.ui,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1,
    textTransform: 'uppercase',
    color: c.accent,
  },
  module: { fontFamily: f.ui, fontSize: 11, color: c.ink3 },
  title: { fontFamily: f.ui, fontSize: 17, fontWeight: '600', color: c.ink },
  big: { fontFamily: f.ui, fontSize: 24, fontWeight: '700', color: c.ink },
  body: { fontFamily: f.body, fontSize: 15, lineHeight: 22, color: c.ink2 },
  dim: { fontFamily: f.body, fontSize: 13, lineHeight: 19, color: c.ink4 },
  axis: { fontFamily: f.ui, fontSize: 11, color: c.ink4 },
  link: { fontFamily: f.ui, fontSize: 14, fontWeight: '600', color: c.link },
  row: { paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: c.rule, gap: 6 },
  rowTitle: { fontFamily: f.body, fontSize: 16, fontWeight: '500', color: c.ink },
  score: {
    minWidth: 40,
    height: 28,
    borderRadius: 14,
    backgroundColor: c.hot,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  scoreText: { fontFamily: f.ui, fontSize: 14, fontWeight: '700', color: c.accent },
  chip: {
    fontFamily: f.ui,
    fontSize: 12,
    color: c.ink3,
    borderWidth: 1,
    borderColor: c.ruleStrong,
    borderRadius: 999,
    paddingVertical: 3,
    paddingHorizontal: 9,
  },
  btn: {
    borderWidth: 1.5,
    borderColor: c.ruleStrong,
    borderRadius: 999,
    paddingVertical: 7,
    paddingHorizontal: 14,
  },
  btnText: { fontFamily: f.ui, fontSize: 14, fontWeight: '600', color: c.ink },
  tr: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: c.rule },
  th: { flex: 1, minWidth: 104, paddingVertical: 8, paddingRight: 12 },
  thText: { fontFamily: f.ui, fontSize: 13, fontWeight: '600', color: c.ink3 },
  tdBox: { flex: 1, minWidth: 104, paddingVertical: 9, paddingRight: 12 },
  td: { fontFamily: f.body, fontSize: 14, lineHeight: 20, color: c.ink2 },
  search: {
    fontFamily: f.ui,
    fontSize: 14,
    color: c.ink,
    backgroundColor: c.tint,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  track: { height: 8, borderRadius: 4, backgroundColor: c.select },
  fill: { height: 8, borderRadius: 4, backgroundColor: c.accent },
  tick: { position: 'absolute', top: -2, width: 2, height: 12, backgroundColor: c.ink },
  tile: {
    flexGrow: 1,
    flexBasis: '45%',
    backgroundColor: c.tint,
    borderRadius: 14,
    padding: 12,
    gap: 2,
  },
  kv: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: c.rule,
  },
  initials: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: c.select,
    alignItems: 'center',
    justifyContent: 'center',
  },
  initialsText: { fontFamily: f.ui, fontSize: 13, fontWeight: '600', color: c.ink2 },
  seg: {
    paddingVertical: 5,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: c.rule,
  },
  switch: { width: 46, height: 28, borderRadius: 14, backgroundColor: c.select, padding: 3 },
  knob: { width: 22, height: 22, borderRadius: 11, backgroundColor: '#fff' },
});
