// Draws the pictures of the views that come with LifeOS (apps/server/src/views/starters/<id>/{light,dark}.jpg) from
// their made-up answers. Run after changing one or the kit: (cd apps/server && npx tsx ../../scripts/view-pictures.mts [id…])
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { drawView } from '../apps/server/src/views/check.ts';
import { starters, ViewStore } from '../apps/server/src/views/store.ts';

const root = join(import.meta.dirname, '../apps/server/src/views/starters');
for (const id of process.argv.length > 2 ? process.argv.slice(2) : starters.ids()) {
  const dir = join(root, id);
  const at = new Date().toISOString();
  const { reads } = JSON.parse(readFileSync(join(dir, 'sample.json'), 'utf8'));
  const answers = Object.fromEntries(
    Object.entries(reads).map(([k, data]) => [
      k,
      data === null
        ? { state: 'failed' as const, at, message: 'Not answering.' }
        : { state: 'ok' as const, at, data },
    ]),
  );
  const out = mkdtempSync(join(tmpdir(), 'view-pictures-'));
  const c = await drawView(ViewStore.readFrom(dir), answers, out, { steps: [], state: {} });
  // From just under the phone's top bar, as the app takes its own (1.5 pixels a point).
  for (const look of ['light', 'dark'])
    execFileSync(
      'ffmpeg',
      ['-y', '-v', 'error', '-i', join(out, `view-${look}.png`)].concat([
        '-vf',
        'crop=iw:min(iw*1.25\\,ih-150):0:150',
        '-q:v',
        '5',
        join(dir, `${look}.jpg`),
      ]),
    );
  rmSync(out, { recursive: true });
  console.log(id, c.errors.length ? c.errors : 'ok');
}
