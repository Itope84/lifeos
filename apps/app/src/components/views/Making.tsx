import { Ionicons } from '@expo/vector-icons';
import type { ViewDetail } from '@lifeos/shared';
import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { api } from '@/lib/api';
import { c, f } from '@/lib/theme';
import { Composer } from '../Composer';
import { T } from '../ui';
import { Glyph } from './parts';

const breath = {
  animationKeyframes: { '0%': { opacity: 1 }, '100%': { opacity: 0.4 } },
  animationDuration: '1.3s',
  animationIterationCount: 'infinite',
  animationDirection: 'alternate',
  animationTimingFunction: 'ease-in-out',
} as never;

/** While the first version is being made, or when it stopped without one. */
export function Making({
  detail,
  steps,
  reload,
}: {
  detail: ViewDetail;
  steps: string[];
  reload: () => Promise<unknown>;
}) {
  const [error, setError] = useState('');
  const v = detail.view;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const alive = v.building && !still ? breath : undefined;
  const shown = steps.slice(-5);
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={st.page}>
      <View style={alive}>
        <Glyph of={v.glyph} size={60} color={c.accent} />
      </View>
      <Text style={st.title}>{v.building ? 'Making your view' : 'It needs a word from you'}</Text>
      <Text style={st.ask}>{`“${v.name}${v.name.length >= 60 ? '…' : ''}”`}</Text>
      {v.building ? (
        <>
          <View style={{ gap: 12, marginTop: 18 }} aria-live="polite">
            {shown.map((s, i) => {
              const last = i === shown.length - 1;
              return (
                <View key={s} style={st.step}>
                  <View style={st.mark}>
                    {last ? (
                      <View style={[st.dot, alive]} />
                    ) : (
                      <Ionicons name="checkmark" size={14} color={c.ink4} />
                    )}
                  </View>
                  <Text style={[st.stepText, { color: last ? c.ink2 : c.ink4 }]}>{s}</Text>
                </View>
              );
            })}
            {shown.length ? null : (
              <Text style={st.stepText}>Looking at what your apps can do</Text>
            )}
          </View>
          <Text style={st.wait}>
            This takes a few minutes. You can leave: you’ll get a notification when it’s ready to
            try.
          </Text>
        </>
      ) : (
        <>
          <Text style={[st.stepText, { marginTop: 12, marginBottom: 22, color: c.ink2 }]}>
            {detail.said ?? v.stopped ?? 'It stopped before the view was ready.'}
          </Text>
          <Composer
            placeholder="Answer, or say it another way"
            draft={`view-${v.id}`}
            onSend={async (text, files) => {
              setError('');
              try {
                await api.changeView(v.id, { text, files });
              } catch (e) {
                setError((e as Error).message);
                throw e; // The box keeps what was typed.
              }
              await reload();
            }}
          />
          {error ? <T.Dim style={{ color: c.red, marginTop: 8 }}>{error}</T.Dim> : null}
        </>
      )}
    </ScrollView>
  );
}

const st = StyleSheet.create({
  page: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: 28,
    paddingVertical: 32,
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
  },
  title: { fontFamily: f.head, fontSize: 28, letterSpacing: -0.6, color: c.ink, marginTop: 18 },
  ask: { fontFamily: f.body, fontSize: 17, lineHeight: 25, color: c.ink3, marginTop: 8 },
  step: { flexDirection: 'row', gap: 10 },
  mark: { width: 16, height: 23, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: c.accent },
  stepText: { fontFamily: f.body, fontSize: 16, lineHeight: 23, color: c.ink3, flexShrink: 1 },
  wait: { fontFamily: f.body, fontSize: 15, lineHeight: 22, color: c.ink4, marginTop: 26 },
});
