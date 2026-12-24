import type { LiveBlock } from '@lifeos/shared';
import { api, fileUrl } from './api';
import { type Message, PageHost, type PageUi, type Recipe, reason } from './pageHost';

/** What the chat around a block does for it. */
export interface BlockUi extends PageUi {
  height(h: number): void;
  sent(text: string): void;
}

/** Runs one live block: a sealed page as tall as what's in it, that can also send a line to its chat. */
export class BlockHost extends PageHost<BlockUi> {
  private asked = false;

  constructor(
    private chatId: string,
    block: LiveBlock,
    /** The JSON in its fence. */
    private given: unknown,
    ui: BlockUi,
  ) {
    super(
      `/chats/${chatId}/live/${encodeURIComponent(block.name)}`,
      `lifeos.block.${chatId}/${block.name}`,
      block.recipe as Recipe,
      block,
      ui,
    );
  }

  protected whole() {
    return { state: this.state, given: this.given, mode: 'live' };
  }

  override receive(m: Message) {
    if (m.type === 'size') this.ui.height(Number(m.height) || 0);
    else if (m.type === 'send') void this.send(m);
    else if (m.type === 'file') void this.picture(m, fileUrl(this.chatId, String(m.path)));
    else super.receive(m);
  }

  private async send(m: Message) {
    const text = String(m.text ?? '')
      .trim()
      .slice(0, 4000);
    if (!text || this.asked)
      return this.reply(m, { status: 'refused', message: 'Already sending.' });
    this.asked = true;
    try {
      // The chat should find the values already there.
      await this.flush();
      await api.send(this.chatId, text);
      this.ui.notice({ text: 'Sent to the chat' });
      this.ui.sent(text);
      this.reply(m, { status: 'done', message: 'Sent' });
    } catch (e) {
      this.ui.notice({ text: `Couldn’t send: ${reason(e)}`, bad: true });
      this.reply(m, { status: 'failed', message: reason(e) });
    } finally {
      this.asked = false;
    }
  }
}
