import * as Clipboard from 'expo-clipboard';
import { router } from 'expo-router';
import { createContext, type ReactNode, useContext, useState } from 'react';
import {
  Alert,
  Image,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { chatFileLink, openFile } from '@/lib/files';
import { type CasesModel, lessonBlock, type SimModel, type StepsModel } from '@/lib/lesson';
import { appPath, openLink } from '@/lib/links';
import { c, f } from '@/lib/theme';
import { BLOCKS } from './blocks';
import { Callout } from './Callout';
import { Card } from './Cards';
import { FileCard } from './Files';
import { Picture } from './Images';
import { Cases, Diagram, MathTex, Sim, Steps } from './Lesson';
import { ChatBlock } from './LiveBlock';
import { NewChatCard } from './NewChatCard';
import {
  CheckRow,
  checkItem,
  InputBlock,
  type InputModel,
  PageEditContext,
  parseInput,
  SectionPencil,
} from './PageEdit';

type Block =
  | { t: 'p'; text: string }
  | { t: 'h'; level: number; text: string }
  | { t: 'code'; text: string; lang: string }
  /** A card or block still arriving (its fence isn't closed yet): a placeholder, not raw JSON. */
  | { t: 'pending'; what: string }
  | { t: 'block'; name: string; data: unknown; builtin: boolean }
  | { t: 'card'; data: unknown }
  /** A file the agent hands over. */
  | { t: 'file'; source: string }
  | { t: 'newchat'; source: string }
  | { t: 'list'; ordered: boolean; items: string[] }
  | { t: 'quote'; text: string }
  | { t: 'table'; rows: string[][] }
  | { t: 'rule' }
  /** Something for the person to fill in (```input <name>). */
  | { t: 'input'; model: InputModel }
  | { t: 'callout'; kind: string; title: string; text: string }
  | { t: 'details'; summary: string; text: string }
  | { t: 'check'; question: string; options: CheckOption[]; explain: string }
  | { t: 'image'; alt: string; src: string }
  | { t: 'math'; tex: string }
  | { t: 'mermaid'; src: string }
  | { t: 'steps'; model: StepsModel }
  | { t: 'cases'; model: CasesModel }
  | { t: 'sim'; model: SimModel };

interface CheckOption {
  label: string;
  correct: boolean;
  feedback: string;
}

const attr = (s: string, name: string) =>
  new RegExp(`${name}="([^"]*)"`).exec(s)?.[1] ?? new RegExp(`${name}=(\\S+)`).exec(s)?.[1] ?? '';

/** The `check` blocks in lessons: a question, options with feedback, an explanation. */
function parseCheck(body: string): Extract<Block, { t: 'check' }> {
  const lines = body.split('\n');
  const unq = (v: string) =>
    v
      .trim()
      .replace(/^"(.*)"$/, '$1')
      .replace(/\\"/g, '"');
  let question = '';
  let explain = '';
  const options: CheckOption[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i] ?? '';
    const block = (key: string) => {
      const m = new RegExp(`^${key}:\\s*(.*)$`).exec(l);
      if (!m) return null;
      if ((m[1] ?? '').trim() === '|') {
        const out: string[] = [];
        while (i + 1 < lines.length && /^\s{2,}\S|^\s*$/.test(lines[i + 1] ?? ''))
          out.push((lines[++i] ?? '').trim());
        return out.join(' ').trim();
      }
      return unq(m[1] ?? '');
    };
    const q = block('question');
    if (q !== null) question = q;
    const e = block('explain');
    if (e !== null) explain = e;
    const opt = /^\s*-\s+id:/.test(l);
    if (opt) options.push({ label: '', correct: false, feedback: '' });
    const cur = options[options.length - 1];
    const kv = /^\s+(label|correct|feedback):\s*(.*)$/.exec(l);
    if (cur && kv) {
      if (kv[1] === 'label') cur.label = unq(kv[2] ?? '');
      if (kv[1] === 'correct') cur.correct = (kv[2] ?? '').trim() === 'true';
      if (kv[1] === 'feedback') cur.feedback = unq(kv[2] ?? '');
    }
  }
  return { t: 'check', question, options, explain };
}

/** Enough markdown for chat replies: headings, lists, quotes, code, tables, bold, italics, code and links. */
export function parse(md: string): Block[] {
  const lines = md
    .replace(/\r/g, '')
    .replace(/^---\n[\s\S]*?\n---\n/, '')
    .split('\n');
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    const fence = /^\s*(`{3,}|~{3,})([\w-]*)\s*([\w-]*)/.exec(line);
    if (fence) {
      const body: string[] = [];
      const mark = fence[1] ?? '```';
      const close = new RegExp(`^\\s*${mark[0] === '`' ? '`' : '~'}{${mark.length},}\\s*$`);
      i++;
      while (i < lines.length && !close.test(lines[i] ?? '')) body.push(lines[i++] ?? '');
      const open = i >= lines.length;
      i++;
      const lang = fence[2] ?? '';
      const name = fence[3] ?? '';
      const rich =
        lang === 'card' ||
        lang === 'block' ||
        lang === 'file' ||
        lang === 'newchat' ||
        !!BLOCKS[lang] ||
        ['steps', 'cases', 'sim', 'mermaid', 'check', 'input'].includes(lang);
      if (open && rich) {
        out.push({ t: 'pending', what: lang === 'card' || lang === 'file' ? lang : 'block' });
        continue;
      }
      if (lang === 'file') {
        out.push({ t: 'file', source: body.join('\n') });
        continue;
      }
      if (lang === 'newchat') {
        out.push({ t: 'newchat', source: body.join('\n') });
        continue;
      }
      const lesson =
        lang === 'steps' || lang === 'cases' || lang === 'sim'
          ? lessonBlock(lang, body.join('\n'))
          : null;
      if (lesson && lang === 'steps') out.push({ t: 'steps', model: lesson as StepsModel });
      else if (lesson && lang === 'cases') out.push({ t: 'cases', model: lesson as CasesModel });
      else if (lesson && lang === 'sim') out.push({ t: 'sim', model: lesson as SimModel });
      else if (lang === 'mermaid') out.push({ t: 'mermaid', src: body.join('\n') });
      else if (lang === 'math' || lang === 'latex' || lang === 'tex')
        out.push({ t: 'math', tex: body.join('\n') });
      else if (lang === 'callout')
        out.push({
          t: 'callout',
          kind: attr(line, 'kind'),
          title: attr(line, 'title'),
          text: body.join('\n'),
        });
      else if (lang === 'details')
        out.push({
          t: 'details',
          summary: attr(line, 'summary') || 'Reveal',
          text: body.join('\n'),
        });
      else if (lang === 'check') out.push(parseCheck(body.join('\n')));
      else if (lang === 'input') out.push({ t: 'input', model: parseInput(name, body.join('\n')) });
      else if (lang === 'card') {
        const data = json(body.join('\n'));
        out.push(
          typeof data === 'object' && data
            ? { t: 'card', data }
            : { t: 'code', text: body.join('\n'), lang },
        );
      } else if (lang === 'block') {
        const data = json(body.join('\n'));
        const meta = (data && typeof data === 'object' ? data : {}) as { block?: unknown };
        const nm = name || (typeof meta.block === 'string' ? meta.block : '');
        out.push({ t: 'block', name: nm, data, builtin: false });
      } else if (BLOCKS[lang])
        out.push({ t: 'block', name: lang, data: json(body.join('\n')), builtin: true });
      else out.push({ t: 'code', text: body.join('\n'), lang });
      continue;
    }
    const dm = /^\s*(\$\$|\\\[)/.exec(line);
    if (dm) {
      const end = dm[1] === '$$' ? '$$' : '\\]';
      const first = line.trim().slice(2);
      const body: string[] = [];
      if (first.trimEnd().endsWith(end)) body.push(first.trimEnd().slice(0, -2));
      else {
        body.push(first);
        i++;
        while (i < lines.length && !(lines[i] ?? '').trimEnd().endsWith(end))
          body.push(lines[i++] ?? '');
        body.push((lines[i] ?? '').trimEnd().slice(0, -2));
      }
      i++;
      out.push({ t: 'math', tex: body.join('\n').trim() });
      continue;
    }
    if (/^\s*<details/.test(line)) {
      const summary = /<summary>(.*?)<\/summary>/.exec(line)?.[1] ?? 'Reveal';
      const body: string[] = [];
      i++;
      while (i < lines.length && !/<\/details>/.test(lines[i] ?? '')) body.push(lines[i++] ?? '');
      i++;
      out.push({ t: 'details', summary, text: body.join('\n').trim() });
      continue;
    }
    const img = /^\s*!\[([^\]]*)\]\(([^)\s]+)\)\s*$/.exec(line);
    if (img) {
      out.push({ t: 'image', alt: img[1] ?? '', src: img[2] ?? '' });
      i++;
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      out.push({ t: 'h', level: h[1]?.length ?? 1, text: h[2] ?? '' });
      i++;
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      out.push({ t: 'rule' });
      i++;
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      const rows: string[][] = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i] ?? '')) {
        const cells = (lines[i] ?? '')
          .trim()
          .slice(1, -1)
          .split('|')
          .map((x) => x.trim());
        if (!cells.every((x) => /^:?-+:?$/.test(x))) rows.push(cells);
        i++;
      }
      out.push({ t: 'table', rows });
      continue;
    }
    const li = /^\s*([-*+]|\d+[.)])\s+/;
    if (li.test(line)) {
      const ordered = /^\s*\d/.test(line);
      const items: string[] = [];
      while (
        i < lines.length &&
        (li.test(lines[i] ?? '') || /^\s{2,}(?!```|~~~)\S/.test(lines[i] ?? ''))
      ) {
        const l = lines[i] ?? '';
        if (li.test(l)) items.push(l.replace(li, ''));
        else items[items.length - 1] += ` ${l.trim()}`;
        i++;
      }
      out.push({ t: 'list', ordered, items });
      continue;
    }
    if (/^\s*>/.test(line)) {
      const body: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i] ?? ''))
        body.push((lines[i++] ?? '').replace(/^\s*>\s?/, ''));
      out.push({ t: 'quote', text: body.join('\n') });
      continue;
    }
    const para: string[] = [];
    while (
      i < lines.length &&
      (lines[i] ?? '').trim() &&
      !/^(#{1,6}\s|\s*```|\s*~~~|\s*>|\s*\||\s*\$\$)/.test(lines[i] ?? '') &&
      !li.test(lines[i] ?? '')
    )
      para.push(lines[i++] ?? '');
    // A line nothing above took (a table row still arriving: "| a | b" with no closing pipe) is plain text.
    // Without this the loop never moves on and the app freezes.
    if (!para.length) para.push(lines[i++] ?? '');
    // Wrapped lines join into one paragraph, as in Markdown; a line ending in two spaces or \ keeps its break.
    out.push({
      t: 'p',
      text: para
        .map((l, j) =>
          j === para.length - 1
            ? l
            : / {2,}$|\\$/.test(l)
              ? `${l.replace(/ {2,}$|\\$/, '')}\n`
              : `${l} `,
        )
        .join(''),
    });
  }
  return out;
}

/** A small Copy button in the corner of a code block; says Copied for a moment. */
function CopyCode({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <Pressable
      accessibilityLabel="Copy code"
      hitSlop={8}
      onPress={() => {
        void Clipboard.setStringAsync(text);
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
      style={{ position: 'absolute', top: 6, right: 8 }}
    >
      <Text style={{ fontFamily: f.mono, fontSize: 12, color: c.ink3 }}>
        {done ? 'Copied' : 'Copy'}
      </Text>
    </Pressable>
  );
}

/** Inline marks: **bold**, *italic*, `code`, [text](url), bare links. */
function inline(text: string, base: object, key = 'i'): ReactNode[] {
  const re =
    /(\$\$([^$]+)\$\$|(?<![\\$\w])\$(?=\S)([^$\n]*?[^\s\\$])\$(?![\d$])|\\\((.+?)\\\)|\*\*([^*]+)\*\*|__([^_]+)__|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)|(?<![\w*])\*([^*\n]+)\*(?!\w)|(?<!\w)_([^_\n]+)_(?!\w)|https?:\/\/[^\s)]+)/g;
  const out: ReactNode[] = [];
  let last = 0;
  let n = 0;
  for (const m of text.matchAll(re)) {
    const at = m.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    const k = `${key}-${n++}`;
    const tex = m[2] ?? m[3] ?? m[4];
    if (tex) out.push(<MathTex key={k} tex={tex.trim()} />);
    else if (m[5] ?? m[6])
      out.push(
        <Text key={k} style={{ fontFamily: f.medium, color: c.ink }}>
          {inline(m[5] ?? m[6] ?? '', base, k)}
        </Text>,
      );
    else if (m[7])
      out.push(
        <Text key={k} style={st.inlineCode}>
          {m[7]}
        </Text>,
      );
    else if (m[8] && m[9]) {
      const url = m[9];
      out.push(<Link key={k} url={url} label={m[8]} />);
    } else if (m[10] ?? m[11])
      out.push(
        <Text key={k} style={{ fontStyle: 'italic' }}>
          {m[10] ?? m[11]}
        </Text>,
      );
    else {
      const url = m[0];
      out.push(
        <Text key={k} style={st.link} onPress={() => void Linking.openURL(url)}>
          {url}
        </Text>,
      );
    }
    last = at + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function json(text: string): unknown {
  const t = text.trim();
  if (!t) return null;
  try {
    return JSON.parse(t);
  } catch {
    return t;
  }
}

/**
 * In the Android app a page's text can't report a selection, so a long press on a paragraph offers Ask in chat
 * and Copy instead (pages provide this; elsewhere text stays selectable for copying).
 */
/** The chat whose folder relative links point into. */
const ChatContext = createContext<string | undefined>(undefined);
/** Where relative links point when there's no chat (a note: the files beside it). */
const AssetContext = createContext<((path: string) => string) | undefined>(undefined);

/** A link: a chat file opens as one; app paths ("/browser?open=…") inside LifeOS; anything else in the browser. */
function Link({ url, label }: { url: string; label: string }) {
  const chatId = useContext(ChatContext);
  const asset = useContext(AssetContext);
  const open = () => {
    const file = chatFileLink(url, chatId);
    if (file) void openFile(file);
    else if (url.startsWith('/')) router.push(url as never);
    else if (appPath(url)) openLink(url);
    else if (asset && !/^[a-z][a-z0-9+.-]*:|^#/i.test(url)) void Linking.openURL(asset(url));
    else void Linking.openURL(url);
  };
  return (
    <Text style={st.link} onPress={open}>
      {label}
    </Text>
  );
}

export const AskContext = createContext<((text: string) => void) | null>(null);

/** The long-press menu for a passage in the Android app: ask the agent about it, or copy it. */
function passageMenu(text: string, ask: (text: string) => void) {
  Alert.alert(text.length > 90 ? `${text.slice(0, 90)}…` : text, undefined, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Copy', onPress: () => void Clipboard.setStringAsync(text) },
    { text: 'Ask in chat', onPress: () => ask(text) },
  ]);
}

const plain = (md: string) =>
  md
    .replace(/\*\*|__|`/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .trim();

export function Markdown({
  text,
  asset,
  chatId,
}: {
  text: string;
  /** Turns a relative path in the chat's folder into a URL. */
  asset?: (path: string) => string;
  /** The chat it belongs to (for custom blocks' Keep). */
  chatId?: string | undefined;
}) {
  const outer = useContext(ChatContext);
  const outerAsset = useContext(AssetContext);
  chatId ??= outer;
  const blocks = parse(text);
  const ask = useContext(AskContext);
  const pick = (md: string) =>
    ask && Platform.OS !== 'web'
      ? { onLongPress: () => passageMenu(plain(md), ask), selectable: false }
      : { selectable: true };
  // Nested markdown (quotes, callouts, steps) is read-only: a page edit targets top-level items only.
  const sub = (md: string) => (
    <PageEditContext.Provider value={null}>
      <Markdown text={md} {...(asset ? { asset } : {})} chatId={chatId} />
    </PageEditContext.Provider>
  );
  // Which of the items with the same text this is, as the server counts them (top to bottom).
  const seen = new Map<string, number>();
  const nth = (key: string) => {
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    return n;
  };
  const view = (
    <View style={{ gap: 10 }}>
      {blocks.map((b, i) => {
        const k = String(i);
        switch (b.t) {
          case 'p':
            return (
              <Text key={k} style={st.p} {...pick(b.text)}>
                {inline(b.text, st.p, k)}
              </Text>
            );
          case 'h': {
            const n = nth(`h:${b.text.replace(/\s+/g, ' ').trim()}`);
            return (
              <View key={k} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={[st.h, { flex: 1 }, b.level > 2 && { fontSize: 16 }]} selectable>
                  {inline(b.text, st.h, k)}
                </Text>
                <SectionPencil heading={b.text} nth={n} />
              </View>
            );
          }
          case 'pending':
            return (
              <Text key={k} style={[st.p, { color: c.ink3 }]}>
                {b.what === 'card'
                  ? 'Making a card…'
                  : b.what === 'file'
                    ? 'Adding a file…'
                    : 'Drawing…'}
              </Text>
            );
          case 'code':
            return (
              <View key={k}>
                <ScrollView horizontal style={st.code}>
                  <Text style={st.codeText} selectable>
                    {b.text}
                  </Text>
                </ScrollView>
                <CopyCode text={b.text} />
              </View>
            );
          case 'list':
            return (
              <View key={k} style={{ gap: 4 }}>
                {b.items.map((it, j) => {
                  const box = checkItem(it);
                  if (box)
                    return (
                      <CheckRow
                        key={`${k}-${j}`}
                        item={box}
                        nth={nth(`c:${box.text.replace(/\s+/g, ' ').trim()}`)}
                      >
                        <Text style={st.p} {...pick(box.text)}>
                          {inline(box.text, st.p, `${k}-${j}`)}
                        </Text>
                      </CheckRow>
                    );
                  return (
                    <View key={`${k}-${j}`} style={{ flexDirection: 'row', gap: 8 }}>
                      <Text style={[st.p, { color: c.ink4, minWidth: 14 }]}>
                        {b.ordered ? `${j + 1}.` : '•'}
                      </Text>
                      <Text style={[st.p, { flex: 1 }]} {...pick(it)}>
                        {inline(it, st.p, `${k}-${j}`)}
                      </Text>
                    </View>
                  );
                })}
              </View>
            );
          case 'input':
            return (
              <InputBlock key={k} model={b.model} nth={nth(`i:${b.model.name || b.model.label}`)} />
            );
          case 'quote':
            return (
              <View key={k} style={st.quote}>
                {sub(b.text)}
              </View>
            );
          case 'table':
            return (
              <ScrollView key={k} horizontal>
                <View style={st.table}>
                  {b.rows.map((row, r) => (
                    <View
                      key={`${k}-${r}`}
                      style={[st.tr, r === 0 && { backgroundColor: c.surface }]}
                    >
                      {row.map((cell, ci) => (
                        <Text
                          key={`${k}-${r}-${ci}`}
                          style={[st.td, r === 0 && { fontFamily: f.medium, color: c.ink }]}
                          selectable
                        >
                          {inline(cell, st.td, `${k}-${r}-${ci}`)}
                        </Text>
                      ))}
                    </View>
                  ))}
                </View>
              </ScrollView>
            );
          case 'rule':
            return <View key={k} style={{ height: 1, backgroundColor: c.rule }} />;
          case 'callout':
            return (
              <Callout key={k} kind={b.kind} title={b.title}>
                <Markdown text={b.text} {...(asset ? { asset } : {})} />
              </Callout>
            );
          case 'details':
            return (
              <Details key={k} summary={b.summary} text={b.text} {...(asset ? { asset } : {})} />
            );
          case 'check':
            return <Check key={k} block={b} />;
          case 'file':
            return <FileCard key={k} source={b.source} chatId={chatId} />;
          case 'newchat':
            return <NewChatCard key={k} source={b.source} chatId={chatId} />;
          case 'card':
            return <Card key={k} data={b.data} chatId={chatId} />;
          case 'block': {
            // The iPhone parser drops a block's name from the fence, so allow the data to carry it.
            const meta = (b.data && typeof b.data === 'object' ? b.data : {}) as {
              block?: unknown;
            };
            const name = b.name || (typeof meta.block === 'string' ? meta.block : '');
            const Builtin = b.builtin ? BLOCKS[b.name] : undefined;
            if (Builtin) return <Builtin key={k} data={b.data} />;
            return asset && name ? (
              <ChatBlock
                key={k}
                name={name}
                data={b.data}
                url={asset(`blocks/${name}.html`)}
                chatId={chatId}
              />
            ) : null;
          }
          case 'image': {
            const uri = /^(https?:|data:image\/)/.test(b.src) ? b.src : asset?.(b.src);
            return uri ? <Picture key={k} uri={uri} alt={b.alt} /> : null;
          }
          case 'math':
            return <MathTex key={k} tex={b.tex} display />;
          case 'mermaid':
            return <Diagram key={k} src={b.src} />;
          case 'steps':
            return <Steps key={k} model={b.model} md={sub} />;
          case 'cases':
            return <Cases key={k} model={b.model} md={sub} />;
          case 'sim':
            return <Sim key={k} model={b.model} />;
          default:
            return null;
        }
      })}
    </View>
  );
  return (
    <ChatContext.Provider value={chatId}>
      <AssetContext.Provider value={asset ?? outerAsset}>{view}</AssetContext.Provider>
    </ChatContext.Provider>
  );
}

const st = StyleSheet.create({
  p: { fontFamily: f.body, fontSize: 16, lineHeight: 24, color: c.ink2 },
  h: { fontFamily: f.head, fontSize: 18, lineHeight: 24, color: c.ink, marginTop: 4 },
  inlineCode: {
    fontFamily: f.mono,
    fontSize: 14,
    color: c.ink,
    backgroundColor: c.surface,
  },
  link: { color: c.accent, textDecorationLine: 'underline' },
  code: { backgroundColor: c.surface, borderRadius: 10, padding: 12 },
  codeText: { fontFamily: f.mono, fontSize: 13, lineHeight: 19, color: c.ink2 },
  quote: { borderLeftWidth: 3, borderLeftColor: c.ruleStrong, paddingLeft: 12 },
  calloutTitle: { fontFamily: f.medium, fontSize: 14, color: c.accent },
  details: { borderWidth: 1, borderColor: c.rule, borderRadius: 10, padding: 12, gap: 8 },
  detailsSummary: { fontFamily: f.medium, fontSize: 15, color: c.ink2 },
  check: { backgroundColor: c.surface, borderRadius: 10, padding: 12, gap: 8 },
  option: { borderWidth: 1, borderColor: c.ruleStrong, borderRadius: 10, padding: 10 },
  image: { width: '100%', aspectRatio: 1.6, borderRadius: 8, backgroundColor: c.surface },
  table: { borderWidth: 1, borderColor: c.rule, borderRadius: 8, overflow: 'hidden' },
  tr: {
    flexDirection: 'row',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: c.rule,
  },
  td: {
    fontFamily: f.body,
    fontSize: 14,
    color: c.ink2,
    paddingVertical: 8,
    paddingHorizontal: 10,
    minWidth: 90,
    maxWidth: 220,
  },
});

function Details({
  summary,
  text,
  asset,
}: {
  summary: string;
  text: string;
  asset?: (p: string) => string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <View style={st.details}>
      <Pressable onPress={() => setOpen(!open)} hitSlop={6}>
        <Text style={st.detailsSummary}>
          {open ? '▾' : '▸'} {summary}
        </Text>
      </Pressable>
      {open ? <Markdown text={text} {...(asset ? { asset } : {})} /> : null}
    </View>
  );
}

function Check({ block }: { block: Extract<Block, { t: 'check' }> }) {
  const [picked, setPicked] = useState<number | null>(null);
  const chosen = picked === null ? undefined : block.options[picked];
  return (
    <View style={st.check}>
      <Text style={st.calloutTitle}>Check</Text>
      <Text style={[st.p, { color: c.ink }]}>{block.question}</Text>
      {block.options.map((o, i) => {
        const on = picked === i;
        return (
          <Pressable
            key={o.label}
            onPress={() => setPicked(i)}
            style={[
              st.option,
              on && { borderColor: o.correct ? c.green : c.red },
              picked !== null && o.correct && { borderColor: c.green },
            ]}
          >
            <Text style={[st.p, { fontSize: 15 }]}>{o.label}</Text>
          </Pressable>
        );
      })}
      {chosen ? (
        <Text style={[st.p, { fontSize: 15, color: chosen.correct ? c.green : c.amber }]}>
          {chosen.feedback || (chosen.correct ? 'Right.' : 'Not quite.')}
          {block.explain ? ` ${block.explain}` : ''}
        </Text>
      ) : null}
    </View>
  );
}
