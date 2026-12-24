import { randomBytes } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { Artifact, ArtifactKind, Chat } from '@lifeos/shared';

/** Files the agent makes for the person: shown as cards in chats, and listed together in the Files gallery. */

const TYPES: Record<string, [ArtifactKind, string]> = {
  pdf: ['document', 'application/pdf'],
  doc: ['document', 'application/msword'],
  docx: ['document', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  pages: ['document', 'application/vnd.apple.pages'],
  odt: ['document', 'application/vnd.oasis.opendocument.text'],
  rtf: ['document', 'application/rtf'],
  epub: ['document', 'application/epub+zip'],
  txt: ['document', 'text/plain; charset=utf-8'],
  md: ['document', 'text/markdown; charset=utf-8'],
  ppt: ['slides', 'application/vnd.ms-powerpoint'],
  pptx: ['slides', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  key: ['slides', 'application/vnd.apple.keynote'],
  odp: ['slides', 'application/vnd.oasis.opendocument.presentation'],
  xls: ['sheet', 'application/vnd.ms-excel'],
  xlsx: ['sheet', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  numbers: ['sheet', 'application/vnd.apple.numbers'],
  ods: ['sheet', 'application/vnd.oasis.opendocument.spreadsheet'],
  csv: ['sheet', 'text/csv; charset=utf-8'],
  html: ['page', 'text/html; charset=utf-8'],
  htm: ['page', 'text/html; charset=utf-8'],
  png: ['image', 'image/png'],
  jpg: ['image', 'image/jpeg'],
  jpeg: ['image', 'image/jpeg'],
  gif: ['image', 'image/gif'],
  webp: ['image', 'image/webp'],
  heic: ['image', 'image/heic'],
  svg: ['image', 'image/svg+xml'],
  ico: ['image', 'image/x-icon'],
  m4a: ['audio', 'audio/mp4'],
  mp3: ['audio', 'audio/mpeg'],
  wav: ['audio', 'audio/wav'],
  mp4: ['video', 'video/mp4'],
  mov: ['video', 'video/quicktime'],
  json: ['other', 'application/json'],
  ics: ['other', 'text/calendar; charset=utf-8'],
  vcf: ['other', 'text/vcard; charset=utf-8'],
  zip: ['other', 'application/zip'],
  apk: ['other', 'application/vnd.android.package-archive'],
  js: ['other', 'text/javascript'],
  mjs: ['other', 'text/javascript'],
  css: ['other', 'text/css'],
  xml: ['other', 'application/xml'],
  ttf: ['other', 'font/ttf'],
  woff2: ['other', 'font/woff2'],
  webmanifest: ['other', 'application/manifest+json'],
};

const type = (file: string) => TYPES[(/\.([^./]+)$/.exec(file)?.[1] ?? '').toLowerCase()];
export const mime = (file: string) => type(file)?.[1] ?? 'application/octet-stream';
export const kindOf = (file: string): ArtifactKind => type(file)?.[0] ?? 'other';

/**
 * A file named by an agent or an app, inside this chat's folder: relative ("artifacts/q4.pdf", "./q4.pdf") or the
 * full path under the folder. Anything outside it, including through a symlink, is no file.
 */
export function chatFile(folder: string, input: string): { file: string; rel: string } | undefined {
  const root = resolve(folder);
  let path = input.trim().replace(/^file:\/\//, '');
  if (!path || path.includes('\0')) return undefined;
  if (!isAbsolute(path)) path = join(root, path);
  const file = resolve(path);
  if (!file.startsWith(root + sep)) return undefined;
  try {
    if (!realpathSync(file).startsWith(realpathSync(root) + sep) || !statSync(file).isFile())
      return undefined;
  } catch {
    return undefined;
  }
  return { file, rel: relative(root, file) };
}

export function describe(chat: Pick<Chat, 'id' | 'title'>, file: string, rel: string): Artifact {
  const s = statSync(file);
  return {
    chatId: chat.id,
    chatTitle: chat.title,
    path: rel,
    name: basename(file),
    kind: kindOf(file),
    mime: mime(file).split(';')[0] as string,
    size: s.size,
    updatedAt: s.mtime.toISOString(),
  };
}

function walk(dir: string, depth = 0): string[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names.flatMap((n) => {
    if (n.startsWith('.')) return [];
    const path = join(dir, n);
    const s = lstatSync(path);
    if (s.isDirectory()) return depth < 4 ? walk(path, depth + 1) : [];
    return s.isFile() ? [path] : [];
  });
}

/** LifeOS's own files in a chat folder: never listed, even when a reply links to one. */
const OWN =
  /^(chat\.json|items\.jsonl|log\.md|transcript\.md|page\.md|learn\.json|(pages|blocks|panels|attachments)\/.*)$/;

function pageTexts(folder: string) {
  return [join(folder, 'page.md'), ...walk(join(folder, 'pages'))].flatMap((f) => {
    try {
      return [readFileSync(f, 'utf8')];
    } catch {
      return [];
    }
  });
}

/** Files handed to the person by a card or a link, wherever in the chat folder the agent put them. */
function handedOver(folder: string, texts: string[]): string[] {
  const named = texts.flatMap((t) => [
    // Links only: a picture shown in a page (![…]) is part of the page, not a file handed over.
    ...[...t.matchAll(/(?<!!)\[[^\]\n]*\]\(([^)\n]+)\)/g)].map((m) => m[1] as string),
    ...[...t.matchAll(/```file\n([\s\S]*?)```/g)].flatMap(
      (m) => /^\s*path:[ \t]*(.+)$/m.exec(m[1] as string)?.[1] ?? [],
    ),
  ]);
  return named.flatMap((n) => {
    let path = n.trim().replace(/^["'<]|["'>]$/g, '');
    if (/^(?!file:)[a-z][a-z0-9+.-]*:/i.test(path)) return [];
    path = path.replace(/[#?].*$/, '');
    try {
      path = decodeURIComponent(path);
    } catch {
      // A stray %: use it as written.
    }
    const found = chatFile(folder, path);
    return found && !OWN.test(found.rel) ? [found.file] : [];
  });
}

/**
 * What a chat holds: what the agent made (everything in artifacts/, plus anything its replies or pages hand over),
 * and optionally what the person attached. Scripts and scratch files it never mentions stay out.
 */
export function filesIn(
  chat: Chat,
  folder: string,
  replies: string[] = [],
  attached = false,
): Artifact[] {
  const root = resolve(folder);
  const files = [
    ...walk(join(root, 'artifacts')),
    ...handedOver(root, [...replies, ...pageTexts(root)]),
    ...(attached ? walk(join(root, 'attachments')) : []),
  ];
  return [...new Set(files)]
    .map((f) => describe(chat, f, relative(root, f)))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function removeArtifact(folder: string, path: string): boolean {
  const found = chatFile(folder, path);
  if (!found?.rel.startsWith(`artifacts${sep}`)) return false;
  rmSync(found.file);
  return true;
}

export const LINK_TTL = 60 * 60_000;

/** Short-lived links to one file each, so a browser or web view can open it without the sign-in token. */
export class FileLinks {
  private links = new Map<
    string,
    { file: string; folder: string; expires: number; bytes?: () => Buffer }
  >();

  /** `bytes` reads a file that isn't on disk as itself (a private notebook's); `file` is then its name. */
  make(folder: string, file: string, now = Date.now(), bytes?: () => Buffer) {
    for (const [k, l] of this.links) if (l.expires < now) this.links.delete(k);
    const key = randomBytes(24).toString('base64url');
    const expires = now + LINK_TTL;
    this.links.set(key, { file, folder, expires, ...(bytes ? { bytes } : {}) });
    return { key, expiresAt: new Date(expires).toISOString() };
  }

  /** The file behind a link, if it's still live and the file is still there. */
  open(
    key: string,
    now = Date.now(),
  ): { file: string; rel: string; bytes?: () => Buffer } | undefined {
    const l = this.links.get(key);
    if (!l || l.expires < now) return undefined;
    if (l.bytes) return { file: l.file, rel: l.file, bytes: l.bytes };
    return chatFile(l.folder, l.file);
  }
}

/**
 * What an agent-made HTML page may do: run its own script and style, nothing else. No network (a chat may have read
 * untrusted pages, and a page with network access could send data out), no forms, and an opaque origin, so it can't
 * reach LifeOS's data or sign-in.
 */
const PAGE_CSP =
  "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'";

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * The page a link to an HTML artifact opens: the artifact in a sealed frame. The wrapper's `frame-src 'self'` is what
 * stops the artifact's script navigating itself off to another site with data in the address.
 */
export function pageFrame(name: string, src: string): Response {
  return new Response(
    `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>${escapeHtml(name)}</title><style>html,body{margin:0;height:100%;overflow:hidden}iframe{border:0;width:100%;height:100%;background:#fff}</style></head><body><iframe sandbox="allow-scripts" src="${escapeHtml(src)}" title="${escapeHtml(name)}"></iframe></body></html>`,
    {
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'content-security-policy':
          "default-src 'none'; frame-src 'self'; style-src 'unsafe-inline'; base-uri 'none'",
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
        'cache-control': 'no-store',
      },
    },
  );
}

export const disposition = (how: 'inline' | 'attachment', name: string) =>
  `${how}; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`;

/** Anything that could run script if opened directly. */
const runs = (file: string) =>
  /\.(html?|svg|xml|xhtml|js|mjs)$/i.test(file) || !/\.[^/]+$/.test(file);

/** A file's bytes with its type, name and (for video and audio seeking) byte ranges. */
export const serveFile = (file: string, opts: ServeOptions = {}): Response =>
  serveBytes(readFileSync(file), file, opts);

interface ServeOptions {
  range?: string | undefined;
  download?: boolean;
  headers?: Record<string, string>;
}

/** The same for a file that isn't on disk as itself (a private notebook's); `file` is its name. */
export function serveBytes(bytes: Buffer, file: string, opts: ServeOptions = {}): Response {
  const headers: Record<string, string> = {
    'content-type': mime(file),
    'content-disposition': disposition(opts.download ? 'attachment' : 'inline', basename(file)),
    'accept-ranges': 'bytes',
    'x-content-type-options': 'nosniff',
    ...(runs(file) ? { 'content-security-policy': 'sandbox' } : {}),
    ...opts.headers,
  };
  const m = /^bytes=(\d*)-(\d*)$/.exec(opts.range ?? '');
  if (m && (m[1] || m[2])) {
    const size = bytes.length;
    const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (start >= size || start > end)
      return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
    return new Response(new Uint8Array(bytes.subarray(start, end + 1)), {
      status: 206,
      headers: { ...headers, 'content-range': `bytes ${start}-${end}/${size}` },
    });
  }
  return new Response(new Uint8Array(bytes), { headers });
}

/** What a link serves for each kind: viewable files open in the browser, the rest download. */
export function openLink(
  file: string,
  range?: string,
  bytes: Buffer = readFileSync(file),
): Response {
  const kind = kindOf(file);
  const view =
    ['image', 'audio', 'video', 'page'].includes(kind) || /\.(pdf|txt|md|csv|json)$/i.test(file);
  return serveBytes(bytes, file, {
    range,
    download: !view,
    headers: {
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      ...(kind === 'page' ? { 'content-security-policy': PAGE_CSP } : {}),
      // Browsers download text/csv rather than showing it.
      ...(/\.(csv|md|json)$/i.test(file) ? { 'content-type': 'text/plain; charset=utf-8' } : {}),
    },
  });
}
