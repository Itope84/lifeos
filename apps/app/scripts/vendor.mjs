// Copies the maths (KaTeX) and diagram (Mermaid) libraries into the built app under vendor/. The app loads them
// only when a page has maths or a diagram; the service worker keeps them once fetched.
// Usage: node scripts/vendor.mjs <dist dir>
import { cpSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const dist = process.argv[2];
if (!dist) {
  console.error('usage: node scripts/vendor.mjs <dist dir>');
  process.exit(1);
}
const require = createRequire(import.meta.url);
const katex = join(dirname(require.resolve('katex/package.json')), 'dist');
const mermaid = join(dirname(require.resolve('mermaid/package.json')), 'dist', 'mermaid.min.js');
const out = join(dist, 'vendor');
mkdirSync(join(out, 'katex'), { recursive: true });
cpSync(join(katex, 'katex.min.js'), join(out, 'katex', 'katex.min.js'));
cpSync(join(katex, 'katex.min.css'), join(out, 'katex', 'katex.min.css'));
cpSync(join(katex, 'fonts'), join(out, 'katex', 'fonts'), { recursive: true });
cpSync(mermaid, join(out, 'mermaid.min.js'));
