import { Ionicons } from '@expo/vector-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { api, fileUrl } from '@/lib/api';
import { attachToNote, pickFiles } from '@/lib/attach';
import { ago } from '@/lib/format';
import { useLive } from '@/lib/live';
import { hasSections, joinNote, noteHome, splitNote } from '@/lib/notes';
import { c, f } from '@/lib/theme';
import { MenuRow } from './ChatMenu';
import { Sheet } from './Conversation';
import { Markdown } from './Markdown';
import { unnamed } from './NewNotebook';
import { PageEditContext } from './PageEdit';
import { type EditTarget, usePageEditing } from './PageView';
import { Passage } from './Passage';
import { ReadButton } from './Reading';
import { Button, T } from './ui';

type Asking = 'menu' | 'private' | 'open' | 'delete' | null;

/**
 * A note, working like a chat's page: drawn as markdown with its pictures (files beside it), checklists to tick
 * and inputs to fill in. Edit opens it as text (its name, then the rest), saved a moment after you stop typing; a note
 * with sections shows a pencil by each heading first, to rewrite just that one. The menu attaches files, starts a note
 * inside it, and makes a notebook private or open to agents again. A notebook lists the notes in it.
 */
export function NoteView({
  scope,
  slug,
  onBack,
  onOpen,
  onMoved,
  write,
  right,
  beside,
}: {
  scope: string;
  slug: string;
  onBack: () => void;
  /** Another note in the same notebook ("mine/garden~tools"). */
  onOpen: (id: string, how?: { write: boolean }) => void;
  /** It has a new address: it was made private, or isn't any more. */
  onMoved?: (id: string) => void;
  /** Just made: start in the text. */
  write?: boolean;
  /** At the end of its bar. */
  right?: ReactNode;
  /** In the panel beside a view, where the view's notebook is there to open before it's started. */
  beside?: boolean;
}) {
  const qc = useQueryClient();
  const version = useLive((x) => x.notebooksVersion);
  const q = useQuery({
    queryKey: ['note', scope, slug, version],
    queryFn: () => api.note(scope, slug),
    placeholderData: (p) => p,
    retry: false,
  });
  const { notes = [], parent } = q.data ?? {};
  const [all, setAll] = useState(false);
  const unstarted = beside && (q.error as { status?: number } | null)?.status === 404;
  const [mode, setMode] = useState<'read' | 'sections' | 'text'>('read');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [state, setState] = useState<'saved' | 'saving' | 'unsaved'>('saved');
  const [asking, setAsking] = useState<Asking>(null);
  /** What it's doing that takes a moment ("Adding photo.jpg…"); the text waits meanwhile. */
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Typed, and not sent yet. */
  const pending = useRef<string | null>(null);
  const shown = useRef<string | undefined>(undefined);
  shown.current = q.data?.text;

  const refetch = () => {
    void qc.invalidateQueries({ queryKey: ['note', scope, slug] });
    void qc.invalidateQueries({ queryKey: ['notebooks'] });
  };
  const target = useMemo<EditTarget>(
    () => ({
      change: (edit) => api.editNote(scope, slug, edit),
      section: (heading, nth) => api.noteSection(scope, slug, heading, nth),
      saved: () => {
        void qc.invalidateQueries({ queryKey: ['note', scope, slug] });
        void qc.invalidateQueries({ queryKey: ['notebooks'] });
      },
    }),
    [scope, slug, qc],
  );
  const [edit, sectionSheet] = usePageEditing(target, mode === 'sections');
  // Its live blocks and files are its notebook's.
  const home = noteHome(scope, slug);
  const asset = useMemo(() => (p: string) => fileUrl(home, p), [home]);

  /** What it says now, without waiting to fetch it: opening the text again must never start from an older one. */
  const now = (text: string) =>
    qc.setQueryData<Awaited<ReturnType<typeof api.note>>>(['note', scope, slug, version], (d) => ({
      ...d,
      text,
    }));
  /** Sends what's typed and not saved yet; false when it couldn't be. */
  const flush = async () => {
    if (timer.current) clearTimeout(timer.current);
    const t = pending.current;
    if (t === null) return true;
    setState('saving');
    try {
      await api.saveNote(scope, slug, t);
      now(t);
      // More may have been typed since; that has its own turn.
      if (pending.current === t) {
        pending.current = null;
        setState('saved');
      }
      refetch();
      return true;
    } catch {
      setState('unsaved');
      return false;
    }
  };
  const change = (nextTitle: string, nextBody: string) => {
    setTitle(nextTitle);
    setBody(nextBody);
    pending.current = joinNote(nextTitle, nextBody);
    setState('unsaved');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), 800);
  };
  // Leaving by any way (Back, a tab, another note) keeps the last words typed.
  const leave = useRef(flush);
  leave.current = flush;
  useEffect(() => () => void leave.current(), []);

  const show = (t: string) => {
    const s = splitNote(t);
    setTitle(s.title);
    setBody(s.body);
  };
  const wholeNote = () => {
    show(shown.current ?? '');
    setState('saved');
    setMode('text');
  };
  const started = useRef(false);
  useEffect(() => {
    if (!write || started.current || q.data === undefined) return;
    started.current = true;
    show(q.data.text);
    setMode('text');
  }, [write, q.data]);
  const done = async () => {
    if (await flush()) setMode('read');
    else setError('Not saved: LifeOS can’t be reached. Your words are still here.');
  };

  const attach = async () => {
    setError('');
    // First, so the browser takes it as the tap's own doing.
    const files = await pickFiles();
    if (!files.length) return;
    try {
      if (!(await flush())) throw new Error('The note couldn’t be saved first.');
      for (const file of files) {
        setBusy(`Adding ${file.name}…`);
        now(await attachToNote(scope, slug, file));
      }
      // Drawn, so what was added is there to see; in the text it's only its path.
      setMode('read');
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy('');
    refetch();
  };
  const isPrivate = scope === 'private';
  const inside = slug.includes('~');
  /** The note to read aloud. */
  const source = (text: string) => ({
    key: `note:${scope}/${slug}`,
    title: splitNote(text).title || (inside ? 'Note' : 'Notebook'),
    path: `/note/${scope}/${slug}`,
    text,
    private: isPrivate,
  });
  const doing = async (what: string, go: () => Promise<void>) => {
    setAsking(null);
    setError('');
    setBusy(what);
    try {
      await go();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy('');
  };
  const addInside = () =>
    doing('Starting a note…', async () => {
      const n = await api.newNote({ title: unnamed(), within: `${scope}/${slug}` });
      refetch();
      onOpen(n.id, { write: true });
    });
  const setPrivate = (on: boolean) =>
    doing(on ? 'Making it private…' : 'Opening it to agents…', async () => {
      const n = await api.setNotePrivate(scope, slug, on);
      void qc.invalidateQueries({ queryKey: ['notebooks'] });
      (onMoved ?? onOpen)(n.id);
    });
  const remove = () =>
    doing('Deleting…', async () => {
      if (timer.current) clearTimeout(timer.current);
      pending.current = null;
      await api.deleteNote(scope, slug);
      void qc.invalidateQueries({ queryKey: ['notebooks'] });
      onBack();
    });
  const close = () => setAsking(null);
  const empty = !!q.data && !splitNote(q.data.text).body.trim();

  return (
    <View style={{ flex: 1, backgroundColor: c.canvas }}>
      <View style={st.top}>
        <Pressable onPress={onBack} hitSlop={10} accessibilityLabel="Back">
          <Ionicons name="chevron-back" size={24} color={c.ink2} />
        </Pressable>
        {isPrivate ? <Ionicons name="lock-closed" size={14} color={c.ink3} /> : null}
        <T.Dim style={{ flex: 1 }} numberOfLines={1}>
          {`${isPrivate ? 'Private ' : scope === 'shared' ? 'Shared ' : ''}${inside ? 'note' : 'notebook'}`.replace(
            /^./,
            (x) => x.toUpperCase(),
          )}
        </T.Dim>
        {mode === 'text' ? (
          <>
            <T.Dim style={{ fontSize: 12 }}>
              {state === 'saved' ? 'Saved' : state === 'saving' ? 'Saving…' : 'Not saved yet'}
            </T.Dim>
            <Pressable
              role="button"
              hitSlop={10}
              disabled={!!busy}
              accessibilityLabel="Attach photos or files"
              onPress={() => void attach()}
              style={{ marginLeft: 6 }}
            >
              <Ionicons name="attach" size={23} color={c.ink2} />
            </Pressable>
          </>
        ) : null}
        {mode === 'read' && q.data && !empty ? (
          <ReadButton size={21} source={source(q.data.text)} />
        ) : null}
        {mode === 'read' ? (
          <Pressable
            hitSlop={8}
            onPress={() => (hasSections(shown.current ?? '') ? setMode('sections') : wholeNote())}
            disabled={!q.data || !!busy}
            accessibilityLabel="Edit this note"
            style={st.edit}
          >
            <Ionicons name="pencil" size={15} color={c.accent} />
            <Text style={st.action}>Edit</Text>
          </Pressable>
        ) : (
          <Pressable
            hitSlop={8}
            disabled={!!busy}
            onPress={() => void (mode === 'text' ? done() : setMode('read'))}
            style={st.edit}
          >
            <Text style={st.action}>Done</Text>
          </Pressable>
        )}
        {mode === 'read' ? (
          <Pressable
            role="button"
            hitSlop={10}
            accessibilityLabel="More"
            disabled={!q.data || !!busy}
            onPress={() => setAsking('menu')}
            style={{ marginLeft: 8 }}
          >
            <Ionicons name="ellipsis-horizontal" size={20} color={c.ink2} />
          </Pressable>
        ) : null}
        {right}
      </View>
      {mode === 'sections' ? (
        <View style={st.bar}>
          <Ionicons name="pencil" size={16} color={c.accent} />
          <Text style={st.barText}>Edit mode: tap a pencil to change that section.</Text>
          <Pressable hitSlop={8} onPress={wholeNote}>
            <Text style={st.action}>Whole note</Text>
          </Pressable>
        </View>
      ) : null}
      {busy || error ? (
        <View style={st.bar}>
          <Text style={[st.barText, !busy && { color: c.red }]} role="status">
            {busy || error}
          </Text>
          {busy ? null : (
            <Pressable
              role="button"
              hitSlop={10}
              accessibilityLabel="Dismiss"
              onPress={() => setError('')}
            >
              <Ionicons name="close" size={18} color={c.ink3} />
            </Pressable>
          )}
        </View>
      ) : null}
      {mode === 'text' ? (
        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <TextInput
            value={title}
            onChangeText={(t) => change(t, body)}
            editable={!busy}
            placeholder="Name"
            placeholderTextColor={c.ink4}
            accessibilityLabel="Name"
            returnKeyType="next"
            style={st.name}
          />
          <TextInput
            value={body}
            onChangeText={(t) => change(title, t)}
            editable={!busy}
            multiline
            autoFocus
            placeholder="Write here"
            placeholderTextColor={c.ink4}
            textAlignVertical="top"
            accessibilityLabel="Note text"
            style={st.text}
          />
        </KeyboardAvoidingView>
      ) : !q.data ? (
        <Text style={{ padding: 20, color: c.ink4, fontFamily: f.body }}>
          {unstarted ? 'Nothing in here yet.' : (q.error?.message ?? 'Loading…')}
        </Text>
      ) : (
        <ScrollView contentContainerStyle={st.page}>
          {parent ? (
            <Pressable role="link" onPress={() => onOpen(parent.id)} style={st.parent}>
              <Ionicons name="book-outline" size={15} color={c.ink3} />
              <T.Dim numberOfLines={1}>In {parent.title}</T.Dim>
              <Ionicons name="chevron-forward" size={13} color={c.ink3} />
            </Pressable>
          ) : null}
          {notes.length ? (
            <View style={{ paddingBottom: 20 }}>
              {(all ? notes : notes.slice(0, 5)).map((n) => (
                <Pressable
                  key={n.id}
                  role="link"
                  onPress={() => onOpen(n.id)}
                  style={({ pressed }) => [st.sub, pressed && { backgroundColor: c.tint }]}
                >
                  <T.Body style={{ flex: 1, color: c.ink }} numberOfLines={1}>
                    {n.title}
                  </T.Body>
                  <T.Dim>{ago(n.updatedAt)}</T.Dim>
                </Pressable>
              ))}
              {notes.length > 5 && !all ? (
                <Pressable role="button" onPress={() => setAll(true)} style={{ paddingTop: 12 }}>
                  <Text style={st.action}>All {notes.length} notes</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
          <PageEditContext.Provider value={edit}>
            <Passage source={source(q.data.text)}>
              <Markdown text={q.data.text} asset={asset} chatId={home} />
            </Passage>
          </PageEditContext.Provider>
          {empty ? (
            <Pressable role="button" onPress={wholeNote} style={{ paddingVertical: 12 }}>
              <T.Dim>Nothing here yet. Tap to write.</T.Dim>
            </Pressable>
          ) : null}
        </ScrollView>
      )}
      {sectionSheet}
      {asking === 'menu' ? (
        <Sheet open onClose={close}>
          <T.Head>{inside ? 'This note' : 'This notebook'}</T.Head>
          <MenuRow
            icon="attach-outline"
            label="Attach photos or files"
            sub="Up to 30 MB each. They go at the end of the note."
            onPress={() => {
              close();
              void attach();
            }}
          />
          {inside ? null : (
            <MenuRow
              icon="add-outline"
              label="Add a note inside"
              sub="For a notebook that covers several things."
              onPress={() => void addInside()}
            />
          )}
          {scope === 'mine' && !inside && slug !== 'inbox' ? (
            <MenuRow
              icon="lock-closed-outline"
              label="Make private"
              sub="Only you can open it; the AI can’t read it."
              onPress={() => setAsking('private')}
            />
          ) : null}
          {isPrivate && !inside ? (
            <MenuRow
              icon="lock-open-outline"
              label="Let the AI read it"
              sub="It becomes an ordinary notebook of yours."
              onPress={() => setAsking('open')}
            />
          ) : null}
          {slug !== 'inbox' ? (
            <MenuRow icon="trash-outline" label="Delete" onPress={() => setAsking('delete')} />
          ) : null}
        </Sheet>
      ) : null}
      {asking === 'private' ? (
        <Sheet open onClose={close}>
          <T.Head>Make it private?</T.Head>
          <T.Body>
            From now on the AI can’t open, list or search it, or anything in it. It’s encrypted, and
            opens only on your phone and other devices, at home or on Tailscale: not on the Mac
            itself, nor through the outside-home address.
          </T.Body>
          <T.Body>
            What’s past isn’t undone: chats that used it keep what they read, and older versions
            stay in LifeOS’s history on the Mac.
          </T.Body>
          <Button label="Make private" onPress={() => void setPrivate(true)} />
          <Button label="Cancel" kind="plain" onPress={close} />
        </Sheet>
      ) : null}
      {asking === 'open' ? (
        <Sheet open onClose={close}>
          <T.Head>Let the AI read it?</T.Head>
          <T.Body>
            It’s no longer encrypted, and agents can read, search and add to it like your other
            notebooks.
          </T.Body>
          <Button label="Let the AI read it" onPress={() => void setPrivate(false)} />
          <Button label="Keep it private" kind="plain" onPress={close} />
        </Sheet>
      ) : null}
      {asking === 'delete' ? (
        <Sheet open onClose={close}>
          <T.Head>{inside ? 'Delete this note?' : 'Delete this notebook?'}</T.Head>
          {notes.length ? (
            <T.Body>
              {notes.length === 1 ? 'The note' : `The ${notes.length} notes`} in it will go too.
            </T.Body>
          ) : null}
          <Button label="Delete" kind="danger" onPress={() => void remove()} />
          <Button label="Keep" kind="plain" onPress={close} />
        </Sheet>
      ) : null}
    </View>
  );
}

const st = StyleSheet.create({
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 22,
    height: 58,
    borderBottomWidth: 1,
    borderBottomColor: c.rule,
  },
  edit: { flexDirection: 'row', alignItems: 'center', gap: 5, marginLeft: 4 },
  action: { fontFamily: f.medium, fontSize: 14, color: c.accent },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 22,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: c.rule,
  },
  barText: { flex: 1, fontFamily: f.ui, fontSize: 14, color: c.ink2 },
  parent: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingBottom: 14 },
  sub: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 46,
    borderBottomWidth: 1,
    borderBottomColor: c.rule,
  },
  page: {
    paddingHorizontal: 22,
    paddingTop: 24,
    paddingBottom: 120,
    width: '100%',
    maxWidth: 820,
    alignSelf: 'center',
  },
  name: {
    paddingHorizontal: 22,
    paddingTop: 22,
    width: '100%',
    maxWidth: 820,
    alignSelf: 'center',
    fontFamily: f.head,
    fontSize: 26,
    color: c.ink,
    outlineStyle: 'none',
  } as never,
  text: {
    flex: 1,
    padding: 22,
    paddingTop: 12,
    width: '100%',
    maxWidth: 820,
    alignSelf: 'center',
    fontFamily: f.body,
    fontSize: 16,
    lineHeight: 24,
    color: c.ink,
    outlineStyle: 'none',
  } as never,
});
