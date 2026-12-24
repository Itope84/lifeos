import { Ionicons } from '@expo/vector-icons';
import type { Chat, ChatItem } from '@lifeos/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { api } from '@/lib/api';
import { isNoteHome } from '@/lib/notes';
import { c, f } from '@/lib/theme';

/** A ```newchat block: "title: …", optional "on: Claude|ChatGPT", then "brief:" and the brief on the lines after. */
export function parseNewChat(source: string): { title: string; on?: string; brief: string } {
  const lines = source.split('\n');
  const at = lines.findIndex((l) => /^\s*brief:/i.test(l));
  const head = at >= 0 ? lines.slice(0, at) : lines;
  const get = (k: string) =>
    head
      .map((l) => new RegExp(`^\\s*${k}:\\s*(.+)$`, 'i').exec(l)?.[1]?.trim())
      .find(Boolean)
      ?.replace(/^["']|["']$/g, '');
  const brief =
    at >= 0
      ? [lines[at]?.replace(/^\s*brief:\s*/i, '') ?? '', ...lines.slice(at + 1)].join('\n').trim()
      : '';
  const on = get('on');
  return { title: get('title') ?? 'New chat', ...(on ? { on } : {}), brief };
}

/** The agent proposes a side chat; Start opens it with the brief as its first message. */
export function NewChatCard({
  source,
  chatId: from,
}: {
  source: string;
  chatId?: string | undefined;
}) {
  // A note has no chat to start one from.
  const chatId = isNoteHome(from) ? undefined : from;
  const p = parseNewChat(source);
  const qc = useQueryClient();
  const parent = useQuery({
    queryKey: ['chat', chatId],
    queryFn: () =>
      api.chat(chatId ?? '') as Promise<{ chat: Chat; items: ChatItem[]; busy: boolean }>,
    enabled: !!chatId,
  });
  const started = parent.data?.chat.spawned?.find((s) => s.title === p.title);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const start = async () => {
    if (started) return router.push(`/chat/${started.id}`);
    if (!chatId) return;
    setBusy(true);
    setError('');
    try {
      const chat = await api.spawn(chatId, p);
      await qc.invalidateQueries({ queryKey: ['chat', chatId] });
      router.push(`/chat/${chat.id}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={st.card} accessibilityLabel={`Proposed new chat: ${p.title}`}>
      <View style={st.top}>
        <View style={st.icon}>
          <Ionicons name="git-branch-outline" size={20} color={c.accent} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={st.kicker}>New chat{p.on ? ` · ${p.on}` : ''}</Text>
          <Text style={st.name} numberOfLines={2}>
            {p.title}
          </Text>
        </View>
      </View>
      {p.brief ? (
        <Text style={st.brief} numberOfLines={4}>
          {p.brief}
        </Text>
      ) : null}
      {error ? <Text style={st.error}>{error}</Text> : null}
      <Pressable
        onPress={() => void start()}
        disabled={busy || !chatId}
        style={[st.button, started && st.open]}
        accessibilityRole="button"
        accessibilityLabel={started ? `Open ${p.title}` : `Start ${p.title}`}
      >
        {busy ? (
          <ActivityIndicator color={c.onAccent} />
        ) : (
          <Text style={[st.buttonText, started && { color: c.accent }]}>
            {started ? 'Open chat' : 'Start'}
          </Text>
        )}
      </Pressable>
    </View>
  );
}

const st = StyleSheet.create({
  card: {
    gap: 10,
    padding: 12,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: c.rule,
    backgroundColor: c.surface,
  },
  top: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  icon: {
    width: 40,
    height: 40,
    borderRadius: 10,
    backgroundColor: c.tint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  kicker: { fontFamily: f.body, fontSize: 13, color: c.ink4 },
  name: { fontFamily: f.medium, fontSize: 16, color: c.ink },
  brief: { fontFamily: f.body, fontSize: 14, lineHeight: 20, color: c.ink3 },
  error: { fontFamily: f.body, fontSize: 13, color: c.red },
  button: {
    alignSelf: 'flex-start',
    paddingHorizontal: 18,
    paddingVertical: 9,
    borderRadius: 999,
    backgroundColor: c.accent,
  },
  open: { backgroundColor: 'transparent', borderWidth: 1, borderColor: c.accent },
  buttonText: { fontFamily: f.medium, fontSize: 15, color: c.onAccent },
});
