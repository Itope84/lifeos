import type { ChatSummary } from '@lifeos/shared';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Composer } from '@/components/Composer';
import { Screen, Section, s, T, TopBar } from '@/components/ui';
import { api } from '@/lib/api';
import { learnPrompt, useChats } from '@/lib/chats';
import { ago } from '@/lib/format';
import { usePanelChat } from '@/lib/panel';
import { c, f } from '@/lib/theme';

/** Topics to learn: each is a chat whose page is the lesson. Grouped by course, newest first. */
export default function Learn() {
  usePanelChat('home');
  const chats = useChats();
  const [showDone, setShowDone] = useState(false);
  const topics = (chats.data ?? []).filter((x) => x.kind === 'learn');
  const active = topics.filter((x) => x.status === 'active');
  const done = topics.filter((x) => x.status !== 'active');
  const groups = group(active);
  return (
    <Screen bar={<TopBar title="Learning" sub={`${active.length} topics`} />}>
      <Composer
        placeholder="What do you want to learn?"
        sendLabel="Learn"
        draft="learn"
        onSend={async (text, files) => {
          const chat = await api.newChat({
            text: learnPrompt(text || 'what is in the attached files'),
            kind: 'learn',
            files,
          });
          router.push(`/chat/${chat.id}`);
        }}
      />
      {groups.map(([course, list]) => (
        <Section key={course} title={course}>
          <View>
            {list.map((t) => (
              <TopicRow key={t.id} t={t} />
            ))}
          </View>
        </Section>
      ))}
      {done.length ? (
        <Pressable onPress={() => setShowDone(!showDone)} hitSlop={8}>
          <Text style={{ fontFamily: f.ui, fontSize: 15, fontWeight: '600', color: c.ink3 }}>
            {showDone ? 'Hide' : 'Show'} {done.length} finished
          </Text>
        </Pressable>
      ) : null}
      {showDone ? done.map((t) => <TopicRow key={t.id} t={t} />) : null}
      {chats.isSuccess && !topics.length ? <T.Dim>No topics yet.</T.Dim> : null}
    </Screen>
  );
}

/** Course series (course ids) together, in their order; single topics under "Topics". */
function group(list: ChatSummary[]): [string, ChatSummary[]][] {
  const byCourse = new Map<string, ChatSummary[]>();
  for (const t of list) {
    const m = /^learn-(.+)-(\d{2})-/.exec(t.id);
    const key = m ? pretty(m[1] ?? '') : 'Topics';
    byCourse.set(key, [...(byCourse.get(key) ?? []), t]);
  }
  for (const [k, v] of byCourse) if (k !== 'Topics') v.sort((a, b) => a.id.localeCompare(b.id));
  const topicsFirst = [...byCourse.entries()].sort(([a], [b]) =>
    a === 'Topics' ? -1 : b === 'Topics' ? 1 : a.localeCompare(b),
  );
  return topicsFirst;
}

function pretty(slug: string) {
  const s = slug.replace(/-/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function TopicRow({ t }: { t: ChatSummary }) {
  return (
    <Pressable style={s.row} onPress={() => router.push(`/chat/${t.id}`)}>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <T.Body style={{ color: c.ink, flex: 1 }} numberOfLines={2}>
          {t.title}
        </T.Body>
        <T.Dim>{ago(t.updatedAt)}</T.Dim>
      </View>
      {t.course ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={{ flex: 1, height: 3, borderRadius: 2, backgroundColor: c.select }}>
            <View
              style={{
                height: 3,
                borderRadius: 2,
                backgroundColor: c.accent,
                width: `${(100 * t.course.done) / Math.max(1, t.course.total)}%`,
              }}
            />
          </View>
          <T.Dim style={{ fontSize: 13 }}>
            Course · {t.course.done} of {t.course.total}
          </T.Dim>
        </View>
      ) : null}
      {t.lastReply ? <T.Dim numberOfLines={2}>{t.lastReply}</T.Dim> : null}
    </Pressable>
  );
}
