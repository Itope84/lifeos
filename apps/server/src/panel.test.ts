import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Person } from '@lifeos/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { LimitError, limits, type Side } from './limits.ts';
import { markdownHtml } from './mdlite.ts';
import { type Ask, Panels, parseAgents, pickModel, publicUrl } from './panel.ts';
import { panelMcp } from './panelmcp.ts';
import { Store } from './store.ts';
import { readTurns } from './turns.ts';

const person = { id: 'ada', name: 'Ada', shell: true, admin: true } as Person;

function setup(ask: Ask, has: (s: Side) => boolean = () => true) {
  const store = new Store(mkdtempSync(join(tmpdir(), 'lifeos-panel-')));
  const chat = store.create({ title: 'Plan', engine: 'claude', model: 'claude-sonnet-5-6@medium' });
  const notes: string[] = [];
  const reports: string[] = [];
  const panels = new Panels({
    ask,
    has,
    models: async (side) =>
      (side === 'claude'
        ? ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5']
        : ['gpt-6.3-astra', 'gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6.10-sol']
      ).map((id) => ({ id })),
    note: (_p, _s, _c, t) => notes.push(t),
    report: (_p, _s, _c, t) => reports.push(t),
  });
  const idle = async () => {
    for (let i = 0; i < 400 && !panels.status(chat.id).startsWith('No panel'); i++)
      await new Promise((r) => setTimeout(r, 5));
    expect(panels.status(chat.id)).toBe('No panel is running in this chat.');
  };
  return { store, chat, notes, reports, panels, idle };
}
const roleOf = (system: string) => /Yours is "([^"]+)"/.exec(system)?.[1] ?? '';
const four = {
  title: 'Garden plan',
  brief: 'What to plant?',
  agents: ['user', 'simplifier', 'builder', 'wildcard'],
};

describe('panel', () => {
  beforeEach(() => {
    limits.state = { claude: {}, codex: {} };
  });

  it('answers alone, then discusses, two at a time, on both providers, and hands the chat a report', async () => {
    const calls: { side: Side; role: string; prompt: string }[] = [];
    let now = 0;
    let most = 0;
    const t = setup(async ({ side, system, prompt, onUsage }) => {
      most = Math.max(most, ++now);
      await new Promise((r) => setTimeout(r, 5));
      now--;
      calls.push({ side, role: roleOf(system), prompt });
      onUsage({ inputTokens: 10, outputTokens: 5, costUsd: 0.01 });
      return `${roleOf(system)} says ${prompt.includes('Your first answer') ? 'second' : 'first'}`;
    });
    expect(await t.panels.start(person, t.store, t.chat, four)).toContain(
      'Started in the background',
    );
    await expect(t.panels.start(person, t.store, t.chat, four)).rejects.toThrow(
      'already has a panel',
    );
    await t.idle();

    expect(calls).toHaveLength(8);
    expect(most).toBe(2);
    expect(calls.filter((c) => c.side === 'claude')).toHaveLength(4);
    for (const c of calls.slice(0, 4)) expect(c.prompt).not.toContain('says');
    for (const c of calls.slice(4)) {
      expect(c.prompt.match(/says first/g)).toHaveLength(4);
      expect(c.prompt).not.toMatch(/claude|gpt|sonnet|sol/i);
    }
    expect(t.reports).toHaveLength(1);
    expect(t.reports[0]?.split('\n')[0]).toBe('The panel has finished: Garden plan');
    expect(t.reports[0]).toContain('wildcard says second');
    const page = /artifacts\/panel-garden-plan-\S+?\.html/.exec(t.reports[0] ?? '')?.[0] ?? 'none';
    const text = readFileSync(join(t.store.chatDir(t.chat.id), page), 'utf8');
    expect(text).toContain('<summary>Builder ');
    expect(text).toContain('builder says first');
    const turns = readTurns(t.store.dir);
    expect(turns).toHaveLength(8);
    expect(turns[0]).toMatchObject({ kind: 'panel', ok: true, outputTokens: 5 });
  });

  it('moves an agent to the other provider when one runs out', async () => {
    const t = setup(async ({ side }) => {
      if (side === 'codex') {
        limits.block('codex');
        throw new LimitError('codex');
      }
      return 'ok';
    });
    await t.panels.start(person, t.store, t.chat, { ...four, rounds: 1 });
    await t.idle();
    expect(t.reports[0]).not.toContain('dropped out');
    expect(t.reports[0]?.match(/answering alone/g)).toHaveLength(4);
  });

  it('carries on without an agent that fails, and says so', async () => {
    const t = setup(async ({ system }) => {
      if (roleOf(system) === 'builder') throw new Error('boom');
      return 'ok';
    });
    await t.panels.start(person, t.store, t.chat, four);
    await t.idle();
    expect(t.reports[0]).toContain('dropped out: builder (boom)');
    expect(t.reports[0]?.match(/after reading the others/g)).toHaveLength(3);
  });

  it('says so when nobody answers', async () => {
    const t = setup(async () => '');
    await t.panels.start(person, t.store, t.chat, four);
    await t.idle();
    expect(t.reports).toEqual([]);
    expect(t.notes.at(-1)).toContain('got no answers: it gave no answer');
  });

  it('stops, keeps what was said and does not report', async () => {
    let n = 0;
    const t = setup(({ signal }) =>
      ++n === 1
        ? Promise.resolve('early')
        : new Promise((_, no) => signal.addEventListener('abort', () => no(new Error('aborted')))),
    );
    await t.panels.start(person, t.store, t.chat, four);
    await new Promise((r) => setTimeout(r, 20));
    expect(t.panels.stop(t.chat.id)).toContain('Stopping');
    await t.idle();
    expect(t.reports).toEqual([]);
    expect(t.notes.at(-1)).toContain("Panel stopped. What they had said is in this chat's files");
    expect(readTurns(t.store.dir).filter((x) => x.error)).toEqual([]);
  });

  it('after a restart keeps what was said and tells the chat once', async () => {
    let n = 0;
    const t = setup(() => (++n === 1 ? Promise.resolve('early') : new Promise(() => {})));
    await t.panels.start(person, t.store, t.chat, four);
    await new Promise((r) => setTimeout(r, 20));
    const after: string[] = [];
    const fresh = new Panels({
      ask: async () => '',
      has: () => true,
      models: async () => [],
      note: (_p, _s, _c, x) => after.push(x),
      report: () => {},
    });
    fresh.recover(person, t.store);
    fresh.recover(person, t.store);
    expect(after).toHaveLength(1);
    const dir = join(t.store.chatDir(t.chat.id), 'artifacts');
    expect(readFileSync(join(dir, readdirSync(dir)[0] ?? ''), 'utf8')).toContain('early');
  });

  it('leaves nothing behind when its chat is deleted', async () => {
    const t = setup(async () => {
      await new Promise((r) => setTimeout(r, 10));
      return 'ok';
    });
    await t.panels.start(person, t.store, t.chat, four);
    t.store.deleteChat(t.chat.id);
    await t.idle();
    expect(existsSync(t.store.chatDir(t.chat.id))).toBe(false);
    expect(t.reports).toEqual([]);
  });

  it('uses one provider when the other is not set up', async () => {
    const sides = new Set<Side>();
    const t = setup(
      async ({ side }) => {
        sides.add(side);
        return 'ok';
      },
      (s) => s === 'claude',
    );
    await t.panels.start(person, t.store, t.chat, four);
    await t.idle();
    expect([...sides]).toEqual(['claude']);
  });

  it('checks who is on it', () => {
    expect(
      parseAgents(['User', { role: 'Mortgage adviser', job: 'Look at rates.' }]),
    ).toMatchObject([{ role: 'user' }, { role: 'Mortgage adviser', job: 'Look at rates.' }]);
    expect(() => parseAgents(['user'])).toThrow('at least 2');
    expect(() => parseAgents(['user', 'plumber'])).toThrow('needs a job');
    expect(() => parseAgents(['user', 'constructor'])).toThrow('needs a job');
    expect(parseAgents(['user', 'user', 'User']).map((a) => a.role)).toEqual([
      'user',
      'user 2',
      'user 3',
    ]);
  });

  it('never lets what an agent wrote become markup', () => {
    expect(markdownHtml('<script>x</script> **bold** [a](javascript:x)\n\n2. two')).toBe(
      '<p>&#60;script&#62;x&#60;/script&#62; <strong>bold</strong> [a](javascript:x)</p>\n<ol>\n<li value="2">two</li>\n</ol>',
    );
  });

  it('shares notes: seeded, added with sources, challenged, seen by the next agents and in the report', async () => {
    const prompts: string[] = [];
    const replies: string[] = [];
    const t = setup(async ({ key, prompt, system }) => {
      prompts.push(prompt);
      if (roleOf(system) === 'user' && prompts.length === 1) {
        const add = (args: Record<string, unknown>) => t.panels.tool(key, 'note_add', args);
        replies.push(await add({ kind: 'fact', text: 'Kale grows', source: 'https://kale.org/a' }));
        replies.push(await add({ kind: 'fact', text: 'kale grows', source: 'https://kale.org/b' }));
        replies.push(await add({ kind: 'challenge', text: 'Not in shade', about: 'n2' }));
        await expect(add({ kind: 'fact', text: 'No source' })).rejects.toThrow('needs its source');
        await expect(add({ kind: 'challenge', text: 'x', about: 'n9' })).rejects.toThrow(
          'which note',
        );
        expect(await t.panels.tool(key, 'notes_read', { match: 'shade' })).toContain('[n3]');
      }
      return key;
    });
    await t.panels.start(person, t.store, t.chat, {
      ...four,
      notes: [{ text: 'The soil is clay', source: 'the person' }],
    });
    await t.idle();
    expect(replies).toEqual(['Saved as n2.', 'Already there as n2.', 'Saved as n3.']);
    expect(prompts[0]).toContain('[n1] The soil is clay (source: the person) - the chat');
    for (const p of prompts.slice(2)) expect(p).toContain('Kale grows');
    expect(t.reports[0]).toContain('[n3] challenge to n2: Not in shade - user');
    const dir = join(t.store.chatDir(t.chat.id), 'artifacts');
    const html = readFileSync(join(dir, readdirSync(dir)[0] ?? ''), 'utf8');
    expect(html).toContain('<a href="https://kale.org/a" rel="noopener">kale.org</a>');
    // The key dies with the turn; a follow-up can start from these notes.
    const key = /=== user, .*===\n(\S+)/.exec(t.reports[0] ?? '')?.[1] ?? '';
    expect(t.panels.seated(key)).toBe(false);
    await expect(t.panels.tool(key, 'notes_read', {})).rejects.toThrow('over');
    await t.panels.start(person, t.store, t.chat, { ...four, keep_notes: true });
    await t.idle();
    expect(t.reports[1]).toContain('Kale grows');
  });

  it('lets agents use the web only, public pages only', async () => {
    const said: unknown[] = [];
    const t = setup(async ({ check }) => {
      if (said.length) return 'ok';
      said.push(
        check('Bash', { command: 'ls' }).allow,
        check('Read', { file_path: '/etc/hosts' }).allow,
        check('WebFetch', { url: 'http://127.0.0.1:8860/api/me' }).allow,
        check('mcp__panel__notes_read', {}).allow,
        ...Array.from({ length: 40 }, () => check('WebSearch', { query: 'x' }).allow),
      );
      return 'ok';
    });
    await t.panels.start(person, t.store, t.chat, { ...four, rounds: 1 });
    await t.idle();
    expect(said).toEqual([false, false, false, true, ...Array(40).fill(true)]);
    for (const u of ['https://example.com/a?b=c', 'http://news.bbc.co.uk'])
      expect(publicUrl(u)).toBe(true);
    for (const u of [
      'https://localhost/x',
      'https://192.168.1.1/',
      'https://[::1]/',
      'https://2130706433/',
      'https://0x7f.1/',
      'https://mac.tail1.ts.net/',
      'https://router.local./',
      'https://example.com:8860/',
      'https://a:b@example.com/',
      'file:///etc/hosts',
      `https://example.com/?d=${'x'.repeat(600)}`,
      'nonsense',
    ])
      expect(publicUrl(u), u).toBe(false);
  });

  it("reads the chat's and the repo's files, and nothing private or outside them", async () => {
    const repo = mkdtempSync(join(tmpdir(), 'lifeos-panel-repo-'));
    const outside = mkdtempSync(join(tmpdir(), 'lifeos-panel-out-'));
    writeFileSync(join(outside, 'other.txt'), 'CANARY');
    execFileSync('git', ['init', '-q'], { cwd: repo });
    for (const [f, text] of Object.entries({
      '.gitignore': 'local.txt',
      'local.txt': 'CANARY',
      '.env': 'CANARY',
      'secrets/a.txt': 'CANARY',
      'src/app.ts': 'one\nfind me\nthree',
    })) {
      mkdirSync(join(repo, f, '..'), { recursive: true });
      writeFileSync(join(repo, f), text);
    }
    symlinkSync(join(outside, 'other.txt'), join(repo, 'link.txt'));
    symlinkSync(join(repo, '.env'), join(repo, 'env-link.txt'));
    let checked = false;
    const t = setup(async ({ key }) => {
      if (checked) return 'ok';
      checked = true;
      const use = (name: string, args = {}) => t.panels.tool(key, name, args);
      const list = await use('files_list');
      expect(list).toContain('repo/src/app.ts');
      expect(list).toContain('chat/brief.md');
      expect(list).not.toMatch(/secrets|\.env|local\.txt|items\.jsonl|chat\.json|panels/);
      expect(await use('files_search', { text: 'FIND' })).toBe('repo/src/app.ts:2: find me');
      expect(await use('files_search', { text: 'canary' })).toContain('Nothing has');
      expect(await use('file_read', { path: 'repo/src/app.ts', from_line: 2 })).toContain(
        'find me',
      );
      expect(await use('file_read', { path: join(repo, 'src/app.ts') })).toContain('find me');
      for (const path of [
        join(outside, 'other.txt'),
        'repo/../../etc/hosts',
        '/etc/hosts',
        'repo/.env',
        'repo/.ENV',
        'repo/local.txt',
        'repo/link.txt',
        'repo/env-link.txt',
        'repo/secrets/a.txt',
        'chat/items.jsonl',
        'chat/chat.json',
        `chat/panels/${readdirSync(join(t.store.chatDir(t.chat.id), 'panels'))[0]}`,
      ])
        await expect(use('file_read', { path }), path).rejects.toThrow('no file');
      return 'ok';
    });
    writeFileSync(join(t.store.chatDir(t.chat.id), 'brief.md'), 'hello');
    await t.panels.start(person, t.store, { ...t.chat, cwd: repo }, { ...four, rounds: 1 });
    await t.idle();
    expect(checked).toBe(true);
    expect(t.reports[0]).not.toContain('dropped out');
  });

  it('serves its tools over MCP', async () => {
    const rpc = async (method: string, params: unknown) => {
      const res = await panelMcp(
        new Request('http://127.0.0.1/panel/k/mcp', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        }),
        async (name) => {
          if (name === 'file_read') throw new Error('no');
          return `did ${name}`;
        },
      );
      return JSON.stringify(await res.json());
    };
    expect(await rpc('tools/list', {})).toContain('note_add');
    expect(await rpc('tools/call', { name: 'notes_read', arguments: {} })).toContain(
      'did notes_read',
    );
    expect(await rpc('tools/call', { name: 'file_read', arguments: {} })).toContain(
      '"isError":true',
    );
  });

  it('gives each agent the model it was asked to have, and balances the rest', async () => {
    const used: Record<string, string> = {};
    const t = setup(async ({ system, model }) => {
      used[roleOf(system)] = model;
      return 'ok';
    });
    await t.panels.start(person, t.store, t.chat, {
      ...four,
      rounds: 1,
      agents: [
        { role: 'user', model: 'sonnet' },
        { role: 'builder', model: 'Opus@high' },
        { role: 'wildcard', model: 'astra' },
        'sceptic',
      ],
    });
    await t.idle();
    expect(used).toEqual({
      user: 'claude-sonnet-5-6@medium',
      builder: 'claude-opus-5-6@high',
      wildcard: 'gpt-6.3-astra@medium',
      sceptic: 'gpt-6.2-sol@medium',
    });
    await expect(
      t.panels.start(person, t.store, t.chat, {
        ...four,
        agents: ['user', { role: 'builder', model: 'gemini' }],
      }),
    ).rejects.toThrow('no model "gemini"');
  });

  it('finds models by the names people use', () => {
    const offers = [
      { side: 'claude' as const, id: 'claude-opus-5-6' },
      ...['gpt-6.2-sol', 'gpt-6.10-sol', 'gpt-6.2-astra', 'gpt-6.3-astra'].map((id) => ({
        side: 'codex' as const,
        id,
      })),
    ];
    const pick = (s: string) => pickModel(s, offers, 3).model;
    expect(pick('GPT 6.2 Astra@low')).toBe('gpt-6.2-astra@low');
    expect(pick('sol')).toBe('gpt-6.10-sol@medium');
    expect(pick('claude-opus-5-6')).toBe('claude-opus-5-6@medium');
    expect(pick('Opus 5.6')).toBe('claude-opus-5-6@medium');
    expect(pick('chatgpt')).toBe('gpt-6.3-astra@low');
    expect(pick('claude@max')).toBe('claude-opus-5-6@max');
    expect(() => pick('opus@huge')).toThrow('effort');
    expect(() => pick('')).toThrow('no model');
    expect(() => pick('claude astra')).toThrow('no model');
  });

  it('runs as many agents and rounds as asked, each round on the answers before it', async () => {
    const seen: string[] = [];
    const t = setup(async ({ prompt }) => {
      const n = /This is round (\d+) of 4/.exec(prompt)?.[1] ?? '1';
      seen.push(`${n}:${[...new Set(prompt.match(/said-in-\d/g) ?? [])].join()}`);
      return `said-in-${n}`;
    });
    await t.panels.start(person, t.store, t.chat, {
      ...four,
      agents: Array(12).fill('sceptic'),
      rounds: 4,
    });
    await t.idle();
    expect(seen).toHaveLength(48);
    expect([...new Set(seen)]).toEqual(['1:', '2:said-in-1', '3:said-in-2', '4:said-in-3']);
    expect(t.reports[0]).toContain('=== sceptic 12, after reading');
  });
});
