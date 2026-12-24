import { Geist_400Regular } from '@expo-google-fonts/geist/400Regular';
import { Geist_500Medium } from '@expo-google-fonts/geist/500Medium';
import { Geist_600SemiBold } from '@expo-google-fonts/geist/600SemiBold';
import { GeistMono_400Regular } from '@expo-google-fonts/geist-mono/400Regular';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useFonts } from 'expo-font';
import { DefaultTheme, Redirect, Stack, ThemeProvider, usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { Platform, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Shell } from '@/components/Shell';
import { connectLive } from '@/lib/live';
import { hydrateSession, inApp, useSession } from '@/lib/session';
import { c, scheme } from '@/lib/theme';
import { movedOn, watchForUpdates } from '@/lib/update';

// A screen that throws shows an error with Retry instead of closing the app.
export { ErrorBoundary } from 'expo-router';

export const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, staleTime: 5_000 } },
});

function registerServiceWorker() {
  if (Platform.OS !== 'web' || typeof navigator === 'undefined' || !('serviceWorker' in navigator))
    return;
  if (location.port === '8864') return; // Expo dev: no worker.
  navigator.serviceWorker
    .register('/sw.js')
    .then((r) => !inApp && location.pathname !== '/embed' && watchForUpdates(r))
    .catch(() => {});
}

const STACK = {
  headerShown: false,
  contentStyle: { backgroundColor: c.canvas },
  animation: 'none',
} as const;

// The navigator paints its own ground (a light grey) behind each screen: ours, or in a phone app's block, none.
const ground = (background: string) => ({
  ...DefaultTheme,
  colors: { ...DefaultTheme.colors, background },
});
const APP_GROUND = ground(c.canvas);
const NO_GROUND = ground('transparent');

export default function Layout() {
  const [fontsReady] = useFonts({
    Geist_400Regular,
    Geist_500Medium,
    Geist_600SemiBold,
    GeistMono_400Regular,
  });
  const ready = useSession((s) => s.ready);
  const token = useSession((s) => s.token);
  const path = usePathname();
  useEffect(() => {
    hydrateSession();
    registerServiceWorker();
  }, []);
  // Moving to another page is the trigger.
  useEffect(() => {
    if (Platform.OS === 'web') movedOn();
  }, [path]);
  // /embed is one rich block inside a native app's web view: no shell, no live link, no sign-in redirect.
  const embed = path === '/embed';
  useEffect(() => {
    if (ready && !embed) connectLive();
  }, [ready, token, embed]);
  if (!fontsReady || !ready) return <View style={{ flex: 1, backgroundColor: c.canvas }} />;
  const onConnect = path === '/connect' || embed || inApp;
  return (
    <QueryClientProvider client={queryClient}>
      <SafeAreaProvider>
        <StatusBar style={scheme() === 'dark' ? 'light' : 'dark'} />
        <ThemeProvider value={embed ? NO_GROUND : APP_GROUND}>
          {!token && !onConnect ? <Redirect href="/connect" /> : null}
          {token && !onConnect ? (
            <Shell>
              <Stack screenOptions={STACK} />
            </Shell>
          ) : (
            <View style={{ flex: 1, backgroundColor: embed ? 'transparent' : c.canvas }}>
              <Stack
                screenOptions={
                  embed ? { ...STACK, contentStyle: { backgroundColor: 'transparent' } } : STACK
                }
              />
            </View>
          )}
        </ThemeProvider>
      </SafeAreaProvider>
    </QueryClientProvider>
  );
}
