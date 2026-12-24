import type { Artifact } from '@lifeos/shared';
import { Linking, Platform } from 'react-native';
import { api, fileUrl } from './api';
import { useSession } from './session';

/** A link in a reply or page that means a file in a chat: relative, or a full path through a chat folder. */
export function chatFileLink(url: string, chatId?: string) {
  if (/^(?!file:)[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith('#')) return null;
  let s = url.replace(/^file:\/\//, '').replace(/[#?].*$/, '');
  try {
    s = decodeURIComponent(s);
  } catch {
    // A stray %: use it as written.
  }
  const full = /^\/.*\/chats\/([\w-]+)\/(.+)$/.exec(s);
  if (full) return { chatId: full[1] as string, path: full[2] as string };
  return chatId && s && !s.startsWith('/') ? { chatId, path: s } : null;
}

/** What a browser shows in a tab; the rest downloads. */
const views = (a: Artifact) =>
  ['page', 'image', 'audio', 'video'].includes(a.kind) || /\.(pdf|txt|md|csv|json)$/i.test(a.name);

/**
 * Opens a file the browser's way: a new tab for what it can show, a download for the rest, both through a
 * short-lived link. The tab is made at the tap (before any waiting) so it isn't blocked as a pop-up.
 */
export async function openFile(file: Artifact | { chatId: string; path: string }) {
  const web = Platform.OS === 'web' && typeof window !== 'undefined';
  const known = 'kind' in file ? file : null;
  const tab = web && (!known || views(known)) ? window.open('', '_blank') : null;
  try {
    const a = known ?? (await api.fileInfo(file.chatId, file.path));
    const { url } = await api.shareFile(a.chatId, a.path);
    const full = `${useSession.getState().server}${url}`;
    if (!web) return void (await Linking.openURL(full));
    if (!views(a)) {
      tab?.close();
      download(full, a.name);
    } else if (tab) {
      tab.opener = null;
      tab.location.replace(full);
    } else location.assign(full);
  } catch (e) {
    tab?.close();
    const message =
      (e as { status?: number }).status === 404
        ? "That file isn't there any more."
        : (e as Error).message;
    if (web) window.alert(message);
  }
}

function download(url: string, name: string) {
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** Save a copy, whatever the kind. */
export function saveFile(a: Artifact) {
  const url = `${fileUrl(a.chatId, a.path)}&download=1`;
  if (Platform.OS === 'web') download(url, a.name);
  else void Linking.openURL(url);
}
