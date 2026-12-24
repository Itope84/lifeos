import { Ionicons } from '@expo/vector-icons';
import type { NoteSummary } from '@lifeos/shared';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Composer } from '@/components/Composer';
import { NewNotebook, type Whose } from '@/components/NewNotebook';
import { SearchButton } from '@/components/Search';
import { BarLink, Screen, Section, s, T, TopBar } from '@/components/ui';
import { api } from '@/lib/api';
import { ago } from '@/lib/format';
import { useLive } from '@/lib/live';
import { usePanelChat } from '@/lib/panel';
import { c, f } from '@/lib/theme';

/** Notebooks with their one-line summaries, a box to dump a thought into, and a way to start one or search them. */
export default function Notebooks() {
  usePanelChat('home');
  const version = useLive((x) => x.notebooksVersion);
  const notes = useQuery({
    queryKey: ['notebooks', version],
    queryFn: api.notebooks,
    placeholderData: (p) => p,
  });
  const [note, setNote] = useState('');
  // A notebook's sub-notes are inside it.
  const tops = (notes.data ?? []).filter((n) => !n.parent);
  const mine = tops.filter((n) => n.scope === 'mine');
  const shared = tops.filter((n) => n.scope === 'shared');
  const kept = tops.filter((n) => n.scope === 'private');
  const locked = kept.filter((n) => n.locked);
  const row = (n: NoteSummary) => {
    const within = notes.data?.filter((x) => x.parent === n.id).length ?? 0;
    const holds = within ? `${within} note${within === 1 ? '' : 's'} in it. ` : '';
    return (
      <NoteRow key={n.id} id={n.id} title={n.title} summary={holds + n.summary} at={n.updatedAt} />
    );
  };

  const [creating, setCreating] = useState<Whose | null>(null);

  return (
    <Screen
      bar={
        <TopBar
          title="Notebooks"
          sub={notes.data ? `${tops.length}` : undefined}
          right={
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 18 }}>
              <SearchButton within="notes" />
              <BarLink label="New" onPress={() => setCreating('mine')} />
            </View>
          }
        />
      }
    >
      <Composer
        placeholder="Dump a thought (the morning run files it)"
        attach={false}
        draft="notebooks"
        onSend={async (text) => {
          await api.dump(text);
          setNote('Kept in your Inbox.');
          setTimeout(() => setNote(''), 2500);
        }}
      />
      {note ? <T.Dim>{note}</T.Dim> : null}
      <Section title="Mine">
        <View>{mine.map(row)}</View>
        <AddLink label="New notebook" onPress={() => setCreating('mine')} />
      </Section>
      {kept.length ? (
        <Section title="Private">
          {locked.length ? null : <T.Dim>Only you. The AI can’t read these.</T.Dim>}
          <View>{kept.filter((n) => !n.locked).map(row)}</View>
          {locked.length ? (
            <View style={{ flexDirection: 'row', gap: 10, paddingVertical: 10 }}>
              <Ionicons name="lock-closed-outline" size={18} color={c.ink3} />
              <T.Dim style={{ flex: 1 }}>
                {`${locked.length} notebook${locked.length === 1 ? '' : 's'}. ${locked[0]?.summary ?? ''}`}
              </T.Dim>
            </View>
          ) : (
            <AddLink label="New private notebook" onPress={() => setCreating('private')} />
          )}
        </Section>
      ) : null}
      <Section title="Shared with the household">
        <View>{shared.map(row)}</View>
        <AddLink label="New shared notebook" onPress={() => setCreating('shared')} />
      </Section>
      {creating ? <NewNotebook whose={creating} onClose={() => setCreating(null)} /> : null}
    </Screen>
  );
}

function NoteRow(p: { id: string; title: string; summary: string; at: string }) {
  return (
    <Pressable style={s.row} onPress={() => router.push(`/note/${p.id}`)}>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <T.Body style={{ color: c.ink, flex: 1 }} numberOfLines={1}>
          {p.title}
        </T.Body>
        <T.Dim>{ago(p.at)}</T.Dim>
      </View>
      {p.summary ? <T.Dim numberOfLines={2}>{p.summary}</T.Dim> : null}
    </Pressable>
  );
}

function AddLink({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} hitSlop={8} style={{ paddingVertical: 10 }}>
      <Text style={{ fontFamily: f.ui, fontSize: 15, fontWeight: '600', color: c.accent }}>
        + {label}
      </Text>
    </Pressable>
  );
}
