import { useQuery } from '@tanstack/react-query';
import { Linking, Platform } from 'react-native';
import { useSession } from '@/lib/session';
import { LifeosNative } from '../../modules/lifeos-native';
import { Button, T } from './ui';

/** Settings › Android app: the download (and update), and in the app itself, the phone browser. */
export function AndroidSettings() {
  const server = useSession((s) => s.server);
  const v = useQuery({
    queryKey: ['android-version'],
    queryFn: async () => {
      const r = await fetch(`${server}/android/version.json`);
      return r.ok ? ((await r.json()) as { versionCode?: number; builtAt?: string }) : {};
    },
  });
  const built = v.data?.builtAt
    ? new Date(v.data.builtAt).toLocaleString('en-GB', {
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      })
    : null;
  return (
    <>
      {LifeosNative ? (
        <>
          <T.Dim>
            Agents can use this phone's browser for pages that need you signed in, or that need
            clicking through. It hands over to you for logins, codes and payments.
          </T.Dim>
          <Button
            label="Open the phone browser"
            icon="globe-outline"
            kind="soft"
            small
            onPress={() => LifeosNative?.openBrowser()}
          />
        </>
      ) : (
        <T.Dim>
          The Android app keeps LifeOS connected in the background (alarms, reminders on time) and
          lets agents use your phone's browser.
        </T.Dim>
      )}
      {built ? (
        <Button
          label={LifeosNative ? `Get the latest (${built})` : `Download for Android (${built})`}
          icon="logo-android"
          kind={LifeosNative ? 'plain' : 'soft'}
          small
          onPress={() => void Linking.openURL(`${server}/android/lifeos.apk`)}
        />
      ) : (
        <T.Dim>Not built yet.</T.Dim>
      )}
      {Platform.OS === 'web' && built ? (
        <T.Dim>
          On the phone: open the download, allow installs from this browser if it asks, then sign in
          with a code from People.
        </T.Dim>
      ) : null}
    </>
  );
}
