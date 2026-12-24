import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { Button, Card, Screen, Section, Segments, T, TopBar } from '@/components/ui';
import { api, type OpsView, type ScheduleView, type TurnView, type UsageView } from '@/lib/api';
import { usePanelChat } from '@/lib/panel';
import { c, f } from '@/lib/theme';

type Tab = 'schedules' | 'runs' | 'usage' | 'system';

/** Ops: what runs on its own, how it went, what the agents cost, and (owner) how the Mac is doing. */
export default function OpsScreen() {
  usePanelChat('home');
  const q = useQuery({ queryKey: ['ops'], queryFn: api.ops, refetchInterval: 30_000 });
  const [tab, setTab] = useState<Tab>('schedules');
  const tabs: [Tab, string][] = [
    ['schedules', 'Schedules'],
    ['runs', 'Runs'],
    ['usage', 'Usage'],
  ];
  if (q.data?.system) tabs.push(['system', 'System']);
  const back = () => (router.canGoBack() ? router.back() : router.replace('/settings'));
  return (
    <Screen bar={<TopBar title="Ops" onBack={back} />}>
      <Segments options={tabs} value={tab} onChange={setTab} />
      {q.error ? <T.Dim style={{ color: c.red }}>{q.error.message}</T.Dim> : null}
      {!q.data ? null : tab === 'schedules' ? (
        <Schedules ops={q.data} refresh={() => void q.refetch()} />
      ) : tab === 'runs' ? (
        <Runs ops={q.data} />
      ) : tab === 'usage' ? (
        <Usage ops={q.data} />
      ) : (
        <System ops={q.data} />
      )}
    </Screen>
  );
}

const when = (iso: string | null | undefined) => {
  if (!iso) return '—';
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return today
    ? `today ${time}`
    : `${d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })} ${time}`;
};
const usd = (n: number) => (n < 0.01 && n > 0 ? '<$0.01' : `$${n.toFixed(2)}`);
const tokens = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n);
const mins = (t: TurnView) =>
  Math.max(1, Math.round((Date.parse(t.endedAt) - Date.parse(t.at)) / 60_000));

function Schedules({ ops, refresh }: { ops: OpsView; refresh: () => void }) {
  const [adding, setAdding] = useState(false);
  return (
    <View style={{ gap: 22 }}>
      <Section title="Home">
        <Card>
          <Text style={x.name}>Today's Home, every morning at 3am</Text>
          <T.Dim>
            {ops.home.building
              ? 'Building now…'
              : `Last built ${when(ops.home.builtAt)}${ops.home.last && !ops.home.last.ok ? ' · last run failed' : ''}`}
          </T.Dim>
        </Card>
      </Section>
      <Section
        title="Schedules"
        count={ops.schedules.length}
        right={
          adding ? null : (
            <Button label="Add" kind="soft" small icon="add" onPress={() => setAdding(true)} />
          )
        }
      >
        {adding ? (
          <ScheduleForm
            onDone={() => {
              setAdding(false);
              refresh();
            }}
          />
        ) : null}
        {ops.schedules.length === 0 && !adding ? (
          <T.Dim>
            Nothing yet. A schedule runs a prompt on its own at the times you set, in its own chat,
            and notifies you with the reply. You can also ask any chat to set one up.
          </T.Dim>
        ) : null}
        {ops.schedules.map((s) => (
          <ScheduleCard key={s.id} s={s} refresh={refresh} />
        ))}
      </Section>
    </View>
  );
}

function ScheduleCard({ s, refresh }: { s: ScheduleView; refresh: () => void }) {
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState('');
  if (editing)
    return (
      <ScheduleForm
        s={s}
        onDone={() => {
          setEditing(false);
          refresh();
        }}
      />
    );
  return (
    <Card mute={!s.enabled}>
      <View style={x.line}>
        <Pressable style={{ flex: 1 }} onPress={() => router.push(`/chat/sched-${s.id}`)}>
          <Text style={x.name}>{s.name}</Text>
          <T.Dim style={{ fontSize: 13 }}>
            <Text style={{ fontFamily: f.mono }}>{s.cron}</Text>
            {s.enabled ? ` · next ${when(s.nextRunAt)}` : ' · paused'}
            {s.lastRunAt ? ` · last ${when(s.lastRunAt)}` : ''}
          </T.Dim>
        </Pressable>
        <Switch
          value={s.enabled}
          onValueChange={async (v) => {
            await api.changeSchedule(s.id, { enabled: v });
            refresh();
          }}
          {...toggle}
        />
      </View>
      <T.Body numberOfLines={3} style={{ color: c.ink3 }}>
        {s.prompt}
      </T.Body>
      <View style={[x.line, { gap: 4 }]}>
        <Button
          label="Run now"
          kind="soft"
          small
          icon="play"
          onPress={async () => {
            try {
              await api.runSchedule(s.id);
              setNote('Started.');
              refresh();
            } catch (e) {
              setNote((e as Error).message);
            }
          }}
        />
        <Button label="Edit" kind="plain" small onPress={() => setEditing(true)} />
        <View style={{ flex: 1 }} />
        <Pressable
          hitSlop={8}
          accessibilityLabel={`Delete ${s.name}`}
          onPress={async () => {
            await api.dropSchedule(s.id);
            refresh();
          }}
        >
          <Ionicons name="trash-outline" size={18} color={c.ink3} />
        </Pressable>
      </View>
      {note ? <T.Dim>{note}</T.Dim> : null}
    </Card>
  );
}

const PRESETS: [string, string][] = [
  ['0 8 * * *', 'Every day 08:00'],
  ['30 7 * * 1-5', 'Weekdays 07:30'],
  ['0 18 * * 0', 'Sundays 18:00'],
  ['0 */4 * * *', 'Every 4 hours'],
];

function ScheduleForm({ s, onDone }: { s?: ScheduleView; onDone: () => void }) {
  const [name, setName] = useState(s?.name ?? '');
  const [prompt, setPrompt] = useState(s?.prompt ?? '');
  const [cron, setCron] = useState(s?.cron ?? '0 8 * * *');
  const [err, setErr] = useState('');
  const save = async () => {
    try {
      if (s) await api.changeSchedule(s.id, { name, prompt, cron });
      else await api.addSchedule({ name, prompt, cron });
      onDone();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <Card>
      <TextInput
        value={name}
        onChangeText={setName}
        placeholder="Name (e.g. Weather and commute)"
        placeholderTextColor={c.ink4}
        style={x.input}
      />
      <TextInput
        value={prompt}
        onChangeText={setPrompt}
        placeholder="What to do each time"
        placeholderTextColor={c.ink4}
        style={[x.input, { minHeight: 90, textAlignVertical: 'top' }]}
        multiline
      />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {PRESETS.map(([v, label]) => (
          <Pressable
            key={v}
            onPress={() => setCron(v)}
            style={[x.chip, cron === v && { backgroundColor: c.select }]}
          >
            <Text style={[x.chipText, cron === v && { color: c.ink }]}>{label}</Text>
          </Pressable>
        ))}
      </View>
      <TextInput
        value={cron}
        onChangeText={setCron}
        placeholder="minute hour day month weekday"
        placeholderTextColor={c.ink4}
        autoCapitalize="none"
        autoCorrect={false}
        style={[x.input, { fontFamily: f.mono }]}
      />
      <T.Dim style={{ fontSize: 13 }}>
        Cron, local time: minute hour day month weekday. “30 7 * * 1-5” is weekdays at 07:30.
      </T.Dim>
      {err ? <T.Dim style={{ color: c.red }}>{err}</T.Dim> : null}
      <View style={x.line}>
        <Button
          label={s ? 'Save' : 'Add schedule'}
          small
          onPress={save}
          disabled={!name.trim() || !prompt.trim()}
        />
        <Button label="Cancel" kind="plain" small onPress={onDone} />
      </View>
    </Card>
  );
}

function Runs({ ops }: { ops: OpsView }) {
  const name = (by?: string) => {
    if (by === 'home') return 'Home';
    const id = by?.replace(/^schedule:/, '');
    return ops.schedules.find((s) => s.id === id)?.name ?? 'Schedule';
  };
  return (
    <View style={{ gap: 22 }}>
      <Section title="Unattended runs" count={ops.runs.length}>
        {ops.runs.length === 0 ? <T.Dim>None in the last month.</T.Dim> : null}
        {ops.runs.map((t) => (
          <RunRow
            key={`${t.chatId}${t.at}`}
            t={t}
            label={name(t.by)}
            onPress={() => router.push(`/chat/${t.chatId}`)}
          />
        ))}
      </Section>
      {ops.failures.length ? (
        <Section title="Recent failures" count={ops.failures.length}>
          {ops.failures.map((t) => (
            <RunRow
              key={`${t.chatId}${t.at}`}
              t={t}
              label={t.title}
              onPress={() => router.push(`/chat/${t.chatId}`)}
            />
          ))}
        </Section>
      ) : null}
    </View>
  );
}

function RunRow({ t, label, onPress }: { t: TurnView; label: string; onPress: () => void }) {
  const icon = t.ok ? 'checkmark-circle' : t.stopped ? 'stop-circle' : 'alert-circle';
  const color = t.ok ? c.accent : t.stopped ? c.ink3 : c.red;
  return (
    <Pressable onPress={onPress} style={[x.line, x.row]}>
      <Ionicons name={icon} size={20} color={color} />
      <View style={{ flex: 1 }}>
        <Text style={x.rowName}>{label}</Text>
        <T.Dim style={{ fontSize: 13 }}>
          {[when(t.at), `${mins(t)} min`, usd(t.costUsd), t.model].join(' · ')}
        </T.Dim>
        {t.error ? (
          <T.Dim numberOfLines={2} style={{ fontSize: 13, color: c.red }}>
            {t.error}
          </T.Dim>
        ) : null}
      </View>
    </Pressable>
  );
}

function Usage({ ops }: { ops: OpsView }) {
  const [win, setWin] = useState<'today' | 'week' | 'month'>('today');
  const u: UsageView = ops.usage[win];
  return (
    <View style={{ gap: 22 }}>
      <Segments
        options={[
          ['today', 'Today'],
          ['week', '7 days'],
          ['month', '30 days'],
        ]}
        value={win}
        onChange={setWin}
      />
      <View style={x.stats}>
        <Stat label="Spend" value={usd(u.costUsd)} />
        <Stat label="Turns" value={String(u.turns)} />
        <Stat label="Tokens in" value={tokens(u.inputTokens)} />
        <Stat label="Tokens out" value={tokens(u.outputTokens)} />
      </View>
      <T.Dim style={{ fontSize: 13 }}>
        Spend is what the engines report: Claude's is notional on the subscription, ChatGPT reports
        none, OpenCode's is real.
      </T.Dim>
      {u.models.length ? (
        <Section title="By model">
          {u.models.map((m) => (
            <Bar
              key={m.model}
              label={m.model}
              sub={`${m.turns} turns`}
              value={m.costUsd}
              max={u.models[0]?.costUsd ?? 0}
            />
          ))}
        </Section>
      ) : null}
      {u.chats.length ? (
        <Section title="Costliest chats">
          {u.chats.map((ch) => (
            <Pressable key={ch.chatId} onPress={() => router.push(`/chat/${ch.chatId}`)}>
              <Bar
                label={ch.title || 'Untitled'}
                sub={`${ch.turns} turns`}
                value={ch.costUsd}
                max={u.chats[0]?.costUsd ?? 0}
              />
            </Pressable>
          ))}
        </Section>
      ) : null}
    </View>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <Card style={{ flexGrow: 1, flexBasis: '40%', gap: 2 }}>
      <T.Dim style={{ fontSize: 13 }}>{label}</T.Dim>
      <Text style={x.big}>{value}</Text>
    </Card>
  );
}

function Bar({
  label,
  sub,
  value,
  max,
}: {
  label: string;
  sub: string;
  value: number;
  max: number;
}) {
  return (
    <View style={{ gap: 4 }}>
      <View style={x.line}>
        <Text style={[x.rowName, { flex: 1 }]} numberOfLines={1}>
          {label}
        </Text>
        <T.Dim style={{ fontSize: 13 }}>
          {sub} · {usd(value)}
        </T.Dim>
      </View>
      <View style={x.track}>
        <View style={[x.fill, { width: `${max ? Math.max(2, (100 * value) / max) : 0}%` }]} />
      </View>
    </View>
  );
}

function System({ ops }: { ops: OpsView }) {
  const sys = ops.system;
  if (!sys) return null;
  const gb = (b: number) => `${(b / 1024 ** 3).toFixed(1)} GB`;
  const up = sys.hostUptimeSec;
  const upText = up > 86400 ? `${Math.floor(up / 86400)} days` : `${Math.floor(up / 3600)} hours`;
  return (
    <View style={{ gap: 22 }}>
      <View style={x.stats}>
        <Stat label="Memory" value={`${gb(sys.memUsed)} / ${gb(sys.memTotal)}`} />
        <Stat label="Pressure" value={sys.pressure} />
        <Stat
          label={`Load (${sys.cores} cores)`}
          value={sys.load.map((l) => l.toFixed(1)).join(' ')}
        />
        <Stat label="Swap" value={sys.swapUsed === null ? '—' : gb(sys.swapUsed)} />
      </View>
      <T.Dim>
        Up {upText} · phone browser {ops.phone ? 'connected' : 'not connected'}
      </T.Dim>
      <Section title="Biggest apps">
        {sys.groups.map((g) => (
          <Bar
            key={g.name}
            label={g.count > 1 ? `${g.name} (${g.count})` : g.name}
            sub={`${g.cpu.toFixed(0)}% CPU`}
            value={g.rssKb / 1024 ** 2}
            max={(sys.groups[0]?.rssKb ?? 0) / 1024 ** 2}
          />
        ))}
      </Section>
    </View>
  );
}

const toggle = {
  trackColor: { true: c.accent, false: c.select },
  thumbColor: c.ink,
  activeThumbColor: c.ink,
} as object;

const x = StyleSheet.create({
  name: { fontFamily: f.head, fontSize: 17, color: c.ink },
  rowName: { fontFamily: f.medium, fontSize: 15, color: c.ink2 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  row: { paddingVertical: 6 },
  big: { fontFamily: f.head, fontSize: 22, color: c.ink },
  stats: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  chip: { paddingVertical: 6, paddingHorizontal: 12, borderRadius: 999, backgroundColor: c.tint },
  chipText: { fontFamily: f.ui, fontSize: 14, color: c.ink3 },
  track: { height: 4, backgroundColor: c.select, borderRadius: 2 },
  fill: { height: 4, backgroundColor: c.accent, borderRadius: 2 },
  input: {
    fontFamily: f.body,
    fontSize: 16,
    color: c.ink,
    backgroundColor: c.raised,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
});
