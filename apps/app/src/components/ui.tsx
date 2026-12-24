import { Ionicons } from '@expo/vector-icons';
import type { ReactNode } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  type TextProps,
  View,
  type ViewStyle,
} from 'react-native';
import { inApp } from '@/lib/session';
import { c, f, shape } from '@/lib/theme';

/** The middle column: a top bar, then the page, scrolling, at a readable width. */
export function Screen({
  children,
  bar,
  scroll = true,
}: {
  children: ReactNode;
  bar?: ReactNode;
  scroll?: boolean;
}) {
  return (
    <View style={{ flex: 1, backgroundColor: c.canvas }}>
      {bar}
      {scroll ? (
        <ScrollView
          contentContainerStyle={s.page}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {children}
        </ScrollView>
      ) : (
        children
      )}
    </View>
  );
}

/** "Home  Thursday 3 December … Full briefing". */
export function TopBar({
  title,
  sub,
  right,
  onBack,
}: {
  title: string;
  sub?: string | undefined;
  right?: ReactNode;
  onBack?: () => void;
}) {
  // In a native app's web view the app draws the title bar; only the page's own actions stay.
  if (inApp)
    return right ? <View style={[s.bar, { justifyContent: 'flex-end' }]}>{right}</View> : null;
  return (
    <View style={s.bar}>
      {onBack ? (
        <Pressable
          onPress={onBack}
          hitSlop={10}
          style={{ marginLeft: -6 }}
          accessibilityRole="button"
          accessibilityLabel="Back"
        >
          <Ionicons name="chevron-back" size={22} color={c.ink2} />
        </Pressable>
      ) : null}
      <Text style={s.barTitle} numberOfLines={1}>
        {title}
      </Text>
      {sub ? (
        <Text style={s.barSub} numberOfLines={1}>
          {sub}
        </Text>
      ) : null}
      <View style={{ flex: 1 }} />
      {right}
    </View>
  );
}

export function BarLink({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} hitSlop={8}>
      {({ pressed }) => <Text style={[s.barLink, pressed && { color: c.ink }]}>{label}</Text>}
    </Pressable>
  );
}

export const T = {
  Title: (p: TextProps) => <Text {...p} style={[s.title, p.style]} />,
  Head: (p: TextProps) => <Text {...p} style={[s.head, p.style]} />,
  Body: (p: TextProps) => <Text {...p} style={[s.body, p.style]} />,
  Dim: (p: TextProps) => <Text {...p} style={[s.dim, p.style]} />,
  Label: (p: TextProps) => <Text {...p} style={[s.label, p.style]} />,
};

/** "WAITING ON YOU (1)". */
export function Section({
  title,
  count,
  children,
  right,
}: {
  title: string;
  count?: number;
  children: ReactNode;
  right?: ReactNode;
}) {
  return (
    <View style={{ gap: 14 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Text style={s.section}>{title}</Text>
        {count ? (
          <View style={s.count}>
            <Text style={s.countText}>{count}</Text>
          </View>
        ) : null}
        <View style={{ flex: 1 }} />
        {right}
      </View>
      {children}
    </View>
  );
}

/** A card. "hot" is the one thing that matters most (tinted, with the style's shadow); "mute" steps back. */
export function Card({
  children,
  hot,
  mute,
  onPress,
  style,
}: {
  children: ReactNode;
  hot?: boolean;
  mute?: boolean;
  onPress?: () => void;
  style?: ViewStyle;
}) {
  const look: ViewStyle[] = [s.card, hot ? s.cardHot : {}, mute ? s.cardMute : {}, style ?? {}];
  if (!onPress) return <View style={look}>{children}</View>;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [...look, pressed && { opacity: 0.85 }]}>
      {children}
    </Pressable>
  );
}

/** Pill buttons: primary (accent), soft (accent outline), plain (words only). */
export function Button({
  label,
  onPress,
  kind = 'primary',
  icon,
  disabled,
  small,
}: {
  label: string;
  onPress: () => void;
  kind?: 'primary' | 'soft' | 'outline' | 'plain' | 'danger';
  icon?: keyof typeof Ionicons.glyphMap;
  disabled?: boolean;
  small?: boolean;
}) {
  const color =
    kind === 'primary'
      ? c.onAccent
      : kind === 'soft'
        ? c.accent
        : kind === 'danger'
          ? c.red
          : kind === 'plain'
            ? c.ink3
            : c.ink;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        s.button,
        small && { paddingVertical: 7, paddingHorizontal: 14 },
        kind === 'primary' && { backgroundColor: c.accent, borderColor: c.accent },
        kind === 'soft' && { borderColor: c.accent },
        kind === 'outline' && { borderColor: c.ruleStrong },
        kind === 'plain' && { paddingHorizontal: 8 },
        pressed && { opacity: 0.8 },
        disabled && { opacity: 0.5 },
      ]}
    >
      {icon ? <Ionicons name={icon} size={16} color={color} /> : null}
      <Text style={[s.buttonText, { color }, small && { fontSize: 14 }]}>{label}</Text>
    </Pressable>
  );
}

/** A square tick box. */
export function Check({ on, onPress }: { on: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} hitSlop={10} style={[s.check, on && s.checkOn]}>
      {on ? <Ionicons name="checkmark" size={14} color={c.onAccent} /> : null}
    </Pressable>
  );
}

/** Choices in a row (filters, Page | Chat). */
export function Segments<K extends string>({
  options,
  value,
  onChange,
}: {
  options: readonly (readonly [K, string])[];
  value: K;
  onChange: (k: K) => void;
}) {
  return (
    <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
      {options.map(([k, label]) => (
        <Pressable
          key={k}
          onPress={() => onChange(k)}
          style={[s.seg, value === k && { backgroundColor: c.select }]}
        >
          <Text style={[s.segText, value === k && { color: c.ink }]}>{label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export const s = StyleSheet.create({
  page: {
    paddingHorizontal: 22,
    paddingTop: 20,
    paddingBottom: 120,
    gap: 28,
    width: '100%',
    maxWidth: 980,
    alignSelf: 'center',
  },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 22,
    height: 52,
    borderBottomWidth: 1,
    borderBottomColor: c.rule,
    backgroundColor: c.canvas,
  },
  barTitle: {
    fontFamily: f.ui,
    fontSize: 17,
    fontWeight: '500',
    color: c.ink,
    flexShrink: 0,
    maxWidth: '70%',
  },
  barSub: { fontFamily: f.ui, fontSize: 16, color: c.ink3, flexShrink: 1 },
  barLink: { fontFamily: f.ui, fontSize: 16, fontWeight: '600', color: c.ink3 },
  title: {
    fontFamily: f.head,
    fontSize: 30,
    fontWeight: '700',
    color: c.ink,
    letterSpacing: -0.8,
  },
  head: { fontFamily: f.ui, fontSize: 18, fontWeight: '600', color: c.ink },
  body: { fontFamily: f.body, fontSize: 16, lineHeight: 25, color: c.ink2 },
  dim: { fontFamily: f.body, fontSize: 14, lineHeight: 21, color: c.ink4 },
  label: {
    fontFamily: f.ui,
    fontSize: 12,
    fontWeight: '600',
    color: c.ink4,
    textTransform: 'uppercase',
    letterSpacing: 1.2,
  },
  section: {
    fontFamily: f.ui,
    fontSize: 12,
    fontWeight: '700',
    color: c.ink,
    textTransform: 'uppercase',
    letterSpacing: 2.2,
  },
  count: {
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: c.ink3,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  countText: { fontFamily: f.ui, fontSize: 12, fontWeight: '700', color: c.ink },
  card: {
    backgroundColor: c.card,
    borderWidth: shape.bw,
    borderColor: c.border,
    borderRadius: shape.cardRadius,
    paddingVertical: 14,
    paddingHorizontal: 16,
    gap: 6,
  },
  cardHot: { backgroundColor: c.hot, borderColor: c.hotBorder, boxShadow: c.shadow },
  cardMute: { backgroundColor: 'transparent', boxShadow: c.shadowMute },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    paddingHorizontal: 18,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  buttonText: { fontFamily: f.ui, fontSize: 15, fontWeight: '600', color: c.ink },
  check: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: c.ink3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkOn: { backgroundColor: c.accent, borderColor: c.accent },
  seg: { paddingVertical: 6, paddingHorizontal: 14, borderRadius: 999 },
  segText: { fontFamily: f.ui, fontSize: 14, fontWeight: '500', color: c.ink4 },
  row: {
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: c.rule,
    gap: 3,
  },
});
