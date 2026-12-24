import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { Dimensions } from 'react-native';
import { create } from 'zustand';

/** What the search box looks through. */
export type SearchIn = 'all' | 'chats' | 'notes';

/**
 * Which chat the agent panel shows: "home" (today's agent), a chat id (a Learn topic beside its page), or null
 * (no panel: the page is the conversation), or a view's list of chats (`viewChats`). Beside a view it also shows a note
 * (`note:mine/garden`) or a chat's files (`files:<chat>`), so nothing opened there leaves the view. Phones open the
 * panel and the sidebar as overlays.
 */
interface Panel {
  chat: string | null;
  /** What Back in the panel returns to, beside a view. */
  trail: string[];
  open: boolean;
  nav: boolean;
  collapsed: boolean;
  /** The search box, open on everything, or on what the page it was opened from lists. */
  search: SearchIn | null;
  /** A passage the person asked about (highlighted on a page), waiting in the panel's box. */
  quote: string | null;
  /** What the view beside the panel says now, for its chats. */
  screen?: (() => Promise<string>) | undefined;
}
export const viewChats = (viewId: string) => `view:${viewId}`;
/** From this width the panel is docked beside the page; below it, it opens over it. */
export const WIDE = 1180;

export const usePanel = create<Panel>(() => ({
  chat: 'home',
  trail: [],
  open: false,
  nav: false,
  collapsed: false,
  search: null,
  quote: null,
}));

/** Ask the panel's agent about a passage: put it in the box and open the panel. */
export function askAbout(text: string) {
  const wide = Dimensions.get('window').width >= WIDE;
  usePanel.setState({
    quote: text.trim().slice(0, 2000),
    ...(wide ? { collapsed: false } : { open: true }),
  });
}

/** Opens the panel on a chat, docked or over the page. */
export function openPanel(chat: string, more: Partial<Panel> = {}) {
  const wide = Dimensions.get('window').width >= WIDE;
  usePanel.setState({
    chat,
    trail: [],
    quote: null,
    ...(wide ? { collapsed: false } : { open: true }),
    ...more,
  });
}

/** Shows something else in the open panel, with a way back. */
export const goPanel = (to: string) =>
  usePanel.setState((s) => ({
    chat: to,
    quote: null,
    trail: s.chat && s.chat !== to ? [...s.trail, s.chat] : s.trail,
  }));
/** Beside a view: over what the panel is showing, with a way back to it, or in a panel that was shut. */
export function openBeside(to: string) {
  const { chat, open, collapsed, trail } = usePanel.getState();
  const wide = Dimensions.get('window').width >= WIDE;
  const showing = chat !== null && (wide ? !collapsed : open);
  openPanel(to, { trail: showing && chat !== to ? [...trail, chat] : [] });
}
/** Back in the panel; with nowhere to go, to the view's list. */
export const backPanel = (viewId: string) =>
  usePanel.setState((s) => ({
    chat: s.trail.at(-1) ?? viewChats(viewId),
    trail: s.trail.slice(0, -1),
    quote: null,
  }));

/** A screen says what the panel should show while it's in view. */
export function usePanelChat(chat: string | null) {
  useFocusEffect(
    useCallback(() => {
      usePanel.setState({ chat, trail: [], quote: null });
    }, [chat]),
  );
}
