/** Types shared by the LifeOS server and app. */

export type EngineId = 'claude' | 'codex' | 'opencode';
export type Trust = 'ask' | 'normal' | 'autopilot';

export interface ModelChoice {
  engine: EngineId;
  /** Engine-specific id: `claude-sonnet-5-5` for Claude, `provider/model` for OpenCode. */
  model: string;
  label: string;
}

/** One engine session inside a chat. A chat switches engine by starting a new one. */
export interface EngineSession {
  engine: EngineId;
  sessionId: string;
  model: string;
  startedAt: string;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
  turns: number;
}

export type ChatKind = 'chat' | 'learn' | 'notebook' | 'home' | 'view';

export interface Chat {
  id: string;
  title: string;
  kind: ChatKind;
  engine: EngineId;
  model: string;
  trust: Trust;
  /** A folder the agent works in (e.g. ~/repos/my-project); the chat folder when absent. */
  cwd?: string;
  status: 'active' | 'done';
  /** The last item the notes backstop has read. */
  backstopAt?: string;
  /** How it ended, in a line (the Done wrap-up's reply). */
  outcome?: string;
  sessions: EngineSession[];
  usage: Usage;
  createdAt: string;
  updatedAt: string;
  /** First sentence of the latest agent reply. */
  lastReply?: string;
  /** The helper model has named it. */
  titled?: boolean;
  shared?: boolean;
  /** How full the model's context was after the last turn (tokens), for compaction. Unknown after compacting. */
  context?: { tokens: number; limit: number };
  /** Auto routing picks this chat's model (absent: the person picked one). */
  auto?: AutoRoute;
  /** The chat that proposed this one (New chat block). */
  parent?: { id: string; title: string };
  /** A side chat's latest result in a line, for the chat that started it. */
  result?: string;
  /** The view it was opened from. `key` is the item in it that the chat belongs to, or the button. */
  view?: { id: string; name: string; key?: string };
  /** Chats started from this one; `seen` is the child's last result already passed back to this chat. */
  spawned?: { id: string; title: string; seen?: string }[];
}

/** What Auto routing decided for a chat, shown on the route chip. */
export interface AutoRoute {
  /** Fixed for the rest of the chat; until then each of the first three messages is judged again. */
  decided: boolean;
  /** 1 quick … 4 hardest. */
  tier?: 1 | 2 | 3 | 4;
  kind?: 'general' | 'code' | 'image' | 'screens' | 'logo' | 'long';
  /** Why this model, in a line. */
  reason?: string;
  /** The person corrected Auto ("Auto model: wrong choice"): their level and whether to wait for the judge. */
  label?: { tier: 1 | 2 | 3 | 4; wait: boolean };
  /** After a "wait" correction: the judge looks again from this user message (its index), as for a new chat. */
  from?: number;
}

export interface ChatSummary extends Chat {
  busy: boolean;
  waiting: number;
  /** A Learn page that is a course: chapters marked done of those in the outline. */
  course?: { done: number; total: number };
}

export type ItemRole = 'user' | 'assistant' | 'tool' | 'error' | 'notice';

export interface ToolInfo {
  name: string;
  title: string;
  status: 'running' | 'done' | 'failed';
  output?: string;
}

export interface ChatItem {
  id: string;
  role: ItemRole;
  text: string;
  at: string;
  engine?: EngineId;
  model?: string;
  tool?: ToolInfo;
  /** Attachments; path is relative to the chat folder (attachments/…). */
  files?: { name: string; mime: string; path?: string }[];
}

export type ArtifactKind =
  | 'document'
  | 'slides'
  | 'sheet'
  | 'page'
  | 'image'
  | 'audio'
  | 'video'
  | 'other';

/** A file in a chat: what the agent made (artifacts/) or the person attached. */
export interface Artifact {
  chatId: string;
  chatTitle: string;
  /** Relative to the chat folder. */
  path: string;
  name: string;
  kind: ArtifactKind;
  mime: string;
  size: number;
  updatedAt: string;
}

export interface Approval {
  id: string;
  chatId: string;
  chatTitle: string;
  /** e.g. "Run a command", "Change a file". */
  action: string;
  tool: string;
  input: string;
  reason?: string;
  write: boolean;
  at: string;
  /** An agent asking for a card or a sign-in: answered with a form (POST /api/approvals/:id/secret), not Allow. */
  secret?: SecretAsk;
}

export type Decision = 'once' | 'chat' | 'no';

/**
 * Secrets agents type into web pages without ever seeing them: the person gives a card or sign-in for one site,
 * and the server types it into the page. Giving it is the approval.
 */
export type SecretKind = 'payment_card' | 'login' | 'personal_info';

export interface SecretField {
  key: string;
  label: string;
  /** How the form should treat it: a number pad, hidden text, a sign-in name… */
  input: 'text' | 'number' | 'password' | 'email' | 'phone';
  placeholder?: string;
  /** autoComplete / textContentType hint, so the phone's own autofill offers its saved cards and passwords. */
  autofill?: string;
  optional?: boolean;
}

export const SECRET_KINDS: Record<SecretKind, { label: string; fields: SecretField[] }> = {
  payment_card: {
    label: 'Card',
    fields: [
      { key: 'name', label: 'Name on card', input: 'text', autofill: 'cc-name' },
      { key: 'number', label: 'Card number', input: 'number', autofill: 'cc-number' },
      { key: 'expiry', label: 'Expiry', input: 'text', placeholder: 'MM/YY', autofill: 'cc-exp' },
      { key: 'cvc', label: 'Security code', input: 'number', autofill: 'cc-csc' },
      {
        key: 'postcode',
        label: 'Billing postcode',
        input: 'text',
        autofill: 'postal-code',
        optional: true,
      },
    ],
  },
  login: {
    label: 'Sign-in',
    fields: [
      { key: 'username', label: 'Email or username', input: 'email', autofill: 'username' },
      { key: 'password', label: 'Password', input: 'password', autofill: 'password' },
    ],
  },
  personal_info: {
    label: 'Personal details',
    // The agent names the ones it needs (SecretAsk.fields); the form shows only those.
    fields: [
      { key: 'first_name', label: 'First name', input: 'text', autofill: 'given-name' },
      { key: 'last_name', label: 'Last name', input: 'text', autofill: 'family-name' },
      {
        key: 'date_of_birth',
        label: 'Date of birth',
        input: 'text',
        placeholder: 'DD/MM/YYYY',
        autofill: 'bday',
      },
      { key: 'email', label: 'Email', input: 'email', autofill: 'email' },
      { key: 'phone', label: 'Phone', input: 'phone', autofill: 'tel' },
      { key: 'address_line1', label: 'Address', input: 'text', autofill: 'address-line1' },
      {
        key: 'address_line2',
        label: 'Address line 2',
        input: 'text',
        autofill: 'address-line2',
        optional: true,
      },
      { key: 'town', label: 'Town or city', input: 'text', autofill: 'address-level2' },
      { key: 'county', label: 'County', input: 'text', autofill: 'address-level1', optional: true },
      { key: 'postcode', label: 'Postcode', input: 'text', autofill: 'postal-code' },
      { key: 'country', label: 'Country', input: 'text', autofill: 'country-name' },
      {
        key: 'vehicle_registration',
        label: 'Car registration',
        input: 'text',
        placeholder: 'AB12 CDE',
      },
    ],
  },
};

/** The fields an ask shows: for personal details only the ones the agent asked for, in the form's order. */
export function askFields(ask: Pick<SecretAsk, 'kind' | 'fields'>): SecretField[] {
  const all = SECRET_KINDS[ask.kind].fields;
  return ask.fields?.length ? all.filter((f) => ask.fields?.includes(f.key)) : all;
}

/** A saved card or sign-in, as the apps see it (never its values). */
export interface SecretSummary {
  id: string;
  kind: SecretKind;
  /** "Visa ending 4242", "me@x.com". */
  label: string;
  /** The site a sign-in is for. */
  site?: string;
  /** Personal details: which ones it holds (names only), so the form asks only for what's missing. */
  fields?: string[];
  createdAt: string;
  lastUsed?: string;
}

export interface SecretAsk {
  kind: SecretKind;
  /** The site it may be typed into ("tesco.com"); subdomains count. */
  site: string;
  /** What it's for, in the agent's words. */
  reason: string;
  /** For a payment: what the agent says it will pay ("£84.20"). */
  amount?: string;
  /** For personal details: the ones the agent needs (keys of SECRET_KINDS.personal_info); all when left out. */
  fields?: string[];
  /** Saved ones the person can pick instead of typing. */
  saved: SecretSummary[];
}

/** The answer to a secret ask: a saved one, or new values (kept for next time when `save`). */
export interface SecretAnswer {
  savedId?: string;
  values?: Record<string, string>;
  save?: boolean;
}

export type ServerEvent =
  | { type: 'chats.changed' }
  | { type: 'home.changed' }
  | { type: 'notebooks.changed' }
  | { type: 'views.changed' }
  | { type: 'view.step'; viewId: string; step: string }
  /** A live block's record was saved (by any device or its agent), or with `page`, there's a new version of it. */
  | { type: 'block.changed'; chatId: string; name: string; rev: number; page: boolean }
  | { type: 'chat.busy'; chatId: string; busy: boolean }
  | { type: 'chat.item'; chatId: string; item: ChatItem }
  | { type: 'chat.delta'; chatId: string; itemId: string; text: string }
  | { type: 'approval'; approval: Approval }
  | { type: 'approval.done'; id: string; chatId: string };

export interface Person {
  id: string;
  name: string;
  shell: boolean;
  admin: boolean;
}

/** Who reads aloud (Kokoro's British voices). */
export type ReadingVoice = 'emma' | 'george' | 'fable';

export interface Settings {
  defaults: Record<EngineId, string>;
  homeModel: Record<EngineId, string>;
  helperModel: Record<EngineId, string>;
  defaultEngine: EngineId;
  /** New chats start on Auto routing (the judge picks the model); Home takes the side with more usage left. */
  auto: boolean;
  /** A few minutes after a chat goes quiet, a small model files what's worth keeping into notebooks. */
  backstop: boolean;
  /** Dictated words are tidied by the helper model (fillers, corrections, names); off shows a Tidy button. */
  dictationTidy: boolean;
  /** The voice replies, pages and notes are read aloud in. */
  voice: ReadingVoice;
  /** Compact a chat automatically once its context passes this percentage of the model's window (0: never). */
  compactAt: number;
  /**
   * The browsers agents may drive: the Mac's Chrome (signed in to your sites; the owner's by default) and the
   * phone's agent tab (the Android app).
   */
  browsers: { mac: boolean; phone: boolean };
  /** What the morning Home uses for weather, travel and news nudges. */
  briefing: Briefing;
}

export interface Place {
  name: string;
  lat: number;
  lon: number;
}

export interface Briefing {
  /** Where I am most days (weather). The phone's location, when it reports, overrides it for the day. */
  home?: Place;
  /** Where I work, for the commute. */
  work?: Place;
  /** Days I travel to work (0 = Sunday … 6 = Saturday), and when I leave and come back ("HH:MM"). */
  commute?: { days: number[]; leave: string; back: string };
  /** Topics, companies or tickers to watch in the news. */
  news: string[];
}

export const emptyUsage = (): Usage => ({
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costUsd: 0,
  turns: 0,
});

/** A task, reminder or "later" intention (resurfaces on Home when its date comes near). */
export interface Task {
  id: string;
  text: string;
  kind: 'task' | 'reminder' | 'later';
  /** YYYY-MM-DD or a full ISO time. */
  due?: string;
  /** ISO time to notify. */
  remindAt?: string;
  /** Set once the reminder has gone out. */
  remindedAt?: string;
  /** Ring like an alarm (native app). */
  alarm?: boolean;
  note?: string;
  chatId?: string;
  done: boolean;
  doneAt?: string;
  createdAt: string;
}

export interface HomeItem {
  text: string;
  detail?: string;
  /** "HH:MM" for something at a set time today (the schedule). */
  time?: string;
  /** Who or where it comes from, e.g. "Security team, email". */
  from?: string;
  /** Short due label, e.g. "Fri 12:00". */
  due?: string;
  taskId?: string;
  chatId?: string;
}

/** Home's board, rebuilt by the morning run. */
export interface HomeBoard {
  builtAt: string;
  headline: string;
  needsYou: HomeItem[];
  today: HomeItem[];
  pickUpNext: HomeItem[];
  worthKnowing: HomeItem[];
}

export interface NoteSummary {
  /** "mine/<slug>", "shared/<slug>" or "private/<slug>". */
  id: string;
  /** Private: the person's own, encrypted, which no agent can read. */
  scope: 'mine' | 'shared' | 'private';
  slug: string;
  title: string;
  summary: string;
  updatedAt: string;
  path: string;
  /** A sub-note: the notebook it's in ("mine/garden"). Its own slug is "garden~tools". */
  parent?: string;
  /** A private notebook that won't open from here; `summary` says why. */
  locked?: boolean;
}

/** Where a note sits: a notebook's sub-notes (newest first), or the notebook a sub-note is in. */
export interface NoteFamily {
  notes?: NoteBrief[];
  parent?: NoteBrief;
}
export interface NoteBrief {
  id: string;
  title: string;
  updatedAt: string;
}

export interface SearchHit {
  /** e.g. "notebook mine/garden" or "chat <id>". */
  where: string;
  title: string;
  path: string;
  score: number;
  snippet: string;
  /** From the apps' search: a note, or the kind of chat. */
  kind?: ChatKind | 'note';
  /** When it last changed. */
  at?: string;
}

/** A coding chat's repository, for the changes bar. */
export interface RepoState {
  branch: string;
  files: { status: string; path: string }[];
  /** Commits not yet pushed. */
  ahead: number;
  /** Whether the branch tracks a remote branch yet. */
  upstream: boolean;
  diff: string;
}

/**
 * A course is a Learn page built a chapter at a time: an intro, an "## Outline" listing every chapter, then the
 * chapters written so far as "## Chapter N: Title". A page without both is a plain lesson.
 */
export interface CourseChapter {
  n: number;
  title: string;
  /** The chapter's markdown, without its heading. */
  body: string;
}
export interface Course {
  intro: string;
  /** Every chapter planned, in order, with a one-line description when the outline gives one. */
  outline: { n: number; title: string; about?: string }[];
  chapters: CourseChapter[];
  /** Sections after the chapters that aren't chapters (notes, a glossary): kept in order, as markdown. */
  rest: string;
}

const CHAPTER = /^chapter\s+(\d+)\s*[:.–—-]?\s*(.*)$/i;

export function parseCourse(text: string): Course | null {
  const parts = text.split(/^## /m);
  const intro = parts.shift() ?? '';
  let outline: Course['outline'] | null = null;
  const chapters: CourseChapter[] = [];
  const rest: string[] = [];
  for (const part of parts) {
    const nl = part.indexOf('\n');
    const head = (nl < 0 ? part : part.slice(0, nl)).trim();
    const body = nl < 0 ? '' : part.slice(nl + 1);
    const ch = CHAPTER.exec(head);
    if (/^(course\s+)?outline\b/i.test(head) && !outline) {
      outline = [];
      for (const line of body.split('\n')) {
        const m = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.+)$/.exec(line);
        if (!m?.[1]) continue;
        const item = m[1].replace(/\*\*/g, '').trim();
        const named = CHAPTER.exec(item);
        const n = named ? Number(named[1]) : outline.length + 1;
        const text = named ? (named[2] ?? '') : item;
        // "Title — what it covers"; a title may itself hold a colon when the em dash is there.
        const dash = `${text} `.indexOf(' — ');
        const [title, about] =
          dash >= 0
            ? [text.slice(0, dash), text.slice(dash + 3).trim() || undefined]
            : text.split(/\s+[—–-]\s+|:\s+/, 2);
        outline.push({
          n,
          title: (title ?? '').trim() || `Chapter ${n}`,
          ...(about ? { about: about.trim() } : {}),
        });
      }
    } else if (ch) {
      chapters.push({ n: Number(ch[1]), title: (ch[2] ?? '').trim() || `Chapter ${ch[1]}`, body });
    } else rest.push(`## ${part}`);
  }
  if (!outline?.length || !chapters.length) return null;
  return { intro, outline, chapters, rest: rest.join('') };
}

/** The next chapter to build: the first in the outline after the ones written, else the first gap. */
export function nextChapter(course: Course) {
  const built = new Set(course.chapters.map((c) => c.n));
  // Past the furthest chapter written first (an unwritten prelim before it is skippable), then any gaps.
  const furthest = Math.max(-Infinity, ...built);
  return (
    course.outline.find((o) => !built.has(o.n) && o.n > furthest) ??
    course.outline.find((o) => !built.has(o.n)) ??
    null
  );
}

/** One usage window of a subscription (GET /api/limits). */
export interface UsageWindow {
  usedPercent: number;
  /** ms since 1970 */
  resetsAt?: number;
  minutes?: number;
}

/** How much of one subscription is left (GET /api/limits, keyed claude / codex). */
export interface SideLimits {
  name: string;
  fiveHour?: UsageWindow;
  week?: UsageWindow;
  plan?: string;
  at?: number;
  blocked: boolean;
  /** The higher of the two windows, 0–100. */
  used: number;
  freeAt?: number;
}

/** How a view looks in the gallery (Views: small live screens the agent makes, each for one job). */
export interface ViewLook {
  id: string;
  name: string;
  job: string;
  /** A Phosphor icon name. */
  icon: string;
  /** The same icon's character in the Phosphor font, for native apps. */
  glyph: number;
  tint: string;
  /** Its picture is blurred. */
  private: boolean;
}

export interface ViewSummary extends ViewLook {
  /** 0 until the first version is kept. */
  version: number;
  /** A version is waiting to be tried and kept. */
  ready: boolean;
  building: boolean;
  /** What the agent is doing now, while building. */
  step?: string;
  opens: number;
  isNew: boolean;
  updatedAt: string;
  chatId?: string;
  starter?: string;
  /** Nothing to show and nobody working on it: what the agent last said (often a question). */
  stopped?: string;
}

/** One thing a view reads or can do, in LifeOS's words. */
export interface ViewAbility {
  id: string;
  app: string;
  label: string;
  level: 'read' | 'instant' | 'confirm' | 'app' | 'never';
}

export interface ViewPage {
  /** Its recipe.json (reads, actions, links, images). */
  recipe: unknown;
  /** The whole page, ready to load with no network. */
  doc: string;
  hash: string;
  can: { reads: ViewAbility[]; actions: ViewAbility[] };
}

/** A live block in a chat: a small interactive piece, drawn with the views' kit, that keeps what's set in it. */
export interface LiveBlock {
  name: string;
  title: string;
  /** Its recipe.json (reads, actions, links, images). */
  recipe: unknown;
  /** The whole page, for a sealed frame. `LIFEOS_BLOCK_KEY` in it is to be replaced with a one-off word. */
  doc: string;
  hash: string;
  /** What's been set in it; send `rev` back when saving. */
  rev: number;
  state: Record<string, unknown>;
  /** It's in the household's block library. */
  kept: boolean;
}

/** One of a view's chats (GET /api/views/{id}/chats). */
export interface ViewThread {
  id: string;
  title: string;
  /** Its latest reply in a line. */
  last?: string;
  updatedAt: string;
  busy: boolean;
}
export interface ViewChats {
  chats: ViewThread[];
  /** The one that makes and changes the view. */
  main?: ViewThread;
  /** The notebook they share; no `updatedAt` until something is in it. */
  note: ViewNote;
}
export interface ViewNote {
  id: string;
  title: string;
  /** How many sub-notes it has. */
  notes: number;
  updatedAt?: string;
}
/** What came of a button that opens a chat (or of opening one). */
export interface ViewChatStart {
  status: 'open' | 'practice';
  message?: string;
  chatId?: string;
  title?: string;
  /** Left in the chat's box to change first. */
  draft?: string;
}

export interface ViewDetail {
  view: ViewSummary;
  current?: ViewPage;
  draft?: ViewPage & { note: string; changes: string[] };
  /** The view's own record; send `rev` back when saving. */
  rev: number;
  state: Record<string, unknown>;
  /** Corrections the person agreed to. */
  prefs: { key: string; value: unknown; text: string; at: string }[];
  /** The chats its items have, by the item's key. */
  chats: Record<string, ViewThread>;
  canUndo: boolean;
  /** The agent's last words in the view's chat. */
  said?: string;
}
