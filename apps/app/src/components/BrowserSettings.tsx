import type { Settings } from '@lifeos/shared';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { Switch, View } from 'react-native';
import { api } from '@/lib/api';
import { c } from '@/lib/theme';
import { Button, T } from './ui';

/** Which browsers agents may drive: the Mac's Chrome (signed in once, by hand) and the phone's agent tab. */
export function BrowserSettings({
  browsers,
  save,
}: {
  browsers: Settings['browsers'];
  save: (patch: Partial<Settings>) => Promise<void>;
}) {
  const status = useQuery({
    queryKey: ['browsers'],
    queryFn: api.browsers,
    refetchInterval: 30_000,
  });
  const rows: { key: keyof Settings['browsers']; title: string; about: string; state?: string }[] =
    [
      {
        key: 'mac',
        title: 'Mac browser',
        about:
          "The Mac's own Chrome. Sign in to a site there once (Open the Mac browser, below) and agents use it from then on. Works whatever phone you're on, app open or not.",
        ...(status.data
          ? {
              state: status.data.mac
                ? 'Running'
                : "Not running: start the agents' Chrome on the Mac",
            }
          : {}),
      },
      {
        key: 'phone',
        title: 'Phone browser',
        about:
          "The Android app's agent tab, on the phone itself. Smoother on the phone and hands you logins and payments there.",
        ...(status.data
          ? { state: status.data.phone ? 'Phone connected' : 'Phone not connected right now' }
          : {}),
      },
    ];
  return (
    <View style={{ gap: 16 }}>
      {rows.map((r) => (
        <View key={r.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ flex: 1 }}>
            <T.Body style={{ color: c.ink }}>{r.title}</T.Body>
            <T.Dim style={{ fontSize: 13 }}>{r.about}</T.Dim>
            {r.state ? <T.Dim style={{ fontSize: 13, color: c.ink2 }}>{r.state}</T.Dim> : null}
          </View>
          <Switch
            value={browsers[r.key]}
            onValueChange={(v) => void save({ browsers: { ...browsers, [r.key]: v } })}
            {...({
              trackColor: { true: c.accent, false: c.select },
              thumbColor: c.ink,
              activeThumbColor: c.ink,
            } as object)}
          />
        </View>
      ))}
      {browsers.mac ? (
        <Button
          label="Open the Mac browser"
          kind="soft"
          icon="desktop-outline"
          onPress={() => router.push('/browser')}
        />
      ) : null}
      <T.Dim style={{ fontSize: 13 }}>
        With both on, agents use the Mac browser for sites it's signed in to and the phone when the
        task needs your phone.
      </T.Dim>
    </View>
  );
}
