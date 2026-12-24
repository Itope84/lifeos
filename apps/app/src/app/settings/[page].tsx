import { Ionicons } from '@expo/vector-icons';
import type { EngineId, ReadingVoice, Settings, SideLimits, UsageWindow } from '@lifeos/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { AndroidSettings } from '@/components/AndroidSettings';
import { AppsSettings } from '@/components/AppsSettings';
import { BlocksSettings } from '@/components/BlocksSettings';
import { BriefingSettings } from '@/components/BriefingSettings';
import { BrowserSettings } from '@/components/BrowserSettings';
import { PeopleSettings } from '@/components/PeopleSettings';
import { SecretsSettings } from '@/components/SecretsSettings';
import { pageTitle } from '@/components/settingsPages';
import { Button, Screen, Section, Segments, s, T, TopBar } from '@/components/ui';
import { api } from '@/lib/api';
import { usePanelChat } from '@/lib/panel';
import { turnOnNotifications } from '@/lib/push';
import { read } from '@/lib/reading';
import { saveSession } from '@/lib/session';
import {
  c,
  f,
  setThemeMode,
  setThemeStyle,
  type ThemeMode,
  themeMode,
  themeStyle,
} from '@/lib/theme';
import { LifeosNative } from '../../../modules/lifeos-native';

const ENGINES: Record<EngineId, string> = {
  claude: 'Claude',
  codex: 'ChatGPT',
  opencode: 'OpenCode Go',
};
/** The engines that can be the default: the two subscriptions (OpenCode stays pickable per chat, for its free models). */
const DEFAULTABLE = ['claude', 'codex'] as const;
type Slot = 'defaults' | 'homeModel' | 'helperModel';
const SLOTS: [Slot, string, string][] = [
  ['defaults', 'Chats', 'New chats start on this.'],
  ['homeModel', 'Home', 'Home asks and the 3am rebuild.'],
  ['helperModel', 'Helper', 'Titles, summaries, small jobs.'],
];

const VOICES = [
  ['emma', 'Emma'],
  ['george', 'George'],
  ['fable', 'Fable'],
] as const;
const sample = (voice: ReadingVoice) => {
  const name = VOICES.find(([v]) => v === voice)?.[1];
  return {
    key: `voice:${voice}`,
    title: `${name}’s voice`,
    text: `Hello, I’m ${name}. This is how I’ll read your replies, pages and notes.`,
  };
};

/** When a chat compacts on its own: share of the model's context, or never. */
const COMPACT_AT: [number, string][] = [
  [70, '70%'],
  [80, '80%'],
  [90, '90%'],
  [0, 'Never'],
];

/** "19:00" today, "Tue 19:00" later. */
function at(ms: number) {
  const d = new Date(ms);
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString()
    ? time
    : `${d.toLocaleDateString('en-GB', { weekday: 'short' })} ${time}`;
}

/** One subscription's two windows as bars. */
function Meter({ side }: { side: SideLimits }) {
  const row = (name: string, w?: UsageWindow) => {
    if (!w) return null;
    const pct = Math.min(100, Math.max(0, w.usedPercent));
    const reset = w.resetsAt && w.resetsAt > Date.now() ? ` · resets ${at(w.resetsAt)}` : '';
    return (
      <View style={{ gap: 4 }}>
        <T.Dim style={{ fontSize: 12 }}>
          {name}: {Math.round(pct)}% used{reset}
        </T.Dim>
        <View style={{ height: 4, backgroundColor: c.select, borderRadius: 2 }}>
          <View
            style={{
              height: 4,
              width: `${pct}%`,
              borderRadius: 2,
              backgroundColor: pct >= 90 ? c.red : c.accent,
            }}
          />
        </View>
      </View>
    );
  };
  return (
    <View style={[s.row, { gap: 6 }]}>
      <T.Body>
        {side.name}
        {side.blocked ? ` · used up${side.freeAt ? ` until ${at(side.freeAt)}` : ''}` : ''}
      </T.Body>
      {side.fiveHour || side.week ? (
        <>
          {row('5 hours', side.fiveHour)}
          {row('Week', side.week)}
        </>
      ) : (
        <T.Dim style={{ fontSize: 12 }}>
          Not reported yet: it shows after the next chat on it.
        </T.Dim>
      )}
    </View>
  );
}

export default function SettingsPage() {
  usePanelChat('home');
  const { page } = useLocalSearchParams<{ page: string }>();
  const qc = useQueryClient();
  const me = useQuery({ queryKey: ['me'], queryFn: api.me });
  const models = useQuery({
    queryKey: ['models'],
    queryFn: api.models,
    enabled: page === 'models',
  });
  const limits = useQuery({
    queryKey: ['limits'],
    queryFn: api.limits,
    enabled: page === 'models',
    refetchInterval: 60_000,
  });
  const [pick, setPick] = useState<{ slot: Slot; engine: EngineId } | null>(null);
  const [pushNote, setPushNote] = useState('');
  const save = async (patch: Partial<Settings>) => {
    await api.saveSettings(patch);
    await qc.invalidateQueries({ queryKey: ['me'] });
  };
  const st = me.data?.settings;
  const look = themeStyle();
  const [mode, setMode] = useState<ThemeMode>(themeMode());
  const label = (e: EngineId, id: string) =>
    models.data?.[e]?.find((m) => m.id === id)?.label ?? id;
  const back = () => (router.canGoBack() ? router.back() : router.replace('/settings'));

  const device = (
    <>
      <Section title="Look">
        <Segments
          options={[
            ['original', 'Original'],
            ['signals', 'Signals'],
          ]}
          value={look}
          onChange={(v) => setThemeStyle(v)}
        />
        <Segments
          options={[
            ['system', 'Match device'],
            ['light', 'Light'],
            ['dark', 'Dark'],
          ]}
          value={mode}
          onChange={(v) => {
            setMode(v);
            setThemeMode(v);
          }}
        />
      </Section>
      <Section title="Notifications">
        <T.Dim>Approvals, finished replies and reminders, when you're not looking at LifeOS.</T.Dim>
        <Button
          label="Turn on for this device"
          kind="plain"
          onPress={async () => setPushNote(await turnOnNotifications())}
        />
        {pushNote ? <T.Dim>{pushNote}</T.Dim> : null}
      </Section>
      {LifeosNative ? (
        <Section title="Android app">
          <AndroidSettings />
        </Section>
      ) : null}
      <Button
        label={`Sign out ${me.data?.person.name ?? ''}`}
        kind="danger"
        onPress={() => {
          saveSession({ token: null });
          router.replace('/connect');
        }}
      />
    </>
  );

  const content = !st ? (
    <T.Dim>{me.error?.message ?? 'Loading…'}</T.Dim>
  ) : page === 'device' ? (
    device
  ) : page === 'models' ? (
    <>
      <Section title="Usage left">
        <T.Dim>
          What each subscription has used, as it last reported. When one runs out, its chats carry
          on with the other.
        </T.Dim>
        {limits.data ? (
          (['claude', 'codex'] as const).map((k) => <Meter key={k} side={limits.data[k]} />)
        ) : (
          <T.Dim>{limits.error?.message ?? 'Loading…'}</T.Dim>
        )}
      </Section>
      <Section title="Auto routing">
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ flex: 1 }}>
            <T.Body style={{ color: c.ink }}>Start new chats on Auto</T.Body>
            <T.Dim style={{ fontSize: 13 }}>
              A quick judge reads the first messages and picks the model and effort for the work, on
              whichever subscription has more left; pictures and long documents go to ChatGPT. Home
              takes Sonnet or GPT 6.2 Sol. Pick a model in a chat to override it.
            </T.Dim>
          </View>
          <Switch
            value={st.auto}
            onValueChange={(v) => void save({ auto: v })}
            {...({
              trackColor: { true: c.accent, false: c.select },
              thumbColor: c.ink,
              activeThumbColor: c.ink,
            } as object)}
          />
        </View>
      </Section>
      <Section title="Default engine">
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {DEFAULTABLE.map((e) => (
            <Pressable
              key={e}
              onPress={() => save({ defaultEngine: e })}
              style={[x.pill, st.defaultEngine === e && { backgroundColor: c.select }]}
            >
              <Text style={[x.pillText, st.defaultEngine === e && { color: c.ink }]}>
                {ENGINES[e]}
              </Text>
            </Pressable>
          ))}
        </View>
      </Section>
      {SLOTS.map(([slot, title, hint]) => (
        <Section key={slot} title={title}>
          <T.Dim>{hint}</T.Dim>
          {DEFAULTABLE.map((e) => (
            <Pressable key={e} onPress={() => setPick({ slot, engine: e })} style={s.row}>
              <T.Dim style={{ fontSize: 12 }}>
                {ENGINES[e]}
                {st.defaultEngine === e
                  ? ' · in use'
                  : ` · used only when the default engine is ${ENGINES[e]}`}
              </T.Dim>
              <T.Body style={{ color: st.defaultEngine === e ? c.ink : c.ink3 }}>
                {label(e, st[slot][e])}
              </T.Body>
            </Pressable>
          ))}
        </Section>
      ))}
      <Section title="Compact long chats">
        <T.Dim>
          When a chat fills this much of what the model can hold, its earlier messages become a
          summary so it can keep going. The transcript and page stay as they are. You can also
          compact any chat from its menu.
        </T.Dim>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {COMPACT_AT.map(([v, name]) => (
            <Pressable
              key={v}
              onPress={() => save({ compactAt: v })}
              style={[x.pill, st.compactAt === v && { backgroundColor: c.select }]}
            >
              <Text style={[x.pillText, st.compactAt === v && { color: c.ink }]}>{name}</Text>
            </Pressable>
          ))}
        </View>
      </Section>
      <Section title="Reading aloud">
        <T.Dim>
          The voice for the speaker on replies, pages and notes. It runs on your Mac, so nothing is
          sent anywhere. Tap one to hear it.
        </T.Dim>
        <Segments
          options={VOICES}
          value={st.voice}
          onChange={(voice) => {
            read({ ...sample(voice), voice });
            void save({ voice });
          }}
        />
      </Section>
    </>
  ) : page === 'briefing' ? (
    <BriefingSettings briefing={st.briefing} />
  ) : page === 'apps' ? (
    <AppsSettings />
  ) : page === 'browsers' ? (
    <BrowserSettings browsers={st.browsers} save={save} />
  ) : page === 'secrets' ? (
    <SecretsSettings />
  ) : page === 'notebooks' ? (
    <>
      <Section title="Notebooks">
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ flex: 1 }}>
            <T.Body style={{ color: c.ink }}>File what chats missed</T.Body>
            <T.Dim style={{ fontSize: 13 }}>
              A few minutes after a chat goes quiet, a small model reads the new turns and adds
              anything worth keeping to your notebooks. The chat says what it filed.
            </T.Dim>
          </View>
          <Switch
            value={st.backstop}
            onValueChange={(v) => void save({ backstop: v })}
            {...({
              trackColor: { true: c.accent, false: c.select },
              thumbColor: c.ink,
              activeThumbColor: c.ink,
            } as object)}
          />
        </View>
      </Section>
      <Section title="Block library">
        <BlocksSettings admin={!!me.data?.person.admin} />
      </Section>
    </>
  ) : page === 'people' && me.data ? (
    <>
      <Section title="Your devices">
        <PeopleSettings admin={me.data.person.admin} meId={me.data.person.id} show="me" />
      </Section>
      {me.data.person.admin ? (
        <Section title="People">
          <PeopleSettings admin meId={me.data.person.id} show="others" />
        </Section>
      ) : null}
    </>
  ) : page === 'android' ? (
    <AndroidSettings />
  ) : (
    <T.Dim>No such settings page.</T.Dim>
  );

  return (
    <Screen bar={<TopBar title={pageTitle(page ?? '')} onBack={back} />}>
      {content}
      <Modal
        visible={!!pick}
        transparent
        animationType="slide"
        onRequestClose={() => setPick(null)}
      >
        <Pressable style={{ flex: 1, backgroundColor: '#0008' }} onPress={() => setPick(null)} />
        <View style={x.sheet}>
          <ScrollView contentContainerStyle={{ padding: 20 }}>
            {pick && st
              ? (models.data?.[pick.engine] ?? []).map((m) => {
                  const on = st[pick.slot][pick.engine] === m.id;
                  return (
                    <Pressable
                      key={m.id}
                      style={x.option}
                      onPress={async () => {
                        const slot = pick.slot;
                        setPick(null);
                        await save({ [slot]: { ...st[slot], [pick.engine]: m.id } });
                      }}
                    >
                      <Text style={[x.optionText, on && { color: c.accent }]}>{m.label}</Text>
                      {on ? <Ionicons name="checkmark" size={18} color={c.accent} /> : null}
                    </Pressable>
                  );
                })
              : null}
          </ScrollView>
        </View>
      </Modal>
    </Screen>
  );
}

const x = StyleSheet.create({
  pill: { paddingVertical: 8, paddingHorizontal: 14, borderRadius: 999, backgroundColor: c.tint },
  pillText: { fontFamily: f.medium, fontSize: 14, color: c.ink3 },
  sheet: {
    maxHeight: '70%',
    backgroundColor: c.surface,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
  },
  option: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
  },
  optionText: { fontFamily: f.body, fontSize: 16, color: c.ink },
});
