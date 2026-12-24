import { Ionicons } from '@expo/vector-icons';
import type { ChatItem, EngineId } from '@lifeos/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Image, Linking, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { api, fileUrl } from '@/lib/api';
import { setChat, useLive } from '@/lib/live';
import { c, f } from '@/lib/theme';
import { LifeosNative } from '../../modules/lifeos-native';
import { ApprovalCard } from './Approvals';
import { Markdown } from './Markdown';
import { Passage } from './Passage';
import { ReadButton } from './Reading';
import { T } from './ui';

const EMPTY: ChatItem[] = [];
const NONE: Record<string, string> = {};

/** A chat's meta, transcript, streaming text, busy flag and asks, kept live. */
export function useConversation(id: string | null) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['chat', id],
    queryFn: () => api.chat(id ?? ''),
    enabled: !!id,
    retry: false,
  });
  useEffect(() => {
    if (id && q.data) setChat(id, q.data.items, q.data.busy, q.data.approvals);
  }, [id, q.data]);
  const key = id ?? '';
  const items = useLive((s) => s.items[key] ?? EMPTY);
  const streaming = useLive((s) => s.streaming[key] ?? NONE);
  const busy = useLive((s) => !!s.busy[key]);
  const all = useLive((s) => s.approvals);
  const approvals = all.filter((a) => a.chatId === id);
  const version = useLive((s) => s.listVersion);
  // The chat's meta (usage, title) changes at the end of each turn.
  useEffect(() => {
    if (id && version) void qc.invalidateQueries({ queryKey: ['chat', id] });
  }, [version, id, qc]);
  return { q, chat: q.data?.chat, items, streaming, busy, approvals };
}

/** The conversation: replies (some with a speaker), your messages, tool lines, asks. */
export function Transcript({
  conv,
  empty,
  pad = 20,
}: {
  conv: ReturnType<typeof useConversation>;
  empty?: React.ReactNode;
  pad?: number;
}) {
  const scroll = useRef<ScrollView>(null);
  const { items, streaming, busy, approvals, q } = conv;
  const hear = useMemo(() => heard(items, busy), [items, busy]);
  return (
    <ScrollView
      ref={scroll}
      style={{ flex: 1 }}
      contentContainerStyle={{
        padding: pad,
        gap: 16,
        width: '100%',
        maxWidth: 860,
        alignSelf: 'center',
      }}
      onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })}
      keyboardShouldPersistTaps="handled"
    >
      {!items.length && !busy ? empty : null}
      {group(items).map((g) =>
        Array.isArray(g) ? (
          <Steps key={g[0]?.id} steps={g} />
        ) : (
          <Item
            key={g.id}
            item={g}
            chatId={conv.chat?.id}
            title={conv.chat?.title}
            hear={hear.has(g.id)}
          />
        ),
      )}
      {Object.entries(streaming).map(([k, text]) => (
        <Markdown key={k} text={text} chatId={conv.chat?.id} />
      ))}
      {busy && !Object.keys(streaming).length && !approvals.length ? <T.Dim>Working…</T.Dim> : null}
      {approvals.map((a) => (
        <ApprovalCard key={a.id} a={a} />
      ))}
      {q.error && (q.error as { status?: number }).status !== 404 ? (
        <T.Dim style={{ color: c.red }}>{q.error.message}</T.Dim>
      ) : null}
    </ScrollView>
  );
}

/** Runs of tool calls fold into one line. */
function group(items: ChatItem[]): (ChatItem | ChatItem[])[] {
  const out: (ChatItem | ChatItem[])[] = [];
  for (const it of items) {
    const last = out[out.length - 1];
    if (it.role === 'tool' && Array.isArray(last)) last.push(it);
    else out.push(it.role === 'tool' ? [it] : it);
  }
  return out;
}

/** What a `life phone browser` call is doing, in words ("Opening tesco.com", "Clicking Add to basket"). */
export function phoneStep(title: string): string | null {
  if (!/\blife\s+phone\s+browser\b/.test(title)) return null;
  const cmd = /"cmd"\s*:\s*"(\w+)"/.exec(title)?.[1] ?? '';
  const url = /"url"\s*:\s*"([^"]+)"/.exec(title)?.[1];
  const host = url ? url.replace(/^https?:\/\/(www\.)?/, '').split(/[/?#]/)[0] : '';
  const label = /"label"\s*:\s*"([^"]+)"/.exec(title)?.[1];
  const type = /"type"\s*:\s*"(\w+)"/.exec(title)?.[1];
  const note = /"(?:text|reason)"\s*:\s*"([^"]+)"/.exec(title)?.[1];
  switch (cmd) {
    case 'open':
      return `Opening ${host || 'a page'}`;
    case 'observe':
      return 'Reading the page';
    case 'act':
    case 'batch':
      return type === 'fill'
        ? `Filling in${label ? ` ${label}` : ' a field'}`
        : type === 'navigate'
          ? `Going to ${host || 'a page'}`
          : label
            ? `Clicking ${label}`
            : 'Working on the page';
    case 'screenshot':
      return 'Taking a screenshot';
    case 'note':
      return note ?? 'Working';
    case 'handoff':
    case 'await_handoff':
      return `Over to you${note ? `: ${note}` : ''}`;
    case 'close':
      return 'Closed the tab';
    default:
      return 'Using your phone’s browser';
  }
}

/** When an agent drives the phone's browser: what it's doing, and a way to watch or take over. */
function PhoneCard({ steps }: { steps: ChatItem[] }) {
  const last = steps[steps.length - 1]?.tool;
  if (!last) return null;
  const running = last.status === 'running';
  const handoff = /handoff/.test(last.title);
  const what = phoneStep(last.title) ?? '';
  return (
    <View style={[st.phone, handoff && { borderColor: c.accent }]}>
      <Ionicons name="phone-portrait-outline" size={20} color={handoff ? c.accent : c.ink3} />
      <View style={{ flex: 1 }}>
        <Text style={st.phoneTitle}>Phone browser</Text>
        <Text style={st.stepsText} numberOfLines={2}>
          {what}
        </Text>
      </View>
      {running ? <View style={[st.dot, { backgroundColor: c.accent }]} /> : null}
      {LifeosNative ? (
        <Pressable onPress={() => LifeosNative?.openBrowser()} hitSlop={8}>
          <Text style={st.phoneOpen}>{handoff ? 'Take over' : 'Watch'}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function Steps({ steps }: { steps: ChatItem[] }) {
  const [open, setOpen] = useState(false);
  const phone = steps.filter((s) => s.tool && phoneStep(s.tool.title));
  const running = steps.some((s) => s.tool?.status === 'running');
  const failed = steps.filter((s) => s.tool?.status === 'failed').length;
  const last = steps[steps.length - 1]?.tool;
  return (
    <View style={{ gap: 8 }}>
      {phone.length ? <PhoneCard steps={phone} /> : null}
      <Pressable onPress={() => setOpen(!open)} style={st.steps} hitSlop={6}>
        <Ionicons name={open ? 'chevron-down' : 'chevron-forward'} size={14} color={c.ink4} />
        <Text style={st.stepsText} numberOfLines={1}>
          {running && last
            ? `${last.name} ${last.title.split('/').slice(-2).join('/')}`
            : `${steps.length} ${steps.length === 1 ? 'step' : 'steps'}${failed ? ` · ${failed} failed` : ''}`}
        </Text>
        {running ? <View style={[st.dot, { backgroundColor: c.accent }]} /> : null}
      </Pressable>
      {open ? steps.map((s) => <Item key={s.id} item={s} />) : null}
    </View>
  );
}

/** The chat's model as its chip shows it: "Auto · Opus 5.5" when Auto routing picked it. */
export function modelLabel(chat: { model: string; auto?: unknown }) {
  return chat.auto ? `Auto · ${short(chat.model)}` : short(chat.model);
}

export function short(model: string) {
  return model
    .replace(/^opencode-go\//, '')
    .replace(/^claude-/, '')
    .replace(/@\w+$/, '')
    .replace(
      /^gpt-([\d.]+)-(\w+)$/,
      (_, v: string, n: string) => `GPT ${v} ${n[0]?.toUpperCase()}${n.slice(1)}`,
    )
    .replace(/-(\d+)-(\d+)$/, ' $1.$2')
    .replace(/^./, (x) => x.toUpperCase());
}

/** A message's attachments: images as thumbnails, other files as chips; each opens the file. */
function Attachments({
  files,
  chatId,
}: {
  files: NonNullable<ChatItem['files']>;
  chatId?: string | undefined;
}) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, justifyContent: 'flex-end' }}>
      {files.map((file) => {
        const url = chatId && file.path ? fileUrl(chatId, file.path) : undefined;
        const open = () => url && void Linking.openURL(url);
        return file.mime.startsWith('image/') && url ? (
          <Pressable key={file.name} onPress={open}>
            <Image source={{ uri: url }} style={st.image} />
          </Pressable>
        ) : (
          <Pressable key={file.name} onPress={open} style={st.attach}>
            <Ionicons name="document-outline" size={16} color={c.ink3} />
            <Text style={st.attachText} numberOfLines={1}>
              {file.name}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function Item({
  item,
  chatId,
  title,
  hear,
}: {
  item: ChatItem;
  chatId?: string | undefined;
  /** What the player calls it, and whether it has a speaker. */
  title?: string | undefined;
  hear?: boolean | undefined;
}) {
  if (item.role === 'user')
    return (
      <View style={{ alignSelf: 'flex-end', maxWidth: '85%', gap: 6, alignItems: 'flex-end' }}>
        {item.files?.length ? <Attachments files={item.files} chatId={chatId} /> : null}
        {item.text ? (
          <View style={st.user}>
            <Text style={st.userText} selectable>
              {item.text}
            </Text>
          </View>
        ) : null}
      </View>
    );
  if (item.role === 'tool' && item.tool) {
    const t = item.tool;
    const color = t.status === 'failed' ? c.red : t.status === 'running' ? c.accent : c.ink4;
    return (
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: color }} />
        <Text style={st.tool} numberOfLines={1}>
          {t.name} {t.title.split('/').slice(-2).join('/')}
        </Text>
      </View>
    );
  }
  if (item.role === 'error' || item.role === 'notice')
    return (
      <T.Dim style={item.role === 'error' ? { color: c.red } : undefined} selectable>
        {item.text}
      </T.Dim>
    );
  return <Reply item={item} chatId={chatId} title={title} hear={hear} />;
}

/** An agent reply, with a speaker under the ones worth hearing. */
function Reply({
  item,
  chatId,
  title,
  hear,
}: {
  item: ChatItem;
  chatId?: string | undefined;
  title?: string | undefined;
  hear?: boolean | undefined;
}) {
  const source = {
    key: item.id,
    title: title || 'Reply',
    text: item.text,
    ...(chatId ? { path: `/chat/${chatId}` } : {}),
  };
  return (
    <View style={{ gap: 8 }}>
      <Passage source={source}>
        <Markdown
          text={item.text}
          {...(chatId ? { chatId, asset: (p: string) => fileUrl(chatId, p) } : {})}
        />
      </Passage>
      {hear ? (
        <View style={{ flexDirection: 'row' }}>
          <ReadButton source={source} />
        </View>
      ) : null}
    </View>
  );
}

/**
 * The replies with a speaker: the last of each turn, once it's over, and any long one before it. The short "I'll check
 * that now" lines between steps go without.
 */
function heard(items: ChatItem[], busy: boolean): Set<string> {
  const out = new Set<string>();
  let last: string | null = null;
  const close = () => {
    if (last) out.add(last);
    last = null;
  };
  for (const it of items) {
    if (it.role === 'user') close();
    if (it.role !== 'assistant' || !it.text.trim()) continue;
    last = it.id;
    if (it.text.length >= 400) out.add(it.id);
  }
  if (!busy) close();
  return out;
}

/** Pick the engine and model for a chat. */
export function ModelPicker(p: {
  open: boolean;
  onClose: () => void;
  engine: EngineId;
  model: string;
  onPick: (engine: EngineId, model: string) => void;
  note?: string;
  /** Auto routing is on: shown checked at the top, with why it picked this model. */
  auto?: { reason?: string } | boolean;
  onAuto?: () => void;
}) {
  const autoOn = !!p.auto;
  const reason = typeof p.auto === 'object' ? p.auto.reason : undefined;
  const models = useQuery({ queryKey: ['models'], queryFn: api.models, enabled: p.open });
  const NAMES: Record<EngineId, string> = {
    claude: 'Claude',
    codex: 'ChatGPT (Codex)',
    opencode: 'OpenCode Go (free models)',
  };
  return (
    <Sheet open={p.open} onClose={p.onClose}>
      {p.onAuto ? (
        <View style={{ gap: 2 }}>
          <Pressable onPress={p.onAuto} style={st.option}>
            <Text style={[st.optionText, autoOn && { color: c.accent }]}>Auto</Text>
            {autoOn ? <Ionicons name="checkmark" size={18} color={c.accent} /> : null}
          </Pressable>
          <T.Dim style={{ fontSize: 13 }}>
            {autoOn && reason
              ? `Now ${reason}.`
              : 'Picks the model and effort for the work, on whichever subscription has more left.'}
          </T.Dim>
        </View>
      ) : null}
      {(['claude', 'codex', 'opencode'] as const).map((e) => (
        <View key={e} style={{ gap: 2 }}>
          <T.Label>{NAMES[e]}</T.Label>
          {(models.data?.[e] ?? []).map((m) => {
            const on = !autoOn && p.engine === e && p.model.split('@')[0] === m.id;
            return (
              <Pressable key={m.id} onPress={() => p.onPick(e, m.id)} style={st.option}>
                <Text style={[st.optionText, on && { color: c.accent }]}>{m.label}</Text>
                {on ? <Ionicons name="checkmark" size={18} color={c.accent} /> : null}
              </Pressable>
            );
          })}
        </View>
      ))}
      {models.isLoading ? <T.Dim>Loading models…</T.Dim> : null}
      <T.Dim>{p.note ?? 'Switching engine hands the chat over with its transcript.'}</T.Dim>
    </Sheet>
  );
}

/** A sheet from the bottom on a phone, a centred box on a wide screen. */
export function Sheet({
  open,
  onClose,
  children,
}: {
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose}>
      <View style={{ flex: 1, justifyContent: 'flex-end', alignItems: 'center' }}>
        <Pressable
          style={[StyleSheet.absoluteFill, { backgroundColor: c.scrim }]}
          onPress={onClose}
        />
        <View style={st.sheet}>
          <ScrollView contentContainerStyle={{ padding: 22, gap: 18 }}>{children}</ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const st = StyleSheet.create({
  phone: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderColor: c.rule,
    borderRadius: 14,
    padding: 12,
  },
  phoneTitle: { fontFamily: f.medium, fontSize: 14, color: c.ink2 },
  phoneOpen: { fontFamily: f.medium, fontSize: 14, color: c.accent },
  image: { width: 160, height: 160, borderRadius: 14, backgroundColor: c.surface },
  attach: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    maxWidth: 240,
    borderWidth: 1,
    borderColor: c.rule,
    borderRadius: 12,
    paddingVertical: 7,
    paddingHorizontal: 10,
  },
  attachText: { fontFamily: f.ui, fontSize: 13, color: c.ink2, flexShrink: 1 },
  user: {
    alignSelf: 'flex-end',
    backgroundColor: c.tint,
    borderRadius: 18,
    paddingVertical: 10,
    paddingHorizontal: 16,
  },
  userText: { fontFamily: f.body, fontSize: 16, lineHeight: 23, color: c.ink },
  steps: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  stepsText: { fontFamily: f.ui, fontSize: 14, color: c.ink4, flexShrink: 1 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  tool: { fontFamily: f.mono, fontSize: 12, color: c.ink4, flex: 1 },
  sheet: {
    width: '100%',
    maxWidth: 560,
    maxHeight: '75%',
    backgroundColor: c.surface,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderWidth: 1,
    borderColor: c.rule,
  },
  option: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
  },
  optionText: { fontFamily: f.body, fontSize: 16, color: c.ink },
});
