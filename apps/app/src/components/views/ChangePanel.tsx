import { Ionicons } from '@expo/vector-icons';
import type { ViewDetail } from '@lifeos/shared';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { api } from '@/lib/api';
import { c, f } from '@/lib/theme';
import type { Pointed } from '@/lib/viewHost';
import { Composer } from '../Composer';
import { WideButton } from './parts';

/** Say what should change, watch it happen, then compare and keep. Under the page on a phone, beside it on a wide screen. */
export function ChangePanel({
  detail,
  steps,
  trying,
  setTrying,
  pointed,
  unpoint,
  reload,
  say,
  onClose,
}: {
  detail: ViewDetail;
  steps: string[];
  trying: boolean;
  setTrying: (on: boolean) => void;
  pointed: Pointed | null;
  /** Forget what's pointed at. */
  unpoint: () => void;
  reload: () => Promise<unknown>;
  say: (text: string) => void;
  onClose: () => void;
}) {
  const [again, setAgain] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { view, draft, current } = detail;
  const id = view.id;
  // A new version arrived: back to comparing.
  // The hash is what says it's new.
  useEffect(() => setAgain(false), [draft?.hash]);

  const settle = (verb: 'keep' | 'drop') => {
    setBusy(true);
    setError('');
    api
      .settleView(id, verb)
      .then(async () => {
        await reload();
        onClose();
        say(verb === 'keep' ? 'Kept' : 'Back as it was');
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  };
  const review = !view.building && draft && !again ? draft : null;
  // What the agent says it did, then what the view can newly see or do (worked out by LifeOS, not the agent).
  const notes = review ? [review.note, ...(review.changes ?? [])].filter(Boolean) : [];
  return (
    <View style={{ gap: 14 }}>
      <View style={st.head}>
        <Text style={st.title}>
          {view.building
            ? 'Changing it'
            : review
              ? current
                ? 'Your change'
                : 'First version'
              : 'What should change?'}
        </Text>
        <Pressable role="button" aria-label="Close" hitSlop={6} onPress={onClose} style={st.x}>
          <Ionicons name="close" size={18} color={c.ink2} />
        </Pressable>
      </View>
      {error ? <Text style={[st.small, { color: c.red }]}>{error}</Text> : null}
      {view.building ? (
        <>
          <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
            <ActivityIndicator size="small" color={c.ink3} />
            <Text style={[st.body, { flex: 1 }]} aria-live="polite">
              {steps.at(-1) ?? view.step ?? 'Getting started'}
            </Text>
          </View>
          <Text style={st.small}>
            The view keeps working meanwhile. You can close this and come back.
          </Text>
        </>
      ) : review ? (
        <>
          {current ? (
            <View style={st.pick} role="radiogroup" aria-label="Which version to show">
              {([false, true] as const).map((after) => (
                <Pressable
                  key={String(after)}
                  role="radio"
                  aria-checked={trying === after}
                  onPress={() => setTrying(after)}
                  style={[st.side, trying === after && st.sideOn]}
                >
                  <Text style={[st.sideText, trying === after && { color: c.ink }]}>
                    {after ? 'After' : 'Before'}
                  </Text>
                </Pressable>
              ))}
            </View>
          ) : null}
          <View style={st.notes}>
            {(notes.length ? notes : ['Ready to try.']).map((n) => (
              <View key={n} style={{ flexDirection: 'row', gap: 9 }}>
                <View style={st.dot} />
                <Text style={[st.body, { flex: 1, fontSize: 15, lineHeight: 21 }]}>{n}</Text>
              </View>
            ))}
          </View>
          <Text style={st.small}>Have a go. Nothing is sent until you keep it.</Text>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <WideButton label="Change more" quiet onPress={() => setAgain(true)} />
            <WideButton label="Keep" busy={busy} onPress={() => settle('keep')} />
          </View>
          {current ? (
            <Pressable
              role="button"
              disabled={busy}
              onPress={() => settle('drop')}
              style={{ minHeight: 36, alignItems: 'center', justifyContent: 'center' }}
            >
              <Text style={st.drop}>Drop this change</Text>
            </Pressable>
          ) : null}
        </>
      ) : (
        <>
          {pointed ? (
            <View style={st.at}>
              <Ionicons name="locate" size={15} color={c.accent} />
              <Text style={st.atText} numberOfLines={1}>
                {pointed.label}
              </Text>
              <Pressable
                role="button"
                aria-label={`Stop pointing at ${pointed.label}`}
                hitSlop={8}
                onPress={unpoint}
              >
                <Ionicons name="close" size={16} color={c.accent} />
              </Pressable>
            </View>
          ) : trying ? null : (
            <Text style={st.small}>Tap a part of the screen to point at it, or just say.</Text>
          )}
          <Composer
            placeholder={pointed ? 'What about it?' : 'Bigger numbers, add my calendar…'}
            sendLabel="Change"
            draft={`view-${id}`}
            onSend={async (text, files) => {
              setError('');
              try {
                await api.changeView(id, {
                  text,
                  files,
                  ...(pointed ? { pointed: { label: pointed.label, path: pointed.path } } : {}),
                });
              } catch (e) {
                setError((e as Error).message);
                throw e; // The box keeps what was typed.
              }
              if (pointed) unpoint();
              setAgain(false);
              await reload();
            }}
          />
        </>
      )}
    </View>
  );
}

const st = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontFamily: f.head, fontSize: 20, letterSpacing: -0.3, color: c.ink },
  x: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.select,
  },
  body: { fontFamily: f.body, fontSize: 16, lineHeight: 23, color: c.ink2 },
  small: { fontFamily: f.body, fontSize: 14, lineHeight: 20, color: c.ink4 },
  pick: { flexDirection: 'row', backgroundColor: c.tint, borderRadius: 12, padding: 3 },
  side: {
    flex: 1,
    minHeight: 34,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sideOn: { backgroundColor: c.raised, boxShadow: '0px 1px 3px rgba(0,0,0,0.12)' },
  sideText: { fontFamily: f.ui, fontSize: 14, fontWeight: '500', color: c.ink3 },
  notes: { gap: 6, maxHeight: 132, overflow: 'auto' as never },
  dot: { width: 5, height: 5, borderRadius: 3, marginTop: 8, backgroundColor: c.accent },
  drop: { fontFamily: f.ui, fontSize: 15, color: c.ink3 },
  at: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    maxWidth: '100%',
    gap: 8,
    height: 36,
    paddingHorizontal: 13,
    borderRadius: 18,
    backgroundColor: c.hot,
  },
  atText: { fontFamily: f.ui, fontSize: 14, color: c.accent, flexShrink: 1 },
});
