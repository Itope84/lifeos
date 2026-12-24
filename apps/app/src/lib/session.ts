import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { create } from 'zustand';
import { LifeosNative } from '../../modules/lifeos-native';

const KEY = 'lifeos-session-v1';

interface Session {
  ready: boolean;
  token: string | null;
  /** The server's address; on the web it's the page's own. */
  server: string;
}

const webServer = () =>
  typeof location === 'undefined'
    ? ''
    : location.port === '8864'
      ? `${location.protocol}//${location.hostname}:8866`
      : `${location.protocol}//${location.host}`;

export const useSession = create<Session>(() => ({
  ready: false,
  token: null,
  server: process.env.EXPO_PUBLIC_SERVER ?? (Platform.OS === 'web' ? webServer() : ''),
}));

/**
 * Inside a native app's web view (Ops, the Mac browser): the app passes its token, theme and `app` in the hash.
 * The page then draws without the shell or its own title bar (the app has both). Kept for the tab's life.
 */
const hash = typeof location === 'undefined' ? null : new URLSearchParams(location.hash.slice(1));
export const inApp =
  !!hash &&
  (hash.has('app') ||
    (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('lifeos.inapp') === '1'));
if (hash?.has('app') && typeof sessionStorage !== 'undefined')
  sessionStorage.setItem('lifeos.inapp', '1');
const inAppTheme = hash?.get('theme');
if (inApp && (inAppTheme === 'dark' || inAppTheme === 'light'))
  document.documentElement.dataset.theme = inAppTheme;

export async function hydrateSession() {
  const passed = hash?.get('t');
  if (passed && (inApp || location.pathname === '/embed')) {
    await AsyncStorage.setItem(KEY, JSON.stringify({ token: passed })).catch(() => {});
  }
  try {
    const saved = JSON.parse((await AsyncStorage.getItem(KEY)) ?? '{}') as Partial<Session>;
    useSession.setState({
      token: saved.token ?? null,
      ...(saved.server && Platform.OS !== 'web' ? { server: saved.server } : {}),
    });
  } catch {
    // Storage unavailable: start signed out.
  }
  useSession.setState({ ready: true });
  tellNative();
}

/** The Android app's native parts (phone browser, always-on link) use the same server and sign-in. */
function tellNative() {
  const { token, server } = useSession.getState();
  try {
    LifeosNative?.setSession(server, token ?? '');
  } catch {
    // Not built into this app.
  }
}

export function saveSession(next: { token: string | null; server?: string }) {
  useSession.setState(next.server ? next : { token: next.token });
  const { token, server } = useSession.getState();
  AsyncStorage.setItem(KEY, JSON.stringify({ token, server })).catch(() => {});
  tellNative();
}
