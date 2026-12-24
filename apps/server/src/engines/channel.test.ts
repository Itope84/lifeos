import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FOLLOW_UP_MS, PromptChannel } from './channel.ts';

const msg = (m: unknown) => m as SDKMessage;
const jobs = (n: number, ambient = false) =>
  msg({
    type: 'system',
    subtype: 'background_tasks_changed',
    tasks: Array.from({ length: n }, (_, i) => ({ task_id: `${i}`, ambient })),
  });
const result = msg({ type: 'result' });
const init = msg({ type: 'system', subtype: 'init' });
const working = msg({ type: 'assistant' });

/** Starts reading the prompt; `closed()` says whether the channel has ended. */
async function open() {
  const channel = new PromptChannel('hi');
  const it = channel.prompt();
  const first = await it.next();
  let ended = false;
  void it.next().then((r) => {
    ended = !!r.done;
  });
  const closed = async () => {
    await vi.advanceTimersByTimeAsync(0);
    return ended;
  };
  return { channel, first, closed };
}

describe('PromptChannel', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('sends the message and closes at the result when there are no background jobs', async () => {
    const { channel, first, closed } = await open();
    expect(first.value).toMatchObject({ type: 'user', message: { role: 'user', content: 'hi' } });
    channel.see(working);
    expect(await closed()).toBe(false);
    channel.see(result);
    expect(await closed()).toBe(true);
  });

  it('stays open past the result until the job ends and its follow-up is done', async () => {
    const { channel, closed } = await open();
    channel.see(jobs(1));
    channel.see(result);
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(await closed()).toBe(false);
    channel.see(jobs(0));
    channel.see(init);
    channel.see(working);
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(await closed()).toBe(false);
    channel.see(result);
    await vi.advanceTimersByTimeAsync(FOLLOW_UP_MS);
    expect(await closed()).toBe(true);
  });

  it('closes when a job ends and nothing follows', async () => {
    const { channel, closed } = await open();
    channel.see(jobs(1));
    channel.see(result);
    channel.see(jobs(0));
    expect(await closed()).toBe(false);
    await vi.advanceTimersByTimeAsync(FOLLOW_UP_MS);
    expect(await closed()).toBe(true);
  });

  it('does not wait for ambient tasks', async () => {
    const { channel, closed } = await open();
    channel.see(jobs(1, true));
    channel.see(result);
    expect(await closed()).toBe(true);
  });

  it('closes when told to (stopped or failed)', async () => {
    const { channel, closed } = await open();
    channel.see(jobs(1));
    channel.close();
    expect(await closed()).toBe(true);
  });
});
