import { describe, expect, it } from 'vitest';
import { PhoneRelay } from './phone.ts';

describe('Phone relay', () => {
  it('sends a command to the newest phone link and returns its reply', async () => {
    const relay = new PhoneRelay();
    const opts = { chatId: 'c1', chatTitle: 'Shop', by: 'claude', command: { cmd: 'observe' } };
    expect(JSON.parse(await relay.run('p', opts)).error.code).toBe('PHONE_OFFLINE');
    const sent: { event: string; data: string }[] = [];
    const detach = relay.attach('p', {
      since: Date.now(),
      send: async (event, data) => {
        sent.push({ event, data });
        const { id, tab } = JSON.parse(data);
        expect(tab).toBe('c1');
        setTimeout(() => relay.reply('p', id, '{"ok":true,"page":"hi"}'), 5);
      },
    });
    expect(relay.online('p')).toBe(true);
    expect(await relay.run('p', opts)).toBe('{"ok":true,"page":"hi"}');
    expect(JSON.parse(sent[0]?.data ?? '{}').command).toBe('{"cmd":"observe"}');
    expect(JSON.parse(await relay.run('p', { ...opts, command: { x: 1 } })).error.code).toBe(
      'BAD_COMMAND',
    );
    detach();
    expect(relay.online('p')).toBe(false);
  });
});
