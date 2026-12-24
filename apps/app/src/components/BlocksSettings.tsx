import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { Pressable, Text, View } from 'react-native';
import { api } from '@/lib/api';
import { c, f } from '@/lib/theme';
import { s, T } from './ui';

/** Settings › Block library: blocks kept from chats, which any chat can place. The owner can remove one. */
export function BlocksSettings({ admin }: { admin: boolean }) {
  const q = useQuery({ queryKey: ['blocks'], queryFn: api.blocks });
  const all = q.data ?? [];
  if (!all.length)
    return (
      <T.Dim>
        None yet. When an agent builds a block for a chat, “Keep this block” under it adds it here.
      </T.Dim>
    );
  return (
    <View>
      {all.map((b) => (
        <View key={b.name} style={[s.row, { flexDirection: 'row', alignItems: 'center', gap: 10 }]}>
          <View style={{ flex: 1 }}>
            <Text style={{ fontFamily: f.mono, fontSize: 14, color: c.ink }}>{b.name}</Text>
            <T.Dim style={{ fontSize: 13 }}>
              {[b.about, `kept by ${b.keptBy}`].filter(Boolean).join(' · ')}
            </T.Dim>
          </View>
          {admin ? (
            <Pressable
              hitSlop={8}
              accessibilityLabel={`Remove ${b.name}`}
              onPress={async () => {
                await api.dropBlock(b.name);
                void q.refetch();
              }}
            >
              <Ionicons name="trash-outline" size={18} color={c.ink3} />
            </Pressable>
          ) : null}
        </View>
      ))}
    </View>
  );
}
