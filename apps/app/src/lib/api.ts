import type {
  Approval,
  Artifact,
  Chat,
  ChatItem,
  ChatSummary,
  Decision,
  EngineId,
  HomeBoard,
  LiveBlock,
  NoteFamily,
  NoteSummary,
  Person,
  Place,
  RepoState,
  SearchHit,
  SecretAnswer,
  SecretSummary,
  Settings,
  SideLimits,
  Task,
  ViewChatStart,
  ViewChats,
  ViewDetail,
  ViewLook,
  ViewSummary,
} from '@lifeos/shared';
import { saveSession, useSession } from './session';

export interface AppStatus {
  id: string;
  name: string;
  about: string;
  web?: string;
  multi: boolean;
  builtin: boolean;
  active?: string;
  accounts: { id: string; name: string; email?: string; linked: string }[];
}

export interface ViewGallery {
  views: ViewSummary[];
  /** Ready to add; `needs` names apps to connect first. */
  starters: (ViewLook & { needs: string[] })[];
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const { token, server } = useSession.getState();
  let res: Response;
  try {
    res = await fetch(`${server}/api${path}`, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError(0, "Can't reach LifeOS. Check you're on the home network or Tailscale.");
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (res.status === 401 && path !== '/auth/redeem') saveSession({ token: null });
  if (!res.ok) throw new ApiError(res.status, data.error ?? `LifeOS said ${res.status}`);
  return data;
}

export interface LibraryBlock {
  name: string;
  about: string;
  keptBy: string;
  keptAt: string;
  from?: string;
}

export interface PersonView extends Person {
  devices: {
    id: string;
    label: string;
    createdAt: string;
    lastUsed: string | null;
    current: boolean;
    /** Holds a client certificate: reaches LifeOS from outside home. */
    certificate?: boolean;
  }[];
}

export interface ScheduleView {
  id: string;
  name: string;
  prompt: string;
  cron: string;
  enabled: boolean;
  createdAt: string;
  lastRunAt?: string;
  nextRunAt: string | null;
}
export interface TurnView {
  at: string;
  endedAt: string;
  chatId: string;
  title: string;
  kind: string;
  engine: string;
  model: string;
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  ok: boolean;
  stopped?: boolean;
  error?: string;
  by?: string;
}
export interface UsageView {
  costUsd: number;
  turns: number;
  inputTokens: number;
  outputTokens: number;
  models: { model: string; engine: string; costUsd: number; turns: number }[];
  chats: { chatId: string; title: string; costUsd: number; turns: number }[];
}
export interface WeatherView {
  place: Place | null;
  now?: { temp: number; sky: string; rain: number };
  today?: { min: number; max: number; sky: string; rain: number };
  brief?: string;
}
export interface OpsView {
  schedules: ScheduleView[];
  home: { builtAt: string | null; building: boolean; last: TurnView | null };
  runs: TurnView[];
  usage: { today: UsageView; week: UsageView; month: UsageView };
  failures: TurnView[];
  system: {
    memTotal: number;
    memUsed: number;
    pressure: string;
    swapUsed: number | null;
    load: [number, number, number];
    cores: number;
    hostUptimeSec: number;
    groups: { name: string; count: number; rssKb: number; cpu: number }[];
  } | null;
  phone: boolean;
}

export const api = {
  fileInfo: (id: string, path: string) =>
    call<Artifact>('GET', `/chats/${id}/fileinfo?path=${encodeURIComponent(path)}`),
  shareFile: (id: string, path: string) =>
    call<{ url: string; expiresAt: string }>('POST', `/chats/${id}/share`, { path }),
  artifacts: (chat?: string) =>
    call<Artifact[]>('GET', `/artifacts${chat ? `?chat=${encodeURIComponent(chat)}` : ''}`),
  deleteArtifact: (chat: string, path: string) =>
    call<{ ok: boolean }>(
      'DELETE',
      `/artifacts?chat=${encodeURIComponent(chat)}&path=${encodeURIComponent(path)}`,
    ),
  redeem: (code: string, label: string) =>
    call<{ token: string; person: Person }>('POST', '/auth/redeem', { code, label }),
  me: () => call<{ person: Person; settings: Settings; people: Person[] }>('GET', '/me'),
  saveSettings: (s: Partial<Settings>) => call<Settings>('PATCH', '/settings', s),
  setShell: (id: string, shell: boolean) =>
    call<{ people: Person[] }>('PATCH', `/people/${id}`, { shell }),
  models: () => call<Record<EngineId, { id: string; label: string }[]>>('GET', '/models'),
  limits: () => call<Record<'claude' | 'codex', SideLimits>>('GET', '/limits'),
  chats: () => call<ChatSummary[]>('GET', '/chats'),
  chat: (id: string) =>
    call<{ chat: Chat; items: ChatItem[]; busy: boolean; approvals: Approval[] }>(
      'GET',
      `/chats/${id}`,
    ),
  newChat: (body: {
    text?: string;
    engine?: EngineId;
    model?: string;
    cwd?: string;
    kind?: 'chat' | 'learn';
    files?: string[];
    auto?: boolean;
  }) => call<Chat>('POST', '/chats', body),
  patchChat: (
    id: string,
    patch: Partial<Pick<Chat, 'title' | 'engine' | 'model' | 'trust' | 'status'>> & {
      /** true: Auto routing picks the model; picking a model turns it off. */
      auto?: boolean;
    },
  ) => call<Chat>('PATCH', `/chats/${id}`, patch),
  send: (id: string, text: string, files: string[] = []) =>
    call<ChatItem>('POST', `/chats/${id}/messages`, { text, files }),
  stop: (id: string) => call<{ ok: true }>('POST', `/chats/${id}/stop`),
  home: () =>
    call<{ board: HomeBoard | null; tasks: Task[]; building: boolean; homeChatId: string }>(
      'GET',
      '/home',
    ),
  homeAsk: (text: string, files: string[] = []) =>
    call<{ chatId: string }>('POST', '/home/ask', { text, files }),
  rebuildHome: () => call<{ ok: true }>('POST', '/home/rebuild'),
  dismissHome: (text: string) => call<{ ok: true }>('POST', '/home/dismiss', { text }),
  addTask: (t: Partial<Task> & { text: string }) => call<Task>('POST', '/tasks', t),
  patchTask: (id: string, patch: Partial<Task>) => call<Task>('PATCH', `/tasks/${id}`, patch),
  notebooks: () => call<NoteSummary[]>('GET', '/notebooks'),
  note: (scope: string, slug: string) =>
    call<{ text: string } & NoteFamily>('GET', `/notebooks/${scope}/${slug}`),
  deleteNote: (scope: string, slug: string) =>
    call<{ ok: boolean }>('DELETE', `/notebooks/${scope}/${slug}`),
  saveNote: (scope: string, slug: string, text: string) =>
    call('PUT', `/notebooks/${scope}/${slug}`, { text }),
  /** A note works like a page: tick an item, fill in an input, or rewrite a section. */
  editNote: (scope: string, slug: string, edit: PageChange) =>
    call<{ text: string }>('PATCH', `/notebooks/${scope}/${slug}`, edit),
  noteSection: (scope: string, slug: string, heading: string, nth: number) =>
    call<{ text: string }>(
      'GET',
      `/notebooks/${scope}/${slug}/section?heading=${encodeURIComponent(heading)}&nth=${nth}`,
    ),
  newNote: (note: { title: string; private?: boolean; shared?: boolean; within?: string }) =>
    call<{ id: string; scope: string; slug: string }>('POST', '/notebooks', note),
  setNotePrivate: (scope: string, slug: string, on: boolean) =>
    call<{ id: string; scope: string; slug: string }>(
      'POST',
      `/notebooks/${scope}/${slug}/private`,
      { on },
    ),
  dump: (text: string) => call('POST', '/notebooks/dump', { text }),
  search: (q: string) => call<SearchHit[]>('GET', `/search?q=${encodeURIComponent(q)}`),
  keepBlock: (id: string, name: string) =>
    call<LibraryBlock>('POST', `/chats/${id}/blocks/${encodeURIComponent(name)}/keep`),
  liveBlock: (chatId: string, name: string, theme: 'light' | 'dark') =>
    call<LiveBlock>('GET', `/chats/${chatId}/live/${encodeURIComponent(name)}?theme=${theme}`),
  views: () => call<ViewGallery>('GET', '/views'),
  view: (id: string, theme: 'light' | 'dark', opened: boolean) =>
    call<ViewDetail>('GET', `/views/${id}?theme=${theme}${opened ? '&opened=1' : ''}`),
  makeView: (ask: string, files: string[]) => call<ViewSummary>('POST', '/views', { ask, files }),
  addStarter: (id: string) => call<ViewSummary>('POST', `/views/starters/${id}`, {}),
  changeView: (
    id: string,
    ask: { text: string; files: string[]; pointed?: { label: string; path: string } },
  ) => call<ViewSummary>('POST', `/views/${id}/change`, ask),
  /** The waiting version: keep it, drop it; or go back to the one before. */
  settleView: (id: string, verb: 'keep' | 'drop' | 'undo') =>
    call<{ ok: boolean }>('POST', `/views/${id}/${verb}`),
  dropView: (id: string) => call<{ ok: boolean }>('DELETE', `/views/${id}`),
  setViewPref: (id: string, key: string, value: unknown, text: string) =>
    call<{ ok: boolean }>('PUT', `/views/${id}/prefs/${encodeURIComponent(key)}`, { value, text }),
  dropViewPref: (id: string, key: string) =>
    call<{ ok: boolean }>('DELETE', `/views/${id}/prefs/${encodeURIComponent(key)}`),
  viewChats: (id: string) => call<ViewChats>('GET', `/views/${id}/chats`),
  /** A button in the view, words for a new chat, or one opened again. */
  openViewChat: (
    id: string,
    ask:
      | { start: string; inputs: unknown; draft: boolean }
      | { text: string; files: string[]; screen: string }
      | { chat: string; screen: string },
  ) => call<ViewChatStart>('POST', `/views/${id}/chats`, ask),
  blocks: () => call<LibraryBlock[]>('GET', '/blocks'),
  dropBlock: (name: string) =>
    call<LibraryBlock[]>('DELETE', `/blocks/${encodeURIComponent(name)}`),
  people: () => call<PersonView[]>('GET', '/people'),
  ops: () => call<OpsView>('GET', '/ops'),
  accounts: () => call<{ gmail: string | null; calendar: boolean }>('GET', '/accounts'),
  setAccounts: (x: { gmail?: { user: string; pass: string } | null; ical?: string | null }) =>
    call<{ gmail: string | null; calendar: boolean }>('PUT', '/accounts', x),
  deleteChat: (id: string) => call<{ ok: boolean }>('DELETE', `/chats/${id}`),
  doneCheck: (id: string) => call<{ warnings: string[] }>('GET', `/chats/${id}/done`),
  done: (id: string, wrapUp: boolean) =>
    call<{ ok: boolean; wrapping?: boolean }>('POST', `/chats/${id}/done`, { wrapUp }),
  reopen: (id: string) => call<Chat>('POST', `/chats/${id}/reopen`),
  places: (q: string) => call<Place[]>('GET', `/places?q=${encodeURIComponent(q)}`),
  weather: () => call<WeatherView>('GET', '/weather'),
  reportLocation: (lat: number, lon: number, accuracy?: number) =>
    call<{ ok: boolean }>('POST', '/location', { lat, lon, accuracy }),
  addSchedule: (x: { name: string; prompt: string; cron: string }) =>
    call<ScheduleView>('POST', '/schedules', x),
  changeSchedule: (id: string, patch: Partial<Omit<ScheduleView, 'id' | 'nextRunAt'>>) =>
    call<ScheduleView>('PATCH', `/schedules/${id}`, patch),
  dropSchedule: (id: string) => call<{ ok: boolean }>('DELETE', `/schedules/${id}`),
  runSchedule: (id: string) => call<{ ok: boolean }>('POST', `/schedules/${id}/run`),
  addPerson: (name: string, shell: boolean) =>
    call<{ person: Person; code: string }>('POST', '/people', { name, shell }),
  invite: (id: string) => call<{ code: string }>('POST', `/people/${id}/invite`),
  enrol: (id: string) => call<{ link: string; expiresAt: string }>('POST', `/people/${id}/enrol`),
  changePerson: (id: string, patch: { shell?: boolean; admin?: boolean; name?: string }) =>
    call<{ people: Person[] }>('PATCH', `/people/${id}`, patch),
  signOutDevice: (id: string, device: string) =>
    call<PersonView[]>('DELETE', `/people/${id}/devices/${device}`),
  apps: () => call<AppStatus[]>('GET', '/apps'),
  appConnect: (id: string) => call<{ url: string; code: string }>('POST', `/apps/${id}/connect`),
  appCheck: (id: string, code: string) =>
    call<{ status: string }>('POST', `/apps/${id}/connect/${encodeURIComponent(code)}`),
  appUse: (id: string, acct: string) =>
    call('POST', `/apps/${id}/accounts/${encodeURIComponent(acct)}/use`),
  appLogout: (id: string, acct: string) =>
    call('DELETE', `/apps/${id}/accounts/${encodeURIComponent(acct)}`),
  cardAct: (ref: string) => call<{ card?: unknown; error?: string }>('POST', '/cards/act', { ref }),
  cardLive: (ref: string) =>
    call<{ card?: unknown; done?: boolean; every?: number }>(
      'GET',
      `/cards/live?ref=${encodeURIComponent(ref)}`,
    ),
  learnProgress: (id: string, progress: number) =>
    call('PATCH', `/chats/${id}/learn`, { progress }),
  browsers: () => call<{ mac: boolean; phone: boolean }>('GET', '/browsers'),
  chaptersDone: (id: string, chaptersDone: number[]) =>
    call('PATCH', `/chats/${id}/learn`, { chaptersDone }),
  page: (id: string, name?: string) =>
    call<{
      pages: string[];
      name: string | null;
      text: string | null;
      learn: {
        goal?: string;
        gaps?: string[];
        audio?: string[];
        progress?: number;
        chaptersDone?: number[];
      } | null;
    }>('GET', `/chats/${id}/page${name ? `?name=${encodeURIComponent(name)}` : ''}`),
  /** Your own edit to a page: tick an item, fill in an input, or rewrite a section. */
  editPage: (
    id: string,
    edit: {
      name?: string;
      check?: { text: string; nth: number; checked: boolean };
      input?: { name: string; label: string; nth: number; value: string };
      section?: { heading: string; nth: number; base: string; text: string };
    },
  ) => call<{ text: string }>('PATCH', `/chats/${id}/page`, edit),
  pageSection: (id: string, name: string, heading: string, nth: number) =>
    call<{ text: string }>(
      'GET',
      `/chats/${id}/page/section?name=${encodeURIComponent(name)}&heading=${encodeURIComponent(heading)}&nth=${nth}`,
    ),
  /** The conversation so far becomes a summary (also happens on its own past Settings › Models). */
  /** "Auto model: wrong choice": the level this chat needs and whether Auto should wait; re-routes it. */
  autoLabel: (id: string, tier: 1 | 2 | 3 | 4, wait: boolean) =>
    call<Chat>('POST', `/chats/${id}/auto-label`, { tier, wait }),
  /** Start the side chat a New chat block proposed (the brief becomes its first message). */
  spawn: (id: string, body: { title: string; brief: string; on?: string }) =>
    call<Chat>('POST', `/chats/${id}/spawn`, body),
  compact: (id: string) => call<{ ok: true }>('POST', `/chats/${id}/compact`),
  repos: () => call<string[]>('GET', '/repos'),
  git: (id: string) => call<RepoState>('GET', `/chats/${id}/git`),
  commit: (id: string, message?: string) =>
    call<{ commit: string }>('POST', `/chats/${id}/git/commit`, { message }),
  push: (id: string) => call<{ output: string }>('POST', `/chats/${id}/git/push`),
  approvals: () => call<Approval[]>('GET', '/approvals'),
  decide: (id: string, decision: Decision) => call('POST', `/approvals/${id}`, { decision }),
  /** Answer an agent's ask for a card or sign-in: a saved one, or new values. */
  giveSecret: (id: string, answer: SecretAnswer) =>
    call<{ ok: true }>('POST', `/approvals/${id}/secret`, answer),
  secrets: () => call<SecretSummary[]>('GET', '/secrets'),
  forgetSecret: (id: string) => call<{ ok: true }>('DELETE', `/secrets/${id}`),
  /** A saved one's values (refused from the Mac itself). */
  viewSecret: (id: string) =>
    call<{ values: Record<string, string> }>('GET', `/secrets/${id}/values`),
  editSecret: (id: string, values: Record<string, string>, site?: string) =>
    call<SecretSummary[]>('PUT', `/secrets/${id}`, {
      values,
      ...(site !== undefined ? { site } : {}),
    }),
};

/** One edit to a page or note: tick an item, fill in an input, or rewrite a section. */
export interface PageChange {
  check?: { text: string; nth: number; checked: boolean };
  input?: { name: string; label: string; nth: number; value: string };
  section?: { heading: string; nth: number; base: string; text: string };
}

/** A file beside the notes (a picture a note shows), by its path relative to the notebook folder. */
export function noteFileUrl(scope: string, path: string) {
  const { token, server } = useSession.getState();
  const clean = path.replace(/^\.\//, '');
  return `${server}/api/notebooks/${scope}/file/${clean.split('/').map(encodeURIComponent).join('/')}?token=${encodeURIComponent(token ?? '')}`;
}

/** A file in a chat's folder (an image or audio a page points at), with the token in the URL for <img>/<audio>. */
export function fileUrl(chatId: string, path: string) {
  const { token, server } = useSession.getState();
  const clean = path.replace(/^\.\//, '');
  return `${server}/api/chats/${chatId}/file/${clean.split('/').map(encodeURIComponent).join('/')}?token=${encodeURIComponent(token ?? '')}`;
}
