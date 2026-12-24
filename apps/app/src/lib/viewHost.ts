import type { ViewChatStart, ViewDetail, ViewPage } from '@lifeos/shared';
import { api } from './api';
import {
  type Answer,
  type Kept,
  type Message,
  PageHost,
  type PageUi,
  type Recipe,
  type State,
} from './pageHost';
import { useSession } from './session';

/** What the screen around a view does for it. */
export interface ViewUi extends PageUi {
  /** It has drawn itself at least once. */
  drawn(): void;
  /** Reads that couldn't be refreshed: what's shown is from then. */
  oldest(at: string | undefined): void;
  suggest(s: Suggestion): void;
  pointed(p: Pointed): void;
  awake(on: boolean): void;
  /** One of its chats was opened by a button in it. */
  chat(r: ViewChatStart): void;
}
export interface Suggestion {
  key: string;
  value: unknown;
  text: string;
}
export interface Pointed {
  label: string;
  path: string;
}
type Answers = Record<string, Answer>;

const KEY = 'lifeos.view.';
/** The newest record this tab has seen: a page put away and brought back starts from it, not from an older fetch. */
const records = new Map<string, Kept>();
/** Answers a version has had, so Before and After switch without loading again. */
const had = new Map<string, Answers>();

/** What this browser keeps of a view's answers: to open at once, offline too, and for its picture in the gallery. */
export function keptAnswers(id: string): Answers | undefined {
  try {
    return JSON.parse(localStorage.getItem(`${KEY}${id}.answers`) ?? 'null') ?? undefined;
  } catch {
    return undefined;
  }
}
export function forgetView(id: string) {
  for (const k of ['answers', 'unsaved']) localStorage.removeItem(`${KEY}${id}.${k}`);
  records.delete(id);
}
/** On signing out, or in as someone else: nothing of anyone's views stays behind. */
useSession.subscribe((now, was) => {
  if (!was.token || now.token === was.token || typeof localStorage === 'undefined') return;
  for (const k of Object.keys(localStorage)) if (k.startsWith(KEY)) localStorage.removeItem(k);
  records.clear();
  had.clear();
});

export const newestRecord = (d: ViewDetail): Kept => {
  const seen = records.get(d.view.id);
  return seen && seen.rev > d.rev ? seen : { rev: d.rev, state: d.state };
};

/** Runs one version of a view: the one in use, or one being tried (nothing it does is sent, nothing it sets is kept). */
export class ViewHost extends PageHost<ViewUi> {
  private prefs: ViewDetail['prefs'];
  private chats: ViewDetail['chats'];
  private opening = false;
  private slot: string;
  private private: boolean;
  private id: string;
  private trying: boolean;
  private screens: ((text: string) => void)[] = [];

  constructor(detail: ViewDetail, page: ViewPage, trying: boolean, ui: ViewUi) {
    const id = detail.view.id;
    super(
      `/views/${id}`,
      `${KEY}${id}.${trying ? 'trial' : 'unsaved'}`,
      page.recipe as Recipe,
      newestRecord(detail),
      ui,
    );
    this.id = id;
    this.trying = trying;
    this.prefs = detail.prefs;
    this.chats = detail.chats;
    this.private = detail.view.private;
    this.slot = `${id}:${trying}:${page.hash}`;
    const old = had.get(this.slot) ?? (trying ? {} : (keptAnswers(id) ?? {}));
    // Only answers the recipe says may be shown old are; the rest are asked for afresh.
    this.data = had.has(this.slot)
      ? old
      : Object.fromEntries(
          Object.entries(old).filter(([k]) => this.recipe.reads[k]?.onFail === 'last'),
        );
  }

  protected override extra() {
    return this.trying ? { draft: true } : {};
  }
  protected override pictureExtra(): State {
    return this.trying ? { draft: 1 } : {};
  }
  protected whole() {
    return {
      state: this.state,
      prefs: Object.fromEntries(this.prefs.map((p) => [p.key, p.value])),
      chats: this.chats,
      mode: this.trying ? 'practice' : 'live',
    };
  }
  protected override moved() {
    if (!this.trying) records.set(this.id, { rev: this.rev, state: this.state });
  }

  protected override settled() {
    had.set(this.slot, this.data);
    const stale = Object.entries(this.data)
      .filter(([k, a]) => this.recipe.reads[k] && a.state === 'failed' && a.data != null)
      .map(([, a]) => a.at ?? '')
      .sort();
    this.ui.oldest(stale[0]);
    if (this.trying) return;
    const keep = Object.fromEntries(
      Object.entries(this.data).filter(
        ([k, a]) => a.data != null && (!this.private || this.recipe.reads[k]?.onFail === 'last'),
      ),
    );
    try {
      const text = JSON.stringify(keep);
      if (text.length < 400_000) localStorage.setItem(`${KEY}${this.id}.answers`, text);
    } catch {
      // No room: it loads afresh next time.
    }
  }

  override receive(m: Message) {
    switch (m.type) {
      case 'ready':
        super.receive(m);
        this.ui.drawn();
        break;
      case 'save':
        // Trying it: the page keeps what it set itself; nothing is saved.
        if (this.trying) this.state = (m.state ?? {}) as State;
        else super.receive(m);
        break;
      case 'suggest': {
        const s = { key: String(m.key), value: m.value, text: String(m.text ?? '') };
        const known = this.prefs.find((p) => p.key === s.key);
        if (!this.trying && s.text && JSON.stringify(known?.value) !== JSON.stringify(s.value))
          this.ui.suggest(s);
        break;
      }
      case 'pointed':
        this.ui.pointed({ label: String(m.label || 'this'), path: String(m.path) });
        break;
      case 'chat':
        void this.chat(m);
        break;
      case 'awake':
        this.ui.awake(m.on === true);
        break;
      case 'screen':
        for (const done of this.screens.splice(0)) done(String(m.text ?? ''));
        break;
      default:
        super.receive(m);
    }
  }

  /** A button in it: LifeOS finds or starts the chat, and the screen around the view shows it. */
  private async chat(m: Message) {
    // A second tap while the first is on its way would start two.
    if (this.opening) return this.reply(m, { status: 'refused', message: 'Already opening' });
    this.opening = true;
    try {
      const r = await api.openViewChat(this.id, {
        start: String(m.id),
        inputs: m.inputs ?? {},
        draft: this.trying,
      });
      if (r.status === 'open') this.ui.chat(r);
      else this.ui.notice({ text: r.message ?? '' });
      this.reply(m, { status: r.status === 'open' ? 'done' : r.status, message: r.message ?? '' });
    } catch (e) {
      this.ui.notice({ text: (e as Error).message, bad: true });
      this.reply(m, { status: 'failed', message: (e as Error).message });
    } finally {
      this.opening = false;
    }
  }

  /** Learned, or its chats moved on, elsewhere since. */
  heard({ prefs, chats }: Pick<ViewDetail, 'prefs' | 'chats'>) {
    if (JSON.stringify([prefs, chats]) === JSON.stringify([this.prefs, this.chats])) return;
    this.prefs = prefs;
    this.chats = chats;
    this.push(true);
  }

  insets(top: number, bottom: number) {
    this.ui.post({ type: 'insets', top, bottom });
  }

  point(on: boolean) {
    this.ui.post({ type: 'point', on });
  }

  /** What the page says now, for its chat. */
  screen(): Promise<string> {
    return new Promise((done) => {
      const t = setTimeout(() => done(''), 600);
      this.screens.push((text) => {
        clearTimeout(t);
        done(text);
      });
      this.ui.post({ type: 'screen' });
    });
  }
}

/** A view's picture in the gallery: the page itself, drawn small from its last answers. It asks for nothing new. */
export class StillHost extends PageHost {
  private prefs: ViewDetail['prefs'];
  private chats: ViewDetail['chats'];

  constructor(detail: ViewDetail, page: ViewPage, answers: Answers, post: (m: object) => void) {
    const none = () => {};
    super(
      `/views/${detail.view.id}`,
      `${KEY}${detail.view.id}.still`,
      page.recipe as Recipe,
      newestRecord(detail),
      {
        post,
        confirm: () => Promise.resolve(false),
        notice: none,
        open: none,
        haptic: none,
        broke: none,
      },
    );
    this.prefs = detail.prefs;
    this.chats = detail.chats;
    this.data = answers;
  }

  protected whole() {
    return {
      state: this.state,
      prefs: Object.fromEntries(this.prefs.map((p) => [p.key, p.value])),
      chats: this.chats,
      mode: 'live',
    };
  }
  protected override refresh() {
    return Promise.resolve();
  }
  override receive(m: Message) {
    if (m.type === 'ready') {
      this.ui.post({ type: 'insets', top: 2, bottom: 0 });
      super.receive(m);
    } else if (m.type === 'img') super.receive(m);
  }
}
