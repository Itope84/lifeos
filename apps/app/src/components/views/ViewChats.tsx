import { Ionicons } from '@expo/vector-icons';
import type { ViewThread } from '@lifeos/shared';
import { useQuery } from '@tanstack/react-query';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { api } from '@/lib/api';
import { ago } from '@/lib/format';
import { useLive } from '@/lib/live';
import { goPanel, usePanel, viewChats } from '@/lib/panel';
import { c, f } from '@/lib/theme';
import { Composer } from '../Composer';
import { T } from '../ui';

/** A view's chats and their notebook: write to start another chat, or pick one up. */
export function ViewChats({ id, onClose }: { id: string; onClose: () => void }) {
  const version = useLive((s) => s.viewsVersion + s.listVersion + s.notebooksVersion);
  const screen = usePanel((s) => s.screen);
  const q = useQuery({
    queryKey: ['view-chats', id, version],
    queryFn: () => api.viewChats(id),
    placeholderData: (old) => old,
  });
  const open = async (chatId: string) => {
    // It's opened whatever the view answers: what's on the screen is only a help.
    await api.openViewChat(id, { chat: chatId, screen: (await screen?.()) ?? '' }).catch(() => {});
    if (usePanel.getState().chat === viewChats(id)) goPanel(chatId);
  };
  const { chats = [], main, note } = q.data ?? {};
  return (
    <View style={{ flex: 1, backgroundColor: c.side }}>
      <View style={st.head}>
        <Text style={st.title}>Chats</Text>
        <Pressable role="button" aria-label="Close" onPress={onClose} hitSlop={8}>
          <Ionicons name="close" size={22} color={c.ink3} />
        </Pressable>
      </View>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 12 }}>
        {note ? (
          <Pressable
            role="button"
            onPress={() => goPanel(`note:${note.id}`)}
            style={({ pressed }) => [st.row, pressed && { backgroundColor: c.tint }]}
          >
            <Ionicons name="book-outline" size={18} color={c.ink3} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={st.name}>Notebook</Text>
              <T.Dim numberOfLines={1}>
                {!note.updatedAt
                  ? 'Nothing in it yet'
                  : note.notes
                    ? `${note.title} · ${note.notes} note${note.notes === 1 ? '' : 's'}`
                    : note.title}
              </T.Dim>
            </View>
            {note.updatedAt ? <T.Dim>{ago(note.updatedAt)}</T.Dim> : null}
          </Pressable>
        ) : null}
        {q.error && !q.data ? (
          <T.Dim style={{ padding: 22, color: c.red }}>{q.error.message}</T.Dim>
        ) : q.data && !chats.length ? (
          <T.Body style={{ padding: 22, color: c.ink3 }}>
            Ask about this view or what’s in it. Each chat stands alone, so start another for
            another subject.
          </T.Body>
        ) : null}
        {chats.map((t) => (
          <Row key={t.id} chat={t} onPress={() => void open(t.id)} />
        ))}
        {main ? (
          <View style={{ paddingTop: chats.length ? 14 : 0 }}>
            <Row
              chat={{ ...main, title: 'Changes to this view' }}
              icon="color-wand-outline"
              onPress={() => void open(main.id)}
            />
          </View>
        ) : null}
      </ScrollView>
      <View style={{ padding: 16, paddingTop: 6 }}>
        <Composer
          placeholder="Start a chat"
          draft={`view-chats:${id}`}
          onSend={async (text, files) => {
            const r = await api.openViewChat(id, {
              text,
              files,
              screen: (await screen?.()) ?? '',
            });
            if (r.chatId) goPanel(r.chatId);
          }}
        />
      </View>
    </View>
  );
}

function Row({
  chat,
  icon,
  onPress,
}: {
  chat: ViewThread;
  icon?: keyof typeof Ionicons.glyphMap;
  onPress: () => void;
}) {
  const busy = useLive((s) => s.busy[chat.id]) ?? chat.busy;
  return (
    <Pressable
      role="button"
      onPress={onPress}
      style={({ pressed }) => [st.row, pressed && { backgroundColor: c.tint }]}
    >
      {icon ? <Ionicons name={icon} size={18} color={c.ink3} /> : null}
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={st.name} numberOfLines={1}>
          {chat.title}
        </Text>
        {busy || chat.last ? (
          <T.Dim numberOfLines={1}>{busy ? 'Working…' : chat.last}</T.Dim>
        ) : null}
      </View>
      {busy ? (
        <ActivityIndicator size="small" color={c.ink4} />
      ) : (
        <T.Dim>{ago(chat.updatedAt)}</T.Dim>
      )}
    </Pressable>
  );
}

const st = StyleSheet.create({
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 22,
    height: 58,
    borderBottomWidth: 1,
    borderBottomColor: c.rule,
  },
  title: { fontFamily: f.ui, fontSize: 17, fontWeight: '500', color: c.ink },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 60,
    paddingHorizontal: 22,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: c.rule,
  },
  name: { fontFamily: f.ui, fontSize: 16, fontWeight: '500', color: c.ink },
});
