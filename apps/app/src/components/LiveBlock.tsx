import type { LiveBlock as Block } from '@lifeos/shared';
import {
  createElement,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { ApiError, api } from '@/lib/api';
import { BlockHost } from '@/lib/blockHost';
import { openLink } from '@/lib/links';
import { useLive } from '@/lib/live';
import type { Notice, Sheet } from '@/lib/pageHost';
import { c, f, scheme } from '@/lib/theme';
import { CardHost } from './Cards';
import { CustomBlock } from './CustomBlock';
import { T } from './ui';
import { useScheme } from './views/parts';

/**
 * A block a chat's agent made (```block <name>). A live block is drawn with the views' kit, keeps what's set in it and
 * can use apps; an older one is a single sealed HTML file (CustomBlock).
 */
export function ChatBlock({
  name,
  data,
  url,
  chatId,
}: {
  name: string;
  data: unknown;
  url: string;
  chatId?: string | undefined;
}) {
  const theme = useScheme();
  const tick = useLive((s) => s.blocks[`${chatId}/${name}`]);
  const [block, setBlock] = useState<Block | 'old' | null>(null);
  const [err, setErr] = useState('');
  const [again, setAgain] = useState(0);
  const pages = tick?.pages ?? 0;
  // Fetched afresh for a new version (pages) and Try again.
  useEffect(() => {
    if (!chatId || Platform.OS !== 'web') return setBlock('old');
    let gone = false;
    api
      .liveBlock(chatId, name, theme)
      .then((b) => !gone && (setErr(''), setBlock(b)))
      .catch((e: Error) => {
        if (gone) return;
        if (e instanceof ApiError && e.status === 404) setBlock('old');
        else setErr(e.message);
      });
    return () => {
      gone = true;
    };
  }, [chatId, name, theme, pages, again]);
  if (block === 'old') return <CustomBlock name={name} data={data} url={url} chatId={chatId} />;
  if (err && !block)
    return (
      <Pressable onPress={() => setAgain((n) => n + 1)}>
        <T.Dim>{`${err} Tap to try again.`}</T.Dim>
      </Pressable>
    );
  if (!block || !chatId)
    return <View style={{ height: lastHeight(`${chatId}/${name}`) }} aria-label="Loading" />;
  return <Live key={block.hash} block={block} given={data} chatId={chatId} rev={tick?.rev ?? 0} />;
}

/** How tall it was last time, so the chat doesn't jump while it draws. */
const HEIGHTS = 'lifeos.blockheight.';
const lastHeight = (k: string) =>
  Platform.OS === 'web' ? Number(localStorage.getItem(HEIGHTS + k)) || 120 : 120;

function Live({
  block,
  given,
  chatId,
  rev,
}: {
  block: Block;
  given: unknown;
  chatId: string;
  rev: number;
}) {
  const id = `${chatId}/${block.name}`;
  const around = useContext(CardHost);
  const outer = useRef(around);
  outer.current = around;
  const frame = useRef<HTMLIFrameElement | null>(null);
  const host = useRef<BlockHost | null>(null);
  const [height, setHeight] = useState(() => lastHeight(id));
  const [sheet, setSheet] = useState<(Sheet & { answer: (yes: boolean) => void }) | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [broken, setBroken] = useState('');
  // Only the block's own runtime knows this word, so nothing else in the frame can speak for it.
  const key = useMemo(() => crypto.getRandomValues(new Uint32Array(4)).join('-'), []);
  const doc = useMemo(() => block.doc.replace('LIFEOS_BLOCK_KEY', key), [block.doc, key]);
  const data = JSON.stringify(given ?? null);
  const latest = useRef(block);
  latest.current = block;
  const [kept, setKept] = useState(block.kept ? null : 'Keep this block');

  // Before the frame can load: its "ready" may come sooner than an ordinary effect would run, and be missed.
  useLayoutEffect(() => {
    let answer: ((yes: boolean) => void) | undefined;
    const h = new BlockHost(chatId, latest.current, JSON.parse(data), {
      post: (m) => frame.current?.contentWindow?.postMessage({ lifeosView: 1, ...m }, '*'),
      height: (x) => {
        const next = Math.min(4000, Math.max(24, x));
        setHeight(next);
        localStorage.setItem(HEIGHTS + id, String(next));
      },
      confirm: (s) =>
        new Promise((done) => {
          answer?.(false);
          answer = (yes) => {
            answer = undefined;
            setSheet(null);
            done(yes);
          };
          setSheet({ ...s, answer });
        }),
      notice: setNotice,
      sent: (text) => outer.current.said?.(text),
      open: openLink,
      haptic: (kind) => outer.current.haptic?.(kind),
      broke: setBroken,
    });
    host.current = h;
    const on = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      const m = e.data as { lifeosView?: number; key?: string };
      if (m?.lifeosView === 1 && m.key === key) h.receive(m as Record<string, unknown>);
    };
    window.addEventListener('message', on);
    return () => {
      window.removeEventListener('message', on);
      answer?.(false);
      h.close();
    };
  }, [chatId, data, id, key]);
  useEffect(() => host.current?.take(block.rev, block.state), [block]);

  // Set on another device, or by the agent.
  useEffect(() => {
    if (!rev || host.current?.knows(rev)) return;
    api
      .liveBlock(chatId, block.name, scheme())
      .then((b) => host.current?.take(b.rev, b.state))
      .catch(() => {});
  }, [rev, chatId, block.name]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), notice.bad || notice.undo ? 5000 : 2400);
    return () => clearTimeout(t);
  }, [notice]);

  return (
    <View style={{ gap: 10 }}>
      {createElement('iframe', {
        key: data,
        ref: frame,
        sandbox: 'allow-scripts',
        srcDoc: doc,
        title: block.title,
        style: {
          border: 0,
          width: '100%',
          height,
          display: 'block',
          background: 'transparent',
          colorScheme: scheme(),
        },
      })}
      {sheet ? (
        <View style={st.sheet} role="alertdialog" aria-label={sheet.title}>
          <T.Head style={{ fontSize: 17 }}>{sheet.title}</T.Head>
          {sheet.rows.map(([k, v], i) => (
            <View key={`${i}-${k}`} style={st.row}>
              <Text style={st.k}>{k}</Text>
              <Text style={st.v} selectable>
                {v}
              </Text>
            </View>
          ))}
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 6 }}>
            <Pressable role="button" onPress={() => sheet.answer(false)} style={st.no}>
              <Text style={st.noText}>Not now</Text>
            </Pressable>
            <Pressable role="button" onPress={() => sheet.answer(true)} style={st.yes}>
              <Text style={st.yesText}>{sheet.app === 'Browser' ? 'Open' : 'Yes, do it'}</Text>
            </Pressable>
          </View>
        </View>
      ) : null}
      {notice ? (
        <View style={st.notice} aria-live="polite">
          <Text style={[st.note, notice.bad && { color: c.red }]}>{notice.text}</Text>
          {notice.undo ? (
            <Pressable
              role="button"
              hitSlop={12}
              onPress={() => {
                notice.undo?.();
                setNotice(null);
              }}
            >
              <Text style={st.undo}>Undo</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {broken ? (
        <Pressable
          role="button"
          onPress={() => {
            const text = `The live block "${block.name}" stopped working: ${broken}. Please fix it.`;
            api
              .send(chatId, text)
              .then(() => (setBroken(''), around.said?.(text)))
              .catch((e: Error) => setNotice({ text: e.message, bad: true }));
          }}
        >
          <Text style={[st.note, { color: c.red }]}>
            Something in this block isn’t working. <Text style={st.undo}>Ask for a fix</Text>
          </Text>
        </Pressable>
      ) : null}
      {kept ? (
        <Pressable
          role="button"
          hitSlop={8}
          style={{ alignSelf: 'flex-start' }}
          onPress={() =>
            api
              .keepBlock(chatId, block.name)
              .then(() => setKept('Kept in the block library.'))
              .catch((e: Error) => setKept(e.message))
          }
        >
          <Text style={st.keep}>{kept}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const st = StyleSheet.create({
  sheet: {
    backgroundColor: c.card,
    borderColor: c.border,
    borderWidth: 1,
    borderRadius: 18,
    padding: 16,
    gap: 8,
  },
  row: { flexDirection: 'row', gap: 12 },
  k: { fontFamily: f.ui, fontSize: 14, lineHeight: 20, color: c.ink3, minWidth: 84 },
  v: { fontFamily: f.body, fontSize: 15, lineHeight: 20, color: c.ink, flex: 1 },
  no: {
    flex: 1,
    minHeight: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.tint,
  },
  noText: { fontFamily: f.ui, fontSize: 16, color: c.ink },
  yes: {
    flex: 1,
    minHeight: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.accent,
  },
  yesText: { fontFamily: f.ui, fontSize: 16, color: c.onAccent },
  notice: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 22 },
  note: { fontFamily: f.ui, fontSize: 14, lineHeight: 20, color: c.ink3, flexShrink: 1 },
  keep: { fontFamily: f.ui, fontSize: 13, color: c.ink4 },
  undo: { fontFamily: f.ui, fontSize: 14, color: c.accent },
});
