import { Ionicons } from '@expo/vector-icons';
import type { ViewAbility, ViewDetail, ViewPage } from '@lifeos/shared';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { api } from '@/lib/api';
import { c, f } from '@/lib/theme';
import { forgetView } from '@/lib/viewHost';
import { Section, T } from '../ui';
import { Glyph, Over, Sure } from './parts';

export const GONE =
  'The screen and what it remembers go. Your apps and their data stay as they are.';

const HOW: Partial<Record<ViewAbility['level'], string>> = {
  instant: 'When you tap',
  confirm: 'Asks you first',
  app: 'Waits for your approval',
};

/** What this view can see and do, what it has learned, and the way back. */
export function AboutView({
  open,
  onClose,
  detail,
  page,
  reload,
  say,
  onGone,
}: {
  open: boolean;
  onClose: () => void;
  detail: ViewDetail;
  page: ViewPage | undefined;
  reload: () => Promise<unknown>;
  say: (text: string) => void;
  onGone: () => void;
}) {
  const [error, setError] = useState('');
  const [deleting, setDeleting] = useState(false);
  const v = detail.view;
  const run = (act: () => Promise<unknown>) => {
    setError('');
    act().catch((e: Error) => setError(e.message));
  };
  return (
    <>
      <Over open={open && !deleting} onClose={onClose} label={`About ${v.name}`}>
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Glyph of={v.glyph} size={24} color={v.tint} />
            <Text style={st.name}>{v.name}</Text>
          </View>
          <Text style={st.job}>{v.job}</Text>
        </View>
        {error ? <T.Dim style={{ color: c.red }}>{error}</T.Dim> : null}
        {page ? (
          <View style={{ gap: 24, marginTop: 10 }}>
            {page.can.actions.length ? (
              <Section title="It can do">
                <Abilities all={page.can.actions} />
              </Section>
            ) : null}
            {page.can.reads.length ? (
              <Section title="It can see">
                <Abilities all={page.can.reads} />
              </Section>
            ) : null}
            <T.Dim>
              Nothing else. It has no internet of its own: LifeOS fetches these for it and does what
              you tap.
            </T.Dim>
          </View>
        ) : null}
        {detail.prefs.length ? (
          <View style={{ marginTop: 10 }}>
            <Section title="It has learned">
              <View>
                {detail.prefs.map((p) => (
                  <View key={p.key} style={[st.line, st.learned]}>
                    <Text style={[st.label, { flex: 1 }]}>{p.text}</Text>
                    <Pressable
                      role="button"
                      aria-label={`Forget: ${p.text}`}
                      hitSlop={8}
                      onPress={() => run(() => api.dropViewPref(v.id, p.key).then(reload))}
                    >
                      <Text style={st.forget}>Forget</Text>
                    </Pressable>
                  </View>
                ))}
              </View>
            </Section>
          </View>
        ) : null}
        <View style={{ marginTop: 6 }}>
          {detail.canUndo && !detail.draft ? (
            <Row
              icon="arrow-undo-outline"
              label="Go back to the version before"
              onPress={() =>
                run(async () => {
                  await api.settleView(v.id, 'undo');
                  await reload();
                  onClose();
                  say('Back a version');
                })
              }
            />
          ) : null}
          {v.chatId ? (
            <Row
              icon="chatbubble-outline"
              label="Open its chat"
              onPress={() => {
                onClose();
                router.push(`/chat/${v.chatId}`);
              }}
            />
          ) : null}
          <Row
            icon="trash-outline"
            label="Delete this view"
            color={c.red}
            onPress={() => setDeleting(true)}
          />
        </View>
      </Over>
      <Sure
        open={deleting}
        title={`Delete ${v.name}?`}
        about={GONE}
        yes="Delete"
        onClose={() => setDeleting(false)}
        onYes={() =>
          run(async () => {
            await api.dropView(v.id);
            forgetView(v.id);
            onClose();
            onGone();
          })
        }
      />
    </>
  );
}

function Abilities({ all }: { all: ViewAbility[] }) {
  return (
    <View>
      {all.map((a) => (
        <View key={a.id} style={st.line}>
          <Text style={st.label}>{a.label}</Text>
          <Text style={st.sub}>{[a.app, HOW[a.level]].filter(Boolean).join(' · ')}</Text>
        </View>
      ))}
    </View>
  );
}

function Row({
  icon,
  label,
  color = c.ink,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  color?: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      role="button"
      onPress={onPress}
      style={({ pressed }) => [st.row, pressed && { opacity: 0.6 }]}
    >
      <Ionicons name={icon} size={19} color={color} />
      <Text style={[st.label, { color }]}>{label}</Text>
    </Pressable>
  );
}

const st = StyleSheet.create({
  name: { fontFamily: f.head, fontSize: 24, letterSpacing: -0.4, color: c.ink, flexShrink: 1 },
  job: { fontFamily: f.body, fontSize: 16, lineHeight: 23, color: c.ink2 },
  line: { paddingVertical: 10, gap: 2, borderBottomWidth: 1, borderBottomColor: c.rule },
  learned: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  label: { fontFamily: f.body, fontSize: 16, lineHeight: 22, color: c.ink },
  sub: { fontFamily: f.body, fontSize: 14, color: c.ink4 },
  forget: { fontFamily: f.ui, fontSize: 14, fontWeight: '600', color: c.ink3, paddingVertical: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 50 },
});
