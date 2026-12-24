import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Approval, type Chat, emptyUsage, type Person } from '@lifeos/shared';
import { describe, expect, it } from 'vitest';
import { Bus } from './bus.ts';
import { Gate } from './gate.ts';
import {
  browserBlock,
  cleanValues,
  MemoryStore,
  matchAddress,
  onSite,
  siteOf,
  TAINT_MS,
  Vault,
} from './secrets.ts';

const owner: Person = { id: 'o', name: 'Owner', shell: true, admin: true };
const guest: Person = { id: 'w', name: 'Guest', shell: false, admin: false };
const chat = (id = 'c'): Chat => ({
  id,
  title: 'Groceries',
  kind: 'chat',
  engine: 'claude',
  model: 'm',
  trust: 'normal',
  status: 'active',
  sessions: [],
  usage: emptyUsage(),
  createdAt: '',
  updatedAt: '',
});
const card = { name: 'T Person', number: '4242 4242 4242 4242', expiry: '8/29', cvc: '123' };

function setup() {
  const bus = new Bus();
  const seen: Approval[] = [];
  bus.on('o', (e) => {
    if (e.type === 'approval') seen.push(e.approval);
  });
  let t = 1_000_000;
  const store = new MemoryStore();
  const dir = mkdtempSync(join(tmpdir(), 'secrets-'));
  const vault = new Vault(dir, bus, store, () => t);
  return { vault, seen, store, dir, advance: (ms: number) => (t += ms) };
}

const pay = {
  kind: 'payment_card',
  site: 'https://www.tesco.com/checkout',
  reason: 'Groceries',
  amount: '£84.20',
};

describe('sites', () => {
  it('reduces an address to its site and matches subdomains over https only', () => {
    expect(siteOf('https://www.Tesco.com/checkout?x=1')).toBe('tesco.com');
    expect(siteOf('tesco.com')).toBe('tesco.com');
    expect(siteOf('not a site')).toBeNull();
    expect(onSite('https://secure.tesco.com/pay', 'tesco.com')).toBe(true);
    expect(onSite('https://tesco.com.evil.io/pay', 'tesco.com')).toBe(false);
    expect(onSite('https://nottesco.com/', 'tesco.com')).toBe(false);
    expect(onSite('http://tesco.com/', 'tesco.com')).toBe(false);
  });
});

describe('cleanValues', () => {
  it('tidies a card and says what is wrong', () => {
    expect(cleanValues('payment_card', card)).toEqual({
      name: 'T Person',
      number: '4242424242424242',
      expiry: '08/29',
      cvc: '123',
    });
    expect(cleanValues('payment_card', { ...card, number: '12' })).toMatch(/card number/);
    expect(cleanValues('payment_card', { ...card, expiry: '13/29' })).toMatch(/Expiry/);
    expect(cleanValues('login', { username: 'me' })).toMatch(/Password/);
  });
});

describe('Vault', () => {
  it('asks the person with a form, gives the agent a ref, never the values', async () => {
    const { vault, seen } = setup();
    const asked = vault.request(owner, chat(), pay);
    await Promise.resolve();
    const a = seen[0] as Approval;
    expect(a.secret).toMatchObject({ kind: 'payment_card', site: 'tesco.com', amount: '£84.20' });
    expect(vault.waiting('o')).toHaveLength(1);
    expect(await vault.answer('o', a.id, { values: { ...card, cvc: '1' } })).toMatch(
      /security code/,
    );
    expect(await vault.answer('o', a.id, { values: card })).toBeNull();
    const r = await asked;
    expect(r).toMatchObject({ kind: 'payment_card', site: 'tesco.com', label: 'Visa ending 4242' });
    expect(JSON.stringify(r)).not.toContain('4242424242424242');
    expect(vault.waiting('o')).toHaveLength(0);
  });

  it('needs an amount for a payment, and a reason', async () => {
    const { vault } = setup();
    expect(await vault.request(owner, chat(), { ...pay, amount: '' })).toMatch(/amount/);
    expect(await vault.request(owner, chat(), { ...pay, reason: ' ' })).toMatch(/reason/);
  });

  it('says no when the person does, and when the chat is stopped', async () => {
    const { vault, seen } = setup();
    const one = vault.request(owner, chat(), pay);
    await Promise.resolve();
    expect(vault.no('o', (seen[0] as Approval).id)).toBe(true);
    expect(await one).toBe('The person said no.');
    const two = vault.request(owner, chat(), pay);
    vault.cancelChat('c');
    expect(await two).toBe('The person said no.');
  });

  it('hands back "still waiting" after a while, and wait() carries on', async () => {
    const { vault, seen } = setup();
    const r = await vault.request(owner, chat(), pay, 5);
    expect(r).toEqual({ waiting: (seen[0] as Approval).id });
    const later = vault.wait('o', 'c', (seen[0] as Approval).id, 5_000);
    await vault.answer('o', (seen[0] as Approval).id, { values: card });
    expect(await later).toMatchObject({ label: 'Visa ending 4242' });
    expect(await vault.wait('o', 'other', (seen[0] as Approval).id, 5)).toMatch(/No such ask/);
  });

  it('only fills in the asking chat, for the right fields, until it expires', async () => {
    const { vault, seen, advance } = setup();
    const asked = vault.request(owner, chat(), pay);
    await Promise.resolve();
    await vault.answer('o', (seen[0] as Approval).id, { values: card });
    const r = (await asked) as { ref: string };
    expect(vault.use('o', 'c', r.ref, 'number')).toEqual({
      site: 'tesco.com',
      kind: 'payment_card',
      value: '4242424242424242',
    });
    expect(vault.use('o', 'c', r.ref, 'expiry_year4')).toMatchObject({ value: '2029' });
    expect(vault.use('o', 'other-chat', r.ref, 'number')).toMatch(/No such secret/);
    expect(vault.use('w', 'c', r.ref, 'number')).toMatch(/No such secret/);
    expect(vault.use('o', 'c', r.ref, 'password')).toMatch(/field must be/);
    advance(31 * 60_000);
    expect(vault.use('o', 'c', r.ref, 'number')).toMatch(/expired/);
  });

  it('saves to the store (never the list file) and offers it next time; sign-ins only for their site', async () => {
    const { vault, seen, store, dir } = setup();
    const first = vault.request(owner, chat(), pay);
    await Promise.resolve();
    await vault.answer('o', (seen[0] as Approval).id, { values: card, save: true });
    await first;
    const list = vault.list('o');
    expect(list).toEqual([
      expect.objectContaining({ kind: 'payment_card', label: 'Visa ending 4242' }),
    ]);
    expect(readFileSync(join(dir, 'o', 'saved-secrets.json'), 'utf8')).not.toContain(
      '424242424242',
    );
    expect(store.items.size).toBe(1);

    const second = vault.request(owner, chat(), pay);
    await Promise.resolve();
    expect((seen[1] as Approval).secret?.saved).toHaveLength(1);
    await vault.answer('o', (seen[1] as Approval).id, { savedId: list[0]?.id ?? '' });
    const r = (await second) as { ref: string };
    expect(vault.use('o', 'c', r.ref, 'cvc')).toMatchObject({ value: '123' });

    const login = vault.request(owner, chat(), {
      kind: 'login',
      site: 'zacks.com',
      reason: 'Read the list',
    });
    await Promise.resolve();
    await vault.answer('o', (seen[2] as Approval).id, {
      values: { username: 'me@x.com', password: 'hunter2hunter2' },
      save: true,
    });
    await login;
    vault.request(owner, chat(), { kind: 'login', site: 'other.com', reason: 'x' });
    await Promise.resolve();
    expect((seen[3] as Approval).secret?.saved).toHaveLength(0);
    const zacks = vault.list('o').find((s) => s.site === 'zacks.com');
    expect(await vault.answer('o', (seen[3] as Approval).id, { savedId: zacks?.id ?? '' })).toMatch(
      /for zacks\.com/,
    );

    expect(await vault.remove('o', list[0]?.id ?? '')).toBe(true);
    expect(store.items.size).toBe(1);
    expect(vault.list('o')).toHaveLength(1);
  });

  it("keeps each person's saved ones apart", async () => {
    const { vault, seen, dir } = setup();
    const first = vault.request(owner, chat(), pay);
    await Promise.resolve();
    await vault.answer('o', (seen[0] as Approval).id, { values: card, save: true });
    await first;
    expect(vault.list('w')).toEqual([]);
    expect(existsSync(join(dir, 'w', 'saved-secrets.json'))).toBe(false);
    void vault.request(guest, chat('wc'), pay);
    await Promise.resolve();
    const theirs = vault.waiting('w')[0];
    expect(theirs?.secret?.saved).toEqual([]);
    expect(
      await vault.answer('w', theirs?.id ?? '', { savedId: vault.list('o')[0]?.id ?? '' }),
    ).toMatch(/gone/);
  });

  it('takes typed values out of what the browser returns, and turns risky tools off for a while', () => {
    const { vault, advance } = setup();
    expect(vault.tainted('o')).toBe(false);
    vault.typed('o', '4242424242424242');
    vault.typed('o', '123');
    vault.typed('o', 'hunter2hunter2');
    const page =
      'textbox "Card" value="4242 4242 4242 4242"\ntextbox "CVC" value="123"\nqty value="2"\nOrder 1234 · 4242-4242-4242-4242 · pw=hunter2hunter2 · u=hunter2hunter2';
    const out = vault.scrub('o', page);
    expect(out).not.toMatch(/4242.?4242|value="123"|hunter2/);
    expect(out).toContain('value="2"');
    expect(out).toContain('Order 1234');
    expect(vault.scrub('w', page)).toBe(page);

    expect(vault.tainted('o')).toBe(true);
    expect(browserBlock(true, 'take_screenshot', {})).toMatch(/Not available/);
    expect(browserBlock(true, 'evaluate_script', {})).toMatch(/Not available/);
    expect(browserBlock(true, 'take_snapshot', { filePath: '/tmp/x' })).toMatch(/Not available/);
    expect(browserBlock(true, 'take_snapshot', {})).toBeNull();
    expect(browserBlock(false, 'take_screenshot', {})).toBeNull();
    advance(TAINT_MS + 1);
    expect(vault.tainted('o')).toBe(false);
  });
});

describe('Gate', () => {
  it('never lets a shell read the saved secrets or drive Chrome directly', () => {
    const gate = new Gate(new Bus());
    const c = { ...chat(), trust: 'autopilot' as const };
    const rule = (command: string) => gate.rule(owner, c, ['/tmp'], 'Bash', { command });
    expect(rule('security find-generic-password -s lifeos-secret -w')).toMatchObject({
      allow: false,
    });
    expect(rule('security dump-keychain -d')).toMatchObject({ allow: false });
    expect(rule('curl http://127.0.0.1:9222/json/list')).toMatchObject({ allow: false });
    expect(rule('curl -k https://127.0.0.1:8860/api/secrets/abc/values')).toMatchObject({
      allow: false,
    });
    expect(rule('pnpm cli token o')).toMatchObject({ allow: false });
    expect(rule('ls')).toEqual({ allow: true });
  });
});

describe('personal details', () => {
  it('asks only for the fields the agent needs, and checks them', async () => {
    const { vault, seen } = setup();
    expect(
      await vault.request(owner, chat(), {
        kind: 'personal_info',
        site: 'gov.uk',
        reason: 'x',
        fields: ['shoe_size'],
      }),
    ).toMatch(/Unknown fields shoe_size/);
    const asked = vault.request(owner, chat(), {
      kind: 'personal_info',
      site: 'gov.uk',
      reason: 'Register to vote',
      fields: ['date_of_birth', 'last_name', 'first_name'],
    });
    await Promise.resolve();
    const a = seen[0] as Approval;
    expect(a.action).toBe('Share personal details');
    expect(a.secret?.fields).toEqual(['first_name', 'last_name', 'date_of_birth']);
    expect(
      await vault.answer('o', a.id, {
        values: { first_name: 'Ada', last_name: 'L', date_of_birth: '31/02/1990' },
      }),
    ).toMatch(/Date of birth/);
    expect(
      await vault.answer('o', a.id, {
        values: { first_name: 'Ada', last_name: 'Lovelace', date_of_birth: '3/8/1990' },
        save: true,
      }),
    ).toBeNull();
    const r = (await asked) as { ref: string; label: string };
    expect(r.label).toBe('Ada Lovelace');
    expect(vault.use('o', 'c', r.ref, 'date_of_birth')).toMatchObject({ value: '03/08/1990' });
    expect(vault.use('o', 'c', r.ref, 'dob_iso')).toMatchObject({ value: '1990-08-03' });
    expect(vault.use('o', 'c', r.ref, 'full_name')).toMatchObject({ value: 'Ada Lovelace' });
    expect(vault.list('o')[0]?.fields).toEqual(['first_name', 'last_name', 'date_of_birth']);
  });

  it('adds what a saved one lacks, and only lets the agent type what was asked for', async () => {
    const { vault, seen, store } = setup();
    const first = vault.request(owner, chat(), {
      kind: 'personal_info',
      site: 'gov.uk',
      reason: 'x',
      fields: ['first_name', 'last_name', 'date_of_birth'],
    });
    await Promise.resolve();
    await vault.answer('o', (seen[0] as Approval).id, {
      values: { first_name: 'Ada', last_name: 'Lovelace', date_of_birth: '03/08/1990' },
      save: true,
    });
    await first;
    const id = vault.list('o')[0]?.id ?? '';

    const second = vault.request(owner, chat(), {
      kind: 'personal_info',
      site: 'shop.com',
      reason: 'Delivery',
      fields: ['first_name', 'postcode'],
    });
    await Promise.resolve();
    const a = seen[1] as Approval;
    expect(a.secret?.saved.map((s) => s.id)).toEqual([id]);
    expect(await vault.answer('o', a.id, { savedId: id })).toMatch(/Postcode is missing/);
    expect(
      await vault.answer('o', a.id, { savedId: id, values: { postcode: 'SW1A 1AA' }, save: true }),
    ).toBeNull();
    const r = (await second) as { ref: string };
    expect(vault.use('o', 'c', r.ref, 'postcode')).toMatchObject({ value: 'SW1A 1AA' });
    expect(vault.use('o', 'c', r.ref, 'date_of_birth')).toMatch(/only shared first_name, postcode/);
    expect(vault.use('o', 'c', r.ref, 'dob_year')).toMatch(/only shared/);
    expect(vault.use('o', 'c', r.ref, 'full_name')).toMatch(/only shared/);
    expect(store.items.get(`o:${id}`)?.postcode).toBe('SW1A 1AA');
    expect(vault.list('o')[0]?.fields).toContain('postcode');
  });
});

describe('the calendar link', () => {
  it("leaves accounts.ts's secrets.json alone, and a request still works beside it", async () => {
    const { vault, seen, dir } = setup();
    mkdirSync(join(dir, 'o'), { recursive: true });
    writeFileSync(join(dir, 'o', 'secrets.json'), '{"ical":"https://example.com/private.ics"}');
    const asked = vault.request(owner, chat(), pay);
    await Promise.resolve();
    expect(seen).toHaveLength(1);
    await vault.answer('o', (seen[0] as Approval).id, { values: card, save: true });
    await asked;
    expect(readFileSync(join(dir, 'o', 'secrets.json'), 'utf8')).toBe(
      '{"ical":"https://example.com/private.ics"}',
    );
    expect(vault.list('o')).toHaveLength(1);
  });
});

describe('view and edit', () => {
  it('shows a saved one to the person, and replaces its values', async () => {
    const { vault, seen, store } = setup();
    const first = vault.request(owner, chat(), pay);
    await Promise.resolve();
    await vault.answer('o', (seen[0] as Approval).id, { values: card, save: true });
    await first;
    const id = vault.list('o')[0]?.id ?? '';
    expect(await vault.reveal('o', id)).toMatchObject({ number: '4242424242424242', cvc: '123' });
    expect(await vault.reveal('w', id)).toBeNull();
    expect(await vault.edit('o', id, { ...card, number: '12' })).toMatch(/card number/);
    expect(
      await vault.edit('o', id, { ...card, number: '5555 5555 5555 4444', expiry: '01/30' }),
    ).toBeNull();
    expect(vault.list('o')[0]?.label).toBe('Mastercard ending 4444');
    expect(store.items.get(`o:${id}`)?.expiry).toBe('01/30');
    expect(await vault.edit('w', id, card)).toMatch(/No such/);
  });

  it('lets personal details drop or add fields, and a sign-in change its site', async () => {
    const { vault, seen } = setup();
    const p = vault.request(owner, chat(), {
      kind: 'personal_info',
      site: 'gov.uk',
      reason: 'x',
      fields: ['first_name', 'postcode'],
    });
    await Promise.resolve();
    await vault.answer('o', (seen[0] as Approval).id, {
      values: { first_name: 'Ada', postcode: 'SW1A 1AA' },
      save: true,
    });
    await p;
    const id = vault.list('o')[0]?.id ?? '';
    expect(
      await vault.edit('o', id, { first_name: 'Ada', last_name: 'King', postcode: '' }),
    ).toBeNull();
    expect(vault.list('o')[0]).toMatchObject({
      label: 'Ada King',
      fields: ['first_name', 'last_name'],
    });
    expect(await vault.edit('o', id, {})).toMatch(/forget it/);

    const l = vault.request(owner, chat(), { kind: 'login', site: 'zacks.com', reason: 'x' });
    await Promise.resolve();
    await vault.answer('o', (seen[1] as Approval).id, {
      values: { username: 'me', password: 'pw' },
      save: true,
    });
    await l;
    const lid = vault.list('o').find((x) => x.kind === 'login')?.id ?? '';
    expect(
      await vault.edit('o', lid, { username: 'me', password: 'pw2' }, 'https://www.zacks.com/x'),
    ).toBeNull();
    expect(vault.list('o').find((x) => x.id === lid)).toMatchObject({
      site: 'zacks.com',
      label: 'me on zacks.com',
    });
    expect(await vault.edit('o', lid, { username: 'me', password: 'pw2' }, 'nonsense')).toMatch(
      /site/,
    );
  });
});

describe('matchAddress', () => {
  const list = [
    '{Please select an address}',
    '1, 40 KILN ROW, GRAVESEND, DA11 9ZZ',
    '2, 40 KILN ROW, GRAVESEND, DA11 9ZZ',
    '11, 40 KILN ROW, GRAVESEND, DA11 9ZZ',
    '40 KILN ROW, GRAVESEND, DA11 9ZZ',
    '42 KILN ROW, GRAVESEND, DA11 9ZZ',
    '40A KILN ROW, GRAVESEND, DA11 9ZZ',
    '{Enter a different post code}',
  ];
  it('finds a flat whatever the site writes', () => {
    expect(matchAddress('Flat 1, 40 Kiln Row', list)).toEqual({ index: 1 });
    expect(matchAddress('Flat 11, 40 Kiln Row', list)).toEqual({ index: 3 });
    expect(matchAddress('flat 2 40 kiln row', list)).toEqual({ index: 2 });
  });
  it('prefers the house to the flats in it, and tells 40 from 40A and 42', () => {
    expect(matchAddress('40 Kiln Row', list)).toEqual({ index: 4 });
    expect(matchAddress('40a Kiln Row', list)).toEqual({ index: 6 });
    expect(matchAddress('42 Kiln Rw', list)).toEqual({ matched: 0 });
  });
  it('treats Rd and Road alike', () => {
    expect(matchAddress('7 Station Rd', ['5 STATION ROAD, X', '7 STATION ROAD, X'])).toEqual({
      index: 1,
    });
  });
  it('says how many matched when it can’t tell, and never guesses', () => {
    expect(matchAddress('Kiln Row', list)).toEqual({ matched: 6 });
    expect(matchAddress('9 Nowhere Lane', list)).toEqual({ matched: 0 });
    expect(matchAddress('Kiln Row', list.slice(0, 5))).toEqual({ matched: 4 });
  });
});

describe('car registration', () => {
  it('is tidied to capitals', () => {
    expect(
      cleanValues('personal_info', { vehicle_registration: ' bl73  dko ' }, [
        { key: 'vehicle_registration', label: 'Car registration', input: 'text' },
      ]),
    ).toEqual({ vehicle_registration: 'BL73 DKO' });
  });
});
