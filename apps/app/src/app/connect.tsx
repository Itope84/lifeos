import { router } from 'expo-router';
import { useState } from 'react';
import { Platform, TextInput, View } from 'react-native';
import { Button, Screen, s, T } from '@/components/ui';
import { api } from '@/lib/api';
import { saveSession, useSession } from '@/lib/session';
import { c } from '@/lib/theme';

/** Sign in with a one-use code from `pnpm cli invite`. The phone app also needs the server's address. */
export default function Connect() {
  const [code, setCode] = useState('');
  const [server, setServer] = useState(useSession.getState().server);
  const [error, setError] = useState('');
  const native = Platform.OS !== 'web';
  const go = async () => {
    setError('');
    if (native) saveSession({ token: null, server: server.replace(/\/+$/, '') });
    try {
      const res = await api.redeem(code.trim(), native ? `${Platform.OS} app` : browserName());
      saveSession({ token: res.token });
      router.replace('/');
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Screen>
      <View style={{ height: 40 }} />
      <T.Title>LifeOS</T.Title>
      <T.Body>Enter a sign-in code.</T.Body>
      {native ? (
        <TextInput
          value={server}
          onChangeText={setServer}
          placeholder="https://your-mac.ts.net:8860"
          placeholderTextColor={c.ink4}
          autoCapitalize="none"
          autoCorrect={false}
          style={field}
        />
      ) : null}
      <TextInput
        value={code}
        onChangeText={setCode}
        placeholder="6-digit code"
        placeholderTextColor={c.ink4}
        keyboardType="number-pad"
        style={field}
        onSubmitEditing={go}
      />
      <Button label="Sign in" onPress={go} disabled={code.trim().length < 6} />
      {error ? <T.Dim style={{ color: c.red }}>{error}</T.Dim> : null}
    </Screen>
  );
}

const field = [
  s.body,
  {
    color: c.ink,
    backgroundColor: c.raised,
    borderColor: c.ruleStrong,
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
  },
];

/** "iPhone · Safari", "Mac · Chrome": enough to tell devices apart in Settings › People. */
function browserName(): string {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  const device = /iPhone/.test(ua)
    ? 'iPhone'
    : /iPad/.test(ua)
      ? 'iPad'
      : /Android/.test(ua)
        ? 'Android'
        : /Mac/.test(ua)
          ? 'Mac'
          : /Windows/.test(ua)
            ? 'Windows'
            : 'Browser';
  const app = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox|FxiOS/.test(ua)
      ? 'Firefox'
      : /Chrome|CriOS/.test(ua)
        ? 'Chrome'
        : /Safari/.test(ua)
          ? 'Safari'
          : '';
  const installed =
    typeof window !== 'undefined' && window.matchMedia?.('(display-mode: standalone)').matches;
  return [device, installed ? 'home screen app' : app].filter(Boolean).join(' · ');
}
