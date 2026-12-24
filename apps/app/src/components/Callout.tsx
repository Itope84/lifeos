import { Ionicons } from '@expo/vector-icons';
import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { c, f } from '@/lib/theme';

/**
 * ```callout kind=… title="…": a soft box tinted by its kind, with a small icon and label (the iPhone's
 * CalloutBlock in Blocks.swift draws the same). Kinds: key, tip, watch, example, definition, note.
 */
type Kind = { label: string; tone: string; icon: keyof typeof Ionicons.glyphMap };

export function calloutKind(kind: string): Kind | null {
  const k = kind.toLowerCase().replace(/[^a-z]/g, '');
  if (!k) return null;
  if (['key', 'keyidea', 'important', 'remember'].includes(k))
    return { label: 'Key idea', tone: c.accent, icon: 'key-outline' };
  if (['tip', 'hint', 'idea'].includes(k))
    return { label: 'Tip', tone: c.accent, icon: 'bulb-outline' };
  if (['watch', 'watchout', 'warning', 'warn', 'caution', 'danger', 'gotcha'].includes(k))
    return { label: 'Watch out', tone: c.amber, icon: 'warning-outline' };
  if (['example', 'eg', 'workedexample'].includes(k))
    return { label: 'Example', tone: c.green, icon: 'flask-outline' };
  if (['definition', 'define', 'term'].includes(k))
    return { label: 'Definition', tone: c.ink3, icon: 'book-outline' };
  if (['note', 'info', 'aside'].includes(k))
    return { label: 'Note', tone: c.ink3, icon: 'information-circle-outline' };
  return { label: kind.replace(/[-_]/g, ' '), tone: c.ink3, icon: 'information-circle-outline' };
}

export function Callout({
  kind,
  title,
  children,
}: {
  kind: string;
  title: string;
  children: ReactNode;
}) {
  const k = calloutKind(kind);
  const tone = k?.tone ?? c.ink3;
  const icon = k?.icon ?? 'information-circle-outline';
  return (
    <View
      style={{
        backgroundColor: c.canvas,
        borderRadius: 14,
        paddingHorizontal: 16,
        paddingTop: 14,
        paddingBottom: 15,
        gap: 5,
        overflow: 'hidden',
      }}
    >
      {/* The kind's colour laid over the page, so it works with the web's theme variables too. */}
      <View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { backgroundColor: tone, opacity: 0.09 }]}
      />
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          { borderWidth: 1, borderColor: tone, borderRadius: 14, opacity: 0.22 },
        ]}
      />
      {k || title ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Ionicons name={icon} size={15} color={tone} />
          {k ? (
            <Text
              style={{
                fontFamily: f.ui,
                fontWeight: '600',
                fontSize: 11.5,
                letterSpacing: 0.8,
                textTransform: 'uppercase',
                color: tone,
              }}
            >
              {k.label}
            </Text>
          ) : (
            <Text
              style={{ fontFamily: f.head, fontWeight: '700', fontSize: 16, color: c.ink, flex: 1 }}
            >
              {title}
            </Text>
          )}
        </View>
      ) : null}
      {k && title ? (
        <Text
          style={{
            fontFamily: f.head,
            fontWeight: '700',
            fontSize: 16,
            lineHeight: 21,
            color: c.ink,
          }}
        >
          {title}
        </Text>
      ) : null}
      {children}
    </View>
  );
}
