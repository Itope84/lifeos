import { router } from 'expo-router';
import { Linking, Platform } from 'react-native';
import { openBeside } from './panel';
import { inApp } from './session';

/** Where `lifeos://…` goes on the web (Router.swift and Router.kt do the same in the apps). */
export function appPath(url: string): string | null {
  const m = /^lifeos:\/\/([^/?#]*)(\/[^?#]*)?(\?[^#]*)?/.exec(url);
  if (!m) return null;
  const rest = (m[2] ?? '').replace(/\/$/, '');
  switch (m[1]) {
    case 'home':
    case 'ask':
      return '/';
    // A sub-note is written mine/garden/tools; its page is mine/garden~tools.
    case 'note':
      return rest ? `/note${rest.replace(/^(\/[^/]+\/[^/]+)\/([^/]+)$/, '$1~$2')}` : null;
    case 'chat':
    case 'view':
      return rest ? `/${m[1]}${rest}` : null;
    case 'browser':
      return `/browser${m[3] ?? ''}`;
    case 'views':
    case 'chats':
    case 'learn':
    case 'notebooks':
    case 'files':
      return `/${m[1]}`;
    default:
      return null;
  }
}

/** Opens a link: LifeOS's own here, anything else in a new tab. */
export function openLink(url: string) {
  // Drawn inside a phone app: the app takes its own links.
  const native = Platform.OS === 'web' && (inApp || location.pathname === '/embed');
  const path = native ? null : appPath(url);
  // Beside a view, its chats and notes open in the panel, so the view stays.
  const beside =
    path && location.pathname.startsWith('/view/') ? /^\/(note|chat)\/(.+)$/.exec(path) : null;
  if (beside) {
    openBeside(beside[1] === 'note' ? `note:${beside[2]}` : (beside[2] as string));
  } else if (path) router.push(path as never);
  else if (Platform.OS === 'web') window.open(url, '_blank', 'noopener');
  else void Linking.openURL(url);
}
