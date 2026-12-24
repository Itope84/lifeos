import { Ionicons } from '@expo/vector-icons';
import type { ViewDetail } from '@lifeos/shared';
import { useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '@/components/ui';
import { AboutView } from '@/components/views/AboutView';
import { ChangePanel } from '@/components/views/ChangePanel';
import { Making } from '@/components/views/Making';
import {
  glass,
  groundOf,
  mix,
  Over,
  ROOMY,
  Sure,
  useScheme,
  WideButton,
} from '@/components/views/parts';
import { type FrameEvents, type FrameHandle, ViewFrame } from '@/components/views/ViewFrame';
import { ApiError, api } from '@/lib/api';
import { leaveDraft } from '@/lib/drafts';
import { ago } from '@/lib/format';
import { useLive } from '@/lib/live';
import type { Notice, Sheet } from '@/lib/pageHost';
import { openPanel, usePanel, usePanelChat, viewChats } from '@/lib/panel';
import { c, f } from '@/lib/theme';
import { forgetView, type Pointed, type Suggestion } from '@/lib/viewHost';

const NO_STEPS: string[] = [];
const BAR = 54;

export default function ViewScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <LiveView key={id} id={id} />;
}

/**
 * One view: its page edge to edge under a small glass bar, or in a phone-sized frame on a wide screen. The wand changes
 * it (point at a thing, say what you want, compare before and after); ⋯ says what it can see and do.
 */
function LiveView({ id }: { id: string }) {
  usePanelChat(null);
  const theme = useScheme();
  const qc = useQueryClient();
  const safe = useSafeAreaInsets();
  const version = useLive((s) => s.viewsVersion);
  const live = useLive((s) => s.viewSteps[id]) ?? NO_STEPS;
  const [detail, setDetail] = useState<ViewDetail | null>(null);
  const [failed, setFailed] = useState('');
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [panel, setPanel] = useState(320);
  const [trying, setTrying] = useState(false);
  const [changing, setChanging] = useState(false);
  const [about, setAbout] = useState(false);
  const [dropping, setDropping] = useState(false);
  const [busy, setBusy] = useState(false);
  const [drawn, setDrawn] = useState('');
  const [notice, setNotice] = useState<Notice | null>(null);
  const [oldest, setOldest] = useState<string>();
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
  const [pointed, setPointed] = useState<Pointed | null>(null);
  const [broken, setBroken] = useState<{ message: string; at: string } | null>(null);
  const [sheet, setSheet] = useState<(Sheet & { answer: (yes: boolean) => void }) | null>(null);
  const frame = useRef<FrameHandle>(null);
  const answer = useRef<((yes: boolean) => void) | undefined>(undefined);
  const opened = useRef(false);
  const latest = useRef(0);

  const say = useCallback((text: string, bad?: boolean) => setNotice({ text, bad: !!bad }), []);
  const load = useCallback(async () => {
    const n = ++latest.current;
    const first = !opened.current;
    opened.current = true;
    try {
      const d = await api.view(id, theme, first);
      if (n !== latest.current) return;
      setFailed('');
      setDetail(d);
      if (!d.view.building)
        useLive.setState((s) => ({ viewSteps: { ...s.viewSteps, [id]: NO_STEPS } }));
      // A first version has nothing before it: show it as something to try. A change waits to be asked for.
      if (!d.draft) setTrying(false);
      else if (!d.current) setTrying(true);
    } catch (e) {
      if (n !== latest.current) return;
      if (e instanceof ApiError && e.status === 404) {
        forgetView(id);
        setDetail(null);
      }
      setFailed((e as Error).message);
    }
  }, [id, theme]);
  // Fetched again when any view changed.
  useEffect(() => void load(), [load, version]);
  useEffect(() => () => void qc.invalidateQueries({ queryKey: ['view-still', id] }), [qc, id]);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), notice.bad || notice.undo ? 5000 : 2400);
    return () => clearTimeout(t);
  }, [notice]);

  const view = detail?.view;
  const fresh = !view?.version;
  const page = trying ? detail?.draft : detail?.current;
  const slot = page ? `${trying}:${page.hash}` : '';
  // A change that arrives while the panel is open is shown at once.
  const draftHash = detail?.draft?.hash;
  const seen = useRef(draftHash);
  useEffect(() => {
    if (draftHash && draftHash !== seen.current && changing) setTrying(true);
    seen.current = draftHash;
  }, [draftHash, changing]);
  // Another version on screen: what the last one said no longer holds.
  // The version is the trigger.
  useEffect(() => {
    setBroken(null);
    setOldest(undefined);
    setPointed(null);
  }, [slot]);

  const screen = useCallback(async () => (await frame.current?.screen()) ?? '', []);
  // For its chats, however the panel comes to be opened (a link in the view goes straight to a note).
  useEffect(() => usePanel.setState({ screen }), [screen]);
  const on = useMemo<FrameEvents>(
    () => ({
      drawn: () => {},
      confirm: (s) =>
        new Promise((done) => {
          answer.current?.(false);
          answer.current = (yes) => {
            answer.current = undefined;
            setSheet(null);
            done(yes);
          };
          setSheet({ ...s, answer: (yes) => answer.current?.(yes) });
        }),
      notice: setNotice,
      oldest: setOldest,
      suggest: setSuggestion,
      pointed: setPointed,
      broke: (message, at) => setBroken({ message, at }),
      chat: (r) => {
        if (!r.chatId) return;
        if (r.draft) leaveDraft(`chat:${r.chatId}`, r.draft);
        openPanel(r.chatId, { screen });
      },
    }),
    [screen],
  );
  useEffect(() => () => answer.current?.(false), []);

  const roomy = box.width >= ROOMY - 130;
  const back = () => (router.canGoBack() ? router.back() : router.replace('/views'));
  const close = () => {
    setChanging(false);
    setPointed(null);
    if (!fresh) setTrying(false);
  };
  const change = () => setChanging(true);
  const ask = () => openPanel(viewChats(id), { screen });
  const keep = () => {
    setBusy(true);
    api
      .settleView(id, 'keep')
      .then(load)
      .then(() => say('Kept'))
      .catch((e: Error) => say(e.message, true))
      .finally(() => setBusy(false));
  };
  const remember = (s: Suggestion) =>
    api
      .setViewPref(id, s.key, s.value, s.text)
      .then(load)
      .then(() => say('I’ll remember that'))
      .catch((e: Error) => say(e.message, true));
  const fix = (b: { message: string; at: string }) =>
    api
      .changeView(id, {
        text: `This went wrong: ${b.message} (${b.at}). Please fix it.`,
        files: [],
      })
      .then(load)
      .then(change)
      .catch((e: Error) => say(e.message, true));

  const ground = view ? groundOf(view.tint, theme === 'dark') : c.canvas;
  const making = !!detail && !page;
  // While it's being changed on a phone, the whole screen shrinks to sit above the panel.
  const shrunk = changing && !roomy;
  const scale = shrunk
    ? Math.min(0.62, Math.max(0.4, (box.height - safe.top - panel - 26) / box.height))
    : 1;
  const steps = live.length ? live : view?.step ? [view.step] : NO_STEPS;
  const top = roomy ? 12 : safe.top + BAR;
  const foot = (roomy ? 0 : safe.bottom) + (fresh ? 112 : 0);

  const tools = page ? (
    <>
      {fresh ? null : (
        <>
          <Tool
            icon="color-wand-outline"
            label="Change this view"
            on={changing}
            onPress={() => (changing ? close() : change())}
          />
          <Tool icon="chatbubble-outline" label="Chats about this view" onPress={ask} />
        </>
      )}
      <Tool icon="ellipsis-horizontal" label="About this view" onPress={() => setAbout(true)} />
    </>
  ) : null;
  const name = (
    <View style={{ alignItems: 'center', flexShrink: 1 }}>
      <Text style={st.name} numberOfLines={1}>
        {making ? '' : view?.name}
      </Text>
      {trying ? (
        <Text style={st.under}>Trying it out</Text>
      ) : oldest ? (
        <Text style={st.under}>{`From ${since(oldest)}`}</Text>
      ) : null}
    </View>
  );
  const told = notice ? (
    <View style={[st.notice, glass]} aria-live="polite">
      <Text style={[st.noticeText, notice.bad && { color: c.red }]} numberOfLines={3}>
        {notice.text}
      </Text>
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
  ) : null;

  return (
    <View
      style={{
        flex: 1,
        overflow: 'hidden',
        backgroundColor: roomy
          ? c.canvas
          : changing
            ? c.side
            : making
              ? mix(c.accent, 6, c.canvas)
              : ground,
      }}
      onLayout={(e) => setBox(e.nativeEvent.layout)}
    >
      {roomy ? (
        <View style={st.head}>
          <View style={{ width: 130 }}>
            <Tool icon="chevron-back" label="Back" onPress={back} />
          </View>
          <View style={{ flex: 1, alignItems: 'center' }}>{name}</View>
          <View style={st.tools}>{tools}</View>
        </View>
      ) : null}
      <View style={roomy ? st.stage : { flex: 1 }}>
        {page && detail && view && box.height ? (
          <View
            style={[
              roomy ? st.phone : StyleSheet.absoluteFill,
              shrunk && st.small,
              { backgroundColor: ground },
              !roomy &&
                ({
                  transform: shrunk ? `translateY(${safe.top + 10}px) scale(${scale})` : 'none',
                  transformOrigin: '50% 0',
                  transition: 'transform .36s cubic-bezier(.2,.9,.3,1), border-radius .36s',
                } as never),
            ]}
          >
            <View
              style={
                { flex: 1, opacity: drawn === slot ? 1 : 0, transition: 'opacity .16s' } as never
              }
              aria-hidden={drawn !== slot}
            >
              <ViewFrame
                key={`${theme}:${slot}`}
                ref={frame}
                detail={detail}
                page={page}
                trying={trying}
                theme={theme}
                top={top}
                bottom={foot}
                pointing={changing && !trying}
                on={{ ...on, drawn: () => setDrawn(slot) }}
              />
            </View>
            {roomy || changing ? null : (
              <View
                pointerEvents="none"
                style={[
                  st.fade,
                  {
                    height: safe.top + BAR + 8,
                    backgroundImage: `linear-gradient(${ground}, ${mix(ground, 90, 'transparent')} 55%, transparent)`,
                  } as never,
                ]}
              />
            )}
            {roomy && told ? <View style={st.toldRoomy}>{told}</View> : null}
            {changing && !(roomy && fresh) ? null : (
              <View
                style={[st.below, { paddingBottom: 12 + (roomy ? 0 : safe.bottom) }]}
                pointerEvents="box-none"
              >
                {broken ? (
                  <Question
                    text="Something in this view went wrong."
                    yes="Ask for a fix"
                    no="Leave it"
                    answer={(yes) => {
                      setBroken(null);
                      if (yes) void fix(broken);
                    }}
                  />
                ) : null}
                {suggestion ? (
                  <Question
                    text={suggestion.text}
                    yes="Yes"
                    no="No"
                    answer={(yes) => {
                      setSuggestion(null);
                      if (yes) void remember(suggestion);
                    }}
                  />
                ) : null}
                {changing ? null : fresh && trying ? (
                  <View style={[st.first, glass]}>
                    <Text style={st.hint}>Have a go. Nothing is sent until you keep it.</Text>
                    <View style={{ flexDirection: 'row', gap: 10 }}>
                      <Pressable role="button" onPress={() => setDropping(true)} style={st.dropIt}>
                        <Text style={[st.pillText, { color: c.ink3, fontWeight: '400' }]}>
                          Drop
                        </Text>
                      </Pressable>
                      <Pressable
                        role="button"
                        onPress={change}
                        style={[st.pill, { backgroundColor: c.select }]}
                      >
                        <Text style={st.pillText}>Change</Text>
                      </Pressable>
                      <Pressable
                        role="button"
                        disabled={busy}
                        onPress={keep}
                        style={[st.pill, { backgroundColor: c.accent }]}
                      >
                        {busy ? (
                          <ActivityIndicator color={c.onAccent} />
                        ) : (
                          <Text style={[st.pillText, { color: c.onAccent }]}>Keep</Text>
                        )}
                      </Pressable>
                    </View>
                  </View>
                ) : detail.draft && !fresh ? (
                  <Pressable
                    role="button"
                    onPress={() => {
                      setTrying(true);
                      change();
                    }}
                    style={[st.ready, glass]}
                  >
                    <View style={st.dot} />
                    <Text style={st.pillText}>Your change is ready</Text>
                    <Ionicons name="chevron-forward" size={15} color={c.ink3} />
                  </Pressable>
                ) : view.building ? (
                  <Pressable role="button" onPress={change} style={[st.building, glass]}>
                    <ActivityIndicator size="small" color={c.ink3} />
                    <Text style={st.hint} numberOfLines={1}>
                      {steps.at(-1) ?? 'Changing it'}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            )}
          </View>
        ) : detail && making ? (
          <View style={{ flex: 1, paddingTop: roomy ? 0 : safe.top + BAR }}>
            <Making detail={detail} steps={steps} reload={load} />
          </View>
        ) : failed ? (
          <View style={st.failed}>
            <Text style={st.failedText}>{failed}</Text>
            <Button kind="outline" label="Try again" onPress={() => void load()} />
          </View>
        ) : (
          <View style={st.failed}>
            <ActivityIndicator color={c.ink3} />
          </View>
        )}
        {changing && detail ? (
          <View
            style={[
              roomy ? st.beside : [st.under2, { paddingBottom: 14 + safe.bottom }],
              !roomy && { maxHeight: box.height * 0.6 },
            ]}
            onLayout={(e) => setPanel(e.nativeEvent.layout.height)}
          >
            <ChangePanel
              detail={detail}
              steps={steps}
              trying={trying}
              setTrying={setTrying}
              pointed={pointed}
              unpoint={() => {
                setPointed(null);
                frame.current?.repoint();
              }}
              reload={load}
              say={say}
              onClose={close}
            />
          </View>
        ) : null}
      </View>
      {roomy || changing ? null : (
        <View style={[st.bar, { top: safe.top }]} pointerEvents="box-none">
          <View style={[st.capsule, glass]}>
            <Tool icon="chevron-back" label="Back" onPress={back} />
          </View>
          <View style={st.middle} pointerEvents="box-none">
            {told ?? name}
          </View>
          {tools ? (
            <View style={[st.capsule, glass]}>{tools}</View>
          ) : (
            <View style={{ width: 44 }} />
          )}
        </View>
      )}
      {detail ? (
        <AboutView
          open={about}
          onClose={() => setAbout(false)}
          detail={detail}
          page={page}
          reload={load}
          say={say}
          onGone={back}
        />
      ) : null}
      <Sure
        open={dropping}
        title="Drop this view?"
        yes="Drop"
        onClose={() => setDropping(false)}
        onYes={() =>
          api
            .dropView(id)
            .then(() => (forgetView(id), back()))
            .catch((e: Error) => say(e.message, true))
        }
      />
      <Confirm sheet={sheet} />
    </View>
  );
}

const since = (at: string) => {
  const t = ago(at);
  return /^\d+\s?[a-z]+$/.test(t) ? `${t} ago` : t;
};

function Tool({
  icon,
  label,
  on,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  on?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      role="button"
      aria-label={label}
      {...({ title: label } as object)}
      onPress={onPress}
      style={({ pressed }) => [
        st.tool,
        on && { backgroundColor: c.select },
        pressed && { opacity: 0.5 },
      ]}
    >
      <Ionicons name={icon} size={21} color={c.ink} />
    </Pressable>
  );
}

/** A question with two answers, over the page. */
function Question({
  text,
  yes,
  no,
  answer,
}: {
  text: string;
  yes: string;
  no: string;
  answer: (yes: boolean) => void;
}) {
  return (
    <View style={[st.question, glass]}>
      <Text style={st.questionText}>{text}</Text>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Button label={yes} onPress={() => answer(true)} />
        <Button label={no} kind="outline" onPress={() => answer(false)} />
      </View>
    </View>
  );
}

/** LifeOS's own question before something that matters. The page can't draw or press this. */
function Confirm({ sheet }: { sheet: (Sheet & { answer: (yes: boolean) => void }) | null }) {
  return (
    <Over open={!!sheet} onClose={() => sheet?.answer(false)} label={sheet?.title ?? ''}>
      <View style={{ gap: 5 }}>
        <Text style={st.app}>{sheet?.app}</Text>
        <Text style={st.confirm}>{sheet?.title}</Text>
      </View>
      <View>
        {sheet?.rows.map(([k, v], i) => (
          <View key={`${i}-${k}`} style={[st.fact, i > 0 && st.ruled]}>
            <Text style={st.factName}>{k}</Text>
            <Text style={st.factValue} selectable>
              {v}
            </Text>
          </View>
        ))}
      </View>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <WideButton label="Not now" quiet onPress={() => sheet?.answer(false)} />
        <WideButton
          label={sheet?.app === 'Browser' ? 'Open' : 'Confirm'}
          onPress={() => sheet?.answer(true)}
        />
      </View>
    </Over>
  );
}

const st = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', height: 58, paddingHorizontal: 12 },
  tools: { flexDirection: 'row', justifyContent: 'flex-end', width: 130 },
  stage: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 28,
    paddingHorizontal: 24,
    paddingBottom: 24,
  },
  phone: {
    width: 410,
    height: '100%',
    maxHeight: 860,
    borderRadius: 40,
    borderWidth: 1.5,
    borderColor: c.border,
    overflow: 'hidden',
    boxShadow: '0px 10px 40px rgba(0,0,0,0.1)',
  },
  small: {
    borderRadius: 44,
    borderWidth: 2,
    borderColor: c.border,
    overflow: 'hidden',
    boxShadow: '0px 10px 40px rgba(0,0,0,0.16)',
  },
  beside: { width: 370, paddingTop: 14, overflow: 'auto' as never },
  under2: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 20,
    paddingTop: 16,
    borderTopLeftRadius: 30,
    borderTopRightRadius: 30,
    backgroundColor: c.surface,
    boxShadow: '0px -4px 24px rgba(0,0,0,0.1)',
    overflow: 'auto' as never,
  },
  bar: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: BAR,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  capsule: { flexDirection: 'row', borderRadius: 22 },
  tool: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
  },
  middle: { flex: 1, minWidth: 0, alignItems: 'center', justifyContent: 'center' },
  name: { fontFamily: f.ui, fontSize: 15, fontWeight: '600', color: c.ink },
  under: { fontFamily: f.ui, fontSize: 11, color: c.amber },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 38,
    maxWidth: '100%',
    paddingHorizontal: 16,
    paddingVertical: 7,
    borderRadius: 19,
  },
  noticeText: { fontFamily: f.ui, fontSize: 14, lineHeight: 19, color: c.ink, flexShrink: 1 },
  undo: { fontFamily: f.ui, fontSize: 14, fontWeight: '600', color: c.accent },
  toldRoomy: { position: 'absolute', top: 12, left: 16, right: 16, alignItems: 'center' },
  fade: { position: 'absolute', top: 0, left: 0, right: 0 },
  below: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 14,
    gap: 10,
    alignItems: 'center',
  },
  first: {
    alignSelf: 'stretch',
    maxWidth: 480,
    width: '100%',
    marginHorizontal: 'auto',
    padding: 12,
    gap: 10,
    borderRadius: 32,
  },
  hint: { fontFamily: f.ui, fontSize: 13, color: c.ink3, textAlign: 'center', flexShrink: 1 },
  dropIt: { width: 62, height: 46, alignItems: 'center', justifyContent: 'center' },
  pill: { flex: 1, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  pillText: { fontFamily: f.ui, fontSize: 16, fontWeight: '600', color: c.ink },
  ready: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 46,
    paddingHorizontal: 20,
    borderRadius: 23,
  },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: c.accent },
  building: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 38,
    maxWidth: '100%',
    paddingHorizontal: 16,
    borderRadius: 19,
  },
  question: { width: '100%', maxWidth: 480, padding: 18, gap: 12, borderRadius: 26 },
  questionText: { fontFamily: f.body, fontSize: 16, lineHeight: 23, color: c.ink },
  failed: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 40 },
  failedText: {
    fontFamily: f.body,
    fontSize: 16,
    lineHeight: 23,
    color: c.ink2,
    textAlign: 'center',
  },
  app: { fontFamily: f.ui, fontSize: 14, color: c.ink3 },
  confirm: { fontFamily: f.head, fontSize: 24, letterSpacing: -0.4, color: c.ink },
  fact: { flexDirection: 'row', justifyContent: 'space-between', gap: 16, paddingVertical: 11 },
  ruled: { borderTopWidth: 1, borderTopColor: c.rule },
  factName: { fontFamily: f.body, fontSize: 15, lineHeight: 22, color: c.ink3 },
  factValue: {
    fontFamily: f.medium,
    fontSize: 16,
    lineHeight: 22,
    color: c.ink,
    textAlign: 'right',
    flexShrink: 1,
  },
});
