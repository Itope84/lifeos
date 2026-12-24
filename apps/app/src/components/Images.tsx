import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import {
  Image,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { fileUrl } from '@/lib/api';
import { c, f } from '@/lib/theme';

/**
 * Pictures in replies and pages: a single markdown image (![caption](src)), the `images` card (a row or a grid),
 * and the full-screen viewer both open. The iPhone draws the same natively (Images.swift).
 */
export type Pic = { uri: string; title?: string; sub?: string };

/** Inside a phone app's /embed web view, a full-screen viewer would be squeezed into the block's frame: there the
 * picture opens through the app instead (/embed turns window.open into a message to the app). */
const inEmbed = () => {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return false;
  const w = window as unknown as {
    LifeOSNative?: unknown;
    webkit?: { messageHandlers?: { lifeos?: unknown } };
  };
  return !!(w.LifeOSNative || w.webkit?.messageHandlers?.lifeos);
};
const viewOrOpen = (uri: string, view: () => void) => (inEmbed() ? void window.open(uri) : view());

/** A web address as it is; anything else is a file in the chat's folder. */
export function picUri(src: string, chatId?: string): string | undefined {
  if (/^https?:\/\//.test(src) || src.startsWith('data:image/')) return src;
  return chatId && src ? fileUrl(chatId, src) : undefined;
}

/** Full screen, black, swipe between pictures; tap ✕ (or Back on Android) to close. */
export function Viewer({
  pics,
  start,
  onClose,
}: {
  pics: Pic[];
  start: number;
  onClose: () => void;
}) {
  const { width, height } = useWindowDimensions();
  const [at, setAt] = useState(start);
  const scroller = useRef<ScrollView>(null);
  useEffect(() => {
    const t = setTimeout(
      () => scroller.current?.scrollTo({ x: start * width, animated: false }),
      0,
    );
    return () => clearTimeout(t);
  }, [start, width]);
  const pic = pics[at];
  return (
    <Modal visible animationType="fade" onRequestClose={onClose} transparent={false}>
      <View style={{ flex: 1, backgroundColor: '#000' }}>
        <ScrollView
          ref={scroller}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          scrollEventThrottle={32}
          onScroll={(e) => setAt(Math.round(e.nativeEvent.contentOffset.x / Math.max(1, width)))}
          style={{ flex: 1 }}
        >
          {pics.map((p, i) => (
            <View key={`${p.uri}-${i}`} style={{ width, height, justifyContent: 'center' }}>
              <Image
                source={{ uri: p.uri }}
                style={{ width, height: height * 0.78 }}
                resizeMode="contain"
              />
            </View>
          ))}
        </ScrollView>
        <View
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            paddingTop: 48,
            paddingHorizontal: 18,
          }}
        >
          <Pressable onPress={onClose} hitSlop={14} accessibilityLabel="Close">
            <Ionicons name="close" size={26} color="#eee" />
          </Pressable>
          {pics.length > 1 ? (
            <Text style={{ fontFamily: f.ui, fontSize: 15, color: '#ccc' }}>
              {at + 1} of {pics.length}
            </Text>
          ) : null}
          <View style={{ width: 26 }} />
        </View>
        {pic?.title || pic?.sub || pics.length > 1 ? (
          <View style={{ position: 'absolute', left: 20, right: 20, bottom: 40, gap: 2 }}>
            {pic?.title ? (
              <Text style={{ fontFamily: f.head, fontSize: 16, color: '#fff' }}>{pic.title}</Text>
            ) : null}
            {pic?.sub ? (
              <Text style={{ fontFamily: f.body, fontSize: 14, color: '#aaa' }}>{pic.sub}</Text>
            ) : null}
            {pics.length > 1 ? (
              <View
                style={{ flexDirection: 'row', gap: 6, justifyContent: 'center', marginTop: 12 }}
              >
                {pics.map((p, i) => (
                  <View
                    key={`${p.uri}-dot-${i}`}
                    style={{
                      width: 6,
                      height: 6,
                      borderRadius: 3,
                      backgroundColor: i === at ? '#fff' : '#555',
                    }}
                  />
                ))}
              </View>
            ) : null}
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

/** ![caption](src): the picture at its own shape, rounded, the caption under it; tap for full screen. */
export function Picture({ uri, alt }: { uri: string; alt: string }) {
  const [ratio, setRatio] = useState(1.5);
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    Image.getSize(
      uri,
      (w, h) => (w && h ? setRatio(Math.min(3, Math.max(0.5, w / h))) : null),
      () => setFailed(true),
    );
  }, [uri]);
  if (failed)
    return (
      <Text style={{ fontFamily: f.body, fontSize: 14, color: c.ink4 }}>
        {alt || 'Picture'} (couldn't load)
      </Text>
    );
  return (
    <View style={{ gap: 6 }}>
      <Pressable
        onPress={() => viewOrOpen(uri, () => setOpen(true))}
        accessibilityRole="imagebutton"
        accessibilityLabel={alt || 'Picture'}
      >
        <Image
          source={{ uri }}
          style={{ width: '100%', aspectRatio: ratio, borderRadius: 14, backgroundColor: c.tint }}
          resizeMode="cover"
        />
      </Pressable>
      {alt ? (
        <Text style={{ fontFamily: f.body, fontSize: 13, lineHeight: 18, color: c.ink4 }}>
          {alt}
        </Text>
      ) : null}
      {open ? (
        <Viewer pics={[{ uri, title: alt }]} start={0} onClose={() => setOpen(false)} />
      ) : null}
    </View>
  );
}

type Item = Record<string, unknown>;
const s = (v: unknown) => (v === null || v === undefined ? '' : String(v));

/**
 * The `images` card: {"kind":"images","layout":"row"|"grid","items":[{src,title,sub,say,url}]}. A row scrolls
 * sideways (posters, 2:3); a grid shows two across (4:3). Tapping one sends its `say`, opens its `url`, or else
 * opens it full screen; a long press always opens it full screen.
 */
export function ImagesBody({
  d,
  chatId,
  say,
  openUrl,
}: {
  d: Item;
  chatId?: string | undefined;
  say: (t: string) => void;
  openUrl: (u: string) => void;
}) {
  const [viewing, setViewing] = useState<number | null>(null);
  const grid = s(d.layout) === 'grid';
  const cols = Math.min(3, Math.max(2, Number(d.columns) || 2));
  const ratio = Number(d.aspect) > 0 ? Number(d.aspect) : grid ? 4 / 3 : 2 / 3;
  const items = (Array.isArray(d.items) ? d.items : [])
    .map((x) => (x && typeof x === 'object' ? (x as Item) : {}))
    .map((x) => ({ x, uri: picUri(s(x.src), chatId) }))
    .filter((p): p is { x: Item; uri: string } => !!p.uri);
  const pics: Pic[] = items.map(({ x, uri }) => ({ uri, title: s(x.title), sub: s(x.sub) }));
  const tap = (i: number) => {
    const x = items[i]?.x ?? {};
    if (s(x.say)) say(s(x.say));
    else if (/^https?:/.test(s(x.url))) openUrl(s(x.url));
    else viewOrOpen(items[i]?.uri ?? '', () => setViewing(i));
  };
  const tile = (i: number, width: number | `${number}%`) => {
    const p = pics[i] as Pic;
    return (
      <Pressable
        key={`${p.uri}-${i}`}
        onPress={() => tap(i)}
        onLongPress={() => viewOrOpen(p.uri, () => setViewing(i))}
        style={{ width, gap: 2 }}
        accessibilityRole="imagebutton"
        accessibilityLabel={p.title || 'Picture'}
      >
        <Image
          source={{ uri: p.uri }}
          style={{
            width: '100%',
            aspectRatio: ratio,
            borderRadius: 10,
            backgroundColor: c.tint,
            marginBottom: 4,
          }}
          resizeMode="cover"
        />
        {p.title ? (
          <Text
            style={{ fontFamily: f.body, fontSize: 14.5, lineHeight: 19, color: c.ink }}
            numberOfLines={2}
          >
            {p.title}
          </Text>
        ) : null}
        {p.sub ? (
          <Text
            style={{ fontFamily: f.body, fontSize: 12.5, lineHeight: 17, color: c.ink4 }}
            numberOfLines={2}
          >
            {p.sub}
          </Text>
        ) : null}
      </Pressable>
    );
  };
  return (
    <View>
      {grid ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 10, rowGap: 14 }}>
          {pics.map((_, i) => tile(i, `${(100 - (cols - 1) * 3.2) / cols}%` as `${number}%`))}
        </View>
      ) : (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 10 }}
        >
          {pics.map((_, i) => tile(i, 118))}
        </ScrollView>
      )}
      {viewing !== null ? (
        <Viewer pics={pics} start={viewing} onClose={() => setViewing(null)} />
      ) : null}
    </View>
  );
}
