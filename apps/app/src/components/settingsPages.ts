import { Platform } from 'react-native';
import { LifeosNative } from '../../modules/lifeos-native';

/**
 * Settings, as a short list of pages (the same on the web, Android and iPhone). Each device only shows what
 * applies to it: the APK download is for browsers, the phone browser for the Android app.
 */
export type SettingsPage =
  | 'device'
  | 'models'
  | 'briefing'
  | 'apps'
  | 'browsers'
  | 'secrets'
  | 'notebooks'
  | 'people'
  | 'android';

export const SETTINGS_PAGES: {
  id: SettingsPage | 'ops';
  title: string;
  about: string;
  admin?: boolean;
  show?: () => boolean;
}[] = [
  { id: 'device', title: 'This device', about: 'Look, notifications, sign out' },
  { id: 'models', title: 'Models', about: 'Which engine and model chats, Home and helpers use' },
  {
    id: 'briefing',
    title: 'Briefing',
    about: 'What the morning Home run reads: calendar, mail, news',
  },
  { id: 'apps', title: 'Apps', about: 'The household apps agents can use' },
  { id: 'browsers', title: 'Browsers', about: 'Which browsers agents can drive' },
  { id: 'secrets', title: 'Cards and sign-ins', about: 'Saved for agents to pay and sign in with' },
  {
    id: 'notebooks',
    title: 'Notebooks and blocks',
    about: 'Filing after chats, the block library',
  },
  {
    id: 'people',
    title: 'People and devices',
    about: 'Who uses LifeOS, and where they are signed in',
  },
  { id: 'ops', title: 'Ops', about: 'Schedules, runs, usage' },
  {
    id: 'android',
    title: 'Android app',
    about: 'Download it for an Android phone',
    show: () => Platform.OS === 'web' && !LifeosNative,
  },
];

export const pageTitle = (id: string) =>
  SETTINGS_PAGES.find((p) => p.id === id)?.title ?? 'Settings';
