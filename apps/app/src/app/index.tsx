import { Ionicons } from '@expo/vector-icons';
import type { HomeItem, Task } from '@lifeos/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ApprovalCard } from '@/components/Approvals';
import { Composer } from '@/components/Composer';
import { SearchButton } from '@/components/Search';
import { BarLink, Button, Card, Check, Screen, Section, T, TopBar } from '@/components/ui';
import { api } from '@/lib/api';
import { learnPrompt } from '@/lib/chats';
import { ago } from '@/lib/format';
import { useLive } from '@/lib/live';
import { usePanel, usePanelChat } from '@/lib/panel';
import { c, f } from '@/lib/theme';

function greeting(d = new Date()) {
  const h = d.getHours();
  return h < 5 ? 'Up late' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

/** Show the agent: docked on a wide screen, over the page on a phone. */
const showAgent = () => usePanel.setState({ collapsed: false, open: true });

export default function Home() {
  usePanelChat('home');
  const qc = useQueryClient();
  const version = useLive((x) => x.homeVersion);
  const home = useQuery({
    queryKey: ['home', version],
    queryFn: api.home,
    placeholderData: (p) => p,
  });
  const weather = useQuery({
    queryKey: ['weather'],
    queryFn: api.weather,
    staleTime: 15 * 60_000,
    refetchInterval: 30 * 60_000,
  });
  const approvals = useLive((x) => x.approvals);
  const board = home.data?.board;
  const tasks = home.data?.tasks ?? [];
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const onBoard = new Set(
    board ? [...board.needsYou, ...board.today, ...board.pickUpNext].map((i) => i.taskId) : [],
  );
  const soon = new Date(Date.now() + 7 * 86_400_000).toISOString();
  const otherTasks: HomeItem[] = tasks
    .filter((t) => !onBoard.has(t.id) && (t.kind !== 'later' || (t.due ?? '') <= soon))
    .map((t) => ({
      text: t.text,
      taskId: t.id,
      ...(t.due ? { due: dueLabel(t.due) } : {}),
      ...(t.note ? { detail: t.note } : {}),
    }));
  // Dismissing a task that isn't on the board hides it from Home for today, on this device.
  const [hidden, setHidden] = useState<string[]>(readHidden);
  const next = [
    ...(board?.pickUpNext ?? []),
    ...otherTasks.filter((t) => !hidden.includes(t.taskId ?? '')),
  ];
  const refresh = () => qc.invalidateQueries({ queryKey: ['home'] });
  const tick = async (t: Task) => {
    await api.patchTask(t.id, { done: !t.done });
    await refresh();
  };
  const dismiss = async (i: HomeItem) => {
    if (i.taskId && !onBoard.has(i.taskId)) {
      const h = [...hidden, i.taskId];
      setHidden(h);
      writeHidden(h);
      return;
    }
    await api.dismissHome(i.text);
    await refresh();
  };
  const waiting = approvals.length + (board?.needsYou.length ?? 0);
  const today = new Date().toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });

  return (
    <Screen
      bar={
        <TopBar
          title="Home"
          sub={today}
          right={
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 18 }}>
              <SearchButton within="all" />
              <Pressable
                onPress={() => router.navigate('/files')}
                hitSlop={10}
                accessibilityLabel="Files"
              >
                <Ionicons name="folder-outline" size={20} color={c.ink3} />
              </Pressable>
              <Pressable
                onPress={() => router.navigate('/settings')}
                hitSlop={10}
                accessibilityLabel="Settings"
              >
                <Ionicons name="settings-outline" size={20} color={c.ink3} />
              </Pressable>
            </View>
          }
        />
      }
    >
      <View style={{ gap: 10, paddingTop: 8 }}>
        <T.Title>{greeting()}</T.Title>
        {weather.data?.now && weather.data.today ? (
          <T.Dim style={{ fontSize: 14 }}>
            {Math.round(weather.data.now.temp)}° {weather.data.now.sky} ·{' '}
            {Math.round(weather.data.today.min)}–{Math.round(weather.data.today.max)}°
            {weather.data.today.rain >= 40 ? ` · ${weather.data.today.rain}% chance of rain` : ''}
          </T.Dim>
        ) : null}
        <Text style={st.brief}>
          {board?.headline ??
            (home.data?.building
              ? 'Putting today together…'
              : 'Your briefing is written each morning at about 3.')}
        </Text>
      </View>
      <Composer
        big
        placeholder="Capture a thought, start a chat, or ask anything…"
        sendLabel="Ask"
        draft="home"
        actions={[
          {
            label: 'Add task',
            icon: 'list-outline',
            onPress: async (text) => {
              await api.addTask({ text });
              await refresh();
            },
          },
          {
            label: 'Learn',
            icon: 'school-outline',
            onPress: async (text) => {
              const chat = await api.newChat({ text: learnPrompt(text), kind: 'learn' });
              router.navigate(`/chat/${chat.id}`);
            },
          },
          {
            label: 'New chat',
            icon: 'add',
            onPress: async (text) => {
              const chat = await api.newChat({ text });
              router.navigate(`/chat/${chat.id}`);
            },
          },
        ]}
        onSend={async (text, files) => {
          await api.homeAsk(text, files);
          showAgent();
        }}
      />
      {waiting ? (
        <Section title="Waiting on you" count={waiting}>
          {approvals.map((a) => (
            <ApprovalCard key={a.id} a={a} open />
          ))}
          {board?.needsYou.map((i, n) => (
            <ItemCard
              key={i.text}
              item={i}
              hot={!approvals.length && n === 0}
              task={byId.get(i.taskId ?? '')}
              onTick={tick}
              onDismiss={dismiss}
            />
          ))}
        </Section>
      ) : null}
      {board?.today.length ? (
        <Section title="Today">
          <View style={{ gap: 22 }}>
            {board.today.map((i) => (
              <Pressable
                key={i.text}
                disabled={!i.chatId}
                onPress={() => router.navigate(`/chat/${i.chatId}`)}
                style={st.slot}
              >
                <Text style={st.time}>{i.time ?? ''}</Text>
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={st.slotTitle}>{i.text}</Text>
                  {i.detail ? <Text style={st.detail}>{i.detail}</Text> : null}
                  {i.chatId ? <Text style={st.link}>Open</Text> : null}
                </View>
              </Pressable>
            ))}
          </View>
        </Section>
      ) : null}
      {next.length ? (
        <Section title="Pick up next">
          {next.map((i, n) => (
            <ItemCard
              key={`${i.taskId ?? ''}${i.text}`}
              item={i}
              hot={n === 0 && !!i.taskId}
              task={byId.get(i.taskId ?? '')}
              onTick={tick}
              onDismiss={dismiss}
            />
          ))}
        </Section>
      ) : null}
      {board?.worthKnowing.length ? (
        <Section title="Worth knowing">
          <View style={{ gap: 14 }}>
            {board.worthKnowing.map((i) => (
              <View key={i.text} style={{ gap: 2 }}>
                <Text style={st.slotTitle}>{i.text}</Text>
                {i.detail ? <Text style={st.detail}>{i.detail}</Text> : null}
              </View>
            ))}
          </View>
        </Section>
      ) : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <T.Dim style={{ flex: 1, fontSize: 13 }}>
          {home.data?.building
            ? 'Rebuilding Home…'
            : board
              ? `Built ${ago(board.builtAt)} ago`
              : ''}
        </T.Dim>
        {home.data && !home.data.building ? (
          <Button
            label="Rebuild now"
            kind="plain"
            small
            onPress={async () => {
              await api.rebuildHome().catch(() => {});
              await refresh();
            }}
          />
        ) : null}
      </View>
    </Screen>
  );
}

/** A task (tick, due, who it's from, Dismiss) or a chat (Open). */
function ItemCard({
  item,
  hot,
  task,
  onTick,
  onDismiss,
}: {
  item: HomeItem;
  hot: boolean;
  task: Task | undefined;
  onTick: (t: Task) => void;
  onDismiss: (i: HomeItem) => void;
}) {
  const work = !task && !!item.chatId;
  return (
    <Card
      hot={hot}
      mute={work}
      {...(work ? { onPress: () => router.navigate(`/chat/${item.chatId}`) } : {})}
    >
      <View style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
        {task ? (
          <View style={{ paddingTop: 3 }}>
            <Check on={!!task.done} onPress={() => onTick(task)} />
          </View>
        ) : !work ? (
          // Not a saved task: ticking it clears it from Home.
          <View style={{ paddingTop: 3 }}>
            <Check on={false} onPress={() => onDismiss(item)} />
          </View>
        ) : null}
        <View style={{ flex: 1, gap: 6 }}>
          <Text style={[st.cardTitle, task?.done && st.done, work && { color: c.ink2 }]}>
            {item.text}
            {item.due ? <Text style={st.due}>{`  ${item.due}`}</Text> : null}
          </Text>
          {item.from || item.detail ? (
            <Text style={st.detail}>
              {item.from ? <Text style={{ color: c.ink2 }}>{`${item.from}. `}</Text> : null}
              {item.detail ?? ''}
            </Text>
          ) : null}
        </View>
        {work ? (
          <Text style={st.action}>Open</Text>
        ) : (
          <Pressable
            onPress={() => onDismiss(item)}
            hitSlop={10}
            accessibilityLabel="Dismiss"
            style={{ marginTop: -2, marginRight: -4 }}
          >
            <Ionicons name="close" size={20} color={c.ink4} />
          </Pressable>
        )}
      </View>
    </Card>
  );
}

const hiddenKey = () => `lifeos.hidden.${new Date().toDateString()}`;
function readHidden(): string[] {
  try {
    return JSON.parse(globalThis.localStorage?.getItem(hiddenKey()) ?? '[]') as string[];
  } catch {
    return [];
  }
}
function writeHidden(ids: string[]) {
  globalThis.localStorage?.setItem(hiddenKey(), JSON.stringify(ids));
}

function dueLabel(due: string) {
  const d = new Date(due);
  if (Number.isNaN(d.getTime())) return due;
  const day = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  return due.length > 10
    ? `${d.toLocaleDateString('en-GB', { weekday: 'short' })} ${d.toTimeString().slice(0, 5)}`
    : day;
}

const st = StyleSheet.create({
  brief: { fontFamily: f.body, fontSize: 17, lineHeight: 26, color: c.ink3 },
  slot: { flexDirection: 'row', gap: 24 },
  time: { fontFamily: f.mono, fontSize: 14, color: c.ink3, width: 56, paddingTop: 3 },
  slotTitle: { fontFamily: f.body, fontSize: 16, fontWeight: '500', color: c.ink },
  detail: { fontFamily: f.body, fontSize: 14, lineHeight: 21, color: c.ink3 },
  link: { fontFamily: f.ui, fontSize: 15, color: c.link, marginTop: 4 },
  cardTitle: { fontFamily: f.body, fontSize: 16, lineHeight: 23, fontWeight: '500', color: c.ink },
  due: { fontFamily: f.ui, fontSize: 14, fontWeight: '400', color: c.ink4 },
  done: { color: c.ink4, textDecorationLine: 'line-through' },
  action: { fontFamily: f.ui, fontSize: 15, fontWeight: '600', color: c.ink3, paddingTop: 3 },
});
