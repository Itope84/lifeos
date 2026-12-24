import { ApiError, call } from './api';
import { useSession } from './session';

/** A read's answer, as the server gives it. */
export interface Answer {
  state: 'ok' | 'failed' | 'denied' | 'loading';
  at?: string;
  data?: unknown;
  message?: string;
}
export interface Sheet {
  title: string;
  app: string;
  rows: [string, string][];
}
interface ActResult {
  status: string;
  message: string;
  data?: unknown;
  token?: string;
  sheet?: Sheet;
}
export interface Recipe {
  reads: Record<string, { every?: number; onFail?: 'blank' | 'last'; ask?: boolean }>;
  actions: Record<string, { then?: string[] }>;
  links?: Record<string, { label: string; url: string }>;
}
export interface Notice {
  text: string;
  bad?: boolean;
  undo?: () => void;
}
/** What the app around a sealed page does for it. */
export interface PageUi {
  post(m: object): void;
  /** Asks the person, outside the page. */
  confirm(sheet: Sheet): Promise<boolean>;
  notice(n: Notice): void;
  open(url: string): void;
  haptic(kind: string): void;
  broke(message: string, where: string): void;
}
export type State = Record<string, unknown>;
export type Message = Record<string, unknown> & { type?: string; call?: string };
export interface Kept {
  rev: number;
  state: State;
}

/**
 * Runs one sealed page (a view, or a live block in a chat): the page on one side, LifeOS on the other. The page names a
 * read, an action or a link from its recipe, or saves what the person sets; this does it and hands the answer back.
 * What's set is kept on the device at once and saved a moment later, so closing straight after loses nothing.
 */
export abstract class PageHost<U extends PageUi = PageUi> {
  protected data: Record<string, Answer> = {};
  private tried: Record<string, number> = {};
  private running = new Set<string>();
  protected state: State;
  protected rev: number;
  /** Set here and not yet saved, by name, with the words it came with. */
  private dirty = new Map<string, string | undefined>();
  private saving: Promise<void> | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private pulse: ReturnType<typeof setInterval> | undefined;
  protected ready = false;
  private told = false;

  constructor(
    /** Its address under /api. */
    protected base: string,
    /** Where unsaved changes wait on this device. */
    private stash: string,
    protected recipe: Recipe,
    record: Kept,
    protected ui: U,
  ) {
    this.state = record.state;
    this.rev = record.rev;
    // Set last time but never saved (the connection dropped, the app was closed): it still counts.
    try {
      const left = JSON.parse(localStorage.getItem(this.stash) ?? 'null') as {
        state: State;
        words: Record<string, string>;
      } | null;
      if (left) {
        this.state = { ...this.state, ...left.state };
        for (const k of Object.keys(left.state)) this.dirty.set(k, left.words[k]);
        void this.flush();
      }
    } catch {
      localStorage.removeItem(this.stash);
    }
    this.pulse = setInterval(() => this.due(), 3000);
    window.addEventListener('pagehide', this.away);
    document.addEventListener('visibilitychange', this.away);
  }

  close() {
    clearInterval(this.pulse);
    window.removeEventListener('pagehide', this.away);
    document.removeEventListener('visibilitychange', this.away);
    if (this.dirty.size) void this.flush();
  }

  /** Sent along with every read and action. */
  protected extra(): object {
    return {};
  }
  protected pictureExtra(): State {
    return {};
  }
  /** What the page is told besides its answers. */
  protected abstract whole(): object;
  /** Its record moved on: saved, or changed elsewhere. */
  protected moved() {}
  /** Reads came back. */
  protected settled() {}

  private away = () => {
    if (document.visibilityState === 'hidden') {
      if (this.dirty.size) void this.flush();
    } else if (this.ready) void this.refresh();
  };

  /** The record as the server has it now: another device's changes come in, unsaved ones here stay. */
  take(rev: number, state: State) {
    if (rev <= this.rev || this.saving) return;
    this.rev = rev;
    this.state = { ...state, ...this.mine() };
    this.push(true);
    this.moved();
  }

  knows(rev: number) {
    return rev <= this.rev || !!this.saving;
  }

  // ---- The page ----

  receive(m: Message) {
    switch (m.type) {
      case 'ready':
        this.ready = true;
        this.push(true);
        void this.refresh();
        break;
      case 'save':
        this.save(m);
        break;
      case 'act':
        void this.act(m);
        break;
      case 'read':
        void this.ask([String(m.id)], m.inputs as State).then((r) =>
          this.reply(m, r[String(m.id)] ?? { state: 'failed', message: 'No answer.' }),
        );
        break;
      case 'refresh': {
        const ids = (m.ids as string[]) ?? [];
        void this.refresh(ids.length ? ids : undefined);
        break;
      }
      case 'open':
        void this.follow(m);
        break;
      case 'img':
        void this.picture(m);
        break;
      case 'haptic':
        this.ui.haptic(String(m.kind ?? 'light'));
        break;
      case 'broke':
        this.ui.broke(String(m.message ?? '').slice(0, 300), String(m.where ?? '').slice(0, 600));
        break;
    }
  }

  protected reply(m: Message, result: unknown) {
    this.ui.post({ type: 'result', call: m.call, result });
  }

  protected push(all = false, only?: string[], gone: string[] = []) {
    if (!this.ready) return;
    const data: State = {};
    const status: Record<string, object> = {};
    for (const k of only ?? Object.keys(this.recipe.reads)) {
      if (this.recipe.reads[k]?.ask) continue;
      const { data: d, ...rest } = this.data[k] ?? { state: 'loading' as const, data: undefined };
      if (d !== undefined) data[k] = d;
      status[k] = rest;
    }
    this.ui.post({
      type: 'update',
      data,
      status,
      gone,
      ...(all ? this.whole() : {}),
    });
  }

  // ---- What the person sets ----

  private mine(): State {
    return Object.fromEntries([...this.dirty.keys()].map((k) => [k, this.state[k]]));
  }

  protected save(m: Message) {
    const sent = (m.state ?? {}) as State;
    const words = (m.words ?? {}) as Record<string, string>;
    for (const k of (m.keys as string[]) ?? []) {
      this.state = { ...this.state, [k]: sent[k] };
      this.dirty.set(k, words[k]);
    }
    this.hold();
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), 300);
  }

  /** Kept on the device until the server has it. */
  private hold() {
    try {
      if (this.dirty.size)
        localStorage.setItem(
          this.stash,
          JSON.stringify({ state: this.mine(), words: Object.fromEntries(this.dirty) }),
        );
      else localStorage.removeItem(this.stash);
    } catch {
      // No room on the device: the server's copy will do.
    }
  }

  /** Saves until there's nothing left to save. Changes made elsewhere meanwhile are kept; the same name goes to us. */
  flush(): Promise<void> {
    clearTimeout(this.timer);
    this.saving ??= this.saveAll().finally(() => {
      this.saving = undefined;
      this.hold();
    });
    return this.saving;
  }

  private async saveAll() {
    for (let tries = 0; this.dirty.size && tries < 8; tries++) {
      const going = new Map(this.dirty);
      const back = () => {
        for (const [k, w] of going) if (!this.dirty.has(k)) this.dirty.set(k, w);
      };
      this.dirty.clear();
      const { token, server } = useSession.getState();
      const body = JSON.stringify({
        rev: this.rev,
        state: this.state,
        words: Object.fromEntries(going),
      });
      try {
        const res = await fetch(`${server}/api${this.base}/state`, {
          method: 'PUT',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body,
          // Finishes even when the page is closing.
          keepalive: body.length < 60_000,
        });
        const now = (await res.json()) as { rev: number; state: State; error?: string };
        if (res.ok) {
          this.rev = now.rev;
          this.told = false;
          this.moved();
          continue;
        }
        back();
        if (res.status !== 409) throw new Error(now.error ?? 'LifeOS said no');
        this.rev = now.rev;
        this.state = { ...now.state, ...this.mine() };
        this.push(true);
        this.moved();
      } catch (e) {
        back();
        if (!this.told) this.ui.notice({ text: `Not saved yet: ${reason(e)}`, bad: true });
        this.told = true;
        this.timer = setTimeout(() => void this.flush(), 5000);
        return;
      }
    }
  }

  // ---- Its apps ----

  private async ask(reads: string[], inputs?: State): Promise<Record<string, Answer>> {
    try {
      const r = await call<{ reads: Record<string, Answer> }>('POST', `${this.base}/data`, {
        reads,
        ...(inputs ? { inputs } : {}),
        ...this.extra(),
      });
      return r.reads;
    } catch (e) {
      const failed: Answer = { state: 'failed', at: new Date().toISOString(), message: reason(e) };
      return Object.fromEntries(reads.map((k) => [k, failed]));
    }
  }

  protected async refresh(names?: string[]) {
    const mine = (names ?? Object.keys(this.recipe.reads)).filter(
      (k) => this.recipe.reads[k] && !this.recipe.reads[k]?.ask && !this.running.has(k),
    );
    // One request each, so a slow app doesn't hold up a quick one.
    await Promise.all(
      mine.map(async (k) => {
        this.running.add(k);
        this.tried[k] = Date.now();
        const r = (await this.ask([k]))[k] as Answer;
        this.running.delete(k);
        const old = this.data[k];
        if (r.state === 'failed' && this.recipe.reads[k]?.onFail === 'last' && old?.data != null)
          this.data[k] = { ...old, state: 'failed', message: r.message ?? '' };
        else this.data[k] = r;
        this.push(false, [k], this.data[k]?.data === undefined ? [k] : []);
      }),
    );
    if (mine.length) this.settled();
  }

  private due() {
    if (!this.ready || document.visibilityState === 'hidden') return;
    const now = Date.now();
    const old = Object.entries(this.recipe.reads)
      .filter(([k, r]) => r.every && now - (this.tried[k] ?? 0) >= Math.max(15, r.every) * 1000)
      .map(([k]) => k);
    if (old.length) void this.refresh(old);
  }

  private async act(m: Message) {
    const undo = m.undo as { id: string; inputs: State } | undefined;
    this.reply(m, await this.perform(String(m.id), (m.inputs ?? {}) as State, undo, m.call));
  }

  private async perform(
    action: string,
    inputs: State,
    undo?: { id: string; inputs: State },
    id = `${Date.now()}-${Math.random()}`,
  ): Promise<ActResult> {
    const go = (token?: string) =>
      call<ActResult>('POST', `${this.base}/act`, {
        action,
        inputs,
        call: id,
        ...this.extra(),
        ...(token ? { token } : {}),
      }).catch((e: Error): ActResult => ({ status: 'failed', message: e.message }));
    let r = await go();
    if (r.status === 'confirm' && r.sheet && r.token) {
      if (!(await this.ui.confirm(r.sheet))) return { status: 'refused', message: 'Not done' };
      r = await go(r.token);
    }
    if (r.status === 'done') {
      this.ui.notice({
        text: r.message,
        ...(undo ? { undo: () => void this.takeBack(undo) } : {}),
      });
      const then = this.recipe.actions[action]?.then ?? [];
      // Lights and the like take a moment to report back.
      if (then.length) setTimeout(() => void this.refresh(then), 700);
    } else this.ui.notice({ text: r.message, bad: !['waiting', 'practice'].includes(r.status) });
    return { status: r.status, message: r.message, data: r.data };
  }

  private async takeBack(undo: { id: string; inputs: State }) {
    const r = await this.perform(undo.id, undo.inputs);
    if (r.status === 'done') this.ui.notice({ text: 'Undone' });
  }

  /** A link the recipe names. An address out of an app's data is shown first, since the page chose it. */
  private async follow(m: Message) {
    const url = this.recipe.links?.[String(m.id)]?.url;
    if (!url) return;
    const given = (m.inputs ?? {}) as State;
    if (url.startsWith('$')) {
      const to = String(given[url.slice(1)] ?? '');
      if (!/^https:\/\//.test(to)) return;
      const rows: [string, string][] = [['Address', to]];
      if (await this.ui.confirm({ title: 'Open this page?', app: 'Browser', rows }))
        this.ui.open(to);
      return;
    }
    this.ui.open(
      url.replace(/\$([a-z]\w*)/g, (all, k: string) =>
        k in given ? encodeURIComponent(String(given[k])) : all,
      ),
    );
  }

  /** The sealed page can't fetch, so pictures are handed in whole. */
  protected async picture(m: Message, url?: string) {
    const { token, server } = useSession.getState();
    const q = new URLSearchParams(
      Object.entries({ ...((m.inputs ?? {}) as State), ...this.pictureExtra() }).map(([k, v]) => [
        k,
        String(v),
      ]),
    );
    url ??= `${server}/api${this.base}/img/${encodeURIComponent(String(m.id))}?${q}`;
    try {
      const res = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
      const blob = await res.blob();
      if (!res.ok || !/^image\/(png|jpeg|webp|gif)/.test(blob.type) || blob.size > 8_000_000)
        throw new Error('Not a picture');
      const src = await new Promise<string>((ok, no) => {
        const r = new FileReader();
        r.onload = () => ok(String(r.result));
        r.onerror = no;
        r.readAsDataURL(blob);
      });
      this.reply(m, { src });
    } catch {
      this.reply(m, {});
    }
  }
}

export const reason = (e: unknown) =>
  e instanceof ApiError || !(e instanceof TypeError)
    ? (e as Error).message
    : 'can’t reach LifeOS. It’s kept here and will be saved when it can.';
