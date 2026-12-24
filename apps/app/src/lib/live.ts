import type { Approval, ChatItem, ServerEvent } from '@lifeos/shared';
import { AppState, Platform } from 'react-native';
import RNEventSource from 'react-native-sse';
import { create } from 'zustand';
import { LifeosNative } from '../../modules/lifeos-native';
import { api } from './api';
import { useSession } from './session';

/**
 * What the server pushes over /api/events: chat items as they land, streamed text, busy flags and approval asks.
 * Screens read from here and fetch the rest.
 */
interface Live {
  connected: boolean;
  items: Record<string, ChatItem[]>;
  /** chatId → itemId → text so far. */
  streaming: Record<string, Record<string, string>>;
  busy: Record<string, boolean>;
  approvals: Approval[];
  /** Bumped when the chat list changes. */
  listVersion: number;
  /** Bumped when Home's board or tasks change. */
  homeVersion: number;
  notebooksVersion: number;
  /** Bumped when a view is made, changed, kept or removed. */
  viewsVersion: number;
  /** What the agent making a view has done so far, by view. */
  viewSteps: Record<string, string[]>;
  /** "chatId/name" → a live block's last change: its record's rev, and how many new versions it has had. */
  blocks: Record<string, BlockTick>;
}
export interface BlockTick {
  rev: number;
  pages: number;
}

export const useLive = create<Live>(() => ({
  connected: false,
  items: {},
  streaming: {},
  busy: {},
  approvals: [],
  listVersion: 0,
  homeVersion: 0,
  notebooksVersion: 0,
  viewsVersion: 0,
  viewSteps: {},
  blocks: {},
}));

export function blockChanged(e: { chatId: string; name: string; rev: number; page: boolean }) {
  const k = `${e.chatId}/${e.name}`;
  useLive.setState((s) => ({
    blocks: {
      ...s.blocks,
      [k]: { rev: e.rev, pages: (s.blocks[k]?.pages ?? 0) + (e.page ? 1 : 0) },
    },
  }));
}

export function setChat(chatId: string, items: ChatItem[], busy: boolean, approvals: Approval[]) {
  useLive.setState((s) => ({
    items: { ...s.items, [chatId]: items },
    busy: { ...s.busy, [chatId]: busy },
    approvals: [...s.approvals.filter((a) => a.chatId !== chatId), ...approvals],
  }));
}

function upsert(list: ChatItem[] = [], item: ChatItem) {
  const i = list.findIndex((x) => x.id === item.id);
  if (i < 0) return [...list, item];
  const next = list.slice();
  next[i] = item;
  return next;
}

function apply(e: ServerEvent) {
  if (e.type === 'block.changed') return blockChanged(e);
  useLive.setState((s) => {
    switch (e.type) {
      case 'chats.changed':
        return { listVersion: s.listVersion + 1 };
      case 'home.changed':
        // Tasks with a time may have changed: the Android app resets its exact alarms.
        LifeosNative?.refreshAlarms();
        return { homeVersion: s.homeVersion + 1 };
      case 'notebooks.changed':
        return { notebooksVersion: s.notebooksVersion + 1 };
      case 'chat.busy':
        return {
          busy: { ...s.busy, [e.chatId]: e.busy },
          listVersion: s.listVersion + 1,
          ...(e.busy ? {} : { streaming: { ...s.streaming, [e.chatId]: {} } }),
        };
      case 'chat.item': {
        const { [e.item.id]: _, ...rest } = s.streaming[e.chatId] ?? {};
        return {
          items: { ...s.items, [e.chatId]: upsert(s.items[e.chatId], e.item) },
          streaming: { ...s.streaming, [e.chatId]: rest },
        };
      }
      case 'chat.delta': {
        const cur = s.streaming[e.chatId] ?? {};
        return {
          streaming: {
            ...s.streaming,
            [e.chatId]: { ...cur, [e.itemId]: (cur[e.itemId] ?? '') + e.text },
          },
        };
      }
      case 'approval':
        return { approvals: [...s.approvals.filter((a) => a.id !== e.approval.id), e.approval] };
      case 'approval.done':
        return { approvals: s.approvals.filter((a) => a.id !== e.id) };
      case 'views.changed':
        return { viewsVersion: s.viewsVersion + 1 };
      case 'view.step': {
        const had = s.viewSteps[e.viewId] ?? [];
        if (had.at(-1) === e.step) return {};
        return { viewSteps: { ...s.viewSteps, [e.viewId]: [...had, e.step].slice(-20) } };
      }
      default:
        return {};
    }
  });
}

/** One open event stream: the browser's EventSource on the web, react-native-sse in the Android app. */
interface Stream {
  close(): void;
}
let source: Stream | null = null;
let watchingVisibility = false;

export function openStream(
  url: string,
  on: { open: () => void; message: (data: string) => void; error: (closed: boolean) => void },
): Stream {
  if (Platform.OS === 'web') {
    const es = new EventSource(url);
    es.onopen = on.open;
    es.onmessage = (m) => on.message(m.data);
    es.onerror = () => on.error(es.readyState === EventSource.CLOSED);
    return es;
  }
  const es = new RNEventSource(url, { pollingInterval: 3000, timeoutBeforeConnection: 0 });
  es.addEventListener('open', on.open);
  es.addEventListener('message', (m) => m.data && on.message(m.data));
  es.addEventListener('error', () => on.error(false));
  return { close: () => es.close() };
}

/** Hidden tabs and backgrounded apps drop the live link, so the server knows to notify instead. */
function watchVisibility() {
  if (watchingVisibility) return;
  watchingVisibility = true;
  const away = () => {
    source?.close();
    source = null;
    useLive.setState({ connected: false });
  };
  if (Platform.OS !== 'web') {
    AppState.addEventListener('change', (st) => (st === 'active' ? connectLive() : away()));
    return;
  }
  if (typeof document === 'undefined') return;
  document.addEventListener('visibilitychange', () => (document.hidden ? away() : connectLive()));
}

/** Keep one event stream open while signed in; reconnect and refresh after drops. */
export function connectLive() {
  const { token, server } = useSession.getState();
  source?.close();
  source = null;
  if (!token || !server || (Platform.OS === 'web' && typeof EventSource === 'undefined')) return;
  watchVisibility();
  if (Platform.OS === 'web' ? document.hidden : AppState.currentState !== 'active') return;
  const es: Stream = openStream(`${server}/api/events?token=${encodeURIComponent(token)}`, {
    open: () => {
      useLive.setState((s) => ({
        connected: true,
        listVersion: s.listVersion + 1,
        homeVersion: s.homeVersion + 1,
        viewsVersion: s.viewsVersion + 1,
      }));
      api
        .approvals()
        .then((approvals) => useLive.setState({ approvals }))
        .catch(() => {});
    },
    message: (data) => {
      try {
        apply(JSON.parse(data) as ServerEvent);
      } catch {
        // A ping or something new.
      }
    },
    error: (closed) => {
      useLive.setState({ connected: false });
      if (closed) setTimeout(() => source === es && connectLive(), 3000);
    },
  });
  source = es;
}
