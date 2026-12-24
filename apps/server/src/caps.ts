import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Person } from '@lifeos/shared';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { REPO_ROOT } from './config.ts';

/**
 * Code Mode: the owner's apps (their MCP servers) are not loaded into the model as tools. The agent sees one line
 * naming them and calls them with the `life` command (bin/life), so a tool's description costs tokens only when the
 * agent asks for it with `life help <app>`. Writes go through the Gate and wait for the person's approval.
 */
export interface AppDef {
  /** One line the agent sees in every header. */
  about: string;
  /** A local MCP server to start (stdio)… */
  command?: string[];
  /** …or a remote one (streamable HTTP), e.g. Stitch. */
  url?: string;
  /** Headers for a remote server; a value of `$NAME` is read from the environment (.env), never kept in the repo. */
  headers?: Record<string, string>;
  env?: Record<string, string>;
  /** Person ids allowed to use it; everyone when left out. */
  people?: string[];
  /** Tools that change something and so ask the person first. Left out: the app's readOnlyHint, else the name. */
  writes?: string[];
  /** The app asks the owner itself before any change, so LifeOS doesn't ask twice. */
  selfGated?: boolean;
  /** Signing in (the app link protocol, README.md): each person connects their own account(s) in Settings. */
  name?: string;
  web?: string;
  api?: string;
  link?: { start: string; collect: string; logout?: string; whoami?: string };
  cards?: { act?: string; live?: string };
  /** Several accounts can be connected (one in use). */
  multi?: boolean;
  /** The env var naming the file the app's MCP reads its token from. */
  tokenEnv?: string;
  /**
   * What views may do with its tools, by tool name. Left out: views can use whatever the app marks read-only, and
   * nothing that changes anything.
   */
  views?: Record<string, ViewTool>;
}

export interface ViewTool {
  /** read: whenever the view is open. instant: on the tap. confirm: after a second tap. app: the app asks. */
  level: 'read' | 'instant' | 'confirm' | 'app';
  /** What it's called where a person reads it. */
  label: string;
  /** Slow or costly reads: only on a tap. */
  onAsk?: boolean;
  /** Argument values that make an instant change ask first, e.g. { "to": ["applied"] }. */
  confirmWhen?: Record<string, unknown[]>;
}

const NODE = process.execPath;

import { PHONE_ABOUT } from './phone.ts';

export const LIFEOS_ABOUT =
  'your tasks, reminders, "later" things to resurface, and the Home board';

/** The agents' Chrome on this Mac, which you start yourself (README.md). */
export const MAC_CHROME = process.env.LIFEOS_CHROME_DEVTOOLS ?? 'http://127.0.0.1:9222';

/** The apps that come with LifeOS. `<data>/apps.json` adds more (README.md); an entry set to null there is left out. */
export const DEFAULT_APPS: Record<string, AppDef> = {
  browser: {
    name: 'Mac browser',
    about:
      "the Mac's own Chrome, signed in to the person's sites (the first choice for a site they use). Open your own tab with new_page and pass its pageId to every call; close it when done. take_snapshot reads a page; take_screenshot needs a filePath in your folder, then read the file. If a site wants a login it doesn't have, ask the person to sign in with a link in your reply, [Sign in on the Mac browser](/browser?open=<the site's url>), and wait for them to say done. Keep one tab per form (don't open the same form twice; close duplicates before filling). If a page shows a dialog (an alert, a confirm, ‘Leave site?’), answer it with handle_dialog first. Never ask for passwords, card numbers or personal details (date of birth, address…) in chat: for a payment, a sign-in it lacks or a form wanting them, get them with life lifeos secret_request and type them with secret_fill (life help lifeos)",
    // Its profile holds the sign-ins; LifeOS never starts one of its own.
    // Run straight from the server's own dependency: npx added a 55 MB wrapper and a registry check at each start.
    command: [
      NODE,
      join(
        REPO_ROOT,
        'apps/server/node_modules/chrome-devtools-mcp/out/Default/gen/src/bin/chrome-devtools-mcp.js',
      ),
      '--browserUrl',
      MAC_CHROME,
      '--backgroundNewPages',
      '--usageStatistics=false',
      '--performanceCrux=false',
    ],
    env: { PATH: `${dirname(NODE)}:/usr/bin:/bin:/usr/sbin:/sbin` },
    // Clicks and typing don't ask each time (as on the phone); the agent hands payments to the person.
    writes: [],
  },
  stitch: {
    name: 'Stitch',
    about:
      "Google's UI designer: app and web screens, variants and design systems from a description (first choice for app screens)",
    url: 'https://stitch.googleapis.com/mcp',
    headers: { 'X-Goog-Api-Key': '$STITCH_API_KEY' },
    writes: ['delete_project'],
  },
};

/**
 * Skills both engines can follow: instructions (and scripts) on disk that the agent opens when a task matches. Listed
 * in `<data>/skills.json` as { "<id>": { "about": "…", "path": "/…/SKILL.md" } }. Only for people with shell access:
 * the scripts need it.
 */
interface Skill {
  about: string;
  path: string;
}

const readJson = <T>(file: string): Record<string, T> =>
  existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, T>) : {};

/** Fills `$NAME` header values from the environment; null when one is missing (the app is then left out). */
export function resolveHeaders(
  headers: Record<string, string> = {},
): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    const val = v.startsWith('$') ? process.env[v.slice(1)] : v;
    if (!val) return null;
    out[k] = val;
  }
  return out;
}

interface ToolInfo {
  name: string;
  description?: string;
  inputSchema?: {
    properties?: Record<string, { type?: string; description?: string }>;
    required?: string[];
  };
  annotations?: { readOnlyHint?: boolean };
}

/** Tool names that only look, for apps that don't mark their read-only tools. */
const READ_NAME =
  /^(get|list|search|find|read|show|describe|query|lookup|fetch|score|status|summary|recent|stats|history|check|view|whoami|my_)/;

/** An app's server that nobody has called for this long is closed; the next call starts it again. */
export const IDLE_CLOSE_MS = 10 * 60_000;

export class Caps {
  private clients = new Map<string, Promise<Client>>();
  /** Per app server (`app:person`): when it was last used, and how many calls are running on it. */
  private lastUse = new Map<string, number>();
  private busy = new Map<string, number>();
  private sweeper?: ReturnType<typeof setInterval>;
  /** Told about every call, so the server can see when the agents last used an app (the Mac browser's tabs). */
  onUse: (app: string) => void = () => {};
  /** A check before each call: a string stops it (the browser while a typed secret could be read back). */
  guard: (
    personId: string,
    app: string,
    tool: string,
    args: Record<string, unknown>,
  ) => string | null = () => null;
  /** Runs over every answer before the agent sees it (typed secrets taken out). */
  scrub: (personId: string, app: string, text: string) => string = (_p, _a, t) => t;
  private tools = new Map<string, ToolInfo[]>();
  /** Per-chat keys the `life` command presents: key → person and chat. */
  private keys = new Map<string, { personId: string; chatId: string }>();
  readonly defs: Record<string, AppDef>;
  private skills: Record<string, Skill>;

  constructor(
    private dataDir: string,
    defs?: Record<string, AppDef>,
  ) {
    this.defs =
      defs ??
      Object.fromEntries(
        Object.entries({
          ...DEFAULT_APPS,
          ...readJson<AppDef | null>(join(dataDir, 'apps.json')),
        }).filter((e): e is [string, AppDef] => !!e[1]),
      );
    this.skills = readJson<Skill>(join(dataDir, 'skills.json'));
    this.sweeper = setInterval(() => void this.closeIdle(), 60_000);
    this.sweeper.unref?.();
  }

  /** Closes the app servers nobody has used for IDLE_CLOSE_MS (none while a call is running). */
  async closeIdle(now = Date.now()) {
    for (const key of [...this.clients.keys()]) {
      if ((this.busy.get(key) ?? 0) > 0) continue;
      if (now - (this.lastUse.get(key) ?? 0) < IDLE_CLOSE_MS) continue;
      const c = this.clients.get(key);
      this.clients.delete(key);
      this.lastUse.delete(key);
      await (await c?.catch(() => null))?.close().catch(() => {});
    }
  }

  /** Runs fn on a person's app server, marking it in use so the idle sweep leaves it alone. */
  private async use<T>(personId: string, app: string, fn: (c: Client) => Promise<T>): Promise<T> {
    const key = `${app}:${personId}`;
    this.busy.set(key, (this.busy.get(key) ?? 0) + 1);
    this.lastUse.set(key, Date.now());
    this.onUse(app);
    try {
      return await fn(await this.client(personId, app));
    } finally {
      this.busy.set(key, (this.busy.get(key) ?? 1) - 1);
      this.lastUse.set(key, Date.now());
    }
  }

  /** Which browsers a person's agents may use (Settings › Browsers). */
  browsers: (person: Person) => { mac: boolean; phone: boolean } = () => ({
    mac: true,
    phone: true,
  });

  appsFor(person: Person): string[] {
    const b = this.browsers(person);
    return [
      'lifeos',
      ...(b.phone ? ['phone'] : []),
      ...this.appsForMcp(person).filter((a) => a !== 'browser' || b.mac),
    ];
  }

  /** The apps a person can use: those they've connected (or that need no sign-in), and that they may use. */
  appsForMcp(person: Person): string[] {
    return Object.entries(this.defs)
      .filter(
        ([id, d]) =>
          (!d.people || d.people.includes(person.id)) &&
          (!d.link || this.connected(person.id, id)) &&
          (!d.url || resolveHeaders(d.headers) !== null),
      )
      .map(([id]) => id);
  }

  /** Where a person's token for an app lives (the app's MCP reads it on every call). */
  keyFile(personId: string, app: string): string {
    return join(this.dataDir, personId, 'keys', app);
  }

  connected(personId: string, app: string): boolean {
    return existsSync(this.keyFile(personId, app));
  }

  /** After connecting, switching or disconnecting: start the person's app server afresh. */
  async restart(personId: string, app: string) {
    const key = `${app}:${personId}`;
    const c = this.clients.get(key);
    this.clients.delete(key);
    await (await c?.catch(() => null))?.close();
  }

  keyFor(personId: string, chatId: string): string {
    for (const [k, v] of this.keys) if (v.personId === personId && v.chatId === chatId) return k;
    const key = randomBytes(9).toString('base64url');
    this.keys.set(key, { personId, chatId });
    return key;
  }

  resolveKey(key: string) {
    return this.keys.get(key);
  }

  /** The header line: which apps there are and how to call them. */
  line(person: Person, chatId: string): string {
    const apps = this.appsFor(person);
    if (!apps.length) return '';
    const skills =
      person.shell || person.admin
        ? Object.entries(this.skills).filter(([, k]) => existsSync(k.path))
        : [];
    return [
      `Apps (call with the life command, key ${this.keyFor(person.id, chatId)}: \`LIFE_KEY=<key> life help <app>\` lists its tools, \`LIFE_KEY=<key> life <app> <tool> '<json args>'\` runs one; script several calls in one command when that's quicker):`,
      ...apps.map(
        (a) => `- ${a}: ${a === 'phone' ? PHONE_ABOUT : (this.defs[a]?.about ?? LIFEOS_ABOUT)}`,
      ),
      ...(skills.length
        ? [
            'Skills (when a task matches, open the SKILL.md and follow it):',
            ...skills.map(([id, k]) => `- ${id} (${k.path}): ${k.about}`),
          ]
        : []),
    ].join('\n');
  }

  /** Each person gets their own copy of an app's server, signed in as them. */
  private client(personId: string, app: string): Promise<Client> {
    const key = `${app}:${personId}`;
    let c = this.clients.get(key);
    if (c) return c;
    const def = this.defs[app];
    if (!def) return Promise.reject(new Error(`No app called ${app}`));
    c = (async () => {
      let transport: StdioClientTransport | StreamableHTTPClientTransport;
      if (def.url) {
        const headers = resolveHeaders(def.headers);
        if (!headers)
          throw new Error(`${def.name ?? app} isn't set up on this Mac (a key is missing).`);
        transport = new StreamableHTTPClientTransport(new URL(def.url), {
          requestInit: { headers },
        });
      } else {
        const [command, ...args] = def.command ?? [];
        if (!command) throw new Error(`${app} has no command or url`);
        transport = new StdioClientTransport({
          command,
          args,
          env: {
            ...(process.env as Record<string, string>),
            ...def.env,
            ...(def.tokenEnv ? { [def.tokenEnv]: this.keyFile(personId, app) } : {}),
          },
          stderr: 'ignore',
        });
      }
      const client = new Client({ name: 'lifeos', version: '0.1.0' });
      transport.onclose = () => {
        this.clients.delete(key);
      };
      await client.connect(transport);
      return client;
    })();
    c.catch(() => this.clients.delete(key));
    this.clients.set(key, c);
    return c;
  }

  async list(personId: string, app: string): Promise<ToolInfo[]> {
    const cached = this.tools.get(app);
    if (cached) return cached;
    const res = await this.use(personId, app, (c) => c.listTools());
    const tools = res.tools as ToolInfo[];
    this.tools.set(app, tools);
    return tools;
  }

  async tool(personId: string, app: string, name: string): Promise<ToolInfo | undefined> {
    return (await this.list(personId, app)).find((t) => t.name === name);
  }

  isRead(app: string, t: ToolInfo): boolean {
    const def = this.defs[app];
    if (def?.selfGated) return true;
    if (def?.writes) return !def.writes.includes(t.name);
    return t.annotations?.readOnlyHint ?? READ_NAME.test(t.name);
  }

  /** `life help <app>`: each tool on one line with its arguments. */
  async help(personId: string, app: string): Promise<string> {
    const tools = await this.list(personId, app);
    return tools
      .map((t) => {
        const props = t.inputSchema?.properties ?? {};
        const req = new Set(t.inputSchema?.required ?? []);
        const args = Object.entries(props)
          .map(([k, v]) => `${k}${req.has(k) ? '' : '?'}: ${v.type ?? 'any'}`)
          .join(', ');
        const desc = (t.description ?? '').split('\n')[0]?.slice(0, 160);
        return `${t.name}(${args})${this.isRead(app, t) ? '' : ' [asks]'} - ${desc}`;
      })
      .join('\n');
  }

  /** `life help <app> <tool>`: the whole description and argument schema. */
  async helpTool(personId: string, app: string, name: string): Promise<string> {
    const t = await this.tool(personId, app, name);
    if (!t) return `${app} has no tool ${name}. Try: life help ${app}`;
    return `${t.name}${this.isRead(app, t) ? '' : ' (asks the person first)'}\n${t.description ?? ''}\nArguments: ${JSON.stringify(t.inputSchema?.properties ?? {}, null, 1)}`;
  }

  async call(
    personId: string,
    app: string,
    name: string,
    args: Record<string, unknown>,
  ): Promise<string> {
    const blocked = this.guard(personId, app, name, args);
    if (blocked) return `Error: ${blocked}`;
    let res: Awaited<ReturnType<Client['callTool']>>;
    try {
      res = await this.use(personId, app, (c) => c.callTool({ name, arguments: args }));
    } catch (e) {
      // A stuck browser (a page holding a dialog, or Chrome not answering) would fail every call after it: start
      // its tool afresh, so the next call works.
      if (app === 'browser' && /timed out/i.test((e as Error).message)) {
        console.log(`[caps] browser timed out on ${name}; restarting it`);
        await this.restart(personId, app).catch(() => {});
        return 'Error: The browser tool stopped answering (a page may be showing a dialog, or Chrome was stuck), so LifeOS restarted it. Run list_pages again: page numbers may have changed. If a page shows a dialog, answer it with handle_dialog.';
      }
      throw e;
    }
    const content = (res.content ?? []) as { type: string; text?: string }[];
    const text = this.scrub(
      personId,
      app,
      content.map((c) => (c.type === 'text' ? c.text : `[${c.type}]`)).join('\n'),
    );
    return res.isError ? `Error: ${text}` : text;
  }

  async stop() {
    clearInterval(this.sweeper);
    for (const c of this.clients.values()) await (await c.catch(() => null))?.close();
  }
}
