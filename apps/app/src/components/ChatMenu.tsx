import { Ionicons } from '@expo/vector-icons';
import type { Chat } from '@lifeos/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Alert, Platform, Pressable, StyleSheet, Switch, View } from 'react-native';
import { api } from '@/lib/api';
import { c } from '@/lib/theme';
import { ModelPicker, modelLabel, Sheet } from './Conversation';
import { Button, T } from './ui';

export type ChatDialog = 'menu' | 'model' | 'label' | 'done' | null;

// React Native's Alert does nothing on the web.
const tell = (title: string, why: string) =>
  Platform.OS === 'web' ? window.alert(`${title}: ${why}`) : Alert.alert(title, why);

/** A chat's options, and what they open: on its own screen, on its page, or in the panel beside a view. */
export function ChatMenu({
  chat,
  dialog,
  setDialog,
  page,
  onDone,
  onFiles,
  onNote,
}: {
  chat: Chat;
  dialog: ChatDialog;
  setDialog: (d: ChatDialog) => void;
  /** It has a page, and that's what's showing. */
  page?: { course: boolean; editing: boolean; setEditing: (on: boolean) => void };
  /** It was marked done. */
  onDone: () => void;
  onFiles: () => void;
  /** Its view's notebook ("mine/garden"). */
  onNote: (id: string) => void;
}) {
  const { id, view } = chat;
  const qc = useQueryClient();
  const close = () => setDialog(null);
  const failed = (e: Error) => tell("Couldn't open it", e.message);
  return (
    <>
      {dialog === 'label' && chat.auto ? (
        <AutoLabelDialog
          id={id}
          tier={chat.auto.label?.tier ?? chat.auto.tier ?? 2}
          wait={chat.auto.label?.wait ?? !chat.auto.decided}
          onClose={() => {
            close();
            void qc.invalidateQueries({ queryKey: ['chat', id] });
          }}
        />
      ) : null}
      {dialog === 'done' ? (
        <DoneDialog
          id={id}
          onClose={(done) => {
            close();
            if (done) onDone();
          }}
        />
      ) : null}
      {dialog === 'menu' ? (
        <Sheet open onClose={close}>
          <T.Head>{page ? 'This page' : 'This chat'}</T.Head>
          {page ? (
            <MenuRow
              icon="refresh-outline"
              label="Regenerate the page"
              sub="The agent rewrites it from scratch with what it knows now."
              onPress={() => {
                close();
                void api.send(
                  id,
                  page.course
                    ? 'Regenerate page.md: keep the course outline and the chapters I have marked done (see learn.json), rewrite the other chapters fresh.'
                    : 'Regenerate page.md from scratch: same subject and goal, a fresh and better explanation that uses what we have talked about and my gaps.',
                  [],
                );
              }}
            />
          ) : view ? (
            <>
              <MenuRow
                icon="book-outline"
                label="Notebook"
                sub="What this view's chats keep: the plan, letters, lists, things to remember."
                onPress={() => {
                  close();
                  api.viewChats(view.id).then((v) => onNote(v.note.id), failed);
                }}
              />
              <MenuRow
                icon="document-text-outline"
                label="Make a note"
                sub="Writes this chat up in that notebook: the plan, decisions, steps, what's left."
                onPress={() => {
                  close();
                  void api.send(
                    id,
                    "Write up this chat in a note in this view's notebook: what we are doing, the decisions so far, the steps and what is left. Keep it current from now on.",
                    [],
                  );
                }}
              />
            </>
          ) : chat.kind === 'view' ? null : (
            <MenuRow
              icon="document-text-outline"
              label="Make a page"
              sub="A living page of what matters here: the plan, decisions, steps, what's left."
              onPress={() => {
                close();
                void api.send(
                  id,
                  'Start a page for this chat (page.md): what we are doing, the decisions so far, the steps and what is left. Keep it current from now on.',
                  [],
                );
              }}
            />
          )}
          {page && !page.course ? (
            <MenuRow
              icon="pencil-outline"
              label={page.editing ? 'Stop editing' : 'Edit the page'}
              sub="Shows a pencil beside each section, to change it yourself."
              onPress={() => {
                close();
                page.setEditing(!page.editing);
              }}
            />
          ) : null}
          {page && chat.kind === 'learn' && !page.course ? (
            <MenuRow
              icon="list-outline"
              label="Make it a course"
              sub="An outline of chapters; the agent writes one chapter at a time, when you ask for the next."
              onPress={() => {
                close();
                void api.send(
                  id,
                  'Turn this into a course: plan the whole subject as chapters and rewrite page.md as a course (intro, ## Outline, then ## Chapter 1 from what is already here). Write only Chapter 1 now.',
                  [],
                );
              }}
            />
          ) : null}
          {chat.sessions.length ? (
            <MenuRow
              icon="contract-outline"
              label="Compact the conversation"
              sub={`${chat.context ? `${Math.round((chat.context.tokens / chat.context.limit) * 100)}% full. ` : ''}Earlier messages become a summary so the chat can keep going; the transcript${page ? ' and page stay' : ' stays'} as ${page ? 'they are' : 'it is'}.`}
              onPress={() => {
                close();
                api.compact(id).catch((e: Error) =>
                  // React Native's Alert does nothing on the web.
                  Platform.OS === 'web'
                    ? window.alert(`Couldn't compact: ${e.message}`)
                    : Alert.alert("Couldn't compact", e.message),
                );
              }}
            />
          ) : null}
          <MenuRow
            icon="folder-outline"
            label="Files"
            sub="What the agent made here, and what you attached."
            onPress={() => {
              close();
              onFiles();
            }}
          />
          {chat.status === 'active' ? (
            <MenuRow
              icon="checkmark-done-outline"
              label={chat.kind === 'learn' ? 'Mark as done' : 'Done with this chat'}
              sub="Moves it to Done (Finished in Learning). Reopen brings it back."
              onPress={() => {
                close();
                setDialog('done');
              }}
            />
          ) : (
            <MenuRow
              icon="arrow-undo-outline"
              label="Reopen"
              onPress={async () => {
                close();
                await api.reopen(id);
                void qc.invalidateQueries({ queryKey: ['chat', id] });
              }}
            />
          )}
          {chat.auto ? (
            <MenuRow
              icon="flag-outline"
              label="Auto model: wrong choice"
              sub="Set the level this chat needs, or have Auto decide again from your next message."
              onPress={() => {
                close();
                setDialog('label');
              }}
            />
          ) : null}
          <MenuRow
            icon="hardware-chip-outline"
            label={`Model: ${modelLabel(chat)}`}
            onPress={() => {
              close();
              setDialog('model');
            }}
          />
        </Sheet>
      ) : null}
      <ModelPicker
        open={dialog === 'model'}
        onClose={close}
        engine={chat.engine}
        model={chat.model}
        {...(chat.auto ? { auto: chat.auto } : {})}
        onAuto={async () => {
          close();
          await api.patchChat(id, { auto: true });
          await qc.invalidateQueries({ queryKey: ['chat', id] });
        }}
        onPick={async (engine, model) => {
          close();
          await api.patchChat(id, { engine, model });
          await qc.invalidateQueries({ queryKey: ['chat', id] });
        }}
      />
    </>
  );
}

export function MenuRow({
  icon,
  label,
  sub,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  sub?: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [st.menuRow, pressed && { backgroundColor: c.tint }]}
    >
      <Ionicons name={icon} size={20} color={c.ink2} />
      <View style={{ flex: 1 }}>
        <T.Body style={{ color: c.ink }}>{label}</T.Body>
        {sub ? <T.Dim style={{ fontSize: 13 }}>{sub}</T.Dim> : null}
      </View>
    </Pressable>
  );
}

const LEVELS = [
  { tier: 1, name: 'Quick', sub: 'Lookups, short answers (Sonnet, GPT 6.1 Terra)' },
  { tier: 2, name: 'Normal', sub: 'Most chats (Sonnet 5.5, GPT 6.2 Sol)' },
  { tier: 3, name: 'Hard', sub: 'Real reasoning, specced work (Opus 5.5, GPT 6.3 Astra low)' },
  {
    tier: 4,
    name: 'Hardest',
    sub: 'Broad or loose work, costly system-wide changes (Opus high, Astra)',
  },
] as const;

/** "Auto model: wrong choice": the level this chat needs and whether Auto should wait; re-routes the chat now. */
function AutoLabelDialog({
  id,
  tier: initialTier,
  wait: initialWait,
  onClose,
}: {
  id: string;
  tier: 1 | 2 | 3 | 4;
  wait: boolean;
  onClose: () => void;
}) {
  const [tier, setTier] = useState<1 | 2 | 3 | 4>(initialTier);
  const [wait, setWait] = useState(initialWait);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  return (
    <Sheet open onClose={onClose}>
      <T.Head>Auto model: wrong choice</T.Head>
      <T.Dim style={{ fontSize: 13 }}>
        What this chat needs. It changes the model now and is saved to tune Auto.
      </T.Dim>
      {LEVELS.map((l) => (
        <Pressable
          key={l.tier}
          onPress={() => setTier(l.tier)}
          style={[st.level, tier === l.tier && st.levelOn]}
          accessibilityRole="radio"
          accessibilityState={{ checked: tier === l.tier }}
          accessibilityLabel={`${l.tier} ${l.name}`}
        >
          <Ionicons
            name={tier === l.tier ? 'radio-button-on' : 'radio-button-off'}
            size={20}
            color={tier === l.tier ? c.accent : c.ink3}
          />
          <View style={{ flex: 1 }}>
            <T.Body style={{ color: c.ink }}>
              {l.tier} · {l.name}
            </T.Body>
            <T.Dim style={{ fontSize: 13 }}>{l.sub}</T.Dim>
          </View>
        </Pressable>
      ))}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ flex: 1 }}>
          <T.Body style={{ color: c.ink }}>Wait</T.Body>
          <T.Dim style={{ fontSize: 13 }}>
            More is coming: Auto decides again from your next message. Until then it runs this
            level, at most Normal.
          </T.Dim>
        </View>
        <Switch
          value={wait}
          onValueChange={setWait}
          accessibilityLabel="Wait"
          {...({
            trackColor: { true: c.accent, false: c.select },
            thumbColor: c.ink,
            activeThumbColor: c.ink,
          } as object)}
        />
      </View>
      {err ? <T.Dim style={{ color: c.red }}>{err}</T.Dim> : null}
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Button
          label={busy ? 'Saving…' : 'Save'}
          disabled={busy}
          onPress={async () => {
            setBusy(true);
            try {
              await api.autoLabel(id, tier, wait);
              onClose();
            } catch (e) {
              setErr((e as Error).message);
              setBusy(false);
            }
          }}
        />
        <Button label="Cancel" kind="plain" onPress={onClose} />
      </View>
    </Sheet>
  );
}

/** Finishing a chat: what still needs you, and whether to file what matters into notebooks first. */
function DoneDialog({ id, onClose }: { id: string; onClose: (done: boolean) => void }) {
  const [warnings, setWarnings] = useState<string[] | null>(null);
  const [wrapUp, setWrapUp] = useState(true);
  const [err, setErr] = useState('');
  useEffect(() => {
    api
      .doneCheck(id)
      .then((r) => setWarnings(r.warnings))
      .catch(() => setWarnings([]));
  }, [id]);
  return (
    <Sheet open onClose={() => onClose(false)}>
      <T.Head>Done with this chat?</T.Head>
      {warnings?.map((w) => (
        <View key={w} style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          <Ionicons name="alert-circle-outline" size={18} color={c.red} />
          <T.Body style={{ flex: 1 }}>{w}</T.Body>
        </View>
      ))}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ flex: 1 }}>
          <T.Body style={{ color: c.ink }}>Save what matters first</T.Body>
          <T.Dim style={{ fontSize: 13 }}>
            The agent files decisions, facts and follow-ups into your notebooks and sums up how it
            ended.
          </T.Dim>
        </View>
        <Switch
          value={wrapUp}
          onValueChange={setWrapUp}
          {...({
            trackColor: { true: c.accent, false: c.select },
            thumbColor: c.ink,
            activeThumbColor: c.ink,
          } as object)}
        />
      </View>
      <T.Dim style={{ fontSize: 13 }}>
        It stays in Chats under Done and in search; Reopen brings it back.
      </T.Dim>
      {err ? <T.Dim style={{ color: c.red }}>{err}</T.Dim> : null}
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Button
          label={warnings?.length ? 'Done anyway' : 'Done'}
          disabled={warnings === null}
          onPress={async () => {
            try {
              await api.done(id, wrapUp);
              onClose(true);
            } catch (e) {
              setErr((e as Error).message);
            }
          }}
        />
        <Button label="Cancel" kind="plain" onPress={() => onClose(false)} />
      </View>
    </Sheet>
  );
}

const st = StyleSheet.create({
  level: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: c.rule,
  },
  levelOn: { borderColor: c.accent, backgroundColor: c.tint },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 10,
    paddingHorizontal: 6,
    borderRadius: 10,
  },
});
