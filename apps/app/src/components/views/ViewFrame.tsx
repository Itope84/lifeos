import type { ViewChatStart, ViewDetail, ViewPage } from '@lifeos/shared';
import {
  createElement,
  type Ref,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
} from 'react';
import { openLink } from '@/lib/links';
import type { Notice, Sheet } from '@/lib/pageHost';
import { type Pointed, type Suggestion, ViewHost } from '@/lib/viewHost';

export interface FrameEvents {
  drawn(): void;
  confirm(s: Sheet): Promise<boolean>;
  notice(n: Notice): void;
  oldest(at: string | undefined): void;
  suggest(s: Suggestion): void;
  pointed(p: Pointed): void;
  broke(message: string, where: string): void;
  chat(r: ViewChatStart): void;
}
export interface FrameHandle {
  screen(): Promise<string>;
  /** Forget what's pointed at, and wait for another. */
  repoint(): void;
}

/** One version of a view, running in its sealed frame. Mount it with a key per version. */
export function ViewFrame({
  detail,
  page,
  trying,
  theme,
  top,
  bottom,
  pointing,
  on,
  ref,
}: {
  detail: ViewDetail;
  page: ViewPage;
  trying: boolean;
  theme: 'light' | 'dark';
  /** Room to leave for what lies over the page. */
  top: number;
  bottom: number;
  pointing: boolean;
  on: FrameEvents;
  ref?: Ref<FrameHandle>;
}) {
  const frame = useRef<HTMLIFrameElement | null>(null);
  const host = useRef<ViewHost | null>(null);
  const events = useRef(on);
  events.current = on;
  const first = useRef(detail);
  // Only the page's own runtime knows this word, so nothing else in the frame can speak for it.
  const key = useMemo(() => crypto.getRandomValues(new Uint32Array(4)).join('-'), []);
  const doc = useMemo(() => page.doc.replace('LIFEOS_BLOCK_KEY', key), [page.doc, key]);
  const insets = useRef({ top, bottom, pointing });
  insets.current = { top, bottom, pointing };

  // Before the frame can load: its "ready" may come sooner than an ordinary effect would run, and be missed.
  // A new version mounts a new frame.
  useLayoutEffect(() => {
    let lock: WakeLockSentinel | undefined;
    let awake = false;
    const hold = async () => {
      if (!awake || lock || document.visibilityState !== 'visible') return;
      lock = await navigator.wakeLock?.request('screen').catch(() => undefined);
      lock?.addEventListener('release', () => {
        lock = undefined;
      });
      if (!awake) void lock?.release();
    };
    const h = new ViewHost(first.current, page, trying, {
      post: (m) => frame.current?.contentWindow?.postMessage({ lifeosView: 1, ...m }, '*'),
      drawn: () => {
        h.insets(insets.current.top, insets.current.bottom);
        if (insets.current.pointing) h.point(true);
        events.current.drawn();
      },
      confirm: (s) => events.current.confirm(s),
      notice: (n) => events.current.notice(n),
      open: openLink,
      haptic: (kind) => navigator.vibrate?.(kind === 'tick' ? 5 : 12),
      broke: (m, where) => events.current.broke(m, where),
      oldest: (at) => events.current.oldest(at),
      suggest: (s) => events.current.suggest(s),
      pointed: (p) => events.current.pointed(p),
      chat: (r) => events.current.chat(r),
      awake: (yes) => {
        awake = yes;
        if (yes) void hold();
        else void lock?.release();
      },
    });
    host.current = h;
    const hear = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      const m = e.data as { lifeosView?: number; key?: string };
      if (m?.lifeosView === 1 && m.key === key) h.receive(m as Record<string, unknown>);
    };
    const back = () => void hold();
    window.addEventListener('message', hear);
    document.addEventListener('visibilitychange', back);
    return () => {
      window.removeEventListener('message', hear);
      document.removeEventListener('visibilitychange', back);
      awake = false;
      void lock?.release();
      h.close();
    };
  }, []);
  useLayoutEffect(() => host.current?.insets(top, bottom), [top, bottom]);
  useLayoutEffect(() => host.current?.point(pointing), [pointing]);
  // Set or learned elsewhere since.
  useLayoutEffect(() => {
    if (!trying) host.current?.take(detail.rev, detail.state);
    host.current?.heard(detail);
  }, [detail, trying]);
  useImperativeHandle(
    ref,
    () => ({
      screen: () => host.current?.screen() ?? Promise.resolve(''),
      repoint: () => {
        host.current?.point(false);
        host.current?.point(true);
      },
    }),
    [],
  );

  return createElement('iframe', {
    ref: frame,
    sandbox: 'allow-scripts',
    srcDoc: doc,
    title: detail.view.name,
    style: {
      border: 0,
      width: '100%',
      height: '100%',
      display: 'block',
      background: 'transparent',
      colorScheme: theme,
    },
  });
}
