import type { SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';

/** After a chat's last background job ends, how long Claude Code gets to start its follow-up before we close. */
export const FOLLOW_UP_MS = 10_000;

/**
 * The prompt of one LifeOS turn, kept open while the agent has background jobs. Permission answers travel on the same
 * channel as the prompt. Given a plain string, the SDK closes that channel at the first result, so when a background
 * job finished later and Claude Code carried on, every tool that asks failed with "Stream closed" (Dec 2026).
 */
export class PromptChannel {
  private release: () => void = () => {};
  private held = new Promise<void>((r) => {
    this.release = r;
  });
  private live = 0;
  private hadJobs = false;
  /** The agent has given its result and hasn't started working again. */
  private resting = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private text: string) {}

  async *prompt(): AsyncGenerator<SDKUserMessage> {
    yield {
      type: 'user',
      message: { role: 'user', content: this.text },
      parent_tool_use_id: null,
    };
    await this.held;
  }

  /** Follows the session's messages: closes once the agent has finished and no background job is left. */
  see(m: SDKMessage) {
    if (m.type === 'system' && m.subtype === 'background_tasks_changed') {
      this.live = m.tasks.filter((t) => !t.ambient).length;
      if (this.live) this.hadJobs = true;
    } else if (m.type === 'result') this.resting = true;
    else if (
      m.type === 'assistant' ||
      m.type === 'stream_event' ||
      (m.type === 'system' && m.subtype === 'init')
    )
      this.resting = false;
    else return;
    clearTimeout(this.timer);
    if (!this.resting || this.live) return;
    // A job that has just ended may still wake the agent; without jobs there is nothing to wait for.
    if (this.hadJobs) this.timer = setTimeout(() => this.close(), FOLLOW_UP_MS);
    else this.close();
  }

  close() {
    clearTimeout(this.timer);
    this.release();
  }
}
