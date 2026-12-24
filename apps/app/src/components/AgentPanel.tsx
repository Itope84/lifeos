import { Ionicons } from '@expo/vector-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { api } from '@/lib/api';
import { usd } from '@/lib/format';
import { useLive } from '@/lib/live';
import { goPanel, usePanel } from '@/lib/panel';
import { c, f } from '@/lib/theme';
import { type ChatDialog, ChatMenu } from './ChatMenu';
import { Composer } from './Composer';
import { ModelPicker, modelLabel, Transcript, useConversation } from './Conversation';
import { T } from './ui';

/** The right-hand agent: today's agent on most pages, a topic's own chat beside its page. */
export function AgentPanel({
  onClose,
  onBack,
}: {
  onClose: () => void;
  /** Beside a view: back to its chats. The chat's options are here then, so it never has to leave the view. */
  onBack?: () => void;
}) {
  const target = usePanel((s) => s.chat);
  const quote = usePanel((s) => s.quote);
  const version = useLive((s) => s.homeVersion);
  const home = useQuery({
    queryKey: ['home', version],
    queryFn: api.home,
    enabled: target === 'home',
    placeholderData: (p) => p,
  });
  const id = target === 'home' ? (home.data?.homeChatId ?? null) : target;
  const conv = useConversation(id);
  const qc = useQueryClient();
  const [picker, setPicker] = useState(false);
  const [dialog, setDialog] = useState<ChatDialog>(null);
  const chat = conv.chat;
  const isHome = target === 'home';
  return (
    <View style={st.panel}>
      <View style={st.head}>
        {onBack ? (
          <Pressable role="button" aria-label="All chats" onPress={onBack} hitSlop={10}>
            <Ionicons name="chevron-back" size={22} color={c.ink2} />
          </Pressable>
        ) : null}
        <Pressable
          disabled={!!onBack}
          onPress={() => id && chat && router.push(`/chat/${id}`)}
          hitSlop={6}
          style={{ flexShrink: onBack ? 1 : 0 }}
        >
          <Text style={st.title} numberOfLines={1}>
            {onBack && chat
              ? chat.kind === 'view'
                ? 'Changes to this view'
                : chat.title
              : 'Agent'}
          </Text>
        </Pressable>
        {/* Beside a view the chat's name takes the room; its model is behind the options. */}
        {onBack ? null : (
          <Pressable onPress={() => chat && setPicker(true)} hitSlop={6} style={{ flexShrink: 1 }}>
            <Text style={st.sub} numberOfLines={1}>
              {chat ? modelLabel(chat) : 'Today'}
            </Text>
          </Pressable>
        )}
        <View style={{ flex: 1 }} />
        {chat && !onBack ? <Text style={st.cost}>{usd(chat.usage.costUsd)}</Text> : null}
        {onBack && chat ? (
          <Pressable
            role="button"
            aria-label="Options"
            onPress={() => setDialog('menu')}
            hitSlop={8}
          >
            <Ionicons name="ellipsis-horizontal" size={20} color={c.ink3} />
          </Pressable>
        ) : (
          <Pressable
            role="button"
            aria-label="Model"
            onPress={() => chat && setPicker(true)}
            hitSlop={8}
          >
            <Ionicons name="options-outline" size={20} color={c.ink3} />
          </Pressable>
        )}
        <Pressable role="button" aria-label="Close" onPress={onClose} hitSlop={8}>
          <Ionicons name="close" size={22} color={c.ink3} />
        </Pressable>
      </View>
      <Transcript
        conv={conv}
        pad={22}
        empty={
          <T.Body style={{ color: c.ink3 }}>
            {isHome
              ? 'This is your Today agent. It writes the briefing, keeps your tasks, and answers questions about your day.'
              : onBack
                ? 'Say what you need. This chat has the details from the view.'
                : 'Ask about this page, or ask for the next one.'}
          </T.Body>
        }
      />
      <View style={{ padding: 16, paddingTop: 6 }}>
        <Composer
          placeholder={isHome ? 'Ask the Today agent, or capture something' : 'Ask about this'}
          busy={conv.busy}
          {...(id ? { draft: `chat:${id}` } : {})}
          quote={quote}
          onClearQuote={() => usePanel.setState({ quote: null })}
          {...(id ? { onStop: () => void api.stop(id) } : {})}
          onSend={async (text, files) => {
            if (isHome) await api.homeAsk(text, files);
            else if (id) await api.send(id, text, files);
            await qc.invalidateQueries({ queryKey: ['chat', id] });
          }}
        />
      </View>
      {chat && onBack ? (
        <ChatMenu
          chat={chat}
          dialog={dialog}
          setDialog={setDialog}
          onDone={onBack}
          onFiles={() => goPanel(`files:${chat.id}`)}
          onNote={(note) => goPanel(`note:${note}`)}
        />
      ) : null}
      {chat && id ? (
        <ModelPicker
          open={picker}
          onClose={() => setPicker(false)}
          engine={chat.engine}
          model={chat.model}
          {...(chat.auto ? { auto: chat.auto } : {})}
          onAuto={async () => {
            setPicker(false);
            await api.patchChat(id, { auto: true });
            await qc.invalidateQueries({ queryKey: ['chat', id] });
          }}
          onPick={async (engine, model) => {
            setPicker(false);
            await api.patchChat(id, { engine, model });
            await qc.invalidateQueries({ queryKey: ['chat', id] });
          }}
        />
      ) : null}
    </View>
  );
}

const st = StyleSheet.create({
  panel: { flex: 1, backgroundColor: c.side },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 22,
    height: 58,
    borderBottomWidth: 1,
    borderBottomColor: c.rule,
  },
  title: { fontFamily: f.ui, fontSize: 17, fontWeight: '500', color: c.ink },
  sub: { fontFamily: f.ui, fontSize: 16, color: c.ink3 },
  cost: { fontFamily: f.ui, fontSize: 14, color: c.ink4 },
});
