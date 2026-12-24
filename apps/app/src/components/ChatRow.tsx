import type { ChatSummary } from '@lifeos/shared';
import { router } from 'expo-router';
import { Pressable, View } from 'react-native';
import { ago } from '@/lib/format';
import { c } from '@/lib/theme';
import { s, T } from './ui';

export function ChatRow({ chat }: { chat: ChatSummary }) {
  const dot = chat.waiting ? c.amber : chat.busy ? c.accent : null;
  return (
    <Pressable
      onPress={() => router.push(`/chat/${chat.id}`)}
      style={({ pressed }) => [s.row, pressed && { opacity: 0.7 }]}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        {dot ? (
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: dot }} />
        ) : null}
        <T.Body numberOfLines={1} style={{ color: c.ink, flex: 1 }}>
          {chat.title}
        </T.Body>
        <T.Dim>{ago(chat.updatedAt)}</T.Dim>
      </View>
      <T.Dim numberOfLines={1}>
        {chat.waiting
          ? `Needs you: ${chat.waiting} to approve`
          : chat.busy
            ? 'Working…'
            : (chat.lastReply ?? '')}
      </T.Dim>
    </Pressable>
  );
}
