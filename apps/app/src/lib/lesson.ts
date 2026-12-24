// Lesson blocks (steps, cases, sim): reading their YAML and the sim's maths.
import { parse as parseYaml } from 'yaml';
import type { ExprNode, ExprValue } from './expr.js';
import { evalExpr, parseExpr } from './expr.js';

export type Warn = (message: string) => void;
export type { ExprValue };

// ---------- YAML, tolerant ----------

const OWN_SYNTAX = /^(["'[{|>&*!%@`]|-\s*$)/;
const BLOCK_SCALAR = /^[|>][+-]?\d*\s*$/;
const SAFE_SCALAR = /^(-?\d+(\.\d+)?|true|false|null|~)$/i;

/**
 * Repair the usual slips: tabs, and plain text values holding a colon, `#` or a leading dash. Lines inside a
 * block scalar (`|`) are left alone.
 */
export function repairYaml(text: string): string {
  const lines = text.replace(/\t/g, '  ').split('\n');
  let blockIndent: number | null = null;
  return lines
    .map((line) => {
      const indent = line.length - line.trimStart().length;
      if (blockIndent !== null) {
        if (!line.trim() || indent > blockIndent) return line;
        blockIndent = null;
      }
      const m = /^(\s*(?:-\s+)*)([A-Za-z_][\w-]*):[ \t]+(.*?)\s*$/.exec(line);
      if (!m) return line;
      const [, head = '', key = '', value = ''] = m;
      if (BLOCK_SCALAR.test(value)) {
        blockIndent = indent;
        return line;
      }
      if (!value || OWN_SYNTAX.test(value) || SAFE_SCALAR.test(value)) return line;
      return `${head}${key}: "${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
    })
    .join('\n');
}

export type YamlResult = { ok: true; value: Record<string, unknown> } | { ok: false };

/** Parse a directive body: as written, then repaired. Never throws. */
export function parseDirectiveYaml(body: string): YamlResult {
  for (const text of [body, repairYaml(body)]) {
    try {
      const value = parseYaml(text);
      if (value && typeof value === 'object' && !Array.isArray(value))
        return { ok: true, value: value as Record<string, unknown> };
    } catch {}
  }
  return { ok: false };
}

// ---------- Models ----------

const str = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null;
const list = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v)
    ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
    : [];
export interface StepsModel {
  title: string | null;
  frames: {
    caption: string;
    kind: 'code' | 'mermaid' | 'table' | 'math' | 'text' | null;
    content: string;
    lang: string | null;
    highlight: number[];
  }[];
}

const FRAME_KINDS = ['code', 'mermaid', 'table', 'math', 'text'] as const;

export function normalizeSteps(raw: Record<string, unknown>, w: Warn): StepsModel | null {
  let frames = list(raw.frames)
    .map((f) => {
      const caption = str(f.caption);
      if (!caption) w('steps: a frame has no caption and was dropped');
      const present = FRAME_KINDS.filter(
        (k) => typeof f[k] === 'string' && (f[k] as string).trim(),
      );
      if (present.length > 1) w('steps: a frame has more than one content; kept the first');
      const kind = present[0] ?? null;
      const hl = Array.isArray(f.highlight)
        ? f.highlight.filter((n): n is number => Number.isInteger(n) && n > 0)
        : [];
      return {
        caption: caption ?? '',
        kind,
        content: kind ? (f[kind] as string).replace(/\s+$/, '') : '',
        lang: str(f.lang),
        highlight: hl,
      };
    })
    .filter((f) => f.caption);
  if (!frames.length) {
    w('steps: no usable frames');
    return null;
  }
  if (frames.length < 2) w('steps: fewer than two frames');
  if (frames.length > 12) {
    w('steps: more than twelve frames; the rest were dropped');
    frames = frames.slice(0, 12);
  }
  return { title: str(raw.title), frames };
}

export interface CasesModel {
  title: string | null;
  cases: { name: string; body: string }[];
}

export function normalizeCases(raw: Record<string, unknown>, w: Warn): CasesModel | null {
  let cases = list(raw.cases)
    .map((c) => ({ name: str(c.name), body: str(c.body) }))
    .filter((c): c is { name: string; body: string } => {
      if (!c.name || !c.body) w('cases: a case needs a name and a body; one was dropped');
      return !!c.name && !!c.body;
    });
  if (!cases.length) {
    w('cases: no usable cases');
    return null;
  }
  if (cases.length < 2) w('cases: fewer than two cases');
  if (cases.length > 5) {
    w('cases: more than five cases; the rest were dropped');
    cases = cases.slice(0, 5);
  }
  return { title: str(raw.title), cases };
}

export type SimInput =
  | {
      id: string;
      label: string;
      kind: 'slider';
      min: number;
      max: number;
      step: number;
      value: number;
      unit: string | null;
    }
  | {
      id: string;
      label: string;
      kind: 'choice';
      options: { value: number | string; label: string }[];
      value: number | string;
    }
  | { id: string; label: string; kind: 'toggle'; value: boolean };

export type SimOutput =
  | { kind: 'number'; label: string; value: string; unit: string | null; digits: number }
  | { kind: 'bar'; label: string; value: string; max: string }
  | {
      kind: 'table';
      label: string;
      rows: { var: string; from: number; to: number; step: number };
      columns: { label: string; value: string }[];
    }
  | {
      kind: 'line';
      label: string;
      x: { var: string; from: number; to: number; steps: number; label: string | null };
      y: string;
      yLabel: string | null;
    };

export interface SimModel {
  title: string | null;
  describe: string;
  inputs: SimInput[];
  compute: { name: string; expr: string }[];
  outputs: SimOutput[];
  presets: {
    name: string;
    set: Record<string, number | string | boolean>;
    note: string;
    surprise: boolean;
  }[];
}

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

function goodExpr(src: unknown, scope: Record<string, ExprValue>): string | null {
  if (typeof src !== 'string' && typeof src !== 'number') return null;
  const s = String(src);
  try {
    evalExpr(parseExpr(s), scope);
    return s;
  } catch {
    return null;
  }
}

export function normalizeSim(raw: Record<string, unknown>, w: Warn): SimModel | null {
  const describe = str(raw.describe) ?? str(raw.title) ?? '';
  if (!str(raw.describe)) w('sim: no describe sentence');
  const inputs: SimInput[] = [];
  for (const i of list(raw.inputs).slice(0, 4)) {
    const id = str(i.id);
    const label = str(i.label) ?? id;
    if (!id || !NAME.test(id) || !label) {
      w('sim: an input has no valid id or label and was dropped');
      continue;
    }
    if (i.kind === 'slider') {
      const min = num(i.min, 0);
      const max = num(i.max, 100);
      inputs.push({
        id,
        label,
        kind: 'slider',
        min,
        max: max > min ? max : min + 1,
        step: num(i.step, 1) || 1,
        value: Math.min(Math.max(num(i.value, min), min), max),
        unit: str(i.unit),
      });
    } else if (i.kind === 'choice') {
      const options = list(i.options)
        .map((o) => ({
          value: (typeof o.value === 'number' || typeof o.value === 'string' ? o.value : null) as
            | number
            | string
            | null,
          label: str(o.label) ?? str(o.value),
        }))
        .filter(
          (o): o is { value: number | string; label: string } => o.value !== null && !!o.label,
        );
      if (!options.length) {
        w(`sim: input ${id} has no options and was dropped`);
        continue;
      }
      const first = options[0] as { value: number | string };
      const value = options.some((o) => o.value === i.value)
        ? (i.value as number | string)
        : first.value;
      inputs.push({ id, label, kind: 'choice', options, value });
    } else if (i.kind === 'toggle') {
      inputs.push({ id, label, kind: 'toggle', value: i.value === true });
    } else w(`sim: input ${id} has an unknown kind and was dropped`);
  }
  if (!inputs.length) {
    w('sim: no usable inputs');
    return null;
  }
  const scope: Record<string, ExprValue> = {};
  for (const i of inputs) scope[i.id] = i.value;
  const compute: { name: string; expr: string }[] = [];
  const cmp =
    raw.compute && typeof raw.compute === 'object' ? (raw.compute as Record<string, unknown>) : {};
  for (const [name, src] of Object.entries(cmp)) {
    const expr = NAME.test(name) ? goodExpr(src, scope) : null;
    if (expr === null) {
      w(`sim: compute "${name}" does not work and was dropped`);
      continue;
    }
    compute.push({ name, expr });
    scope[name] = evalExpr(parseExpr(expr), scope);
  }
  const outputs: SimOutput[] = [];
  for (const o of list(raw.outputs).slice(0, 4)) {
    const label = str(o.label) ?? '';
    const bad = (why: string) => w(`sim: output "${label}" ${why} and was dropped`);
    if (o.kind === 'number') {
      const value = goodExpr(o.value, scope);
      if (value === null) bad('has a bad expression');
      else
        outputs.push({
          kind: 'number',
          label,
          value,
          unit: str(o.unit),
          digits: Math.min(Math.max(num(o.digits, 2), 0), 8),
        });
    } else if (o.kind === 'bar') {
      const value = goodExpr(o.value, scope);
      const max = goodExpr(o.max, scope);
      if (value === null || max === null) bad('has a bad expression');
      else outputs.push({ kind: 'bar', label, value, max });
    } else if (o.kind === 'table') {
      const r = (o.rows ?? {}) as Record<string, unknown>;
      const v = str(r.var);
      const cols = list(o.columns);
      if (!v || !NAME.test(v) || !cols.length) {
        bad('is missing rows or columns');
        continue;
      }
      const step = num(r.step, 1) || 1;
      const from = num(r.from, 0);
      const to = Math.min(num(r.to, from), from + step * 19);
      const sc = { ...scope, [v]: from };
      const columns = cols
        .map((c) => ({ label: str(c.label) ?? '', value: goodExpr(c.value, sc) }))
        .filter((c): c is { label: string; value: string } => c.value !== null);
      if (!columns.length) bad('has no working column');
      else outputs.push({ kind: 'table', label, rows: { var: v, from, to, step }, columns });
    } else if (o.kind === 'line') {
      const x = (o.x ?? {}) as Record<string, unknown>;
      const v = str(x.var);
      if (!v || !NAME.test(v)) {
        bad('has no x variable');
        continue;
      }
      const from = num(x.from, 0);
      const y = goodExpr(o.y, { ...scope, [v]: from });
      if (y === null) bad('has a bad expression');
      else
        outputs.push({
          kind: 'line',
          label,
          x: {
            var: v,
            from,
            to: num(x.to, from + 1),
            steps: Math.min(Math.max(Math.round(num(x.steps, 40)), 2), 200),
            label: str(x.label),
          },
          y,
          yLabel: str(o.y_label),
        });
    } else bad('has an unknown kind');
  }
  if (!outputs.length) {
    w('sim: no output works');
    return null;
  }
  const presets = list(raw.presets)
    .slice(0, 5)
    .map((p) => {
      const set: SimModel['presets'][number]['set'] = {};
      for (const [k, v] of Object.entries((p.set ?? {}) as Record<string, unknown>))
        if (
          inputs.some((i) => i.id === k) &&
          (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean')
        )
          set[k] = v;
      return {
        name: str(p.name) ?? '',
        set,
        note: str(p.note) ?? '',
        surprise: p.surprise === true,
      };
    })
    .filter((p) => {
      if (!p.name) w('sim: a preset has no name and was dropped');
      return !!p.name;
    });
  if (presets.length && !presets.some((p) => p.surprise)) w('sim: no preset is marked surprise');
  if (!presets.length) w('sim: no presets');
  return { title: str(raw.title), describe, inputs, compute, outputs, presets };
}

// ---------- Evaluating a sim (print form, tests) ----------

export type OutputValue =
  | { kind: 'number'; text: string }
  | { kind: 'bar'; value: number; max: number; text: string }
  | { kind: 'table'; header: string[]; rows: string[][] }
  | { kind: 'line'; points: [number, number][] };

export const fmt = (v: ExprValue | undefined, digits = 2, unit?: string | null): string => {
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  if (typeof v === 'string') return v;
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  const s = String(Number(v.toFixed(digits)));
  return unit ? `${s} ${unit}` : s;
};

const safe = (e: ExprNode, scope: Record<string, ExprValue>): ExprValue => {
  try {
    return evalExpr(e, scope);
  } catch {
    return Number.NaN;
  }
};

/** Work out every output for the given input values (missing ones use the model's resting values). */
export function evalSim(model: SimModel, set: Record<string, ExprValue> = {}): OutputValue[] {
  const scope: Record<string, ExprValue> = {};
  for (const i of model.inputs) scope[i.id] = i.id in set ? (set[i.id] as ExprValue) : i.value;
  for (const c of model.compute) scope[c.name] = safe(parseExpr(c.expr), scope);
  const n = (src: string, extra: Record<string, ExprValue> = {}) =>
    safe(parseExpr(src), { ...scope, ...extra });
  return model.outputs.map((o): OutputValue => {
    if (o.kind === 'number') return { kind: 'number', text: fmt(n(o.value), o.digits, o.unit) };
    if (o.kind === 'bar') {
      const value = Number(n(o.value));
      const max = Number(n(o.max));
      return { kind: 'bar', value, max, text: `${fmt(value)} of ${fmt(max)}` };
    }
    if (o.kind === 'table') {
      const rows: string[][] = [];
      for (let x = o.rows.from; x <= o.rows.to + 1e-9 && rows.length < 20; x += o.rows.step)
        rows.push([fmt(x), ...o.columns.map((c) => fmt(n(c.value, { [o.rows.var]: x })))]);
      return { kind: 'table', header: [o.rows.var, ...o.columns.map((c) => c.label)], rows };
    }
    const points: [number, number][] = [];
    for (let k = 0; k <= o.x.steps; k++) {
      const x = o.x.from + ((o.x.to - o.x.from) * k) / o.x.steps;
      const y = Number(n(o.y, { [o.x.var]: x }));
      if (Number.isFinite(y)) points.push([x, y]);
    }
    return { kind: 'line', points };
  });
}

// ---------- One analysed directive ----------

/** A steps, cases or sim block's model, or null when its YAML can't be read or has nothing usable. */
export function lessonBlock(
  kind: 'steps' | 'cases' | 'sim',
  body: string,
): StepsModel | CasesModel | SimModel | null {
  const y = parseDirectiveYaml(body);
  if (!y.ok) return null;
  const w: Warn = () => {};
  return kind === 'steps'
    ? normalizeSteps(y.value, w)
    : kind === 'cases'
      ? normalizeCases(y.value, w)
      : normalizeSim(y.value, w);
}
