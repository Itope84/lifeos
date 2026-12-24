import { useEffect, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  type StyleProp,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from 'react-native';
import { read, type Source } from '@/lib/reading';
import { c, f } from '@/lib/theme';

interface Can {
  source?: Source | undefined;
  ask?: ((text: string) => void) | undefined;
}

/** What can be done with a highlight inside each passage on the page. */
const passages = new WeakMap<Element, Can>();

/**
 * Words you can highlight and do something with: read aloud from there, or ask about in the chat. One inside another
 * adds to it (a chapter is read by itself, and asked about in the course's chat).
 */
export function Passage({
  source,
  ask,
  style,
  children,
}: Can & { style?: StyleProp<ViewStyle>; children: React.ReactNode }) {
  const ref = useRef<View>(null);
  useEffect(() => {
    if (Platform.OS === 'web' && ref.current)
      passages.set(ref.current as unknown as Element, { source, ask });
  });
  return (
    <View ref={ref} style={style}>
      {children}
    </View>
  );
}

/** The words shown before and after a place, with spaces where one element ends and the next begins. */
function around(el: Element, node: Node, offset: number) {
  let before = '';
  let text = '';
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  // A place can be given as the nth child of an element rather than in some text.
  const at = node.nodeType === Node.TEXT_NODE ? null : (node.childNodes[offset] ?? null);
  for (let n = walk.nextNode(); n && text.length < 4000; n = walk.nextNode()) {
    const words = n.nodeValue ?? '';
    if (n === node) {
      // From the start of the word it's in.
      const inWord = /^[\p{L}\p{N}]/u.test(words.slice(offset));
      const i =
        offset - (inWord ? (/[\p{L}\p{N}]*$/u.exec(words.slice(0, offset))?.[0].length ?? 0) : 0);
      before += ` ${words.slice(0, i)}`;
      text += words.slice(i);
      continue;
    }
    const from = at ?? node;
    const after =
      !!text ||
      from === n ||
      from.contains(n) ||
      !!(from.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING);
    if (after) text += ` ${words}`;
    else before += ` ${words}`;
  }
  return { text: text.slice(0, 4000), before: before.slice(-600) };
}

interface Picked {
  text: string;
  from: { text: string; before: string };
  can: Can;
  top: number;
  left: number;
}

const WIDE = 252;
const NARROW = 132;

/**
 * On the web, what a highlight offers, just above it (below when it's at the top), centred and kept on screen. The
 * phones have the same in the highlight's own menu.
 */
export function PassageBar() {
  const [picked, setPicked] = useState<Picked | null>(null);
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      const s = window.getSelection();
      const text = s?.toString().trim() ?? '';
      if (!s?.rangeCount || text.length < 2) return setPicked(null);
      const range = s.getRangeAt(0);
      const start = range.startContainer;
      const can: Can = {};
      let within: Element | null = null;
      let el = start instanceof Element ? start : start.parentElement;
      for (; el; el = el.parentElement) {
        const here = passages.get(el);
        if (here?.source && !can.source) {
          can.source = here.source;
          within = el;
        }
        can.ask ??= here?.ask;
      }
      if (!can.source && !can.ask) return setPicked(null);
      const r = range.getBoundingClientRect();
      if (r.bottom < 0 || r.top > window.innerHeight) return setPicked(null);
      const w = can.source && can.ask ? WIDE : NARROW;
      setPicked({
        text,
        can,
        from: within ? around(within, start, range.startOffset) : { text: '', before: '' },
        top: r.top > 110 ? r.top - 50 : Math.min(r.bottom + 10, window.innerHeight - 50),
        left: Math.min(Math.max(8, r.left + r.width / 2 - w / 2), window.innerWidth - w - 8),
      });
    };
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(check, 200);
    };
    document.addEventListener('selectionchange', soon);
    // Anything that scrolls, not only the page.
    document.addEventListener('scroll', soon, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('selectionchange', soon);
      document.removeEventListener('scroll', soon, true);
    };
  }, []);
  if (!picked) return null;
  const { source, ask } = picked.can;
  const done = () => {
    window.getSelection()?.removeAllRanges();
    setPicked(null);
  };
  return (
    <View
      style={[
        st.bar,
        { top: picked.top, left: picked.left, width: source && ask ? WIDE : NARROW },
        { position: 'fixed' } as object,
      ]}
    >
      {ask ? (
        <Choice
          label="Ask in chat"
          onPress={() => {
            ask(picked.text);
            done();
          }}
        />
      ) : null}
      {source ? (
        <Choice
          label="Read from here"
          onPress={() => {
            read({ ...source, from: picked.from });
            done();
          }}
        />
      ) : null}
    </View>
  );
}

function Choice({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      role="button"
      onPress={onPress}
      // Pressing it mustn't drop the highlight first.
      {...({ onMouseDown: (e: { preventDefault: () => void }) => e.preventDefault() } as object)}
      style={({ pressed }) => [st.choice, pressed && { backgroundColor: c.tint }]}
    >
      <Text style={st.words}>{label}</Text>
    </Pressable>
  );
}

const st = StyleSheet.create({
  bar: {
    zIndex: 10_000,
    flexDirection: 'row',
    alignItems: 'center',
    padding: 4,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.ruleStrong,
    borderRadius: 8,
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
  choice: { flex: 1, paddingVertical: 9, borderRadius: 5, alignItems: 'center' },
  words: { fontFamily: f.medium, fontSize: 14, color: c.ink },
});
