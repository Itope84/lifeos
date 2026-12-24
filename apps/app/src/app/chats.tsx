import type { ChatSummary, EngineId } from '@lifeos/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { ChatRow } from '@/components/ChatRow';
import { Composer } from '@/components/Composer';
import { ModelPicker, short } from '@/components/Conversation';
import { SearchButton } from '@/components/Search';
import { Screen, Segments, s, T, TopBar } from '@/components/ui';
import { api } from '@/lib/api';
import { useChats } from '@/lib/chats';
import { usePanelChat } from '@/lib/panel';
import { c, f } from '@/lib/theme';

const FILTERS = ['active', 'done', 'all'] as const;

/** Every chat, newest first. */
export default function Chats() {
  usePanelChat('home');
  const chats = useChats();
  const queryClient = useQueryClient();
  const [actionsFor, setActionsFor] = useState<string | null>(null);
  const [updating, setUpdating] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  async function change(chat: ChatSummary, remove = false) {
    if (updating) return;
    if (remove && !window.confirm(`Delete “${chat.title}” and its files?`)) return;
    setUpdating(true);
    setActionError(null);
    try {
      if (remove) await api.deleteChat(chat.id);
      else await api.done(chat.id, false);
      setActionsFor(null);
      await queryClient.invalidateQueries({ queryKey: ['chats'] });
    } catch (error) {
      setActionError((error as Error).message);
    } finally {
      setUpdating(false);
    }
  }
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('active');
  const [repo, setRepo] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  // Engine and model for the next chat; null until picked, so the settings default applies.
  // 'auto' = Auto routing; a model = that model; null = the settings default.
  const [pick, setPick] = useState<{ engine: EngineId; model: string } | 'auto' | null>(null);
  const [pickingModel, setPickingModel] = useState(false);
  const me = useQuery({ queryKey: ['me'], queryFn: api.me });
  const repos = useQuery({ queryKey: ['repos'], queryFn: api.repos, enabled: picking });
  const list = (chats.data ?? []).filter(
    (x) => x.kind === 'chat' && (filter === 'all' || x.status === filter),
  );
  const settings = me.data?.settings;
  const defaultModel = settings?.defaults[settings.defaultEngine];
  const auto = pick === 'auto' || (pick === null && !!settings?.auto);
  const next =
    pick && pick !== 'auto'
      ? pick
      : settings && defaultModel
        ? { engine: settings.defaultEngine, model: defaultModel }
        : null;
  return (
    <Screen
      bar={
        <TopBar
          title="Chats"
          sub={`${list.length} ${filter === 'all' ? '' : filter}`}
          right={<SearchButton within="chats" />}
        />
      }
    >
      <Composer
        placeholder={repo ? `What should we do in ${repo}?` : 'Start a chat'}
        sendLabel="Start"
        draft="chats"
        onSend={async (text, files) => {
          const chat = await api.newChat({
            text,
            files,
            ...(repo ? { cwd: repo } : {}),
            ...(auto ? { auto: true } : typeof pick === 'object' && pick ? pick : {}),
          });
          setRepo(null);
          setPick(null);
          router.push(`/chat/${chat.id}`);
        }}
      />
      {next ? (
        <Pressable onPress={() => setPickingModel(true)} hitSlop={8}>
          <Text style={{ fontFamily: f.ui, fontSize: 15, fontWeight: '600', color: c.accent }}>
            {`Model: ${auto ? 'Auto' : short(next.model)} · change`}
          </Text>
        </Pressable>
      ) : null}
      {next ? (
        <ModelPicker
          open={pickingModel}
          onClose={() => setPickingModel(false)}
          engine={next.engine}
          model={next.model}
          note="Used for the chat you start next."
          auto={auto}
          onAuto={() => {
            setPick('auto');
            setPickingModel(false);
          }}
          onPick={(engine, model) => {
            setPick({ engine, model });
            setPickingModel(false);
          }}
        />
      ) : null}
      {me.data?.person.shell ? (
        <Pressable onPress={() => (repo ? setRepo(null) : setPicking(true))} hitSlop={8}>
          <Text style={{ fontFamily: f.ui, fontSize: 15, fontWeight: '600', color: c.accent }}>
            {repo ? `In ~/repos/${repo} · change` : '+ Chat in a repo'}
          </Text>
        </Pressable>
      ) : null}
      <Modal
        visible={picking}
        transparent
        animationType="slide"
        onRequestClose={() => setPicking(false)}
      >
        <Pressable
          style={{ flex: 1, backgroundColor: c.scrim }}
          onPress={() => setPicking(false)}
        />
        <View
          style={{
            maxHeight: '70%',
            width: '100%',
            maxWidth: 560,
            alignSelf: 'center',
            backgroundColor: c.surface,
            borderTopLeftRadius: 20,
            borderTopRightRadius: 20,
          }}
        >
          <ScrollView contentContainerStyle={{ padding: 20 }}>
            {(repos.data ?? []).map((r) => (
              <Pressable
                key={r}
                style={s.row}
                onPress={() => {
                  setRepo(r);
                  setPicking(false);
                }}
              >
                <T.Body style={{ color: c.ink }}>{r}</T.Body>
              </Pressable>
            ))}
            {repos.isLoading ? <T.Dim>Loading…</T.Dim> : null}
          </ScrollView>
        </View>
      </Modal>
      <Segments
        options={FILTERS.map((x) => [x, x[0]?.toUpperCase() + x.slice(1)] as const)}
        value={filter}
        onChange={(value) => {
          setFilter(value);
          setActionsFor(null);
        }}
      />
      <View>
        {actionError ? <T.Dim style={{ color: c.red }}>{actionError}</T.Dim> : null}
        {list.map((x) => (
          <View key={x.id}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <ChatRow chat={x} />
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Actions for ${x.title}`}
                accessibilityState={{ expanded: actionsFor === x.id }}
                onPress={() => setActionsFor(actionsFor === x.id ? null : x.id)}
                style={{ padding: 10 }}
              >
                <T.Body>⋯</T.Body>
              </Pressable>
            </View>
            {actionsFor === x.id ? (
              <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 12 }}>
                {x.status === 'active' ? (
                  <Pressable
                    accessibilityRole="button"
                    disabled={updating}
                    onPress={() => change(x)}
                  >
                    <T.Body style={{ color: c.accent, padding: 8 }}>Mark done</T.Body>
                  </Pressable>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  disabled={updating}
                  onPress={() => change(x, true)}
                >
                  <T.Body style={{ color: c.red, padding: 8 }}>Delete</T.Body>
                </Pressable>
              </View>
            ) : null}
          </View>
        ))}
        {chats.isSuccess && !list.length ? <T.Dim>Nothing here yet.</T.Dim> : null}
        {chats.error ? <T.Dim style={{ color: c.red }}>{chats.error.message}</T.Dim> : null}
      </View>
    </Screen>
  );
}
