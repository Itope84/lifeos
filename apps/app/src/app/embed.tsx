import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { CardHost } from '@/components/Cards';
import { AskContext, Markdown } from '@/components/Markdown';
import { PageEditContext } from '@/components/PageEdit';
import { api, fileUrl, noteFileUrl } from '@/lib/api';
import { blockChanged } from '@/lib/live';
import { saveSession, useSession } from '@/lib/session';

/**
 * One rich block (a card, a custom block, a diagram, a lesson widget) for the native apps: they show their own
 * markdown but hand these fences to this page in a web view, so every platform draws them with the same code.
 * Everything comes in the hash (never sent to the server): theme, chat, the device's token, the fence as base64url.
 * The page tells the app its height, and passes on "ask in chat" and links.
 */
type Native = { postMessage: (s: string) => void };
const native = (): Native | undefined => {
  const w = window as unknown as {
    LifeOSNative?: { post: (s: string) => void };
    webkit?: { messageHandlers?: { lifeos?: Native } };
  };
  if (w.LifeOSNative) return { postMessage: (s) => w.LifeOSNative?.post(s) };
  return w.webkit?.messageHandlers?.lifeos;
};
/** The app's own word, sent back with each message: a sealed block's frame can reach the bridge too, but not this. */
let word: string | undefined;
const tell = (msg: object) =>
  native()?.postMessage(JSON.stringify(word ? { ...msg, k: word } : msg));

function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  word = p.get('k') ?? undefined;
  // A frame inherits this page's address as its base, sign-in and all: give it one with nothing in it.
  if (typeof document !== 'undefined' && !document.querySelector('base')) {
    const base = document.createElement('base');
    base.href = `${location.origin}/embed`;
    document.head.prepend(base);
  }
  const md = p.get('md') ?? '';
  let text = '';
  try {
    const bin = atob(md.replace(/-/g, '+').replace(/_/g, '/'));
    text = new TextDecoder().decode(Uint8Array.from(bin, (ch) => ch.charCodeAt(0)));
  } catch {
    text = '';
  }
  return {
    text,
    chat: p.get('chat') ?? undefined,
    // The page this block sits on, when it's one you can fill in (the phones' page views pass it).
    page: p.get('page') ?? undefined,
    // Or the note it sits on ("shared/<slug>"): pictures beside the note, inputs saved into it.
    note: /^(mine|shared|private)\/[\w-]+(~[\w-]+)?$/.test(p.get('note') ?? '')
      ? (p.get('note') as string)
      : undefined,
    theme: p.get('theme'),
    token: p.get('t'),
  };
}

export default function Embed() {
  const [h] = useState(readHash);
  const token = useSession((s) => s.token);
  const box = useRef<View>(null);

  useEffect(() => {
    if (h.theme === 'dark' || h.theme === 'light') document.documentElement.dataset.theme = h.theme;
    document.body.style.background = 'transparent';
    document.documentElement.style.background = 'transparent';
    if (h.token && h.token !== token) saveSession({ token: h.token });
  }, [h, token]);

  useEffect(() => {
    const el = box.current as unknown as HTMLElement | null;
    if (!el) return;
    const send = () => tell({ height: Math.ceil(el.getBoundingClientRect().height) });
    const ro = new ResizeObserver(send);
    ro.observe(el);
    send();
    const click = (e: MouseEvent) => {
      const a = (e.target as HTMLElement).closest('a');
      if (a?.href && !a.href.startsWith(location.origin)) {
        e.preventDefault();
        tell({ open: a.href });
      }
    };
    document.addEventListener('click', click, true);
    // Buttons open sites with window.open, which a phone's web view drops: the app opens them instead.
    window.open = ((u?: string | URL) => {
      if (u) tell({ open: new URL(String(u), location.href).href });
      return null;
    }) as typeof window.open;
    return () => {
      ro.disconnect();
      document.removeEventListener('click', click, true);
    };
  }, []);

  // The app has the live link, so it passes on that a live block here changed (set on another device, or remade).
  useEffect(() => {
    const on = (e: Event) =>
      blockChanged((e as CustomEvent<Parameters<typeof blockChanged>[0]>).detail);
    window.addEventListener('lifeos-block', on);
    return () => window.removeEventListener('lifeos-block', on);
  }, []);

  // A card button sent something into the chat: the app shows the chat (on a page it's hidden).
  const host = {
    said: (text: string) => tell({ said: text }),
    haptic: (kind: string) => tell({ haptic: kind }),
  };

  // An input on a page saves itself, then tells the app so it can reload the page.
  const [noteScope, noteSlug] = (h.note ?? '').split('/') as [string, string];
  const edit = h.note
    ? {
        editing: false,
        editSection: () => {},
        check: async () => {},
        input: async (target: { name: string; label: string; nth: number }, value: string) => {
          await api.editNote(noteScope, noteSlug, { input: { ...target, value } });
          tell({ saved: true });
        },
      }
    : h.chat && h.page
      ? {
          editing: false,
          editSection: () => {},
          check: async () => {},
          input: async (target: { name: string; label: string; nth: number }, value: string) => {
            await api.editPage(h.chat as string, { name: h.page, input: { ...target, value } });
            tell({ saved: true });
          },
        }
      : null;
  return (
    <AskContext.Provider value={(text) => tell({ ask: text })}>
      <CardHost.Provider value={host}>
        <PageEditContext.Provider value={edit}>
          <View ref={box} style={{ backgroundColor: 'transparent' }}>
            <Markdown
              text={h.text}
              {...(h.chat ? { chatId: h.chat } : {})}
              {...(h.chat
                ? { asset: (p: string) => fileUrl(h.chat as string, p) }
                : h.note
                  ? { asset: (p: string) => noteFileUrl(noteScope, p) }
                  : {})}
            />
          </View>
        </PageEditContext.Provider>
      </CardHost.Provider>
    </AskContext.Provider>
  );
}
