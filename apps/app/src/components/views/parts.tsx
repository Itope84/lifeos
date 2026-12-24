import { useFonts } from 'expo-font';
import { type ReactNode, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { c, f, scheme } from '@/lib/theme';

/** From this width a view sits in a phone-sized frame with what's about it beside it, not over it. */
export const ROOMY = 900;
export const useRoomy = () => useWindowDimensions().width >= ROOMY;

/** Light or dark as the app is now: a view's page is made for one of them. */
export function useScheme() {
  const [now, set] = useState(scheme());
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const seen = new MutationObserver(() => set(scheme()));
    seen.observe(document.documentElement, { attributeFilter: ['data-theme'] });
    return () => seen.disconnect();
  }, []);
  return now;
}

/** `share` of a colour over another. In a var() because React Native Web drops colours it can't read, var() aside. */
export const mix = (color: string, share: number, over: string) =>
  `var(--unset, color-mix(in oklab, ${color} ${share}%, ${over}))`;

/** The view's own ground, worked out as its page does (kit.css), for what shows around the page. */
export const groundOf = (tint: string, dark: boolean) =>
  dark ? mix(mix(tint, 72, 'white'), 5, c.canvas) : mix(tint, 6, c.canvas);

/** An icon by its character in the Phosphor font, the set views draw from. */
export function Glyph({ of, size, color }: { of: number; size: number; color: string }) {
  const [ready] = useFonts({ PhosphorFill: require('../../../assets/Phosphor-Fill.ttf') });
  return (
    <Text
      aria-hidden
      style={{
        fontFamily: 'PhosphorFill',
        fontSize: size,
        lineHeight: size,
        width: size,
        height: size,
        color,
        opacity: ready ? 1 : 0,
      }}
    >
      {String.fromCodePoint(of)}
    </Text>
  );
}

/** The one thing to press on a sheet. */
export function WideButton({
  label,
  quiet,
  busy,
  onPress,
}: {
  label: string;
  quiet?: boolean;
  busy?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      role="button"
      aria-label={label}
      disabled={busy}
      onPress={onPress}
      style={({ pressed }) => [st.wide, quiet && st.quiet, pressed && { opacity: 0.8 }]}
    >
      {busy ? (
        <ActivityIndicator color={quiet ? c.ink : c.onAccent} />
      ) : (
        <Text style={[st.wideText, quiet && { color: c.ink }]}>{label}</Text>
      )}
    </Pressable>
  );
}

/** Something over the page: from the bottom on a phone, in the middle on a wide screen. */
export function Over({
  open,
  onClose,
  label,
  flush,
  children,
}: {
  open: boolean;
  onClose: () => void;
  label: string;
  /** The content brings its own margins. */
  flush?: boolean;
  children: ReactNode;
}) {
  const { height } = useWindowDimensions();
  const roomy = useRoomy();
  const foot = useSafeAreaInsets().bottom;
  return (
    <Modal
      visible={open}
      transparent
      animationType={roomy ? 'fade' : 'slide'}
      onRequestClose={onClose}
    >
      <View style={[st.over, roomy && st.middle]}>
        <Pressable
          aria-label="Close"
          onPress={onClose}
          style={[StyleSheet.absoluteFill, st.scrim]}
        />
        <View
          role="dialog"
          aria-label={label}
          style={[
            st.sheet,
            roomy && st.box,
            { maxHeight: height * (roomy ? 0.86 : 0.9), paddingBottom: roomy ? 0 : foot },
          ]}
        >
          {roomy ? null : <View style={st.grip} />}
          <ScrollView contentContainerStyle={flush ? undefined : st.inside}>{children}</ScrollView>
        </View>
      </View>
    </Modal>
  );
}

/** Yes or no to something that can't be taken back. */
export function Sure({
  open,
  title,
  about,
  yes,
  onYes,
  onClose,
}: {
  open: boolean;
  title: string;
  about?: string;
  yes: string;
  onYes: () => void;
  onClose: () => void;
}) {
  return (
    <Over open={open} onClose={onClose} label={title}>
      <Text style={st.title}>{title}</Text>
      {about ? <Text style={st.about}>{about}</Text> : null}
      <View style={{ flexDirection: 'row', gap: 10, marginTop: 6 }}>
        <WideButton label="Cancel" quiet onPress={onClose} />
        <WideButton
          label={yes}
          onPress={() => {
            onClose();
            onYes();
          }}
        />
      </View>
    </Over>
  );
}

/** Frosted, over whatever the page shows. */
export const glass = {
  backgroundColor: mix(c.card, 74, 'transparent'),
  backdropFilter: 'blur(18px) saturate(1.5)',
  borderWidth: 1,
  borderColor: mix(c.border, 60, 'transparent'),
  boxShadow: '0px 4px 18px rgba(0,0,0,0.08)',
} as never;

const st = StyleSheet.create({
  wide: {
    flex: 1,
    minHeight: 52,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.accent,
  },
  quiet: { backgroundColor: c.select },
  wideText: { fontFamily: f.ui, fontSize: 17, fontWeight: '600', color: c.onAccent },
  scrim: { backgroundColor: c.scrim, outlineStyle: 'none' } as never,
  over: { flex: 1, justifyContent: 'flex-end' },
  middle: { justifyContent: 'center', alignItems: 'center' },
  sheet: {
    width: '100%',
    backgroundColor: c.surface,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    overflow: 'hidden',
  },
  box: { maxWidth: 440, borderRadius: 28 },
  grip: {
    position: 'absolute',
    zIndex: 2,
    top: 8,
    alignSelf: 'center',
    width: 38,
    height: 5,
    borderRadius: 9,
    backgroundColor: c.ruleStrong,
  },
  inside: { paddingHorizontal: 22, paddingTop: 30, paddingBottom: 26, gap: 14 },
  title: { fontFamily: f.head, fontSize: 24, letterSpacing: -0.4, color: c.ink },
  about: { fontFamily: f.body, fontSize: 16, lineHeight: 23, color: c.ink2 },
});
