import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import {
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { fromFile, type Pickable, type Picked, pickFiles, upload } from '@/lib/attach';
import { dropDraft, useDraft } from '@/lib/drafts';
import { c, f, shape } from '@/lib/theme';
import { holdReload } from '@/lib/update';

export interface ComposerAction {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  onPress: (text: string) => Promise<unknown> | undefined;
}

/**
 * The writing box: attachments (the paperclip, or paste), optional actions that use what you typed
 * (Add task, Learn, New chat), and the send pill. Files upload as they're picked; Send passes their ids.
 */
export function Composer({
  placeholder = 'Ask anything',
  onSend,
  busy,
  onStop,
  big,
  actions,
  sendLabel = 'Send',
  attach = true,
  quote,
  onClearQuote,
  draft,
}: {
  /** Keeps what's typed in this browser under this name until it's sent (none: not kept). */
  draft?: string;
  /** A passage being asked about (highlighted on a page): shown above the box, sent as a quote before the text. */
  quote?: string | null;
  onClearQuote?: () => void;
  placeholder?: string;
  onSend: (text: string, files: string[]) => Promise<unknown> | undefined;
  /** Show the paperclip (and take pasted files). */
  attach?: boolean;
  busy?: boolean;
  onStop?: () => void;
  big?: boolean;
  actions?: ComposerAction[];
  sendLabel?: string;
}) {
  const narrow = useWindowDimensions().width < 640;
  const [text, setText] = useDraft(draft);
  const [grow, setGrow] = useState(MIN_INPUT);
  const [sending, setSending] = useState(false);
  const [files, setFiles] = useState<Picked[]>([]);
  const box = useRef<View>(null);
  const input = useRef<TextInput>(null);
  useEffect(() => {
    if (quote) input.current?.focus();
  }, [quote]);
  const attached = files.length > 0;
  useEffect(() => (attached ? holdReload() : undefined), [attached]);
  const add = (list: Pickable[]) => {
    for (const file of list) {
      const key = Math.random().toString(36).slice(2);
      const preview = !file.type.startsWith('image/')
        ? undefined
        : file.file
          ? URL.createObjectURL(file.file)
          : file.uri;
      setFiles((fs) => [
        ...fs,
        { key, name: file.name, mime: file.type, size: file.size, ...(preview ? { preview } : {}) },
      ]);
      upload(file)
        .then((id) => setFiles((fs) => fs.map((x) => (x.key === key ? { ...x, id } : x))))
        .catch((e: Error) =>
          setFiles((fs) => fs.map((x) => (x.key === key ? { ...x, error: e.message } : x))),
        );
    }
  };
  // Paste a screenshot or a file straight into the box (web).
  useEffect(() => {
    if (!attach || Platform.OS !== 'web') return;
    const el = box.current as unknown as HTMLElement | null;
    if (!el?.addEventListener) return;
    const onPaste = (e: ClipboardEvent) => {
      const got = Array.from(e.clipboardData?.files ?? []).map(fromFile);
      if (got.length) {
        e.preventDefault();
        add(got);
      }
    };
    el.addEventListener('paste', onPaste);
    return () => el.removeEventListener('paste', onPaste);
  });
  const uploading = files.some((x) => !x.id && !x.error);
  const ready = files.filter((x) => x.id).map((x) => x.id as string);
  const run = async (fn: (t: string, files: string[]) => Promise<unknown> | undefined) => {
    const typed = text.trim();
    const t = quote ? withQuote(quote, typed) : typed;
    if ((!t && !ready.length) || sending || uploading) return;
    setSending(true);
    try {
      await fn(t, ready);
      dropDraft(draft);
      setText('');
      setGrow(MIN_INPUT);
      setFiles([]);
      onClearQuote?.();
    } finally {
      setSending(false);
    }
  };
  const canSend = (!!text.trim() || !!quote || ready.length > 0) && !sending && !uploading;
  const canAct = !!text.trim() && !sending;
  return (
    <View ref={box} style={[st.box, big && st.big]}>
      {files.length ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {files.map((x) => (
              <View key={x.key} style={[st.file, x.error && { borderColor: c.red }]}>
                {x.preview ? (
                  <Image source={{ uri: x.preview }} style={st.thumb} />
                ) : (
                  <Ionicons name="document-outline" size={18} color={c.ink3} />
                )}
                <View style={{ maxWidth: 140 }}>
                  <Text style={st.fileName} numberOfLines={1}>
                    {x.name}
                  </Text>
                  <Text style={[st.fileMeta, x.error && { color: c.red }]} numberOfLines={1}>
                    {x.error ?? (x.id ? size(x.size) : 'Uploading…')}
                  </Text>
                </View>
                <Pressable
                  onPress={() => setFiles((fs) => fs.filter((y) => y.key !== x.key))}
                  hitSlop={8}
                  accessibilityLabel={`Remove ${x.name}`}
                >
                  <Ionicons name="close" size={16} color={c.ink3} />
                </Pressable>
              </View>
            ))}
          </View>
        </ScrollView>
      ) : null}
      {quote ? (
        <View style={st.quote}>
          <View style={st.quoteBar} />
          <Text style={st.quoteText} numberOfLines={4}>
            {quote}
          </Text>
          <Pressable onPress={onClearQuote} hitSlop={8} accessibilityLabel="Remove the quote">
            <Ionicons name="close" size={16} color={c.ink3} />
          </Pressable>
        </View>
      ) : null}
      <TextInput
        ref={input}
        value={text}
        onChangeText={setText}
        placeholder={placeholder}
        placeholderTextColor={c.ink4}
        multiline
        numberOfLines={2}
        // At least two lines, growing with the text up to the cap; Enter is a new line.
        onContentSizeChange={(e) => setGrow(e.nativeEvent.contentSize.height)}
        style={[
          st.input,
          big && { fontSize: 17 },
          { height: Math.min(200, Math.max(MIN_INPUT, grow)) },
        ]}
        onKeyPress={(e) => {
          // On a laptop keyboard Ctrl/Cmd+Enter sends; Enter alone is a new line.
          const ne = e.nativeEvent as { key: string; metaKey?: boolean; ctrlKey?: boolean };
          if (ne.key === 'Enter' && (ne.metaKey || ne.ctrlKey) && typeof document !== 'undefined') {
            e.preventDefault();
            void run(onSend);
          }
        }}
      />
      <View style={st.actions}>
        {attach ? (
          <Pressable
            onPress={async () => add(await pickFiles())}
            style={st.icon}
            hitSlop={8}
            accessibilityLabel="Attach files"
          >
            <Ionicons name="attach" size={22} color={c.ink3} />
          </Pressable>
        ) : null}
        <View style={{ flex: 1 }} />
        {actions?.map((a) => (
          <Pressable
            key={a.label}
            onPress={() => run((t) => a.onPress(t))}
            disabled={!canAct}
            style={({ pressed }) => [st.action, pressed && { opacity: 0.7 }]}
          >
            <Ionicons name={a.icon} size={narrow ? 20 : 17} color={canAct ? c.ink2 : c.ink4} />
            {narrow ? null : (
              <Text style={[st.actionText, !canAct && { color: c.ink4 }]}>{a.label}</Text>
            )}
          </Pressable>
        ))}
        {busy && onStop ? (
          <Pressable onPress={onStop} style={[st.pill, st.stop]} hitSlop={6}>
            <Ionicons name="stop" size={14} color={c.ink} />
            <Text style={[st.pillText, { color: c.ink }]}>Stop</Text>
          </Pressable>
        ) : null}
        <Pressable
          onPress={() => run(onSend)}
          disabled={!canSend}
          style={[st.pill, !canSend && { opacity: 0.55 }]}
          hitSlop={6}
        >
          <Ionicons name="arrow-up" size={16} color={c.onAccent} />
          <Text style={st.pillText}>{sendLabel}</Text>
        </Pressable>
      </View>
    </View>
  );
}

/** The passage as a markdown quote, then the question (or a plain ask to explain it). */
export function withQuote(quote: string, question: string) {
  const q = quote
    .trim()
    .split('\n')
    .map((l) => `> ${l}`.trimEnd())
    .join('\n');
  return `${q}\n\n${question || 'Explain this part.'}`;
}

/** Two lines of text. */
const MIN_INPUT = 48;

const size = (n: number) =>
  n < 1024
    ? `${n} B`
    : n < 1024 * 1024
      ? `${Math.round(n / 1024)} KB`
      : `${(n / 1048576).toFixed(1)} MB`;

const st = StyleSheet.create({
  file: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: c.rule,
    borderRadius: 12,
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
  quote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    backgroundColor: c.tint,
    borderRadius: 10,
    padding: 10,
  },
  quoteBar: { width: 3, alignSelf: 'stretch', borderRadius: 2, backgroundColor: c.accent },
  quoteText: { flex: 1, fontFamily: f.ui, fontSize: 14, lineHeight: 20, color: c.ink2 },
  thumb: { width: 32, height: 32, borderRadius: 6, backgroundColor: c.surface },
  fileName: { fontFamily: f.ui, fontSize: 13, color: c.ink2 },
  fileMeta: { fontFamily: f.ui, fontSize: 11, color: c.ink4 },
  box: {
    backgroundColor: c.card,
    borderColor: c.border,
    borderWidth: shape.bw,
    borderRadius: 22,
    paddingHorizontal: 18,
    paddingTop: 14,
    paddingBottom: 10,
    gap: 10,
  },
  big: { paddingHorizontal: 18, paddingTop: 14, paddingBottom: 10, borderRadius: 22 },
  input: {
    fontFamily: f.body,
    fontSize: 16,
    lineHeight: 24,
    color: c.ink,
    maxHeight: 200,
    padding: 0,
    outlineStyle: 'none',
  } as never,
  actions: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  icon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 999,
  },
  actionText: { fontFamily: f.ui, fontSize: 15, fontWeight: '500', color: c.ink2 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: c.accent,
    borderRadius: 999,
    paddingVertical: 9,
    paddingHorizontal: 16,
    marginLeft: 4,
  },
  stop: { backgroundColor: c.select },
  pillText: { fontFamily: f.ui, fontSize: 15, fontWeight: '600', color: c.onAccent },
});
