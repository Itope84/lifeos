import { Ionicons } from '@expo/vector-icons';
import type { SearchHit } from '@lifeos/shared';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { api } from '@/lib/api';
import { ago } from '@/lib/format';
import { type SearchIn, usePanel } from '@/lib/panel';
import { c, f, shape } from '@/lib/theme';
import { Segments, T } from './ui';

/** The magnifier at the top of Home, Chats and Notebooks: the same search, opened on what the page lists. */
export function SearchButton({ within }: { within: SearchIn }) {
  return (
    <Pressable
      role="button"
      onPress={() => usePanel.setState({ search: within })}
      hitSlop={10}
      accessibilityLabel="Search"
    >
      <Ionicons name="search-outline" size={20} color={c.ink3} />
    </Pressable>
  );
}

const PLACES = [
  ['all', 'All'],
  ['chats', 'Chats'],
  ['notes', 'Notes'],
] as const;
const HINTS: Record<SearchIn, string> = {
  all: 'Search notes and chats',
  chats: 'Search chats',
  notes: 'Search notes',
};
const isNote = (h: SearchHit) => h.where.startsWith('notebook ');
const KINDS: Record<string, string> = { learn: 'Lesson', home: 'Home chat', view: 'View' };
const label = (h: SearchHit) =>
  isNote(h)
    ? h.where.startsWith('notebook private/')
      ? 'Private note'
      : 'Note'
    : (KINDS[h.kind ?? ''] ?? 'Chat');

/** Search notes and chats, or only one of them. */
export function Search({ within, onClose }: { within: SearchIn; onClose: () => void }) {
  const [place, setPlace] = useState<SearchIn>(within);
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setTerm(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  const found = useQuery({
    queryKey: ['search', term],
    queryFn: () => api.search(term),
    enabled: term.length > 1,
    // What was there stays while the next letters are looked up.
    placeholderData: (p) => p,
  });
  const all = term.length > 1 ? (found.data ?? []) : [];
  const hits = all.filter((h) => place === 'all' || isNote(h) === (place === 'notes'));
  const go = (h: SearchHit) => {
    onClose();
    const [kind, ref] = h.where.split(' ');
    router.navigate(kind === 'chat' ? `/chat/${ref}` : (`/note/${ref}` as never));
  };
  const other = place === 'chats' ? 'notes' : 'chats';
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={st.back}>
        <Pressable
          aria-label="Close search"
          style={[StyleSheet.absoluteFill, { backgroundColor: c.scrim }]}
          onPress={onClose}
        />
        <View style={st.box}>
          <View style={st.row}>
            <Ionicons name="search" size={20} color={c.ink3} />
            <TextInput
              autoFocus
              value={q}
              onChangeText={setQ}
              placeholder={HINTS[place]}
              placeholderTextColor={c.ink4}
              accessibilityLabel={HINTS[place]}
              autoCorrect={false}
              returnKeyType="search"
              style={st.input}
              onSubmitEditing={() => hits[0] && go(hits[0])}
            />
            {q ? (
              <Pressable
                role="button"
                accessibilityLabel="Clear"
                hitSlop={10}
                onPress={() => setQ('')}
              >
                <Ionicons name="close-circle" size={18} color={c.ink4} />
              </Pressable>
            ) : null}
          </View>
          <View style={st.places}>
            <Segments options={PLACES} value={place} onChange={setPlace} />
          </View>
          <ScrollView style={{ maxHeight: 460 }} keyboardShouldPersistTaps="handled">
            {hits.map((h) => (
              <Pressable
                key={h.where}
                role="link"
                onPress={() => go(h)}
                style={({ pressed }) => [st.hit, pressed && { backgroundColor: c.tint }]}
              >
                <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
                  <Text style={st.title} numberOfLines={1}>
                    {h.title}
                  </Text>
                  <T.Dim style={{ fontSize: 12 }}>
                    {[place === 'all' || label(h) !== 'Chat' ? label(h) : '', h.at && ago(h.at)]
                      .filter(Boolean)
                      .join(' · ')}
                  </T.Dim>
                </View>
                {h.snippet ? <T.Dim numberOfLines={2}>{h.snippet}</T.Dim> : null}
              </Pressable>
            ))}
            {found.error ? (
              <T.Dim style={{ padding: 18, color: c.red }}>{found.error.message}</T.Dim>
            ) : term.length > 1 && found.isSuccess && !found.isPlaceholderData && !hits.length ? (
              <View style={{ padding: 18, gap: 10 }}>
                <T.Dim>
                  {all.length ? `Nothing in your ${place}.` : `Nothing found for “${term}”.`}
                </T.Dim>
                {all.length ? (
                  <Pressable role="button" hitSlop={8} onPress={() => setPlace(other)}>
                    <Text style={st.across}>
                      {all.length} in your {other}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const st = StyleSheet.create({
  back: { flex: 1, alignItems: 'center', paddingTop: 80, paddingHorizontal: 16 },
  box: {
    width: '100%',
    maxWidth: 620,
    backgroundColor: c.surface,
    borderRadius: 20,
    borderWidth: shape.bw,
    borderColor: c.border,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 18,
    height: 60,
    borderBottomWidth: 1,
    borderBottomColor: c.rule,
  },
  input: {
    flex: 1,
    minWidth: 0,
    fontFamily: f.ui,
    fontSize: 17,
    color: c.ink,
    outlineStyle: 'none',
  } as never,
  places: { paddingHorizontal: 12, paddingVertical: 8 },
  hit: { paddingHorizontal: 18, paddingVertical: 12, gap: 3 },
  title: { flex: 1, fontFamily: f.ui, fontSize: 16, fontWeight: '500', color: c.ink },
  across: { fontFamily: f.medium, fontSize: 15, color: c.accent },
});
