import { Ionicons } from '@expo/vector-icons';
import type { Artifact } from '@lifeos/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { type ReactNode, useState } from 'react';
import { Platform, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { api } from '@/lib/api';
import { openFile, saveFile } from '@/lib/files';
import { ago } from '@/lib/format';
import { useLive } from '@/lib/live';
import { c, f } from '@/lib/theme';
import { fileIcon, fileLine } from './Files';
import { Button, Screen, Segments, s, T, TopBar } from './ui';

const FILTERS = [
  ['all', 'All'],
  ['document', 'Documents'],
  ['slides', 'Slides'],
  ['sheet', 'Sheets'],
  ['page', 'Pages'],
  ['image', 'Images'],
  ['other', 'Other'],
] as const;
type Filter = (typeof FILTERS)[number][0];
const OTHER = ['audio', 'video', 'other'];

/** The gallery: everything agents have made across your chats (or one chat's files, with what you attached). */
export function FilesGallery({
  chat,
  onBack,
  right,
}: {
  chat?: string | undefined;
  onBack: () => void;
  /** At the end of its bar. */
  right?: ReactNode;
}) {
  const version = useLive((x) => x.listVersion);
  const qc = useQueryClient();
  const files = useQuery({
    queryKey: ['artifacts', chat ?? '', version],
    queryFn: () => api.artifacts(chat),
    placeholderData: (p) => p,
  });
  const [term, setTerm] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [open, setOpen] = useState('');
  const shown = (files.data ?? []).filter(
    (a) =>
      (filter === 'all' || (filter === 'other' ? OTHER.includes(a.kind) : a.kind === filter)) &&
      a.name.toLowerCase().includes(term.trim().toLowerCase()),
  );
  const remove = async (a: Artifact) => {
    if (
      Platform.OS === 'web' &&
      !window.confirm(`Delete ${a.name}? Its card in the chat will say the file is missing.`)
    )
      return;
    await api.deleteArtifact(a.chatId, a.path).catch((e: Error) => window.alert(e.message));
    await qc.invalidateQueries({ queryKey: ['artifacts'] });
    await qc.invalidateQueries({ queryKey: ['fileinfo'] });
  };

  return (
    <Screen
      bar={
        <TopBar
          title="Files"
          sub={files.data ? String(files.data.length) : undefined}
          onBack={onBack}
          right={right}
        />
      }
    >
      <View style={{ gap: 12 }}>
        <TextInput
          value={term}
          onChangeText={setTerm}
          placeholder="Search by name"
          placeholderTextColor={c.ink4}
          style={st.search}
          accessibilityLabel="Search files by name"
        />
        <Segments options={FILTERS} value={filter} onChange={setFilter} />
      </View>
      <View>
        {shown.map((a) => {
          const key = `${a.chatId}/${a.path}`;
          const more = open === key;
          const from = !chat
            ? a.chatTitle
            : a.path.startsWith('attachments/')
              ? 'You attached this'
              : 'Made here';
          return (
            <View key={key} style={s.row}>
              <View style={st.row}>
                <Pressable
                  style={st.main}
                  onPress={() => void openFile(a)}
                  onLongPress={() => setOpen(key)}
                >
                  <Ionicons name={fileIcon[a.kind]} size={20} color={c.accent} />
                  <View style={{ flex: 1 }}>
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      <T.Body style={{ color: c.ink, flex: 1 }} numberOfLines={1}>
                        {a.name}
                      </T.Body>
                      <T.Dim>{ago(a.updatedAt)}</T.Dim>
                    </View>
                    <T.Dim numberOfLines={1}>
                      {fileLine(a)} · {from}
                    </T.Dim>
                  </View>
                </Pressable>
                <Pressable
                  onPress={() => setOpen(more ? '' : key)}
                  hitSlop={10}
                  accessibilityLabel={`Options for ${a.name}`}
                >
                  <Ionicons name="ellipsis-horizontal" size={18} color={c.ink3} />
                </Pressable>
              </View>
              {more ? (
                <View style={st.actions}>
                  <Button small kind="soft" label="Open" onPress={() => void openFile(a)} />
                  <Button small kind="outline" label="Download" onPress={() => saveFile(a)} />
                  {!chat ? (
                    <Button
                      small
                      kind="plain"
                      label="Go to chat"
                      onPress={() => router.push(`/chat/${a.chatId}`)}
                    />
                  ) : null}
                  {a.path.startsWith('artifacts/') ? (
                    <Button small kind="danger" label="Delete" onPress={() => void remove(a)} />
                  ) : null}
                </View>
              ) : null}
            </View>
          );
        })}
        {files.data && !shown.length ? (
          <T.Dim>
            {files.data.length
              ? 'Nothing matches.'
              : chat
                ? 'This chat has no files yet.'
                : 'Nothing yet. Files your chats make show up here.'}
          </T.Dim>
        ) : null}
        {files.error ? <T.Dim style={{ color: c.red }}>{files.error.message}</T.Dim> : null}
      </View>
    </Screen>
  );
}

const st = StyleSheet.create({
  search: {
    fontFamily: f.ui,
    fontSize: 16,
    color: c.ink,
    backgroundColor: c.tint,
    borderRadius: 12,
    paddingHorizontal: 14,
    height: 44,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  main: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingTop: 10 },
});
