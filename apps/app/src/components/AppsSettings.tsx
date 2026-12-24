import { Ionicons } from '@expo/vector-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { type AppStatus, api } from '@/lib/api';
import { c, f } from '@/lib/theme';
import { Button, T } from './ui';

/** Settings › Apps: which account each app is signed in as; connect, switch, disconnect. */
export function AppsSettings() {
  const apps = useQuery({ queryKey: ['apps'], queryFn: api.apps });
  return (
    <View style={{ gap: 18 }}>
      {(apps.data ?? [])
        .filter((a) => !a.builtin)
        .map((a) => (
          <AppRow key={a.id} app={a} />
        ))}
      {apps.error ? <T.Dim style={{ color: c.red }}>{apps.error.message}</T.Dim> : null}
    </View>
  );
}

function AppRow({ app }: { app: AppStatus }) {
  const qc = useQueryClient();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ['apps'] });
  const connect = async () => {
    // Open the window now, while the tap still counts, then point it at the app's Allow page.
    const win = Platform.OS === 'web' ? window.open('', '_blank') : null;
    setBusy(true);
    setNote('');
    try {
      const { url, code } = await api.appConnect(app.id);
      if (win) win.location.href = url;
      else void Linking.openURL(url);
      setNote(`Allow LifeOS in ${app.name}, signed in as the account you want.`);
      const until = Date.now() + 10 * 60_000;
      while (Date.now() < until) {
        await new Promise((r) => setTimeout(r, 2500));
        const r = await api.appCheck(app.id, code);
        if (r.status === 'pending') continue;
        setNote(
          r.status === 'allowed'
            ? 'Connected.'
            : r.status === 'denied'
              ? 'Not allowed.'
              : 'The link ran out. Try again.',
        );
        break;
      }
    } catch (e) {
      win?.close();
      setNote((e as Error).message);
    }
    setBusy(false);
    await refresh();
  };
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={st.name}>{app.name}</Text>
        <View style={{ flex: 1 }} />
        {app.accounts.length ? null : <T.Dim>Not connected</T.Dim>}
      </View>
      <T.Dim>{app.about}</T.Dim>
      {app.accounts.map((a) => {
        const on = a.id === app.active;
        return (
          <View key={a.id} style={st.acct}>
            <Pressable
              onPress={async () => {
                if (!on) {
                  await api.appUse(app.id, a.id);
                  await refresh();
                }
              }}
              hitSlop={6}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}
            >
              <Ionicons
                name={on ? 'radio-button-on' : 'radio-button-off'}
                size={20}
                color={on ? c.accent : c.ink4}
              />
              <View style={{ flex: 1 }}>
                <Text style={st.acctName}>{a.name}</Text>
                {a.email ? <T.Dim>{a.email}</T.Dim> : null}
              </View>
            </Pressable>
            <Pressable
              onPress={async () => {
                await api.appLogout(app.id, a.id).catch((e: Error) => setNote(e.message));
                await refresh();
              }}
              hitSlop={6}
            >
              <Text style={st.disconnect}>Disconnect</Text>
            </Pressable>
          </View>
        );
      })}
      {!app.accounts.length || app.multi ? (
        <View style={{ alignSelf: 'flex-start' }}>
          <Button
            label={busy ? 'Waiting…' : app.accounts.length ? 'Connect another account' : 'Connect'}
            kind={app.accounts.length ? 'outline' : 'primary'}
            small
            disabled={busy}
            onPress={connect}
          />
        </View>
      ) : null}
      {note ? <T.Dim>{note}</T.Dim> : null}
    </View>
  );
}

const st = StyleSheet.create({
  name: { fontFamily: f.ui, fontSize: 16, fontWeight: '600', color: c.ink },
  acct: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: c.rule,
  },
  acctName: { fontFamily: f.body, fontSize: 15, color: c.ink },
  disconnect: { fontFamily: f.ui, fontSize: 14, fontWeight: '600', color: c.red },
});
