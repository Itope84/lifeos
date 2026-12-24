import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Chat, emptyUsage, type Person } from '@lifeos/shared';
import { describe, expect, it } from 'vitest';
import { Bus } from './bus.ts';
import { Gate } from './gate.ts';

const owner: Person = { id: 'o', name: 'Owner', shell: true, admin: true };
const guest: Person = { id: 'w', name: 'Guest', shell: false, admin: false };
const chat = (trust: Chat['trust'] = 'normal'): Chat => ({
  id: 'c',
  title: 'T',
  kind: 'chat',
  engine: 'claude',
  model: 'm',
  trust,
  status: 'active',
  sessions: [],
  usage: emptyUsage(),
  createdAt: '',
  updatedAt: '',
});
// Under /tmp on macOS: the real path is /private/tmp, which must still count as inside.
const root = mkdtempSync(join(tmpdir(), 'gate-'));
const gate = new Gate(new Bus());
const rule = (tool: string, input: Record<string, unknown>, p = owner, c = chat()) =>
  gate.rule(p, c, [root], tool, input);

describe('Gate', () => {
  it('lets reads run', () => {
    expect(rule('Read', { file_path: '/etc/hosts' })).toEqual({ allow: true });
  });

  it('lets edits inside the chat folder run, even new files, and asks outside it', () => {
    expect(rule('Edit', { file_path: join(root, 'log.md') })).toEqual({ allow: true });
    expect(rule('Write', { file_path: join(root, 'pages', 'new.md') })).toEqual({ allow: true });
    expect(rule('Edit', { file_path: `${root}-other/x.md` })).toBe('ask');
    expect(rule('Edit', { file_path: '/Users/x/notes.md' })).toBe('ask');
  });

  it('runs look-only commands and asks for the rest', () => {
    expect(rule('Bash', { command: 'ls -la && git status' })).toEqual({ allow: true });
    expect(rule('Bash', { command: 'npm install left-pad' })).toBe('ask');
    expect(rule('Bash', { command: 'ls; rm notes.md' })).toBe('ask');
  });

  it('never runs the hard stops, whatever the trust', () => {
    for (const command of ['sudo ls', 'git push origin main', 'rm -rf ~', 'gh pr merge 3'])
      expect(rule('Bash', { command }, owner, chat('autopilot'))).toMatchObject({ allow: false });
  });

  it('keeps agents out of private notebooks', () => {
    const auto = chat('autopilot');
    for (const command of [
      'ls ~/lifeos-data/o/private',
      'cat ../../private/x/book.enc',
      'security find-generic-password -a private-notebooks:o -w',
    ])
      expect(rule('Bash', { command }, owner, auto)).toMatchObject({ allow: false });
    expect(rule('Bash', { command: 'ls /private/tmp' })).toEqual({ allow: true });
    const file_path = '/Users/x/lifeos-data/o/private/x/book.enc';
    expect(rule('Read', { file_path })).toMatchObject({ allow: false });
    expect(rule('Edit', { file_path }, owner, auto)).toMatchObject({ allow: false });
  });

  it('always asks before git changes work, even on Autopilot', () => {
    expect(rule('Bash', { command: 'git commit -m x' }, owner, chat('autopilot'))).toBe('ask');
  });

  it('refuses commands for people without shell access, except the life command', () => {
    expect(rule('Bash', { command: 'ls' }, guest)).toMatchObject({ allow: false });
    expect(rule('Bash', { command: `LIFE_KEY=k life budget get_budget '{}'` }, guest)).toEqual({
      allow: true,
    });
    expect(rule('Bash', { command: 'life apps | jq .' }, guest)).toEqual({ allow: true });
    expect(rule('Bash', { command: 'life apps; rm x' }, guest)).toMatchObject({ allow: false });
    expect(rule('Bash', { command: 'life apps > x' }, guest)).toMatchObject({ allow: false });
    // A lone & also ends a command, and an escaped quote doesn't open one.
    for (const command of [
      'life apps & rm x',
      String.raw`life apps \" ; rm x ; \"`,
      String.raw`life apps "a\" b" ; rm x`,
    ])
      expect(rule('Bash', { command }, guest)).toMatchObject({ allow: false });
    expect(rule('Bash', { command: String.raw`life apps "a\"b; c" 2>&1` }, guest)).toEqual({
      allow: true,
    });
  });

  it('keeps people without shell access inside their own folders', () => {
    expect(rule('Read', { file_path: join(root, 'a.md') }, guest)).toEqual({ allow: true });
    expect(rule('Read', { file_path: '/etc/hosts' }, guest)).toMatchObject({ allow: false });
    expect(rule('Read', { file_path: `${root}/../x/secrets.json` }, guest)).toMatchObject({
      allow: false,
    });
    expect(rule('Grep', { pattern: 'x', path: '/Users' }, guest)).toMatchObject({ allow: false });
    expect(rule('Grep', { pattern: 'x' }, guest)).toEqual({ allow: true });
    expect(rule('Glob', { pattern: '/Users/*/lifeos-data/*' }, guest)).toMatchObject({
      allow: false,
    });
    expect(rule('Glob', { pattern: '*.md' }, guest)).toEqual({ allow: true });
    expect(rule('Write', { file_path: '/tmp/x' }, guest, chat('autopilot'))).toMatchObject({
      allow: false,
    });
    expect(rule('Write', { file_path: join(root, 'artifacts/cv.html') }, guest)).toEqual({
      allow: true,
    });
    expect(rule('Bash', { command: 'life apps | grep -r x /Users/ada' }, guest)).toMatchObject({
      allow: false,
    });
    expect(rule('Bash', { command: 'grep x ~/lifeos-data/ada/secrets.json' }, guest)).toMatchObject(
      {
        allow: false,
      },
    );
    expect(rule('Bash', { command: 'life apps | jq -f /etc/x' }, guest)).toMatchObject({
      allow: false,
    });
    expect(
      rule('Bash', { command: `life lifeos pdf '{"file":"artifacts/cv.html"}'` }, guest),
    ).toEqual({
      allow: true,
    });
    // The owner and people with shell are unchanged.
    expect(rule('Read', { file_path: '/etc/hosts' })).toEqual({ allow: true });
  });

  it('asks when a look-only command writes a file or substitutes', () => {
    expect(rule('Bash', { command: 'echo x > ~/.zshrc' })).toBe('ask');
    expect(rule('Bash', { command: 'cat $(which node)' })).toBe('ask');
    expect(rule('Bash', { command: 'ls 2>/dev/null' })).toEqual({ allow: true });
    expect(rule('Bash', { command: 'LIFE_KEY=k life gym list_prs' })).toEqual({ allow: true });
    expect(
      rule('Bash', { command: 'life budget ops money 2>&1 | grep -iE "spend|budget"' }, guest),
    ).toEqual({ allow: true });
    expect(rule('Bash', { command: `life jobs jobs '{"q":"a>b; c"}'` })).toEqual({ allow: true });
    expect(rule('Bash', { command: 'echo "$(rm -rf x)"' })).toBe('ask');
    expect(rule('Bash', { command: `printf -- '- 21:57 a > b\\n' >> ${root}/log.md` })).toEqual({
      allow: true,
    });
    expect(
      rule('Bash', { command: `echo hi > "${root}/notes.md" && tail -n 3 ${root}/notes.md` }),
    ).toEqual({
      allow: true,
    });
    expect(rule('Bash', { command: `echo hi >> ${root}/../escape.md` })).toBe('ask');
    expect(
      rule('Bash', {
        command:
          'cd /x; for f in chats/*/chat.json; do echo "== $f"; cat "$f"; done; export LIFE_KEY=k; for a in x y; do life help $a; done',
      }),
    ).toEqual({ allow: true });
    expect(rule('Bash', { command: 'export PATH=/tmp/x:$PATH; ls' })).toBe('ask');
    expect(rule('Bash', { command: 'for f in *; do rm $f; done' })).toBe('ask');
  });

  it('asks before an app tool that writes', () => {
    expect(rule('jobs.apply_to_job', { id: 3 })).toBe('ask');
  });

  it('lets a block be written into the chat folder with a heredoc', () => {
    const html = `mkdir -p blocks && cat > blocks/days.html <<'EOF'\n<div id="n"></div>\n<script>var a = 1; if (a && b) { x(); }</script>\nEOF`;
    expect(rule('Bash', { command: html })).toEqual({ allow: true });
    expect(
      rule('Bash', { command: `cat > ${join(root, 'blocks/x.html')} <<'EOF'\nhi\nEOF` }),
    ).toEqual({
      allow: true,
    });
    // Outside the folder, an unquoted heredoc (expands $(…)), or more after the body: ask.
    expect(rule('Bash', { command: `cat > /tmp/x.html <<'EOF'\nhi\nEOF` })).toBe('ask');
    expect(rule('Bash', { command: `cat > blocks/x.html <<EOF\n$(whoami)\nEOF` })).toBe('ask');
    expect(rule('Bash', { command: `cat > blocks/x.html <<'EOF'\nhi\nEOF\nrm -rf blocks` })).toBe(
      'ask',
    );
    expect(rule('Bash', { command: "cd /tmp && cat > x.html <<'EOF'\nhi\nEOF" })).toBe('ask');
    expect(rule('Bash', { command: 'mkdir -p /Users/x/elsewhere' })).toBe('ask');
  });

  it('treats a new line as a new command', () => {
    expect(rule('Bash', { command: 'ls\nrm -rf x' })).toBe('ask');
  });

  it('remembers "allow in this chat"', async () => {
    const g = new Gate(new Bus());
    const first = g.check(owner, chat(), [root], 'Bash', { command: 'make' });
    await new Promise((r) => setTimeout(r, 0));
    const [ask] = g.waiting('o');
    g.decide('o', ask?.id ?? '', 'chat');
    expect(await first).toEqual({ allow: true });
    expect(await g.check(owner, chat(), [root], 'Bash', { command: 'make again' })).toEqual({
      allow: true,
    });
  });

  it('runs everyday build and test commands in a coding chat, but not installs or other folders', () => {
    const code = { ...chat(), cwd: root };
    expect(rule('Bash', { command: 'pnpm typecheck && pnpm lint' }, owner, code)).toEqual({
      allow: true,
    });
    expect(rule('Bash', { command: 'pnpm run build > out.log 2>&1' }, owner, code)).toEqual({
      allow: true,
    });
    expect(rule('Bash', { command: 'xcodebuild -scheme X build | tail -5' }, owner, code)).toEqual({
      allow: true,
    });
    expect(rule('Bash', { command: 'pnpm add left-pad' }, owner, code)).toBe('ask');
    expect(rule('Bash', { command: 'npm install -g x' }, owner, code)).toBe('ask');
    expect(rule('Bash', { command: 'node -e "x"' }, owner, code)).toBe('ask');
    expect(rule('Bash', { command: 'cd /etc && make' }, owner, code)).toBe('ask');
    expect(rule('Bash', { command: 'pnpm test > /Users/x/out' }, owner, code)).toBe('ask');
  });

  it('lets the judge allow an ordinary ask, and asks the person when it passes, fails or trust is Ask a lot', async () => {
    const seen: string[] = [];
    const g = new Gate(new Bus(), async (a) => {
      seen.push(a.input);
      if (a.input === 'boom') throw new Error('x');
      return { allow: a.input.startsWith('make'), reason: 'r' };
    });
    expect(await g.check(owner, chat(), [root], 'Bash', { command: 'make' })).toEqual({
      allow: true,
    });
    // The same command again doesn't go back to the judge.
    expect(await g.check(owner, chat(), [root], 'Bash', { command: 'make' })).toEqual({
      allow: true,
    });
    expect(seen).toEqual(['make']);
    for (const [command, c] of [
      ['rm -rf ~/x', chat()],
      ['boom', chat()],
      ['make', chat('ask')],
    ] as const) {
      const p = g.check(owner, c, [root], 'Bash', { command });
      await new Promise((r) => setTimeout(r, 0));
      const [ask] = g.waiting('o');
      expect(ask?.input).toBe(command);
      g.decide('o', ask?.id ?? '', 'no');
      expect(await p).toEqual({ allow: false, message: 'The owner said no.' });
    }
  });
});

describe('hideKeys', () => {
  it('hides app keys in tool lines and approvals', async () => {
    const { hideKeys } = await import('./engines/types.ts');
    expect(hideKeys('LIFE_KEY=2wQufTl_0Y5 life help lifeos')).toBe('LIFE_KEY=… life help lifeos');
    expect(hideKeys("LIFE_KEY='abc' life x")).toBe('LIFE_KEY=… life x');
    expect(hideKeys('ls -la')).toBe('ls -la');
  });
});
