import { Ionicons } from '@expo/vector-icons';
import { type Course, nextChapter, parseCourse } from '@lifeos/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { api, fileUrl, type PageChange } from '@/lib/api';
import { askAbout } from '@/lib/panel';
import { close as closeReading, type Source } from '@/lib/reading';
import { c, f } from '@/lib/theme';
import { Sheet } from './Conversation';
import { AskContext, Markdown } from './Markdown';
import { type PageEdit, PageEditContext } from './PageEdit';
import { Passage } from './Passage';
import { ReadButton } from './Reading';
import { Button, T } from './ui';

type Page = Awaited<ReturnType<typeof api.page>>;

/** A page to read aloud. */
export const pageSource = (chatId: string, title: string, page: Page): Source => ({
  key: `page:${chatId}/${page.name ?? ''}`,
  title: title || 'Page',
  path: `/chat/${chatId}`,
  text: page.text ?? '',
});

/** A chat's page (for Learn, the lesson): the markdown, the other pages as chips, and the lesson's audio. */
export function PageView({
  chatId,
  title,
  page,
  onPick,
  busy,
  editing = false,
}: {
  chatId: string;
  title: string;
  page: Page;
  onPick: (name: string) => void;
  busy?: boolean;
  /** Edit mode: a pencil beside each heading opens that section to rewrite. */
  editing?: boolean;
}) {
  const qc = useQueryClient();
  const name = page.name ?? 'page.md';
  const target = useMemo<EditTarget>(
    () => ({
      change: (edit) => api.editPage(chatId, { name, ...edit }),
      section: (heading, nth) => api.pageSection(chatId, name, heading, nth),
      saved: () => void qc.invalidateQueries({ queryKey: ['page', chatId] }),
    }),
    [chatId, name, qc],
  );
  const [edit, sectionSheet] = usePageEditing(target, editing);
  const scroll = useRef<ScrollView>(null);
  const course = useMemo(
    () => (page.name === 'page.md' && page.text ? parseCourse(page.text) : null),
    [page.name, page.text],
  );
  // Reading progress (0..1) for the lesson, saved as you read; back to where you were on opening.
  const height = useRef({ content: 0, view: 0 });
  const restored = useRef(false);
  const saveAt = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onScroll = (y: number) => {
    if (page.name !== 'page.md') return;
    const { content, view } = height.current;
    const max = content - view;
    if (max <= 0) return;
    const at = Math.min(1, Math.max(0, y / max));
    if (saveAt.current) clearTimeout(saveAt.current);
    saveAt.current = setTimeout(
      () => void api.learnProgress(chatId, Math.round(at * 1000) / 1000),
      1500,
    );
  };
  const restore = () => {
    const p = page.learn?.progress;
    const { content, view } = height.current;
    if (restored.current || page.name !== 'page.md' || !p || p >= 1 || content <= view) return;
    restored.current = true;
    scroll.current?.scrollTo({ y: p * (content - view), animated: false });
  };
  useEffect(() => scroll.current?.scrollTo({ y: 0, animated: false }), [page.name]);
  const learn = page.learn;
  const source = pageSource(chatId, title, page);
  return (
    <View style={{ flex: 1 }}>
      <ScrollView
        ref={scroll}
        onScroll={(e) => onScroll(e.nativeEvent.contentOffset.y)}
        scrollEventThrottle={200}
        onContentSizeChange={(_, h) => {
          height.current.content = h;
          restore();
        }}
        onLayout={(e) => {
          height.current.view = e.nativeEvent.layout.height;
          restore();
        }}
        contentContainerStyle={{
          paddingHorizontal: 22,
          paddingTop: 24,
          gap: 16,
          paddingBottom: 120,
          width: '100%',
          maxWidth: 820,
          alignSelf: 'center',
        }}
      >
        <Text style={st.title}>{title}</Text>
        {learn?.goal && page.name === 'page.md' ? (
          <T.Body style={{ color: c.ink3 }}>{learn.goal}</T.Body>
        ) : null}
        {page.pages.length > 1 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {page.pages.map((p) => (
                <Pressable
                  key={p}
                  onPress={() => onPick(p)}
                  style={[st.chip, p === page.name && { backgroundColor: c.select }]}
                >
                  <Text style={[st.chipText, p === page.name && { color: c.ink }]}>
                    {p === 'page.md' ? 'Lesson' : p.replace(/^pages\//, '').replace(/\.md$/, '')}
                  </Text>
                </Pressable>
              ))}
            </View>
          </ScrollView>
        ) : null}
        {learn?.audio?.[0] && !course ? (
          <Listen url={fileUrl(chatId, `attachments/${learn.audio[0]}`)} />
        ) : null}
        {learn?.gaps?.length && page.name === 'page.md' && !course ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {learn.gaps.map((g) => (
              <View key={g} style={st.gap}>
                <Text style={st.gapText}>{g}</Text>
              </View>
            ))}
          </View>
        ) : null}
        <AskContext.Provider value={askAbout}>
          <Passage ask={askAbout} source={course ? undefined : source} style={{ gap: 16 }}>
            {course ? (
              <CourseView
                chatId={chatId}
                course={course}
                done={learn?.chaptersDone ?? []}
                audio={learn?.audio ?? []}
                busy={!!busy}
              />
            ) : page.text ? (
              <PageEditContext.Provider value={edit}>
                <Markdown text={page.text} chatId={chatId} asset={(p) => fileUrl(chatId, p)} />
              </PageEditContext.Provider>
            ) : (
              <T.Dim>No page yet. Ask for one in the chat.</T.Dim>
            )}
          </Passage>
        </AskContext.Provider>
      </ScrollView>
      {sectionSheet}
    </View>
  );
}

interface SectionDraft {
  heading: string;
  nth: number;
  /** The section as it was when you opened it (null while loading). */
  base: string | null;
  text: string;
  error: string | null;
  saving: boolean;
}

/** Where a page's edits go: a chat's page, or a note (notes work like pages). */
export interface EditTarget {
  change: (edit: PageChange) => Promise<unknown>;
  section: (heading: string, nth: number) => Promise<{ text: string }>;
  /** Fetch the text again after a save. */
  saved: () => void;
}

/**
 * Ticking, filling in and (in edit mode) rewriting a section, for a page or a note: the context for its
 * Markdown, and the section editor sheet to place in the view.
 */
export function usePageEditing(target: EditTarget, editing: boolean): [PageEdit, React.ReactNode] {
  const [section, setSection] = useState<SectionDraft | null>(null);
  const edit = useMemo<PageEdit>(
    () => ({
      editing,
      check: async (text, nth, checked) => {
        await target.change({ check: { text, nth, checked } });
        target.saved();
      },
      input: async (t, value) => {
        await target.change({ input: { ...t, value } });
        target.saved();
      },
      editSection: (heading, nth) => {
        setSection({ heading, nth, base: null, text: '', error: null, saving: false });
        target.section(heading, nth).then(
          (r) => setSection((d) => d && { ...d, base: r.text, text: r.text }),
          (e: Error) => setSection((d) => d && { ...d, error: e.message }),
        );
      },
    }),
    [target, editing],
  );
  const saveSection = async () => {
    if (!section || section.base === null) return;
    setSection({ ...section, saving: true, error: null });
    try {
      await target.change({
        section: {
          heading: section.heading,
          nth: section.nth,
          base: section.base,
          text: section.text,
        },
      });
      setSection(null);
      target.saved();
    } catch (e) {
      setSection({ ...section, saving: false, error: (e as Error).message });
    }
  };
  const reloadSection = () => {
    if (!section) return;
    target.section(section.heading, section.nth).then(
      (r) => setSection({ ...section, base: r.text, text: r.text, error: null }),
      (e: Error) => setSection({ ...section, error: e.message }),
    );
  };
  const sheet = section ? (
    <Sheet open onClose={() => !section.saving && setSection(null)}>
      <T.Head>Edit “{section.heading}”</T.Head>
      {section.base === null && !section.error ? <T.Dim>Loading…</T.Dim> : null}
      {section.base !== null ? (
        <TextInput
          value={section.text}
          onChangeText={(text) => setSection({ ...section, text })}
          multiline
          autoFocus
          style={st.editor}
        />
      ) : null}
      {section.error ? (
        <Text style={st.editError}>
          {section.error}
          {section.base !== null
            ? '. Load the latest version to edit it (your changes will go).'
            : ''}
        </Text>
      ) : null}
      <View style={{ flexDirection: 'row', gap: 10, justifyContent: 'flex-end' }}>
        <Button label="Cancel" kind="plain" onPress={() => setSection(null)} />
        {section.error && section.base !== null ? (
          <Button label="Load latest" kind="outline" onPress={reloadSection} />
        ) : null}
        <Button
          label={section.saving ? 'Saving…' : 'Save'}
          onPress={() => void saveSection()}
          disabled={section.base === null || section.saving || section.text === section.base}
        />
      </View>
    </Sheet>
  ) : null;
  return [edit, sheet];
}

/**
 * A course: the intro, the outline as a checklist, each written chapter as a section that folds away once it's
 * marked done, and a button to have the agent write the next one.
 */
function CourseView({
  chatId,
  course,
  done,
  audio,
  busy,
}: {
  chatId: string;
  course: Course;
  done: number[];
  /** Audio files; a course's are named chNN-… after their chapter. */
  audio: string[];
  busy: boolean;
}) {
  const qc = useQueryClient();
  const [finished, setFinished] = useState(new Set(done));
  useEffect(() => setFinished(new Set(done)), [done]);
  const [open, setOpen] = useState<Record<number, boolean>>({});
  const asset = (p: string) => fileUrl(chatId, p);
  /** A part of the course to read aloud: each is its own, as a chapter is. */
  const part = (key: string, title: string, text: string): Source => ({
    key: `page:${chatId}/${key}`,
    title,
    path: `/chat/${chatId}`,
    text,
  });
  const built = new Set(course.chapters.map((x) => x.n));
  const next = nextChapter(course);
  // Only the chapter you're on starts open: the first written one not yet done.
  const current = course.chapters.find((x) => !finished.has(x.n))?.n;
  const audioFor = (n: number) =>
    audio.find((a) => a.startsWith(`ch${String(n).padStart(2, '0')}-`));
  const toggleDone = async (n: number) => {
    const set = new Set(finished);
    if (set.has(n)) set.delete(n);
    else set.add(n);
    setFinished(set);
    setOpen((o) => ({ ...o, [n]: !set.has(n) }));
    await api.chaptersDone(chatId, [...set]);
    void qc.invalidateQueries({ queryKey: ['page', chatId] });
  };
  return (
    <>
      {course.intro.trim() ? (
        <Passage source={part('intro', 'Introduction', course.intro)}>
          <Markdown text={course.intro} chatId={chatId} asset={asset} />
        </Passage>
      ) : null}
      <View style={st.outline}>
        <Text style={st.outlineHead}>
          Course · {finished.size} of {course.outline.length} chapters done
        </Text>
        {course.outline.map((o) => {
          const isDone = finished.has(o.n);
          const isBuilt = built.has(o.n);
          return (
            <View key={o.n} style={st.outlineRow}>
              <Ionicons
                name={isDone ? 'checkmark-circle' : isBuilt ? 'ellipse-outline' : 'ellipse-outline'}
                size={18}
                color={isDone ? c.accent : isBuilt ? c.ink2 : c.ink4}
              />
              <View style={{ flex: 1 }}>
                <Text style={[st.outlineTitle, !isBuilt && { color: c.ink3 }]}>
                  {o.n}. {o.title}
                </Text>
                {o.about ? <Text style={st.outlineAbout}>{o.about}</Text> : null}
              </View>
            </View>
          );
        })}
      </View>
      {course.chapters.map((ch) => {
        const isDone = finished.has(ch.n);
        const isOpen = open[ch.n] ?? ch.n === current;
        const sound = audioFor(ch.n);
        const chapter = part(`chapter-${ch.n}`, `Chapter ${ch.n}: ${ch.title}`, ch.body);
        return (
          <View key={ch.n} style={st.chapter}>
            <Pressable
              style={st.chapterHead}
              onPress={() => setOpen((o) => ({ ...o, [ch.n]: !isOpen }))}
            >
              <Ionicons
                name={isOpen ? 'chevron-down' : 'chevron-forward'}
                size={18}
                color={c.ink3}
              />
              <Text style={[st.chapterTitle, isDone && { color: c.ink3 }]}>
                Chapter {ch.n}: {ch.title}
              </Text>
              {isDone ? <Ionicons name="checkmark-circle" size={18} color={c.accent} /> : null}
            </Pressable>
            {isOpen ? (
              <View style={{ gap: 16, paddingTop: 8 }}>
                {sound ? (
                  <Listen url={fileUrl(chatId, `attachments/${sound}`)} />
                ) : (
                  <ReadButton label="Read this chapter" source={chapter} />
                )}
                <Passage source={chapter}>
                  <Markdown text={ch.body} chatId={chatId} asset={asset} />
                </Passage>
                <Pressable style={st.doneBtn} onPress={() => void toggleDone(ch.n)}>
                  <Ionicons
                    name={isDone ? 'arrow-undo-outline' : 'checkmark-done-outline'}
                    size={16}
                    color={c.ink2}
                  />
                  <Text style={st.doneText}>
                    {isDone ? 'Not done yet' : `Done with chapter ${ch.n}`}
                  </Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        );
      })}
      {course.rest.trim() ? (
        <Passage source={part('rest', 'After the chapters', course.rest)}>
          <Markdown text={course.rest} chatId={chatId} asset={asset} />
        </Passage>
      ) : null}
      {next ? (
        <Pressable
          style={[st.next, busy && { opacity: 0.6 }]}
          disabled={busy}
          onPress={() =>
            void api.send(
              chatId,
              `Build the next chapter: Chapter ${next.n}, ${next.title}. Add it to page.md after Chapter ${next.n - 1}; leave the earlier chapters as they are.`,
              [],
            )
          }
        >
          <Ionicons name="sparkles-outline" size={18} color={c.onAccent} />
          <Text style={st.nextText}>
            {busy ? 'The agent is working…' : `Next chapter: ${next.title}`}
          </Text>
        </Pressable>
      ) : (
        <T.Dim>That's the whole course.</T.Dim>
      )}
    </>
  );
}

/** The lesson's audio: play, pause, and where you are. */
function Listen({ url }: { url: string }) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState({ at: 0, len: 0 });
  useEffect(() => {
    const stop = () => {
      audio.current?.pause();
      setPlaying(false);
    };
    // One thing talks at a time.
    window.addEventListener?.('lifeos:reading', stop);
    return () => {
      audio.current?.pause();
      window.removeEventListener?.('lifeos:reading', stop);
    };
  }, []);
  if (typeof Audio === 'undefined') return null;
  const toggle = () => {
    if (!audio.current) {
      const a = new Audio(url);
      a.ontimeupdate = () => setPos({ at: a.currentTime, len: a.duration || 0 });
      a.onended = () => setPlaying(false);
      audio.current = a;
    }
    if (playing) audio.current.pause();
    else {
      closeReading();
      void audio.current.play();
    }
    setPlaying(!playing);
  };
  const skip = (s: number) => {
    if (audio.current) audio.current.currentTime = Math.max(0, audio.current.currentTime + s);
  };
  const mmss = (s: number) =>
    `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  return (
    <View style={st.listen}>
      <Pressable onPress={toggle} hitSlop={8}>
        <Ionicons name={playing ? 'pause-circle' : 'play-circle'} size={36} color={c.accent} />
      </Pressable>
      <Pressable onPress={() => skip(-15)} hitSlop={8}>
        <Ionicons name="play-back" size={18} color={c.ink3} />
      </Pressable>
      <Pressable onPress={() => skip(30)} hitSlop={8}>
        <Ionicons name="play-forward" size={18} color={c.ink3} />
      </Pressable>
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={st.chipText}>
          {pos.len ? `${mmss(pos.at)} / ${mmss(pos.len)}` : 'Listen to the lesson'}
        </Text>
        <View style={st.track}>
          <View style={[st.fill, { width: `${pos.len ? (100 * pos.at) / pos.len : 0}%` }]} />
        </View>
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  editor: {
    fontFamily: f.mono,
    fontSize: 14,
    lineHeight: 20,
    color: c.ink,
    minHeight: 220,
    maxHeight: 420,
    borderWidth: 1,
    borderColor: c.ruleStrong,
    borderRadius: 10,
    padding: 12,
    textAlignVertical: 'top',
  },
  editError: { fontFamily: f.body, fontSize: 14, color: c.red },
  outline: { backgroundColor: c.surface, borderRadius: 14, padding: 16, gap: 10 },
  outlineHead: { fontFamily: f.medium, fontSize: 14, color: c.ink3 },
  outlineRow: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  outlineTitle: { fontFamily: f.ui, fontSize: 15, color: c.ink },
  outlineAbout: { fontFamily: f.ui, fontSize: 13, color: c.ink3, marginTop: 2 },
  chapter: { borderTopWidth: 1, borderTopColor: c.rule, paddingTop: 12 },
  chapterHead: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 },
  chapterTitle: { flex: 1, fontFamily: f.head, fontSize: 20, fontWeight: '700', color: c.ink },
  doneBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderColor: c.ruleStrong,
    borderRadius: 999,
    paddingVertical: 8,
    paddingHorizontal: 14,
  },
  doneText: { fontFamily: f.ui, fontSize: 14, color: c.ink2 },
  next: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: c.accent,
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 18,
  },
  nextText: { fontFamily: f.medium, fontSize: 15, color: c.onAccent },
  title: { fontFamily: f.head, fontSize: 26, fontWeight: '700', color: c.ink, letterSpacing: -0.5 },
  gap: {
    borderWidth: 1,
    borderColor: c.ruleStrong,
    borderRadius: 999,
    paddingVertical: 4,
    paddingHorizontal: 10,
  },
  gapText: { fontFamily: f.ui, fontSize: 13, color: c.ink3 },
  chip: { paddingVertical: 6, paddingHorizontal: 12, borderRadius: 999, backgroundColor: c.tint },
  chipText: { fontFamily: f.ui, fontSize: 14, color: c.ink3 },
  listen: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: c.surface,
    borderRadius: 14,
    padding: 10,
  },
  track: { height: 3, backgroundColor: c.select, borderRadius: 2 },
  fill: { height: 3, backgroundColor: c.accent, borderRadius: 2 },
});
