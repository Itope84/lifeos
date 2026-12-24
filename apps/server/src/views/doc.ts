import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Files } from './store.ts';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const kit = (f: string) => readFileSync(join(here, 'kit', f), 'utf8');
const PREACT = join(dirname(require.resolve('htm/preact')), 'standalone.umd.js');
/** Phosphor's drawings (MIT): the ones a view names travel inside it, since it can't fetch any. */
const ICONS = join(here, '../../node_modules/@phosphor-icons/core/assets');
let names: Set<string> | undefined;
export const iconNames = () =>
  (names ??= new Set(readdirSync(join(ICONS, 'regular')).map((f) => f.replace(/\.svg$/, ''))));

/** Runs its own script and style and shows pictures LifeOS hands it. Nothing else: no network, frames or forms. */
export const VIEW_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob: lifeos-img:; font-src data:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'; webrtc 'block'";

function iconSet(source: string): Record<string, string> {
  const all = iconNames();
  const out: Record<string, string> = {};
  const add = (name: string, weight: string) => {
    const f = join(ICONS, weight, weight === 'regular' ? `${name}.svg` : `${name}-${weight}.svg`);
    if (existsSync(f)) out[`${name}/${weight}`] = readFileSync(f, 'utf8');
  };
  const weights = [
    'fill',
    'regular',
    ...['duotone', 'bold', 'light'].filter((w) =>
      new RegExp(`weight=[^>]*\\b${w}\\b`).test(source),
    ),
  ];
  // Any quoted word that is an icon's name comes along, so a map from an app's word to an icon works too.
  const said = new Set(
    [...source.matchAll(/['"`]([a-z][a-z0-9-]{1,40})['"`]/g)].map((m) => m[1] as string),
  );
  for (const n of said)
    if (all.has(n))
      for (const w of /^(check|x|plus|minus|power|caret-.*|arrow-.*)$/.test(n) ? ['bold'] : weights)
        add(n, w);
  for (const [n, w] of [
    ['lock-simple', 'fill'],
    ['plugs', 'fill'],
    ['minus', 'bold'],
    ['plus', 'bold'],
    ['check', 'bold'],
    ['x', 'bold'],
    ['x', 'fill'],
    ['check-circle', 'duotone'],
    ['circle', 'fill'],
  ] as const)
    add(n, w);
  return out;
}

const inScript = (s: string) => s.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');

/** Stands for a one-off word the app around a live block puts in: proof a message came through the runtime. */
export const BLOCK_KEY = 'LIFEOS_BLOCK_KEY';

/** The whole page: the policy, the runtime (ahead of anything the view does), the kit, then the view. */
export function viewDoc({ recipe, html }: Files, extra = ''): string {
  return page(recipe.tint, html, kit('kit.css'), { extra });
}

type Theme = 'light' | 'dark';
/** Light or dark as the app is, which may not be how the device is set, so the media query can't decide. */
const fixed = (s: string, theme: Theme) =>
  s
    .replace(
      /\(\s*prefers-color-scheme:\s*(dark|light)\s*\)/g,
      (_, want) => `(min-width: ${want === theme ? 0 : 99999}px)`,
    )
    .replace(/color-scheme:\s*light dark/g, `color-scheme: ${theme}`);

/** The same page for the web and Android apps, which pick light or dark themselves; on the web it sits in a frame. */
export function themedDoc({ recipe, html }: Files, theme: Theme): string {
  return page(recipe.tint, fixed(html, theme), fixed(kit('kit.css'), theme), { key: BLOCK_KEY });
}

/** A live block: the same page, drawn as part of a chat. No ground of its own, and as tall as what's in it. */
export function blockDoc({ recipe, html }: Files, theme: Theme, extra = ''): string {
  const css = fixed(kit('kit.css') + kit('inline.css'), theme);
  return page(recipe.tint, fixed(html, theme), css, { extra, key: BLOCK_KEY, inline: true });
}

function page(
  tint: string,
  html: string,
  css: string,
  { extra = '', key = '', inline = false },
): string {
  const icons = JSON.stringify(iconSet(html)).replace(/</g, '\\u003c');
  const own = /^#[0-9a-f]{6}$/i.test(tint) ? tint : '#c0582f';
  return `<!doctype html><html lang="en"${inline ? ' data-inline="1"' : ''}><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${VIEW_CSP}"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover"><style>:root{--tint0:${own}}
${css}</style>${extra}<script${key ? ` data-key="${key}"` : ''}>${inScript(kit('runtime.js'))}</script><script>window.__icons=${icons};${inScript(readFileSync(PREACT, 'utf8'))}</script><script>${inScript(kit('kit.js'))}</script></head><body><div id="app"></div>
${html}
</body></html>`;
}
