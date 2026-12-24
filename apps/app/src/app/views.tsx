import type { ViewLook } from '@lifeos/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { Composer } from '@/components/Composer';
import { Screen, Section, T, TopBar } from '@/components/ui';
import { GONE } from '@/components/views/AboutView';
import { Glyph, mix, Over, Sure, useScheme, WideButton } from '@/components/views/parts';
import { useStarterPicture, ViewTile } from '@/components/views/ViewTile';
import { api, type ViewGallery } from '@/lib/api';
import { useLive } from '@/lib/live';
import { usePanelChat } from '@/lib/panel';
import { c, f } from '@/lib/theme';
import { forgetView } from '@/lib/viewHost';

/**
 * Views: small live screens, each for one job. Ask for one at the top; the ones made sit below as pictures of
 * themselves, then a few that come ready.
 */
export default function Views() {
  usePanelChat(null);
  const qc = useQueryClient();
  const version = useLive((s) => s.viewsVersion);
  const steps = useLive((s) => s.viewSteps);
  const gallery = useQuery({
    queryKey: ['views', version],
    queryFn: () =>
      api.views().then((g) => {
        // One that's done starts its next change with no steps.
        const building = new Set(g.views.filter((v) => v.building).map((v) => v.id));
        useLive.setState((s) => ({
          viewSteps: Object.fromEntries(
            Object.entries(s.viewSteps).filter(([id]) => building.has(id)),
          ),
        }));
        return g;
      }),
    placeholderData: (p) => p,
  });
  // The pages in the tiles run only while the gallery is what's on screen, and afresh after one was used.
  const [here, setHere] = useState(true);
  useFocusEffect(
    useCallback(() => {
      setHere(true);
      void qc.invalidateQueries({ queryKey: ['views'] });
      return () => setHere(false);
    }, [qc]),
  );
  const [preview, setPreview] = useState<ViewGallery['starters'][number] | null>(null);
  const [menu, setMenu] = useState<ViewLook | null>(null);
  const [removing, setRemoving] = useState<ViewLook | null>(null);
  const [error, setError] = useState('');
  const open = (id: string) => router.push(`/view/${id}`);
  const mine = gallery.data?.views ?? [];
  const ready = gallery.data?.starters ?? [];
  return (
    <Screen bar={<TopBar title="Views" />}>
      <View style={{ gap: 8 }}>
        <Composer
          placeholder="What do you want a screen for?"
          sendLabel="Make"
          draft="views"
          onSend={async (text, files) => {
            setError('');
            try {
              open((await api.makeView(text, files)).id);
            } catch (e) {
              setError((e as Error).message);
              throw e; // The box keeps what was typed.
            }
          }}
        />
        {error ? <T.Dim style={{ color: c.red }}>{error}</T.Dim> : null}
      </View>
      {mine.length ? (
        <View style={st.grid}>
          {mine.map((v) => (
            <ViewTile
              key={v.id}
              look={v}
              mine={v}
              draw={here}
              step={steps[v.id]?.at(-1) ?? v.step}
              onPress={() => open(v.id)}
              onMenu={() => setMenu(v)}
            />
          ))}
        </View>
      ) : null}
      {ready.length ? (
        <Section title="Ready to add">
          <View style={st.grid}>
            {ready.map((v) => (
              <ViewTile key={v.id} look={v} onPress={() => setPreview(v)} />
            ))}
          </View>
        </Section>
      ) : null}
      {gallery.isPending ? <ActivityIndicator color={c.ink3} /> : null}
      {gallery.error && !gallery.data ? (
        <Pressable onPress={() => void gallery.refetch()}>
          <T.Dim>{`${gallery.error.message} Tap to try again.`}</T.Dim>
        </Pressable>
      ) : null}
      <Over open={!!menu} onClose={() => setMenu(null)} label={menu?.name ?? ''}>
        <Text style={st.name}>{menu?.name}</Text>
        <Text style={st.job}>{menu?.job}</Text>
        <View style={{ flexDirection: 'row', gap: 10, marginTop: 6 }}>
          <WideButton
            label="Delete"
            quiet
            onPress={() => {
              setRemoving(menu);
              setMenu(null);
            }}
          />
          <WideButton
            label="Open"
            onPress={() => {
              setMenu(null);
              if (menu) open(menu.id);
            }}
          />
        </View>
      </Over>
      <Sure
        open={!!removing}
        title={`Delete ${removing?.name ?? 'this view'}?`}
        about={GONE}
        yes="Delete"
        onClose={() => setRemoving(null)}
        onYes={() => {
          const id = removing?.id;
          if (!id) return;
          setError('');
          api
            .dropView(id)
            .then(() => (forgetView(id), qc.invalidateQueries({ queryKey: ['views'] })))
            .catch((e: Error) => setError(e.message));
        }}
      />
      <Starter
        look={preview}
        onClose={() => setPreview(null)}
        onAdded={(id) => {
          setPreview(null);
          open(id);
        }}
      />
    </Screen>
  );
}

const list = new Intl.ListFormat('en-GB');

/** One that's ready: what it's for, how it looks, and what it needs. */
function Starter({
  look,
  onClose,
  onAdded,
}: {
  look: ViewGallery['starters'][number] | null;
  onClose: () => void;
  onAdded: (id: string) => void;
}) {
  const dark = useScheme() === 'dark';
  const picture = useStarterPicture(look?.id, dark);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <Over
      open={!!look}
      flush
      label={look?.name ?? ''}
      onClose={() => {
        setError('');
        onClose();
      }}
    >
      {look ? (
        <>
          <View style={[st.stage, { backgroundColor: mix(look.tint, dark ? 20 : 18, c.surface) }]}>
            {picture ? <Image source={{ uri: picture }} style={st.shot} /> : null}
          </View>
          <View style={st.words}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Glyph of={look.glyph} size={24} color={look.tint} />
              <Text style={st.name}>{look.name}</Text>
            </View>
            <Text style={st.job}>{look.job}</Text>
            <T.Dim style={look.needs.length ? { color: c.amber } : undefined}>
              {look.needs.length
                ? `Connect ${list.format(look.needs)} in Settings first, or parts of it will be empty.`
                : 'The picture uses made-up data. Yours will show your own.'}
            </T.Dim>
            {error ? <T.Dim style={{ color: c.red }}>{error}</T.Dim> : null}
            <View style={{ flexDirection: 'row', marginTop: 12 }}>
              <WideButton
                label="Add"
                busy={busy}
                onPress={() => {
                  setBusy(true);
                  setError('');
                  api
                    .addStarter(look.id)
                    .then((v) => onAdded(v.id))
                    .catch((e: Error) => setError(e.message))
                    .finally(() => setBusy(false));
                }}
              />
            </View>
          </View>
        </>
      ) : null}
    </Over>
  );
}

const st = StyleSheet.create({
  // Two across on a phone, more when there's room.
  grid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(max(150px, min(210px, 40%)), 1fr))',
    gap: 14,
  } as never,
  stage: {
    height: 336,
    alignItems: 'center',
    justifyContent: 'flex-end',
    overflow: 'hidden',
    borderBottomWidth: 1,
    borderBottomColor: c.rule,
  },
  shot: {
    width: 262,
    height: 300,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    resizeMode: 'cover',
    objectPosition: 'top',
    boxShadow: '0px 6px 24px rgba(0,0,0,0.14)',
  } as never,
  words: { paddingHorizontal: 22, paddingTop: 20, paddingBottom: 22, gap: 8 },
  name: { fontFamily: f.head, fontSize: 24, letterSpacing: -0.4, color: c.ink, flexShrink: 1 },
  job: { fontFamily: f.body, fontSize: 16, lineHeight: 23, color: c.ink2 },
});
