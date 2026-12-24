import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { api } from '@/lib/api';
import { c, f } from '@/lib/theme';
import { Button, s, T } from './ui';

/** A coding chat's repo: one line under the header, opening the diff with Commit and Push (your buttons). */
export function ChangesBar({
  chatId,
  repo,
  version,
}: {
  chatId: string;
  repo: string;
  version: number;
}) {
  const q = useQuery({ queryKey: ['git', chatId, version], queryFn: () => api.git(chatId) });
  const [open, setOpen] = useState(false);
  const st = q.data;
  const label = st
    ? `${repo} · ${st.branch}${st.files.length ? ` · ${st.files.length} changed` : ''}${st.ahead ? ` · ${st.ahead} to push` : ''}`
    : repo;
  return (
    <>
      <Pressable onPress={() => setOpen(true)} style={x.bar}>
        <Ionicons name="git-branch-outline" size={14} color={c.ink3} />
        <Text style={x.barText} numberOfLines={1}>
          {label}
        </Text>
        <Ionicons name="chevron-up" size={14} color={c.ink4} />
      </Pressable>
      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <Pressable style={{ flex: 1, backgroundColor: '#0008' }} onPress={() => setOpen(false)} />
        <ChangesSheet chatId={chatId} refresh={() => q.refetch()} />
      </Modal>
    </>
  );
}

function ChangesSheet({ chatId, refresh }: { chatId: string; refresh: () => void }) {
  const q = useQuery({ queryKey: ['git-sheet', chatId], queryFn: () => api.git(chatId) });
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const act = async (fn: () => Promise<string>) => {
    setBusy(true);
    setNote('');
    try {
      setNote(await fn());
      setMessage('');
    } catch (e) {
      setNote((e as Error).message);
    }
    setBusy(false);
    void q.refetch();
    refresh();
  };
  const st = q.data;
  return (
    <View style={x.sheet}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 14 }}>
        {st ? (
          <>
            <T.Head>
              {st.branch}
              {st.ahead ? ` · ${st.ahead} to push` : ''}
            </T.Head>
            {st.files.length ? (
              <View>
                {st.files.map((fl) => (
                  <View key={fl.path} style={[s.row, { flexDirection: 'row', gap: 10 }]}>
                    <Text
                      style={[x.mono, { color: fl.status === 'D' ? c.red : c.accent, width: 22 }]}
                    >
                      {fl.status}
                    </Text>
                    <Text style={[x.mono, { flex: 1 }]} numberOfLines={1}>
                      {fl.path}
                    </Text>
                  </View>
                ))}
              </View>
            ) : (
              <T.Dim>No changes.</T.Dim>
            )}
            {st.diff ? <Diff text={st.diff} /> : null}
            {st.files.length ? (
              <>
                <TextInput
                  value={message}
                  onChangeText={setMessage}
                  placeholder="Commit message (or leave it to the helper)"
                  placeholderTextColor={c.ink4}
                  multiline
                  style={[s.body, x.input]}
                />
                <Button
                  label={busy ? 'Working…' : 'Commit all'}
                  disabled={busy}
                  onPress={() =>
                    act(async () => `Committed ${(await api.commit(chatId, message)).commit}`)
                  }
                />
              </>
            ) : null}
            {st.ahead || !st.upstream ? (
              <Button
                label={busy ? 'Working…' : 'Push'}
                kind="plain"
                disabled={busy}
                onPress={() => act(async () => (await api.push(chatId)).output || 'Pushed.')}
              />
            ) : null}
            {note ? <T.Dim>{note}</T.Dim> : null}
          </>
        ) : (
          <T.Dim>{q.error?.message ?? 'Loading…'}</T.Dim>
        )}
      </ScrollView>
    </View>
  );
}

function Diff({ text }: { text: string }) {
  return (
    <ScrollView horizontal style={x.diff}>
      <Text selectable>
        {text.split('\n').map((l, i) => (
          <Text
            key={i}
            style={[
              x.mono,
              l.startsWith('+') && !l.startsWith('+++') && { color: c.green },
              l.startsWith('-') && !l.startsWith('---') && { color: c.red },
              l.startsWith('@@') && { color: c.ink4 },
            ]}
          >
            {`${l}\n`}
          </Text>
        ))}
      </Text>
    </ScrollView>
  );
}

const x = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 8,
    backgroundColor: c.surface,
  },
  barText: { flex: 1, fontFamily: f.medium, fontSize: 13, color: c.ink3 },
  sheet: {
    maxHeight: '85%',
    backgroundColor: c.surface,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
  },
  mono: { fontFamily: f.mono, fontSize: 12, lineHeight: 18, color: c.ink2 },
  diff: { backgroundColor: c.canvas, borderRadius: 10, padding: 10, maxHeight: 420 },
  input: {
    color: c.ink,
    backgroundColor: c.raised,
    borderRadius: 12,
    padding: 12,
    minHeight: 60,
  },
});
