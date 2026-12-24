// The lesson code the iPhone runs in JavaScriptCore (scripts/build-lesson-js.sh bundles this into
// apps/ios/LifeOS/Resources/lesson.js): the same YAML reading, models and sim maths as the web, so a steps,
// cases or sim block works out the same on both. The iPhone draws the results natively (LessonBlocks.swift).
import { evalExpr, parseExpr } from './expr.js';
import { fmt, lessonBlock } from './lesson';

type Value = number | string | boolean;
const parsed: Record<string, ReturnType<typeof parseExpr>> = {};

(globalThis as unknown as Record<string, unknown>).LifeOSLesson = {
  /** A block's model as JSON, or "null" when its YAML can't be read or has nothing usable. */
  block: (kind: 'steps' | 'cases' | 'sim', body: string) => JSON.stringify(lessonBlock(kind, body)),
  /** One expression in a scope; NaN when it fails, as the web's calc(). */
  calc: (src: string, scope: Record<string, Value>): Value => {
    try {
      parsed[src] ??= parseExpr(src);
      return evalExpr(parsed[src], scope) as Value;
    } catch {
      return Number.NaN;
    }
  },
  fmt: (v: Value, digits?: number, unit?: string | null) => fmt(v, digits ?? 2, unit ?? null),
};
