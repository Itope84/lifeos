import { Platform } from 'react-native';
import { LifeosNative } from '../../modules/lifeos-native';
import { call } from './api';

/** Asks for permission, subscribes this browser and sends a test. Returns what to tell the person. */
export async function turnOnNotifications(): Promise<string> {
  if (LifeosNative)
    return LifeosNative.askNotifications()
      ? 'Notifications are on. LifeOS stays connected in the background (the quiet “LifeOS · Connected” notification).'
      : 'Allow notifications when Android asks, then tap this again.';
  try {
    if (Platform.OS !== 'web' || !('serviceWorker' in navigator) || !('PushManager' in window))
      return 'This browser can’t do notifications. On iPhone, add LifeOS to the Home Screen first.';
    if ((await Notification.requestPermission()) !== 'granted')
      return 'Notifications are off for this site in the browser’s settings.';
    const reg = await navigator.serviceWorker.ready;
    const { publicKey } = await call<{ publicKey: string }>('GET', '/push/key');
    const raw = atob(
      publicKey.replace(/-/g, '+').replace(/_/g, '/') +
        '='.repeat((4 - (publicKey.length % 4)) % 4),
    );
    const sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: Uint8Array.from(raw, (ch) => ch.charCodeAt(0)),
    });
    await call('POST', '/push/subscriptions', sub.toJSON());
    const r = await call<{ errors: string[] }>('POST', '/push/test');
    return r.errors.length ? `On, but: ${r.errors[0]}` : 'On. A test notification is on its way.';
  } catch (e) {
    return `Couldn’t turn them on: ${(e as Error).message}`;
  }
}
