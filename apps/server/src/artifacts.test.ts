import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { firstSentence } from './agents.ts';
import {
  chatFile,
  FileLinks,
  filesIn,
  LINK_TTL,
  openLink,
  removeArtifact,
  serveFile,
} from './artifacts.ts';
import { Store } from './store.ts';

function setup() {
  const store = new Store(mkdtempSync(join(tmpdir(), 'lifeos-artifacts-')));
  const chat = store.create({ title: 'Deck', engine: 'claude', model: 'm' });
  const folder = store.chatDir(chat.id);
  mkdirSync(join(folder, 'artifacts'));
  mkdirSync(join(folder, 'attachments'));
  writeFileSync(join(folder, 'artifacts', 'q4 report.pptx'), 'slides');
  writeFileSync(join(folder, 'artifacts', 'tool.html'), '<script>1</script>');
  writeFileSync(join(folder, 'attachments', 'photo.png'), 'png');
  return { store, chat, folder };
}

describe('artifacts', () => {
  it('finds files only inside the chat folder', () => {
    const { folder } = setup();
    expect(chatFile(folder, 'artifacts/q4 report.pptx')?.rel).toBe('artifacts/q4 report.pptx');
    expect(chatFile(folder, join(folder, 'artifacts', 'tool.html'))?.rel).toBe(
      'artifacts/tool.html',
    );
    expect(chatFile(folder, './log.md')?.rel).toBe('log.md');
    expect(chatFile(folder, '../../.gitignore')).toBeUndefined();
    expect(chatFile(folder, '/etc/hosts')).toBeUndefined();
    expect(chatFile(folder, 'artifacts')).toBeUndefined();
    symlinkSync('/etc/hosts', join(folder, 'artifacts', 'sneaky.txt'));
    expect(chatFile(folder, 'artifacts/sneaky.txt')).toBeUndefined();
  });

  it('lists what the agent made, adds attachments for one chat, and deletes only artifacts', () => {
    const { chat, folder } = setup();
    expect(
      filesIn(chat, folder)
        .map((f) => f.name)
        .sort(),
    ).toEqual(['q4 report.pptx', 'tool.html']);
    expect(
      filesIn(chat, folder, [], true)
        .map((f) => f.kind)
        .sort(),
    ).toEqual(['image', 'page', 'slides']);
    expect(removeArtifact(folder, 'attachments/photo.png')).toBe(false);
    expect(removeArtifact(folder, 'log.md')).toBe(false);
    expect(removeArtifact(folder, 'artifacts/tool.html')).toBe(true);
    expect(filesIn(chat, folder)).toHaveLength(1);
  });

  it('lists files a reply or page hands over from elsewhere in the folder, not scratch files', () => {
    const { chat, folder } = setup();
    writeFileSync(join(folder, 'test.pdf'), 'pdf');
    writeFileSync(join(folder, 'my deck.pptx'), 'p');
    writeFileSync(join(folder, 'make.py'), 'x');
    writeFileSync(join(folder, 'page.md'), '```file\npath: my deck.pptx\n```');
    const names = filesIn(chat, folder, [
      'Ready: [test.pdf](test.pdf), [log](log.md), [web](https://a.b/c.pdf), [again](test.pdf)',
    ]).map((f) => f.path);
    expect(names.sort()).toEqual([
      'artifacts/q4 report.pptx',
      'artifacts/tool.html',
      'my deck.pptx',
      'test.pdf',
    ]);
  });

  it('serves names and byte ranges, and seals pages off the network', async () => {
    const { folder } = setup();
    const pptx = join(folder, 'artifacts', 'q4 report.pptx');
    const part = serveFile(pptx, { range: 'bytes=0-2' });
    expect(part.status).toBe(206);
    expect(await part.text()).toBe('sli');
    expect(part.headers.get('content-range')).toBe('bytes 0-2/6');
    expect(serveFile(pptx, { range: 'bytes=9-' }).status).toBe(416);
    expect(openLink(pptx).headers.get('content-disposition')).toContain('attachment');
    const page = openLink(join(folder, 'artifacts', 'tool.html'));
    const csp = page.headers.get('content-security-policy');
    expect(csp).toContain('sandbox allow-scripts');
    expect(csp).toContain("default-src 'none'");
    expect(csp).not.toContain('allow-same-origin');
  });

  it('expires links', () => {
    const { folder } = setup();
    const links = new FileLinks();
    const { key } = links.make(folder, join(folder, 'artifacts', 'tool.html'), 1000);
    expect(links.open(key, 2000)?.rel).toBe('artifacts/tool.html');
    expect(links.open(key, 1001 + LINK_TTL)).toBeUndefined();
    expect(links.open('nope')).toBeUndefined();
  });

  it('ignores artifacts in an older data repo, and names a file card in previews', () => {
    const { store } = setup();
    writeFileSync(join(store.dir, '.gitignore'), 'attachments/\n');
    mkdirSync(join(store.dir, '.git'), { recursive: true });
    new Store(store.dir);
    expect(readFileSync(join(store.dir, '.gitignore'), 'utf8')).toBe(
      'attachments/\nartifacts/\nscratch/\n',
    );
    expect(firstSentence('```file\npath: artifacts/a.pdf\ntitle: Q4 report\n```')).toBe(
      'Q4 report.',
    );
  });
});
