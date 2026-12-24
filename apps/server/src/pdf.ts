import { execFile } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve, sep } from 'node:path';

const CHROME =
  process.env.LIFEOS_PDF_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
/** No scripts, frames, fonts or network: a page can only show what it carries itself (inline CSS, data: images). */
const CSP =
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; font-src data:">';

/** A path inside the chat folder, resolved through symlinks; throws if it isn't. */
function inside(dir: string, rel: string): string {
  const base = realpathSync(dir);
  const abs = resolve(base, rel);
  let real = abs;
  try {
    real = realpathSync(abs);
  } catch {
    // Not there yet (the output): its folder must be inside.
    real = join(realpathSync(dirname(abs)), abs.slice(dirname(abs).length + 1));
  }
  if (real !== base && !real.startsWith(base + sep))
    throw new Error('That path is outside this chat’s folder.');
  return real;
}

/** HTML in the chat folder → a PDF in the chat folder (Chrome's print engine, scripts and network off). */
export async function makePdf(chatDir: string, file: string, out?: string): Promise<string> {
  if (!/\.html?$/i.test(file)) throw new Error('file must be an .html file in this chat’s folder.');
  const src = inside(chatDir, file);
  if (!existsSync(src) || statSync(src).size > 5 * 1024 * 1024)
    throw new Error('No such file, or it is over 5 MB.');
  const rel = out ?? file.replace(/\.html?$/i, '.pdf');
  if (extname(rel).toLowerCase() !== '.pdf') throw new Error('out must end in .pdf');
  mkdirSync(dirname(resolve(chatDir, rel)), { recursive: true });
  const dest = inside(chatDir, rel);
  if (!existsSync(CHROME)) throw new Error('No Chrome on this Mac to make the PDF with.');

  const tmp = mkdtempSync(join(tmpdir(), 'pdf-'));
  try {
    const page = join(tmp, 'page.html');
    writeFileSync(page, `${CSP}\n${readFileSync(src, 'utf8')}`);
    const pdf = join(tmp, 'out.pdf');
    await new Promise<void>((done, fail) =>
      execFile(
        CHROME,
        [
          '--headless=new',
          '--disable-gpu',
          `--user-data-dir=${join(tmp, 'profile')}`,
          '--no-pdf-header-footer',
          `--print-to-pdf=${pdf}`,
          `file://${page}`,
        ],
        { timeout: 45_000 },
        (e) => (e ? fail(e) : done()),
      ),
    );
    if (!existsSync(pdf)) throw new Error('Chrome made no PDF.');
    writeFileSync(dest, readFileSync(pdf));
    return rel;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
