import { Ionicons } from '@expo/vector-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { ChangesBar } from '@/components/Changes';
import { type ChatDialog, ChatMenu } from '@/components/ChatMenu';
import { Composer } from '@/components/Composer';
import { modelLabel, Transcript, useConversation } from '@/components/Conversation';
import { PageView, pageSource } from '@/components/PageView';
import { ReadButton } from '@/components/Reading';
import { TopBar } from '@/components/ui';
import { api } from '@/lib/api';
import { tokens, usd } from '@/lib/format';
import { usePanelChat } from '@/lib/panel';
import { c, f } from '@/lib/theme';

/**
 * A chat. With a page (a Learn lesson, a chat's brief) the page fills the middle and the conversation is the
 * agent panel beside it; without one, the conversation is the page.
 */
export default function ChatScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const qc = useQueryClient();
  const conv = useConversation(id);
  const { chat, busy, items } = conv;
  const [pageName, setPageName] = useState<string | undefined>();
  const page = useQuery({
    queryKey: ['page', id, pageName, busy],
    queryFn: () => api.page(id, pageName),
    placeholderData: (p) => p,
  });
  const hasPage = !!page.data?.pages.length;
  usePanelChat(hasPage ? id : null);
  const [dialog, setDialog] = useState<ChatDialog>(null);
  const [editing, setEditing] = useState(false);
  const course = !!page.data?.text && /^## Outline\b/m.test(page.data.text);
  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));

  return (
    <View style={{ flex: 1, backgroundColor: c.canvas }}>
      <TopBar
        title={hasPage ? (chat?.kind === 'learn' ? 'Learning' : 'Page') : (chat?.title ?? '')}
        onBack={back}
        sub={
          chat && !hasPage
            ? `${tokens(chat.usage.inputTokens + chat.usage.cacheReadTokens + chat.usage.cacheWriteTokens)} in · ${usd(chat.usage.costUsd)}`
            : undefined
        }
        right={
          chat && hasPage ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 18 }}>
              {/* A course has a speaker in each chapter instead. */}
              {page.data?.text && !course ? (
                <ReadButton size={21} source={pageSource(id, chat.title, page.data)} />
              ) : null}
              <Pressable
                onPress={() => setDialog('menu')}
                hitSlop={10}
                accessibilityLabel="Page options"
              >
                <Ionicons name="ellipsis-horizontal" size={22} color={c.ink2} />
              </Pressable>
            </View>
          ) : chat ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
              <Pressable
                onPress={() => setDialog('menu')}
                hitSlop={10}
                accessibilityLabel="Options"
              >
                <Ionicons name="ellipsis-horizontal" size={20} color={c.ink3} />
              </Pressable>
              {chat.status === 'active' && chat.kind === 'chat' ? (
                <Pressable
                  onPress={() => setDialog('done')}
                  hitSlop={10}
                  accessibilityLabel="Done with this chat"
                >
                  <Ionicons name="checkmark-done-outline" size={20} color={c.ink3} />
                </Pressable>
              ) : null}
              <Pressable onPress={() => setDialog('model')} style={st.chip}>
                <Text style={st.chipText} numberOfLines={1}>
                  {modelLabel(chat)}
                </Text>
                <Ionicons name="chevron-down" size={12} color={c.ink3} />
              </Pressable>
            </View>
          ) : null
        }
      />
      {chat?.status === 'done' ? (
        <View style={st.doneBar}>
          <Ionicons name="checkmark-done" size={16} color={c.ink3} />
          <Text style={[st.chipText, { flex: 1 }]} numberOfLines={2}>
            Done{chat.outcome ? ` · ${chat.outcome}` : ''}
          </Text>
          <Pressable
            hitSlop={8}
            onPress={async () => {
              await api.reopen(id);
              void qc.invalidateQueries({ queryKey: ['chat', id] });
            }}
          >
            <Text style={st.reopen}>Reopen</Text>
          </Pressable>
        </View>
      ) : null}
      {chat?.parent ? (
        <Pressable
          style={st.doneBar}
          onPress={() => router.push(`/chat/${chat.parent?.id}`)}
          accessibilityRole="link"
          accessibilityLabel={`Started from ${chat.parent.title}`}
        >
          <Ionicons name="git-branch-outline" size={16} color={c.ink3} />
          <Text style={[st.chipText, { flex: 1 }]} numberOfLines={1}>
            From {chat.parent.title}
          </Text>
          <Ionicons name="chevron-forward" size={14} color={c.ink3} />
        </Pressable>
      ) : null}
      {chat?.view ? (
        <Pressable
          style={st.doneBar}
          onPress={() => router.push(`/view/${chat.view?.id}`)}
          accessibilityRole="link"
          accessibilityLabel={`From the view ${chat.view.name}`}
        >
          <Ionicons name="grid-outline" size={16} color={c.ink3} />
          <Text style={[st.chipText, { flex: 1 }]} numberOfLines={1}>
            From {chat.view.name}
          </Text>
          <Ionicons name="chevron-forward" size={14} color={c.ink3} />
        </Pressable>
      ) : null}
      {chat?.cwd ? (
        <ChangesBar
          chatId={id}
          repo={chat.cwd.split('/').pop() ?? ''}
          version={items.length + (busy ? 0 : 1)}
        />
      ) : null}
      {hasPage && page.data ? (
        <>
          {busy ? (
            <View style={st.doneBar}>
              <Ionicons name="sparkles-outline" size={16} color={c.accent} />
              <Text style={[st.chipText, { flex: 1 }]}>
                The agent is working; the page updates when it's done.
              </Text>
            </View>
          ) : null}
          {editing ? (
            <View style={st.doneBar}>
              <Ionicons name="pencil" size={16} color={c.accent} />
              <Text style={[st.chipText, { flex: 1 }]}>
                Edit mode: tap a pencil to change that section.
              </Text>
              <Pressable hitSlop={8} onPress={() => setEditing(false)}>
                <Text style={st.reopen}>Done</Text>
              </Pressable>
            </View>
          ) : null}
          <PageView
            chatId={id}
            title={chat?.title ?? ''}
            page={page.data}
            onPick={setPageName}
            busy={busy}
            editing={editing && !course}
          />
        </>
      ) : (
        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <Transcript conv={conv} />
          <View style={st.composer}>
            <Composer
              placeholder="Reply"
              draft={`chat:${id}`}
              busy={busy}
              onStop={() => void api.stop(id)}
              onSend={(text, files) => api.send(id, text, files)}
            />
          </View>
        </KeyboardAvoidingView>
      )}
      {chat ? (
        <ChatMenu
          chat={chat}
          dialog={dialog}
          setDialog={setDialog}
          {...(hasPage ? { page: { course, editing, setEditing } } : {})}
          onDone={back}
          onFiles={() => router.push(`/files?chat=${id}`)}
          onNote={(note) => router.push(`/note/${note}`)}
        />
      ) : null}
    </View>
  );
}

const st = StyleSheet.create({
  doneBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 22,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: c.rule,
  },
  reopen: { fontFamily: f.medium, fontSize: 14, color: c.accent },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: c.tint,
    borderRadius: 999,
    paddingVertical: 6,
    paddingHorizontal: 12,
    maxWidth: 160,
  },
  chipText: { fontFamily: f.ui, fontSize: 14, color: c.ink2 },
  composer: {
    padding: 14,
    paddingTop: 4,
    width: '100%',
    maxWidth: 860,
    alignSelf: 'center',
  },
});
