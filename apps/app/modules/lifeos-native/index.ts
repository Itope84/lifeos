import { requireOptionalNativeModule } from 'expo';

interface LifeosNativeModule {
  setSession(server: string, token: string): void;
  openBrowser(): void;
  /** Android 13+: ask for notifications; true when already allowed. */
  askNotifications(): boolean;
  refreshAlarms(): void;
  /** "none", "foreground" (while using the app) or "always". */
  locationAccess(): 'none' | 'foreground' | 'always';
  /** Ask for location; with `always`, then "Allow all the time". */
  askLocation(always: boolean): void;
}

/** The Android app's native side (null on the web and anywhere it isn't built in). */
export const LifeosNative = requireOptionalNativeModule<LifeosNativeModule>('LifeosNative');
