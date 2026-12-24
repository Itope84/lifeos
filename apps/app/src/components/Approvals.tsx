import type { Approval, Decision } from '@lifeos/shared';
import { router, usePathname } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { api } from '@/lib/api';
import { useLive } from '@/lib/live';
import { c, f, shape } from '@/lib/theme';
import { SecretForm } from './SecretForm';
import { Button, T } from './ui';

/** One ask from an agent: what it wants to do, and Allow / Always in this chat / No (and Open, from elsewhere). */
export function ApprovalCard({ a, open }: { a: Approval; open?: boolean }) {
  const [sent, setSent] = useState(false);
  const decide = (d: Decision) => {
    setSent(true);
    api.decide(a.id, d).catch(() => setSent(false));
  };
  if (a.secret)
    return (
      <View style={st.card}>
        <SecretForm a={{ ...a, secret: a.secret }} />
        {open ? (
          <Button
            label="Open chat"
            kind="plain"
            onPress={() => router.push(`/chat/${a.chatId}`)}
            small
          />
        ) : null}
      </View>
    );
  return (
    <View style={st.card}>
      <Text style={st.what}>
        <Text style={{ fontWeight: '600', color: c.ink }}>{a.chatTitle}</Text> wants to use{' '}
        <Text style={{ fontWeight: '600', color: c.ink }}>{a.action.toLowerCase()}</Text>
      </Text>
      <Text style={st.input} numberOfLines={10} selectable>
        {a.input}
      </Text>
      {a.reason ? <T.Dim>{a.reason}</T.Dim> : null}
      <View style={st.buttons}>
        <Button label="Allow" onPress={() => decide('once')} disabled={sent} small />
        {a.write ? null : (
          <Button
            label="Always in this chat"
            kind="soft"
            onPress={() => decide('chat')}
            disabled={sent}
            small
          />
        )}
        <Button label="No" kind="plain" onPress={() => decide('no')} disabled={sent} small />
        <View style={{ flex: 1 }} />
        {open ? (
          <Button
            label="Open"
            kind="plain"
            onPress={() => router.push(`/chat/${a.chatId}`)}
            small
          />
        ) : null}
      </View>
    </View>
  );
}

/** Anywhere but the asking chat: a bar that says something needs you and takes you there. */
export function ApprovalTray() {
  const approvals = useLive((s) => s.approvals);
  const path = usePathname();
  const away = approvals.filter((a) => path !== `/chat/${a.chatId}`);
  const first = away[0];
  if (!first) return null;
  return (
    <Pressable onPress={() => router.push(`/chat/${first.chatId}`)} style={st.tray}>
      <View style={st.dot} />
      <Text style={st.trayText} numberOfLines={1}>
        {away.length === 1
          ? `${first.chatTitle} needs you`
          : `${away.length} things need you · ${first.chatTitle}`}
      </Text>
    </Pressable>
  );
}

const st = StyleSheet.create({
  card: {
    backgroundColor: c.hot,
    borderRadius: 18,
    borderWidth: shape.bw,
    borderColor: c.hotBorder,
    paddingVertical: 18,
    paddingHorizontal: 20,
    gap: 10,
  },
  what: { fontFamily: f.ui, fontSize: 16, lineHeight: 23, color: c.ink2 },
  input: { fontFamily: f.mono, fontSize: 13, lineHeight: 20, color: c.ink2 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 4 },
  tray: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 92,
    backgroundColor: c.hot,
    borderColor: c.hotBorder,
    borderWidth: shape.bw,
    borderRadius: 999,
    paddingVertical: 12,
    paddingHorizontal: 18,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    boxShadow: c.shadow,
  },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: c.accent },
  trayText: { fontFamily: f.ui, fontSize: 15, fontWeight: '500', color: c.ink, flex: 1 },
});
