import { Ionicons } from '@expo/vector-icons';
import type { ViewDetail, ViewLook, ViewPage, ViewSummary } from '@lifeos/shared';
import { useQuery } from '@tanstack/react-query';
import { createElement, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { api } from '@/lib/api';
import type { Answer } from '@/lib/pageHost';
import { useSession } from '@/lib/session';
import { c, f } from '@/lib/theme';
import { keptAnswers, StillHost } from '@/lib/viewHost';
import { Glyph, mix, useScheme } from './parts';

/** A ready one's picture, drawn from made-up answers. */
export function useStarterPicture(id: string | undefined, dark: boolean) {
  const { token, server } = useSession.getState();
  return id
    ? `${server}/api/views/starters/${encodeURIComponent(id)}/picture?${dark ? 'dark=1&' : ''}token=${encodeURIComponent(token ?? '')}`
    : undefined;
}

/** A view in the gallery: its name, with the screen itself coming up from below. */
export function ViewTile({
  look,
  mine,
  draw,
  step,
  onPress,
  onMenu,
}: {
  look: ViewLook;
  /** One of the person's own (else one ready to add). */
  mine?: ViewSummary;
  /** Run its page for the picture. */
  draw?: boolean;
  step?: string | undefined;
  onPress: () => void;
  onMenu?: () => void;
}) {
  const theme = useScheme();
  const dark = theme === 'dark';
  const [over, setOver] = useState(false);
  const making = !!mine?.building && !mine.version;
  const own = !!mine?.version;
  // Drawn small from the last answers this browser had: as current as the last time it was open here.
  const page = useQuery({
    queryKey: ['view-still', look.id, theme, mine?.version],
    queryFn: () => api.view(look.id, theme, false),
    enabled: own,
    staleTime: 60_000,
  });
  // Read again each time the gallery comes back.
  const answers = useMemo(() => (own ? keptAnswers(look.id) : undefined), [own, look.id, draw]);
  const now = page.data?.current;
  const reads = Object.values(
    (now?.recipe as { reads?: Record<string, { ask?: boolean }> })?.reads ?? {},
  ).filter((r) => !r.ask);
  const drawable = draw && now && page.data && (answers || !reads.length);
  const picture = useStarterPicture(
    own ? (mine?.version === 1 ? mine.starter : undefined) : mine ? undefined : look.id,
    dark,
  );
  return (
    <Pressable
      role="button"
      aria-label={look.name}
      onPress={onPress}
      onLongPress={onMenu}
      onHoverIn={() => setOver(true)}
      onHoverOut={() => setOver(false)}
      style={({ pressed }) => [
        st.tile,
        { backgroundColor: mix(look.tint, dark ? 16 : 13, c.card) },
        pressed && { transform: [{ scale: 0.97 }] },
      ]}
    >
      <View style={st.head}>
        <Glyph of={look.glyph} size={17} color={look.tint} />
        <Text style={st.name} numberOfLines={1}>
          {look.name}
        </Text>
        {mine?.isNew || mine?.ready ? <View style={st.dot} aria-label="New" /> : null}
        {onMenu ? (
          <Pressable
            role="button"
            aria-label={`More about ${look.name}`}
            hitSlop={8}
            onPress={onMenu}
            style={{ opacity: over ? 1 : 0.55 }}
          >
            <Ionicons name="ellipsis-horizontal" size={17} color={c.ink3} />
          </Pressable>
        ) : null}
      </View>
      {making ? (
        <View style={st.making}>
          <ActivityIndicator color={c.ink3} size="small" style={{ alignSelf: 'flex-start' }} />
          <Text style={st.step} numberOfLines={3}>
            {step ?? 'Getting started'}
          </Text>
        </View>
      ) : drawable ? (
        <View style={[st.shot, look.private && ({ filter: 'blur(9px)' } as never)]}>
          <Still
            key={now.hash}
            detail={page.data}
            page={now}
            answers={answers ?? {}}
            theme={theme}
          />
        </View>
      ) : picture ? (
        <View style={st.shot}>
          <Image source={{ uri: picture }} style={st.picture} resizeMode="cover" />
        </View>
      ) : (
        <View style={st.art}>
          <Glyph of={look.glyph} size={120} color={mix(look.tint, 28, 'transparent')} />
        </View>
      )}
    </Pressable>
  );
}

const PHONE = 393;

function Still({
  detail,
  page,
  answers,
  theme,
}: {
  detail: ViewDetail;
  page: ViewPage;
  answers: Record<string, Answer>;
  theme: 'light' | 'dark';
}) {
  const frame = useRef<HTMLIFrameElement | null>(null);
  const [width, setWidth] = useState(0);
  const key = useMemo(() => crypto.getRandomValues(new Uint32Array(4)).join('-'), []);
  const doc = useMemo(() => page.doc.replace('LIFEOS_BLOCK_KEY', key), [page.doc, key]);
  const first = useRef({ detail, page, answers });
  useLayoutEffect(() => {
    const { detail, page, answers } = first.current;
    const h = new StillHost(detail, page, answers, (m) =>
      frame.current?.contentWindow?.postMessage({ lifeosView: 1, ...m }, '*'),
    );
    const hear = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      const m = e.data as { lifeosView?: number; key?: string };
      if (m?.lifeosView === 1 && m.key === key) h.receive(m as Record<string, unknown>);
    };
    window.addEventListener('message', hear);
    return () => {
      window.removeEventListener('message', hear);
      h.close();
    };
  }, [key]);
  // Nothing in it can be reached: the tile is the button.
  useEffect(() => frame.current?.setAttribute('inert', ''), []);
  return (
    <View style={{ flex: 1 }} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      {createElement('iframe', {
        ref: frame,
        sandbox: 'allow-scripts',
        srcDoc: doc,
        title: '',
        tabIndex: -1,
        'aria-hidden': true,
        style: {
          border: 0,
          width: PHONE,
          height: 852,
          flexShrink: 0,
          pointerEvents: 'none',
          transformOrigin: '0 0',
          transform: `scale(${width / PHONE})`,
          opacity: width ? 1 : 0,
          colorScheme: theme,
        },
      })}
    </View>
  );
}

const st = StyleSheet.create({
  tile: { height: 208, borderRadius: 22, overflow: 'hidden', cursor: 'pointer' } as never,
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 46, paddingHorizontal: 14 },
  name: { flex: 1, fontFamily: f.ui, fontSize: 15, fontWeight: '600', color: c.ink },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: c.accent },
  making: { flex: 1, justifyContent: 'flex-end', gap: 8, padding: 14 },
  step: { fontFamily: f.body, fontSize: 14, lineHeight: 19, color: c.ink3 },
  shot: {
    flex: 1,
    marginHorizontal: 12,
    borderTopLeftRadius: 12,
    borderTopRightRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: 0,
    borderColor: c.border,
    overflow: 'hidden',
  },
  picture: { width: '100%', aspectRatio: 0.8 },
  art: { position: 'absolute', right: -18, bottom: -20 },
});
