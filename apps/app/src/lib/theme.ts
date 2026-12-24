import { Appearance, Platform } from 'react-native';

/**
 * Two styles, each light and dark. Original: a warm, quiet look (hairline rules, soft cards). Signals: a
 * little quirky (firm ink borders, a hard offset shadow on what matters most). Colours (and shadows) are CSS
 * variables on the web, so light/dark switch instantly; the style's shapes are fixed at load (changing it reloads).
 */
const darkBase = {
  canvas: '#161614',
  side: '#1b1b19',
  surface: '#1f1f1c',
  card: '#22221f',
  raised: '#262622',
  tint: '#2a2925',
  select: '#33312c',
  rule: '#2c2c28',
  ruleStrong: '#45443f',
  border: '#3a3935',
  ink: '#eceae4',
  ink2: '#cfccc5',
  ink3: '#a3a19a',
  ink4: '#8a887f',
  accent: '#e07a52',
  accentHover: '#e88b66',
  onAccent: '#1a0e08',
  link: '#e8916c',
  hot: '#2e2420',
  hotBorder: '#4a3d35',
  green: '#8db5a1',
  amber: '#e0a75e',
  red: '#e07070',
  shadow: '0px 1px 2px rgba(0,0,0,0.3)',
  shadowMute: '0px 1px 2px rgba(0,0,0,0.3)',
  scrim: 'rgba(0,0,0,0.55)',
};
type Palette = typeof darkBase;
const lightBase: Palette = {
  canvas: '#faf9f7',
  side: '#f3f1ee',
  surface: '#ffffff',
  card: '#ffffff',
  raised: '#ffffff',
  tint: '#f0ede9',
  select: '#ebe5df',
  rule: '#e8e4df',
  ruleStrong: '#d3cec8',
  border: '#e0dbd5',
  ink: '#1d1d1b',
  ink2: '#3a3936',
  ink3: '#6b6a66',
  ink4: '#8f8d88',
  accent: '#c0582f',
  accentHover: '#a94c28',
  onAccent: '#ffffff',
  link: '#9a3d1e',
  hot: '#f6ede9',
  hotBorder: '#e6d3ca',
  green: '#3f7d5f',
  amber: '#a8701f',
  red: '#b84444',
  shadow: '0px 1px 3px rgba(29,29,27,0.08)',
  shadowMute: '0px 1px 3px rgba(29,29,27,0.06)',
  scrim: 'rgba(29,29,27,0.35)',
};
const PALETTES: Record<ThemeStyle, { dark: Palette; light: Palette }> = {
  original: { dark: darkBase, light: lightBase },
  signals: {
    dark: {
      ...darkBase,
      border: '#5e5c56',
      hot: '#33251f',
      hotBorder: '#7a6c62',
      shadow: '3px 3px 0px #0b0b0a',
      shadowMute: '0px 0px 0px transparent',
    },
    light: {
      ...lightBase,
      border: '#1d1d1b',
      hot: '#f3e9e5',
      hotBorder: '#1d1d1b',
      shadow: '4px 4px 0px #1d1d1b',
      shadowMute: '0px 0px 0px transparent',
    },
  },
};

/** The style's shapes. */
const SHAPES = {
  original: { bw: 1, cardRadius: 16, hotShadow: true },
  signals: { bw: 1.5, cardRadius: 18, hotShadow: true },
};

export type ThemeStyle = 'original' | 'signals';
export type ThemeMode = 'system' | 'light' | 'dark';
const web = Platform.OS === 'web' && typeof document !== 'undefined';
const get = (k: string) => (web ? localStorage.getItem(k) : null);

// Inside a phone app's web view (rich blocks, Ops, the Mac browser) the app's own look wins: it passes
// theme and style in the hash, kept for the tab in case the hash is cleared.
const fromApp = (k: 'theme' | 'style') => {
  if (!web) return null;
  const v = new URLSearchParams(location.hash.slice(1)).get(k);
  if (v) sessionStorage.setItem(`lifeos.app${k}`, v);
  return v ?? sessionStorage.getItem(`lifeos.app${k}`);
};
const appTheme = fromApp('theme');
const appStyle = fromApp('style');

export const themeStyle = (): ThemeStyle =>
  (appStyle ?? get('lifeos.style')) === 'signals' ? 'signals' : 'original';
export function themeMode(): ThemeMode {
  const v = appTheme ?? get('lifeos.theme');
  return v === 'light' || v === 'dark' ? v : 'system';
}
export function setThemeMode(mode: ThemeMode) {
  if (!web) return;
  if (mode === 'system') localStorage.removeItem('lifeos.theme');
  else localStorage.setItem('lifeos.theme', mode);
  applyTheme();
}
export function setThemeStyle(style: ThemeStyle) {
  if (!web) return;
  localStorage.setItem('lifeos.style', style);
  location.reload();
}

function isDark() {
  const m = themeMode();
  if (m !== 'system') return m === 'dark';
  if (web) return window.matchMedia('(prefers-color-scheme: dark)').matches;
  return Appearance.getColorScheme() !== 'light';
}
export const scheme = (): 'light' | 'dark' => (isDark() ? 'dark' : 'light');

const style = themeStyle();
const pal = PALETTES[style];

function applyTheme() {
  if (!web) return;
  document.documentElement.dataset.theme = scheme();
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', pal[scheme()].canvas);
}

if (web) {
  const vars = (p: Palette) =>
    Object.entries(p)
      .map(([k, v]) => `--${k}:${v};`)
      .join('');
  const el = document.createElement('style');
  el.textContent = `:root[data-theme="dark"]{${vars(pal.dark)}color-scheme:dark}:root[data-theme="light"]{${vars(pal.light)}color-scheme:light}html,body{background:var(--canvas)}`;
  document.head.appendChild(el);
  applyTheme();
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
}

export const c: Palette = web
  ? (Object.fromEntries(Object.keys(darkBase).map((k) => [k, `var(--${k})`])) as Palette)
  : pal[scheme()];
export const shape = SHAPES[style];

/**
 * Helvetica Neue for headings and the interface (bars, labels, buttons), Avenir Next for reading, Geist where the
 * device lacks them.
 */
const apple =
  Platform.OS === 'ios' ||
  (typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent));
export const f = {
  head: web
    ? '"Helvetica Neue", Geist_600SemiBold, system-ui'
    : apple
      ? 'HelveticaNeue-Bold'
      : 'Geist_600SemiBold',
  body: web
    ? '"Avenir Next", Geist_400Regular, system-ui'
    : apple
      ? 'Avenir Next'
      : 'Geist_400Regular',
  medium: web
    ? '"Avenir Next", Geist_500Medium, system-ui'
    : apple
      ? 'AvenirNext-Medium'
      : 'Geist_500Medium',
  ui: web
    ? '-apple-system, "Helvetica Neue", Geist_500Medium, system-ui'
    : apple
      ? 'HelveticaNeue-Medium'
      : 'Geist_500Medium',
  mono: web ? 'ui-monospace, Menlo, GeistMono_400Regular, monospace' : 'GeistMono_400Regular',
};

/** The current colours as CSS custom properties, for sealed frames (custom blocks) that can't see the page's. */
export function themeCss(): string {
  const p = pal[scheme()];
  return Object.entries(p)
    .map(([k, v]) => `--${k}:${v};`)
    .join('');
}
