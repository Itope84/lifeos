import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { api } from '@/lib/api';
import { c, f } from '@/lib/theme';
import { Sheet } from './Conversation';
import { Button, T } from './ui';

export type Whose = 'mine' | 'private' | 'shared';

const WHOSE: { is: Whose; icon: keyof typeof Ionicons.glyphMap; name: string; sub: string }[] = [
  { is: 'mine', icon: 'book-outline', name: 'Mine', sub: 'Agents can read it and add to it.' },
  {
    is: 'private',
    icon: 'lock-closed-outline',
    name: 'Private',
    sub: 'Only you. Encrypted, so the AI can’t read it.',
  },
  { is: 'shared', icon: 'people-outline', name: 'Shared', sub: 'The household, and agents.' },
];

/** What an unnamed note is called: "Note, 23 Dec". */
export const unnamed = () =>
  `Note, ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`;

/**
 * A new notebook: its name and who it's for, then straight to writing. Who it's for is asked before there's anything in
 * it, so a private one is never kept readable, not even for a moment.
 */
export function NewNotebook({ whose, onClose }: { whose: Whose; onClose: () => void }) {
  const qc = useQueryClient();
  const [title, setTitle] = useState('');
  const [pick, setPick] = useState<Whose>(whose);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const create = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const n = await api.newNote({
        title: title.trim() || unnamed(),
        ...(pick === 'private' ? { private: true } : pick === 'shared' ? { shared: true } : {}),
      });
      void qc.invalidateQueries({ queryKey: ['notebooks'] });
      onClose();
      router.push(`/note/${n.id}?write=1` as never);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Sheet open onClose={onClose}>
      <T.Head>New notebook</T.Head>
      <TextInput
        autoFocus
        value={title}
        onChangeText={setTitle}
        placeholder={unnamed()}
        placeholderTextColor={c.ink4}
        accessibilityLabel="Name"
        onSubmitEditing={() => void create()}
        style={st.name}
      />
      <View role="radiogroup" aria-label="Who can read it" style={{ gap: 4 }}>
        {WHOSE.map((w) => (
          <Pressable
            key={w.is}
            role="radio"
            aria-checked={pick === w.is}
            onPress={() => {
              setPick(w.is);
              setError('');
            }}
            style={[st.whose, pick === w.is && { backgroundColor: c.select }]}
          >
            <Ionicons name={w.icon} size={20} color={pick === w.is ? c.ink : c.ink3} />
            <View style={{ flex: 1 }}>
              <T.Body style={{ color: c.ink }}>{w.name}</T.Body>
              <T.Dim style={{ fontSize: 13 }}>{w.sub}</T.Dim>
            </View>
            {pick === w.is ? <Ionicons name="checkmark" size={20} color={c.accent} /> : null}
          </Pressable>
        ))}
      </View>
      {error ? <T.Dim style={{ color: c.red }}>{error}</T.Dim> : null}
      <Button label={busy ? 'Creating…' : 'Create'} disabled={busy} onPress={() => void create()} />
    </Sheet>
  );
}

const st = StyleSheet.create({
  name: {
    fontFamily: f.ui,
    fontSize: 17,
    color: c.ink,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: 14,
    paddingHorizontal: 14,
    height: 50,
    outlineStyle: 'none',
  } as never,
  whose: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
});
