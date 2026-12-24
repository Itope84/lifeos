import { Ionicons } from '@expo/vector-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import {
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { T, TopBar } from '@/components/ui';
import { call } from '@/lib/api';
import { openStream } from '@/lib/live';
import { usePanelChat } from '@/lib/panel';
import { useSession } from '@/lib/session';
import { c, f } from '@/lib/theme';

type Tab = { id: string; title: string; url: string };

/**
 * The Mac browser from the phone: the agents' Chrome on the Mac, live. Sign in to a site here once and agents use
 * that session from then on. `?open=<url>` opens the site in a new tab (agents link here to ask for a sign-in).
 */
export default function MacBrowser() {
  // No agent panel or Chat button here: the typing bar sits where it would be.
  usePanelChat(null);
  const { open } = useLocalSearchParams<{ open?: string }>();
  const qc = useQueryClient();
  const tabs = useQuery({
    queryKey: ['mac-tabs'],
    queryFn: () => call<Tab[]>('GET', '/mac/tabs'),
    refetchInterval: 15_000,
  });
  const [target, setTarget] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const opened = useRef(false);
  useEffect(() => {
    if (!open || opened.current) return;
    opened.current = true;
    call<Tab>('POST', '/mac/open', { url: open })
      .then((t) => {
        setTarget(t.id);
        void qc.invalidateQueries({ queryKey: ['mac-tabs'] });
      })
      .catch((e: Error) => setErr(e.message));
  }, [open, qc]);
  useEffect(() => {
    if (!target && !open && tabs.data?.length) setTarget(tabs.data[0]?.id ?? null);
  }, [tabs.data, target, open]);
  const newTab = async () => {
    const t = await call<Tab>('POST', '/mac/open', { url: 'about:blank' });
    setTarget(t.id);
    void qc.invalidateQueries({ queryKey: ['mac-tabs'] });
  };
  return (
    <View style={{ flex: 1, backgroundColor: c.canvas }}>
      <TopBar
        title="Mac browser"
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/settings'))}
        right={
          <Pressable onPress={() => void newTab()} hitSlop={10} accessibilityLabel="New tab">
            <Ionicons name="add" size={24} color={c.ink2} />
          </Pressable>
        }
      />
      {tabs.error || err ? (
        <T.Dim style={{ padding: 22, color: c.red }}>{err || (tabs.error as Error).message}</T.Dim>
      ) : null}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }}>
        <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 14, paddingVertical: 8 }}>
          {tabs.data?.map((t) => (
            <Pressable
              key={t.id}
              onPress={() => setTarget(t.id)}
              style={[st.chip, t.id === target && { backgroundColor: c.select }]}
            >
              <Text style={[st.chipText, t.id === target && { color: c.ink }]} numberOfLines={1}>
                {t.title || t.url || 'New tab'}
              </Text>
            </Pressable>
          ))}
        </View>
      </ScrollView>
      {target ? (
        <Live
          key={target}
          target={target}
          onClose={async () => {
            await call('POST', '/mac/close', { target });
            setTarget(null);
            void qc.invalidateQueries({ queryKey: ['mac-tabs'] });
          }}
        />
      ) : (
        <T.Dim style={{ padding: 22 }}>
          {tabs.isLoading ? 'Looking…' : 'No tab open. Tap + to open one.'}
        </T.Dim>
      )}
    </View>
  );
}

/** One tab, live: the picture, taps and drags on it, typing, and the address bar. */
function Live({ target, onClose }: { target: string; onClose: () => void }) {
  const [hasFrame, setHasFrame] = useState(false);
  const [url, setUrl] = useState('');
  const [editing, setEditing] = useState(false);
  const [typed, setTyped] = useState('');
  const [hide, setHide] = useState(true);
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  const [gone, setGone] = useState('');
  // Frames go straight to the picture, not through React state: one re-render per frame made the screen churn.
  const picture = useRef<{ show: (data: string) => void } | null>(null);
  const pending = useRef<string | null>(null);
  useEffect(() => {
    if (!box) return;
    const { token, server } = useSession.getState();
    const s = openStream(
      `${server}/api/mac/stream?target=${target}&w=${Math.round(box.w)}&h=${Math.round(box.h)}&token=${encodeURIComponent(token ?? '')}`,
      {
        open: () => setGone(''),
        message: (data) => {
          const m = JSON.parse(data) as {
            type: string;
            data?: string;
            url?: string;
            error?: string;
          };
          if (m.type === 'frame' && m.data) {
            if (picture.current) picture.current.show(m.data);
            else pending.current = m.data;
            setHasFrame(true);
          } else if (m.type === 'nav' && m.url) setUrl(m.url);
          else if (m.type === 'gone') setGone('This tab was closed.');
          else if (m.type === 'error') setGone(m.error ?? 'Lost the tab.');
        },
        error: () => {},
      },
    );
    return () => s.close();
  }, [target, box]);
  const send = (b: Record<string, unknown>) =>
    void call('POST', '/mac/input', { target, ...b }).catch((e: Error) => setGone(e.message));
  const typeIt = () => {
    if (typed) send({ kind: 'text', text: typed });
    else send({ kind: 'key', key: 'Enter' });
    setTyped('');
  };
  return (
    <View style={{ flex: 1 }}>
      <View style={st.bar}>
        <Pressable
          onPress={() => send({ kind: 'back' })}
          hitSlop={6}
          accessibilityLabel="Back a page"
        >
          <Ionicons name="chevron-back" size={20} color={c.ink2} />
        </Pressable>
        <Pressable
          onPress={() => send({ kind: 'forward' })}
          hitSlop={6}
          accessibilityLabel="Forward a page"
        >
          <Ionicons name="chevron-forward" size={20} color={c.ink2} />
        </Pressable>
        <TextInput
          value={editing ? undefined : url}
          defaultValue={url}
          onFocus={() => setEditing(true)}
          onBlur={() => setEditing(false)}
          onSubmitEditing={(e) => {
            send({ kind: 'go', url: e.nativeEvent.text });
            setEditing(false);
          }}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          returnKeyType="go"
          selectTextOnFocus
          style={st.url}
          placeholder="Address"
          placeholderTextColor={c.ink4}
        />
        <Pressable onPress={() => send({ kind: 'reload' })} hitSlop={6} accessibilityLabel="Reload">
          <Ionicons name="refresh" size={18} color={c.ink2} />
        </Pressable>
        <Pressable onPress={onClose} hitSlop={6} accessibilityLabel="Close tab">
          <Ionicons name="close" size={20} color={c.ink2} />
        </Pressable>
      </View>
      <View
        style={{ flex: 1, backgroundColor: '#fff', overflow: 'hidden' }}
        onLayout={(e) => {
          const { width, height } = e.nativeEvent.layout;
          if (!box && width > 0 && height > 0) setBox({ w: width, h: height });
        }}
      >
        {box ? (
          <Picture ref={picture} box={box} initial={pending} send={send} visible={hasFrame} />
        ) : null}
        {!hasFrame ? (
          <T.Dim style={{ padding: 22, position: 'absolute' }}>
            {gone || 'Connecting to the Mac…'}
          </T.Dim>
        ) : gone ? (
          <T.Dim style={st.gone}>{gone}</T.Dim>
        ) : null}
        <View style={st.scroll}>
          <Pressable
            style={st.round}
            onPress={() => send({ kind: 'scroll', dy: -500 })}
            accessibilityLabel="Scroll up"
          >
            <Ionicons name="chevron-up" size={20} color={c.ink} />
          </Pressable>
          <Pressable
            style={st.round}
            onPress={() => send({ kind: 'scroll', dy: 500 })}
            accessibilityLabel="Scroll down"
          >
            <Ionicons name="chevron-down" size={20} color={c.ink} />
          </Pressable>
        </View>
      </View>
      <View style={st.typeBar}>
        <TextInput
          value={typed}
          onChangeText={setTyped}
          placeholder="Tap a field above, then type here"
          placeholderTextColor={c.ink4}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry={hide}
          style={st.type}
          onSubmitEditing={typeIt}
          blurOnSubmit={false}
        />
        <Pressable
          style={st.key}
          onPress={() => setHide(!hide)}
          accessibilityLabel={hide ? 'Show what you type' : 'Hide what you type'}
        >
          <Ionicons name={hide ? 'eye-outline' : 'eye-off-outline'} size={18} color={c.ink2} />
        </Pressable>
        <Pressable
          style={st.key}
          onPress={() => {
            if (typed) send({ kind: 'text', text: typed });
            setTyped('');
          }}
        >
          <Text style={st.keyText}>Type</Text>
        </Pressable>
      </View>
      <View style={st.keys}>
        <Pressable style={st.key} onPress={() => send({ kind: 'key', key: 'Backspace' })}>
          <Ionicons name="backspace-outline" size={18} color={c.ink2} />
        </Pressable>
        <Pressable style={st.key} onPress={() => send({ kind: 'key', key: 'Tab' })}>
          <Text style={st.keyText}>Tab</Text>
        </Pressable>
        <Pressable style={st.key} onPress={() => send({ kind: 'key', key: 'Enter' })}>
          <Text style={st.keyText}>Enter</Text>
        </Pressable>
      </View>
    </View>
  );
}

type PictureProps = {
  box: { w: number; h: number };
  initial: { current: string | null };
  send: (b: Record<string, unknown>) => void;
  visible: boolean;
};

/**
 * The tab's picture. On the web (which the phones show too) it's one <img> whose src is swapped directly: a
 * browser keeps the old picture up until the new one has decoded, so nothing flashes. A drag scrolls the Mac's
 * page (one scroll per animation frame), a tap clicks; the web view itself never scrolls.
 */
const Picture = forwardRef<{ show: (data: string) => void }, PictureProps>(function Picture(
  { box, initial, send, visible },
  ref,
) {
  const img = useRef<HTMLImageElement | null>(null);
  const [nativeFrame, setNativeFrame] = useState<string | null>(null);
  useImperativeHandle(
    ref,
    () => ({
      show: (data: string) => {
        if (Platform.OS !== 'web') setNativeFrame(data);
        else if (img.current) img.current.src = `data:image/jpeg;base64,${data}`;
      },
    }),
    [],
  );
  useEffect(() => {
    if (initial.current) {
      const d = initial.current;
      initial.current = null;
      if (Platform.OS !== 'web') setNativeFrame(d);
      else if (img.current) img.current.src = `data:image/jpeg;base64,${d}`;
    }
  }, [initial]);

  // Drags and taps (pointer events cover touch, pen and mouse).
  const drag = useRef<{ x: number; y: number; sx: number; sy: number; moved: boolean } | null>(
    null,
  );
  const owed = useRef(0);
  const frame = useRef(0);
  const sendRef = useRef(send);
  sendRef.current = send;
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const el = img.current;
    if (!el) return;
    const frac = (x: number, y: number) => {
      const r = el.getBoundingClientRect();
      return { x: (x - r.left) / r.width, y: (y - r.top) / r.height, r };
    };
    const flush = () => {
      frame.current = 0;
      const dy = Math.round(owed.current);
      owed.current = 0;
      const d = drag.current;
      if (!dy || !d) return;
      const p = frac(d.x, d.y);
      sendRef.current({ kind: 'scroll', dy, x: p.x, y: p.y });
    };
    const down = (e: PointerEvent) => {
      drag.current = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false };
      el.setPointerCapture(e.pointerId);
      e.preventDefault();
    };
    const move = (e: PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 8) return;
      d.moved = true;
      // The page is laid out at the picture's own size, so a picture pixel is a page pixel.
      const r = el.getBoundingClientRect();
      const scale = box.h / (r.height || box.h);
      owed.current += (d.y - e.clientY) * scale;
      d.x = e.clientX;
      d.y = e.clientY;
      if (!frame.current) frame.current = requestAnimationFrame(flush);
      e.preventDefault();
    };
    const up = (e: PointerEvent) => {
      const d = drag.current;
      drag.current = null;
      if (!d) return;
      if (!d.moved) {
        const p = frac(e.clientX, e.clientY);
        if (p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1)
          sendRef.current({ kind: 'tap', x: p.x, y: p.y });
      } else {
        drag.current = d;
        flush();
        drag.current = null;
      }
    };
    const cancel = () => {
      drag.current = null;
      owed.current = 0;
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const p = frac(e.clientX, e.clientY);
      sendRef.current({ kind: 'scroll', dy: Math.round(e.deltaY), x: p.x, y: p.y });
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', cancel);
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', cancel);
      el.removeEventListener('wheel', wheel);
      if (frame.current) cancelAnimationFrame(frame.current);
    };
  }, [box]);

  if (Platform.OS === 'web')
    return (
      <img
        ref={img}
        alt=""
        draggable={false}
        style={{
          width: box.w,
          height: box.h,
          objectFit: 'contain',
          display: 'block',
          touchAction: 'none',
          userSelect: 'none',
          WebkitUserSelect: 'none',
          WebkitTouchCallout: 'none',
          overscrollBehavior: 'none',
          visibility: visible ? 'visible' : 'hidden',
        }}
      />
    );
  // The Expo native build (not shipped; the phones use their own apps): the old picture.
  return nativeFrame ? (
    <Pressable
      style={{ flex: 1 }}
      onPress={(e) =>
        send({
          kind: 'tap',
          x: e.nativeEvent.locationX / box.w,
          y: e.nativeEvent.locationY / box.h,
        })
      }
    >
      <Image
        source={{ uri: `data:image/jpeg;base64,${nativeFrame}` }}
        style={{ width: box.w, height: box.h }}
        resizeMode="contain"
        fadeDuration={0}
      />
    </Pressable>
  ) : null;
});

const st = StyleSheet.create({
  chip: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 999,
    backgroundColor: c.tint,
    maxWidth: 200,
  },
  chipText: { fontFamily: f.ui, fontSize: 14, color: c.ink3 },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: c.rule,
  },
  url: {
    flex: 1,
    fontFamily: f.ui,
    fontSize: 14,
    color: c.ink,
    backgroundColor: c.tint,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  scroll: { position: 'absolute', right: 12, bottom: 12, gap: 8 },
  gone: {
    position: 'absolute',
    left: 12,
    right: 64,
    bottom: 12,
    padding: 10,
    borderRadius: 10,
    backgroundColor: c.surface,
    color: c.red,
  },
  keys: { flexDirection: 'row', gap: 8, paddingHorizontal: 10, paddingBottom: 10 },
  round: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: c.surface,
    alignItems: 'center',
    justifyContent: 'center',
    opacity: 0.9,
  },
  typeBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 10,
    borderTopWidth: 1,
    borderTopColor: c.rule,
  },
  type: {
    flex: 1,
    fontFamily: f.ui,
    fontSize: 15,
    color: c.ink,
    backgroundColor: c.tint,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  key: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: c.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  keyText: { fontFamily: f.medium, fontSize: 14, color: c.ink },
});
