import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validate } from '@readme/openapi-parser';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const here = dirname(fileURLToPath(import.meta.url));
const specFile = join(here, '../../../packages/api/lifeos.yaml');
const METHODS = ['get', 'post', 'put', 'patch', 'delete'];

/** `METHOD /path` for each route app.ts registers under /api and the Android version file. */
function serverRoutes(): string[] {
  const src = readFileSync(join(here, 'app.ts'), 'utf8');
  const re = /app\.(get|post|put|patch|delete)\('(\/api\/[^']+|\/android\/version\.json)'/g;
  return [...src.matchAll(re)].map((m) => `${m[1]?.toUpperCase()} ${toOpenApi(m[2] ?? '')}`);
}

/** Hono `:id` becomes `{id}`; the `/file/*` wildcard becomes `{path}`. */
function toOpenApi(path: string): string {
  return path.replace(/\/\*$/, '/{path}').replace(/:(\w+)/g, '{$1}');
}

const spec = parse(readFileSync(specFile, 'utf8')) as {
  paths: Record<string, Record<string, { operationId?: string; tags?: string[] }>>;
};

/** The spec's operations, limited to what the route regex covers (/api/* and version.json). */
function specRoutes(): string[] {
  return Object.entries(spec.paths).flatMap(([path, item]) =>
    path.startsWith('/api/') || path === '/android/version.json'
      ? METHODS.filter((m) => item[m]).map((m) => `${m.toUpperCase()} ${path}`)
      : [],
  );
}

describe('OpenAPI contract', () => {
  it('has an operation for every route in app.ts', () => {
    const have = new Set(specRoutes());
    const missing = serverRoutes().filter((r) => !have.has(r));
    expect(missing, `routes missing from packages/api/lifeos.yaml:\n${missing.join('\n')}`).toEqual(
      [],
    );
  });

  it('has no operation for a route that no longer exists', () => {
    const live = new Set(serverRoutes());
    const stale = specRoutes().filter((r) => !live.has(r));
    expect(stale, `spec operations with no route in app.ts:\n${stale.join('\n')}`).toEqual([]);
  });

  it('gives every operation a unique operationId and a tag', () => {
    const ids: string[] = [];
    for (const item of Object.values(spec.paths))
      for (const m of METHODS) {
        const o = item[m];
        if (!o) continue;
        expect(o.operationId).toMatch(/^[a-z][A-Za-z0-9]*$/);
        expect(o.tags?.length).toBe(1);
        ids.push(o.operationId ?? '');
      }
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
  });

  it('is a valid OpenAPI 3.1 document', async () => {
    const result = await validate(specFile);
    expect(result.valid, JSON.stringify((result as { errors?: unknown }).errors, null, 2)).toBe(
      true,
    );
  });
});
