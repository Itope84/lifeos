import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { close, nextSpeed, press, type Source, skip, toggle, useReading } from '@/lib/reading';
import { c, f } from '@/lib/theme';

/** The speaker beside a reply, or in a page's or note's bar. While its words are being read it pauses and carries on. */
export function ReadButton({
  source,
  size = 18,
  label: words,
}: {
  source: Source;
  size?: number;
  /** Words beside it, where the speaker alone wouldn't say what it reads. */
  label?: string;
}) {
  const mine = useReading((s) => s.source?.key === source.key);
  const state = useReading((s) => s.state);
  if (typeof Audio === 'undefined') return null;
  const label = !mine ? 'Read aloud' : state === 'playing' ? 'Pause reading' : 'Carry on reading';
  return (
    <Pressable
      role="button"
      accessibilityLabel={label}
      onPress={() => press(source)}
      hitSlop={12}
      style={({ pressed }) => [
        {
          minWidth: size + 4,
          height: size + 4,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 7,
        },
        words ? { alignSelf: 'flex-start' } : null,
        pressed && { opacity: 0.6 },
      ]}
    >
      {mine && state === 'loading' ? (
        <ActivityIndicator size="small" color={c.accent} />
      ) : (
        <Ionicons
          name={
            !mine ? 'volume-medium-outline' : state === 'playing' ? 'pause-circle' : 'play-circle'
          }
          size={mine ? size + 2 : size}
          color={mine ? c.accent : c.ink3}
        />
      )}
      {words ? <Text style={[st.words, mine && { color: c.accent }]}>{words}</Text> : null}
    </Pressable>
  );
}

/** What's being read, over the tabs on every page until it ends or is closed. */
export function ReadingBar() {
  const { source, state, parts, part, at, speed, error } = useReading();
  if (!source) return null;
  const sub =
    state === 'failed'
      ? error
      : state === 'loading'
        ? 'Getting ready…'
        : parts.length > 1
          ? `Paragraph ${part + 1} of ${parts.length}`
          : 'Reading aloud';
  const icon = (
    name: keyof typeof Ionicons.glyphMap,
    label: string,
    go: () => void,
    off = false,
  ) => (
    <Pressable
      role="button"
      accessibilityLabel={label}
      onPress={go}
      disabled={off}
      style={({ pressed }) => [st.icon, (pressed || off) && { opacity: 0.4 }]}
    >
      <Ionicons name={name} size={20} color={c.ink2} />
    </Pressable>
  );
  return (
    <View style={st.bar} role="region" aria-label="Reading aloud">
      <View style={[st.done, { width: `${Math.round(at * 1000) / 10}%` }]} />
      <Pressable
        role="button"
        accessibilityLabel={
          state === 'playing' ? 'Pause' : state === 'failed' ? 'Try again' : 'Play'
        }
        disabled={state === 'loading'}
        onPress={toggle}
        style={({ pressed }) => [st.play, pressed && { opacity: 0.7 }]}
      >
        {state === 'loading' ? (
          <ActivityIndicator size="small" color={c.onAccent} />
        ) : (
          <Ionicons
            name={state === 'playing' ? 'pause' : state === 'failed' ? 'refresh' : 'play'}
            size={19}
            color={c.onAccent}
          />
        )}
      </Pressable>
      <Pressable
        style={{ flex: 1, minWidth: 0 }}
        disabled={!source.path}
        onPress={() => source.path && router.navigate(source.path as never)}
      >
        <Text style={st.title} numberOfLines={1}>
          {source.title}
        </Text>
        <Text
          style={[st.sub, state === 'failed' && { color: c.red }]}
          numberOfLines={state === 'failed' ? 2 : 1}
          role="status"
        >
          {sub}
        </Text>
      </Pressable>
      {parts.length > 1 ? (
        <>
          {icon('play-skip-back', 'Back a paragraph', () => skip(-1))}
          {icon('play-skip-forward', 'Next paragraph', () => skip(1), part + 1 >= parts.length)}
        </>
      ) : null}
      <Pressable
        role="button"
        accessibilityLabel={`Speed ${speed} times. Change`}
        onPress={nextSpeed}
        style={({ pressed }) => [st.speed, pressed && { opacity: 0.6 }]}
      >
        <Text style={st.speedText}>{speed}×</Text>
      </Pressable>
      {icon('close', 'Stop reading', close)}
    </View>
  );
}

const st = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 58,
    paddingLeft: 14,
    paddingRight: 6,
    backgroundColor: c.surface,
    borderTopWidth: 1,
    borderTopColor: c.rule,
  },
  done: { position: 'absolute', top: -1, left: 0, height: 2, backgroundColor: c.accent },
  play: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: c.accent,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 11,
  },
  title: { fontFamily: f.medium, fontSize: 14, color: c.ink },
  sub: { fontFamily: f.ui, fontSize: 12, color: c.ink3, marginTop: 1 },
  words: { fontFamily: f.medium, fontSize: 14, color: c.ink2 },
  icon: { width: 36, height: 44, alignItems: 'center', justifyContent: 'center' },
  speed: { minWidth: 42, height: 44, alignItems: 'center', justifyContent: 'center' },
  speedText: { fontFamily: f.medium, fontSize: 14, color: c.ink2 },
});
