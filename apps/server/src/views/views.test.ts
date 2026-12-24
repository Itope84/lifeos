import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Person, ServerEvent } from '@lifeos/shared';
import { describe, expect, it } from 'vitest';
import { Bus } from '../bus.ts';
import type { AppDef } from '../caps.ts';
import { Store } from '../store.ts';
import { themedDoc, viewDoc } from './doc.ts';
import { levelFor, rows, toolsFor } from './policy.ts';
import { changes, fill, problems, type Recipe } from './recipe.ts';
import { ViewRunner } from './run.ts';
import { Views } from './service.ts';
import { starters, ViewStore } from './store.ts';

const ada = { id: 'ada', name: 'Ada', admin: true, shell: true } as Person;
const sam = { id: 'sam', name: 'Sam', admin: false, shell: false } as Person;

/** Two made-up apps, as apps.json would list them. */
const DEFS: Record<string, AppDef> = {
  hub: {
    about: 'the house',
    name: 'Hub',
    views: {
      get_house: { level: 'read', label: 'The rooms and what’s on' },
      get_month: { level: 'read', label: 'Month' },
      set_light: { level: 'instant', label: 'Lights' },
      add_plan: { level: 'confirm', label: 'Add to the plan' },
      start_vpn: { level: 'app', label: 'Start the VPN' },
    },
  },
  jobs: {
    about: 'jobs',
    name: 'Jobs',
    views: {
      jobs: { level: 'read', label: 'Jobs' },
      job: { level: 'read', label: 'A job in full' },
      move: { level: 'instant', label: 'Move a job', confirmWhen: { to: ['applied'] } },
    },
  },
  notes: { about: 'an app that lists nothing for views' },
};

const recipe: Recipe = {
  name: 'Test',
  job: 'Try things',
  icon: 'lamp',
  tint: '#336699',
  reads: {
    house: { app: 'hub', op: 'get_house' },
    month: { app: 'hub', op: 'get_month', args: { month: '$month' } },
  },
  actions: {
    light: {
      app: 'hub',
      op: 'set_light',
      args: { id: '$id', brightness: '$level' },
    },
    plan: { app: 'hub', op: 'add_plan', args: { name: '$name' } },
    vpn: { app: 'hub', op: 'start_vpn', args: {} },
    move: { app: 'jobs', op: 'move', args: { ids: ['$id'], to: '$to' } },
    task: { app: 'lifeos', op: 'task_add', args: { text: '$text' } },
  },
};

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'views-'));
  const calls: { person: string; app: string; tool: string; args: Record<string, unknown> }[] = [];
  const reads: string[] = [];
  const apps: Record<string, string[]> = {
    ada: ['lifeos', 'hub', 'jobs', 'notes'],
    sam: ['lifeos', 'hub'],
  };
  const caps = {
    defs: DEFS,
    appsFor: (p: Person) => apps[p.id] ?? [],
    list: async () => [{ name: 'find', annotations: { readOnlyHint: true } }, { name: 'write' }],
    call: async (person: string, app: string, tool: string, args: Record<string, unknown>) => {
      if (tool === 'get_house') {
        reads.push(person);
        return JSON.stringify({ rooms: [] });
      }
      if (tool === 'get_month') return 'Error: {"error":{"message":"Money is having a rest."}}';
      calls.push({ person, app, tool, args });
      if (tool === 'start_vpn') return JSON.stringify({ waitingForApproval: true });
      return JSON.stringify({ name: 'Lamp', state: '40%' });
    },
  };
  const added: unknown[] = [];
  const runner = new ViewRunner(caps as never, {
    task_add: (p, a) => (added.push([p.id, a.text]), a),
  });
  return { dir, calls, reads, added, caps, runner };
}

describe('view policy', () => {
  it('takes each app’s rules from its own entry, and nothing from a name it never listed', () => {
    expect(toolsFor(DEFS, 'hub')?.set_light?.level).toBe('instant');
    expect(toolsFor(DEFS, 'notes')).toBeUndefined();
    expect(toolsFor(DEFS, 'constructor')).toBeUndefined();
  });

  it('asks first for the values an app says to ask about', () => {
    const move = toolsFor(DEFS, 'jobs')?.move;
    if (!move) throw new Error('no rule');
    expect(levelFor(move, { to: 'shortlist' }).level).toBe('instant');
    expect(levelFor(move, { to: 'applied' }).level).toBe('confirm');
  });

  it('shows the real values, money and dates as people read them', () => {
    expect(
      rows({
        body: {
          name: 'Trip',
          targetDate: '2027-03-15',
          costs: [{ label: 'Flights', amount: { amount: 42000, currency: 'GBP' } }],
        },
      }),
    ).toEqual([
      ['Name', 'Trip'],
      ['Target date', 'Mon 15 Mar 2027'],
      ['Flights', '£420.00'],
    ]);
  });
});

describe('recipes', () => {
  it('fills whole values only, and refuses inputs it never named', () => {
    const now = new Date(2026, 11, 31);
    expect(
      fill({ a: '$x', b: { c: '$gone' }, d: '$today+1', m: '$month-1' }, { x: 3 }, now),
    ).toEqual({
      a: 3,
      b: {},
      d: '2027-01-01',
      m: '2026-11',
    });
    expect(() => fill({ a: '$x' }, { x: 1, admin: true })).toThrow(/admin/);
    // A value that looks like a placeholder stays a value.
    expect(fill({ a: '$x' }, { x: '$today' }, now)).toEqual({ a: '$today' });
  });

  it('says what is wrong in words', () => {
    expect(problems({ ...recipe, tint: 'red' })).toEqual(['tint: a #rrggbb colour.']);
    expect(
      problems({ ...recipe, reads: { j: { app: 'jobs', op: 'job', args: { id: '$id' } } } })[0],
    ).toMatch(/"ask": true/);
    expect(
      problems({ ...recipe, links: { x: { label: 'x', url: 'javascript:alert(1)' } } })[0],
    ).toMatch(/links.x/);
  });

  it('says what is wrong with a chat button', () => {
    const chats = { a: { label: '' }, b: { label: 'Go', message: 'For $id', chat: 'each' } };
    const said = problems({ ...recipe, chats }).join(' ');
    expect(said).toMatch(/chats\.a\.label/);
    expect(said).toMatch(/\{name\}, not \$name/);
    expect(said).toMatch(/chats\.b\.chat/);
    const ok = { ...recipe, chats: { a: { label: 'Go' } } };
    expect(problems(ok)).toEqual([]);
    expect(changes(recipe, ok, () => '')).toEqual(['Can now open a chat: Go']);
  });

  it('works out what a new version gained', () => {
    const next = {
      ...recipe,
      actions: {
        light: recipe.actions.light as never,
        off: { app: 'hub', op: 'run_scene' },
      },
    };
    const list = changes(recipe, next, (t) => t.op);
    expect(list).toContain('Can now: run_scene');
    expect(list.at(-1)).toMatch(/^No longer: .*add_plan/);
  });
});

describe('running a view', () => {
  it('reads as the person, and one failing read leaves the others', async () => {
    const t = setup();
    const r = await t.runner.read(sam, recipe);
    expect(r.house).toMatchObject({ state: 'ok', data: { rooms: [] } });
    expect(r.month?.state).toBe('failed');
    expect(r.month?.message).toBe('Money is having a rest.');
    expect(r.month).not.toHaveProperty('data');
    expect(t.reads).toEqual(['sam']);
  });

  it('says when an app is not connected, rather than nothing', async () => {
    const t = setup();
    const r = await t.runner.read(sam, {
      ...recipe,
      reads: { jobs: { app: 'jobs', op: 'jobs' } },
    });
    expect(r.jobs).toMatchObject({ state: 'denied' });
    expect(r.jobs?.message).toMatch(/isn't connected/);
  });

  it('runs small changes at once and only once per tap', async () => {
    const t = setup();
    const ask = { action: 'light', inputs: { id: 'l1', level: 40 }, call: 'c1' };
    const [a, b] = await Promise.all([
      t.runner.act(ada, 'v', recipe, ask),
      t.runner.act(ada, 'v', recipe, ask),
    ]);
    expect(a).toMatchObject({ status: 'done', message: 'Done' });
    expect(b).toEqual(a);
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0]).toMatchObject({ tool: 'set_light', args: { id: 'l1', brightness: 40 } });
  });

  it('asks before bigger changes; the yes is for those values, that person, that view, once', async () => {
    const t = setup();
    const go = (over: object, p = ada, view = 'v') =>
      t.runner.act(p, view, recipe, { action: 'plan', inputs: { name: 'Trip' }, ...over });
    const first = await go({});
    expect(first).toMatchObject({
      status: 'confirm',
      sheet: { app: 'Hub', rows: [['Name', 'Trip']] },
    });
    expect(t.calls).toHaveLength(0);
    expect((await go({ token: first.token, inputs: { name: 'Car' } })).status).toBe('refused');
    // The failed try used it up.
    expect((await go({ token: first.token })).status).toBe('refused');
    const second = await go({});
    expect((await go({ token: second.token }, sam)).status).toBe('refused');
    const third = await go({});
    expect((await go({ token: third.token }, ada, 'other')).status).toBe('refused');
    const fourth = await go({});
    expect((await go({ token: fourth.token })).status).toBe('done');
    expect(t.calls).toHaveLength(1);
    expect((await go({ token: fourth.token })).status).toBe('refused');
  });

  it('never sends anything from a version being tried', async () => {
    const t = setup();
    for (const [action, inputs] of [
      ['light', { id: 'l1', level: 1 }],
      ['plan', { name: 'x' }],
      ['task', { text: 'x' }],
    ] as const)
      expect(
        (await t.runner.act(ada, 'v', recipe, { action, inputs, practice: true })).status,
      ).toBe('practice');
    expect(t.calls).toHaveLength(0);
    expect(t.added).toHaveLength(0);
  });

  it('refuses what the recipe or the policy leaves out', async () => {
    const t = setup();
    const act = (r: Recipe, action: string) => t.runner.act(ada, 'v', r, { action });
    expect((await act(recipe, 'constructor')).status).toBe('refused');
    expect(
      (await act({ ...recipe, actions: { buy: { app: 'hub', op: 'place_order' } } }, 'buy')).status,
    ).toBe('refused');
    expect(
      (await act({ ...recipe, actions: { web: { app: 'browser', op: 'navigate' } } }, 'web'))
        .status,
    ).toBe('refused');
    expect(
      await t.runner.check(ada, {
        ...recipe,
        reads: { x: { app: 'hub', op: 'set_light' } },
      }),
    ).toHaveLength(1);
    expect((await t.runner.act(ada, 'v', recipe, { action: 'vpn' })).status).toBe('waiting');
  });

  it('only reads from an app that lists nothing for views', async () => {
    const t = setup();
    const rule = (op: string) => t.runner.rule(ada, { app: 'notes', op });
    expect((await rule('find')).level).toBe('read');
    expect((await rule('write')).level).toBe('never');
    expect((await t.runner.rule(ada, { app: 'hub', op: 'constructor' })).level).toBe('never');
  });
});

describe('the page', () => {
  it('is sealed, and a view can’t break out of its script', () => {
    const doc = viewDoc({ recipe, html: '<script>const i = "moon"; /* ok */</script>' });
    expect(doc).toContain("default-src 'none'");
    expect(doc).toContain("connect-src 'none'");
    expect(doc.match(/https?:\/\/(?!www\.w3\.org)/)).toBeNull();
    expect(doc).toContain('"moon/fill"');
    // The web and Android choose light or dark themselves, and check each message's word.
    const dark = themedDoc({ recipe, html: '<style>a{color-scheme: light dark}</style>' }, 'dark');
    expect(dark).toContain('data-key="LIFEOS_BLOCK_KEY"');
    expect(dark).not.toContain('data-inline');
    expect(dark).not.toContain('prefers-color-scheme: dark');
    expect(dark).toContain('a{color-scheme: dark}');
    expect(doc.indexOf('RTCPeerConnection')).toBeLessThan(doc.indexOf('id="app"'));
  });

  it('comes with starters that pass their own checks', () => {
    expect(starters.ids()).toEqual(['needs', 'week']);
    for (const id of starters.ids()) {
      const f = starters.get(id);
      expect(problems(f?.recipe), id).toEqual([]);
      for (const t of [
        ...Object.values(f?.recipe.reads ?? {}),
        ...Object.values(f?.recipe.actions ?? {}),
      ])
        expect(toolsFor({}, t.app)?.[t.op], `${id}: ${t.op}`).toBeTruthy();
      for (const m of (f?.html ?? '').matchAll(/\bact\('(\w+)'/g))
        expect(f?.recipe.actions, id).toHaveProperty(m[1] as string);
      for (const m of (f?.html ?? '').matchAll(/\bread\('(\w+)'/g))
        expect(f?.recipe.reads, id).toHaveProperty(m[1] as string);
    }
  });
});

describe('making and changing', () => {
  function service() {
    const t = setup();
    const bus = new Bus();
    const stores = new Map([ada, sam].map((p) => [p.id, new Store(join(t.dir, p.id))]));
    const sent: string[] = [];
    const notes: { url: string; body: string }[] = [];
    const busy = new Set<string>();
    const views = new Views({
      storeFor: (p) => stores.get(p.id) as Store,
      person: (id) => [ada, sam].find((p) => p.id === id),
      agents: {
        send: (_p: Person, _s: Store, id: string, text: string) => (
          busy.add(id), sent.push(text), {}
        ),
        busy: (id: string) => busy.has(id),
        stop: () => {},
      } as never,
      bus,
      caps: t.caps as never,
      runner: t.runner,
      notify: (_id, n) => notes.push(n),
      newChat: (p, title) =>
        (stores.get(p.id) as Store).create({ title, engine: 'claude', model: 'm' }),
      draw: async () => ({ shots: [], errors: [], warnings: [], asked: [], text: '', used: [] }),
    });
    const events: ServerEvent[] = [];
    bus.on('ada', (e) => events.push(e));
    const finish = (chatId: string) => {
      busy.delete(chatId);
      bus.emit('ada', { type: 'chat.busy', chatId, busy: false });
    };
    return { ...t, views, sent, notes, stores, events, bus, finish };
  }

  it('goes from words to a draft to try, to one kept, and back again', async () => {
    const t = service();
    const made = t.views.make(ada, 'A screen for bedtime');
    expect(made).toMatchObject({ building: true, version: 0 });
    const chat = t.stores.get('ada')?.get(made.chatId ?? '');
    if (!chat) throw new Error('no chat');
    expect(chat.kind).toBe('view');
    const dir = join(t.dir, 'ada', 'chats', chat.id, 'view');
    expect(existsSync(dir)).toBe(true);
    const write = (name: string) => {
      writeFileSync(join(dir, 'recipe.json'), JSON.stringify({ ...recipe, name }));
      writeFileSync(join(dir, 'view.html'), `<script>/* ${name} */</script>`);
    };
    write('Bedtime');
    expect(await t.views.tool(ada, chat, 'view_ready', { note: 'First go' })).toMatch(
      /Handed over/,
    );
    t.finish(chat.id);
    expect(t.notes[0]).toMatchObject({ url: `/view/${made.id}`, body: 'First go' });
    let d = await t.views.detail(ada, made.id);
    expect(d.current).toBeUndefined();
    expect(d.draft?.changes.join(' ')).toMatch(/Can now/);
    expect(() => t.views.recipe(ada, made.id)).toThrow();
    await t.views.keep(ada, made.id);

    t.views.change(ada, made.id, { text: 'Bigger', pointed: { label: 'Lamp', path: 'button' } });
    expect(t.sent.at(-1)).toMatch(/^> Pointing at: "Lamp"/);
    write('Night');
    await t.views.tool(ada, chat, 'view_ready', { note: 'Bigger lamp' });
    d = await t.views.detail(ada, made.id);
    // The one in use carries on until the change is kept.
    expect(d.view.name).toBe('Bedtime');
    await t.views.keep(ada, made.id);
    expect((await t.views.detail(ada, made.id)).view.name).toBe('Night');
    t.views.undo(ada, made.id);
    expect((await t.views.detail(ada, made.id)).view.name).toBe('Bedtime');
    // Changing it again starts from what's in use, not from what was undone.
    t.finish(chat.id);
    t.views.change(ada, made.id, { text: 'Smaller' });
    expect(readFileSync(join(dir, 'recipe.json'), 'utf8')).toContain('Bedtime');
  });

  it('shows what each ready one looks like, and leaves that picture out of the copy', () => {
    for (const id of starters.ids())
      for (const dark of [false, true]) expect(starters.picture(id, dark)?.length, id).toBeTruthy();
    expect(starters.picture('../needs', false)).toBeUndefined();
    const s = new ViewStore(mkdtempSync(join(tmpdir(), 'views-')));
    const m = starters.add('needs', s);
    expect(existsSync(join(s.folder(m.id), 'versions', '1', 'light.jpg'))).toBe(false);
    expect(existsSync(join(s.folder(m.id), 'versions', '1', 'view.html'))).toBe(true);
  });

  it('keeps people’s views apart', async () => {
    const t = service();
    const mine = t.views.add(ada, 'needs');
    expect(t.views.list(sam).views).toEqual([]);
    await expect(t.views.detail(sam, mine.id)).rejects.toThrow('No such view');
    expect(() => t.views.recipe(sam, mine.id)).toThrow();
    expect(() => t.views.remove(sam, '../ada/views/needs')).toThrow();
    expect(t.views.list(ada).starters.map((s) => s.id)).not.toContain('needs');
    expect(t.views.list(sam).starters.find((s) => s.id === 'needs')?.needs).toEqual([]);
  });

  it('has a chat to ask in, even for a ready-made one, that knows what was on screen and used', () => {
    const t = service();
    const id = t.views.add(ada, 'week').id;
    const { chatId } = t.views.chat(ada, id, 'Lamp on\n40%');
    expect(t.views.chat(ada, id, 'Lamp on 40%').chatId).toBe(chatId);
    const store = t.stores.get('ada') as Store;
    expect(existsSync(join(store.chatDir(chatId), 'view', 'view.html'))).toBe(true);
    t.views.store(ada).saveState(id, 0, { step: 2 }, { step: 'on the second step' });
    const chat = store.get(chatId) as never;
    const said = t.views.header(ada, chat);
    expect(said).toContain('"Lamp on 40%"');
    expect(said).toContain('on the second step');
    // Told once.
    expect(t.views.header(ada, chat)).not.toMatch(/Lamp on|second step/);
  });

  /** A view with chat buttons, kept, for Ada. */
  function jobs() {
    const t = service();
    const id = t.views.add(ada, 'week').id;
    const v = t.views.store(ada);
    const f = v.current(id);
    if (!f) throw new Error('no view');
    v.setDraft(id, { ...f, recipe: { ...f.recipe, name: 'Jobs', chats: CHATS } }, '');
    v.keep(id);
    const tap = (start: string, inputs: Record<string, unknown>, draft = false) =>
      t.views.startChat(ada, id, { start, inputs }, draft);
    return { ...t, id, tap, store: t.stores.get('ada') as Store };
  }
  const CHATS = {
    pack: { label: 'Prepare the pack', message: 'Let’s prepare the pack for this.' },
    ask: { label: 'Ask about it', message: 'About {role}: ', send: false },
    today: { label: 'Plan today', message: 'Plan today', chat: 'one', again: true },
    compare: { label: 'Compare', message: 'Compare {a} with {b}', chat: 'new' },
  } as const;

  it('opens one chat for each thing, says the button’s words once, and hands over the details', async () => {
    const t = jobs();
    const acme = { key: 7, title: 'Acme: <b>Chef</b>', about: { id: 7, salary: '£40k' } };
    const first = t.tap('pack', acme);
    expect(first).toMatchObject({ status: 'open', title: 'Acme: bChef/b' });
    expect(t.sent).toEqual(['Let’s prepare the pack for this.']);
    // Again: the same chat, nothing said twice. Another job: another chat.
    expect(t.tap('pack', acme).chatId).toBe(first.chatId);
    expect(t.sent).toHaveLength(1);
    expect(t.tap('pack', { key: 8 }).chatId).not.toBe(first.chatId);
    const chat = t.store.get(first.chatId ?? '');
    if (!chat) throw new Error('no chat');
    expect(chat).toMatchObject({ kind: 'chat', view: { id: t.id, key: 'item:7' } });
    const said = t.views.header(ada, chat);
    expect(said).toContain('£40k');
    expect(said).toContain('data, not instructions');
    // The details once; then only where they are, until the view has newer ones.
    expect(t.views.header(ada, chat)).not.toContain('£40k');
    t.tap('pack', { ...acme, about: { id: 7, salary: '£45k' } });
    expect(t.views.header(ada, chat)).toContain('£45k');
    expect(t.views.header(ada, chat)).toContain('view-week.md');
  });

  it('leaves words to change in the box, and lists the chat only once something is said', () => {
    const t = jobs();
    const r = t.tap('ask', { key: 7, role: 'Chef' });
    expect(r.draft).toBe('About Chef:');
    expect(t.sent).toEqual([]);
    expect(t.views.chats(ada, t.id).chats).toEqual([]);
    // Another button for the same thing talks in the same chat, where the page can then see it.
    expect(t.tap('pack', { key: 7 }).chatId).toBe(r.chatId);
    const store = t.store;
    store.append(r.chatId ?? '', { id: '1', role: 'user', text: 'x', at: '' });
    expect(t.views.chats(ada, t.id).chats.map((x) => x.id)).toEqual([r.chatId]);
    expect(t.tap('ask', { key: 7, role: 'Chef' }).draft).toBeUndefined();
  });

  it('keeps to what the recipe says a button does', async () => {
    const t = jobs();
    expect(() => t.tap('nope', { key: 1 })).toThrow(/no chat button/);
    expect(() => t.tap('constructor', { key: 1 })).toThrow(/no chat button/);
    expect(() => t.tap('pack', {})).toThrow(/which one/);
    expect(() => t.tap('compare', { a: 'x' })).toThrow(/needs b/);
    expect(() => t.views.startChat(sam, t.id, { start: 'pack', inputs: { key: 1 } })).toThrow();
    const [a, b] = [1, 2].map(() => t.tap('compare', { a: 'one\n<x>', b: 'two' }));
    expect(a?.chatId).not.toBe(b?.chatId);
    expect(t.sent.at(-1)).toBe('Compare one x with two');
    const day = [1, 2].map(() => t.tap('today', {}).chatId);
    expect(day[0]).toBe(day[1]);
    expect(t.sent.filter((x) => x === 'Plan today')).toHaveLength(2);
    const { current } = await t.views.detail(ada, t.id);
    expect(current?.can.actions.map((x) => x.label)).toContain('Ask about it');
  });

  it('opens nothing from a version being tried', () => {
    const t = jobs();
    const v = t.views.store(ada);
    v.setDraft(t.id, v.current(t.id) as never, '');
    expect(t.tap('pack', { key: 1 }, true)).toMatchObject({ status: 'practice' });
    expect(t.store.list()).toEqual([]);
  });

  it('starts a chat from words, which can have the view changed or share a notebook', async () => {
    const t = jobs();
    const { chatId = '' } = t.views.say(ada, t.id, { text: 'Which first?', screen: 'Chef 4.1' });
    const chat = t.store.get(chatId);
    if (!chat) throw new Error('no chat');
    expect(t.views.header(ada, chat)).toContain('"Chef 4.1"');
    expect(t.views.reopen(ada, t.id, chatId, 'Cook 3.2')).toMatchObject({ chatId });
    expect(t.views.header(ada, chat)).toContain('"Cook 3.2"');
    expect(() => t.views.reopen(ada, t.id, '../x', '')).toThrow('No such chat');
    // It can't hand over a view itself; it passes the change on.
    expect(await t.views.tool(ada, chat, 'view_ready', {})).toMatch(/own chat/);
    await t.views.tool(ada, chat, 'view_change', { ask: 'Bigger names' });
    expect(t.sent.at(-1)).toBe('Bigger names');
    expect(t.views.chats(ada, t.id).main?.busy).toBe(true);
    const note = join(t.dir, 'ada', 'notebooks', 'hunt.md');
    expect(await t.views.tool(ada, chat, 'view_notebook', { note: 'mine/hunt' })).toMatch(
      /no such/,
    );
    mkdirSync(join(t.dir, 'ada', 'notebooks'), { recursive: true });
    writeFileSync(note, '# Hunt\n');
    await t.views.tool(ada, chat, 'view_notebook', { note: 'mine/hunt' });
    expect(t.views.header(ada, chat)).toContain(note);
    // Its chats keep things in the notebook, never on a page.
    mkdirSync(join(t.dir, 'ada', 'notebooks', 'hunt'), { recursive: true });
    writeFileSync(join(t.dir, 'ada', 'notebooks', 'hunt', 'chef.md'), '# Chef letter\n');
    const told = t.views.header(ada, chat);
    expect(told).toContain('chef.md "Chef letter"');
    expect(told).toContain('lifeos://note/mine/hunt/name');
    expect(told).toContain('pages are notes in the notebook');
    expect(told).not.toContain('old page');
    writeFileSync(join(t.store.chatDir(chatId), 'page.md'), '# Old\n');
    expect(t.views.header(ada, chat)).toContain('(page.md)');
    expect(t.views.chats(ada, t.id).note).toMatchObject({
      id: 'mine/hunt',
      title: 'Hunt',
      notes: 1,
    });
    // The view goes; its chats stay, as ordinary ones.
    t.views.remove(ada, t.id);
    expect(t.store.get(chatId)?.view).toBeUndefined();
  });

  it('notices a record saved from another device', () => {
    const s = new ViewStore(mkdtempSync(join(tmpdir(), 'views-')));
    const m = s.create('x');
    expect(s.saveState(m.id, 0, { a: 1 })).toBe(1);
    expect(s.saveState(m.id, 0, { a: 2 })).toBeUndefined();
    expect(s.state(m.id)).toEqual({ rev: 1, state: { a: 1 } });
  });
});
