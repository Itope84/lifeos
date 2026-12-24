import { Ionicons } from '@expo/vector-icons';
import type { Briefing, Place } from '@lifeos/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { AppState, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { api } from '@/lib/api';
import { c, f } from '@/lib/theme';
import { LifeosNative } from '../../modules/lifeos-native';
import { Button, T } from './ui';

const DAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Settings › Briefing: what the morning Home uses for weather, commute and news nudges, and the phone's location. */
export function BriefingSettings({ briefing }: { briefing: Briefing }) {
  const qc = useQueryClient();
  const weather = useQuery({ queryKey: ['weather'], queryFn: api.weather });
  const save = async (patch: Partial<Briefing>) => {
    await api.saveSettings({ briefing: { ...briefing, ...patch } });
    await qc.invalidateQueries({ queryKey: ['me'] });
    void weather.refetch();
  };
  const commute = briefing.commute ?? { days: [1, 2, 3, 4, 5], leave: '08:00', back: '17:30' };
  return (
    <View style={{ gap: 18 }}>
      {weather.data?.now && weather.data.today ? (
        <T.Body style={{ color: c.ink }}>
          {Math.round(weather.data.now.temp)}° {weather.data.now.sky} now ·{' '}
          {Math.round(weather.data.today.min)}–{Math.round(weather.data.today.max)}° today
          {weather.data.today.rain >= 40 ? ` · ${weather.data.today.rain}% rain` : ''}
          <Text style={{ color: c.ink4 }}> · {weather.data.place?.name.split(',')[0]}</Text>
        </T.Body>
      ) : null}
      <PlaceField
        label="Home"
        hint="Weather where you are most days."
        place={briefing.home}
        onPick={(home) => save(home ? { home } : { home: undefined })}
      />
      <PlaceField
        label="Work"
        hint="Weather for the way back."
        place={briefing.work}
        onPick={(work) => save(work ? { work } : { work: undefined })}
      />
      <View style={{ gap: 8 }}>
        <Text style={x.label}>Work days</Text>
        <View style={x.line}>
          {DAYS.map((d, i) => {
            const on = briefing.commute?.days.includes(i) ?? false;
            return (
              <Pressable
                key={i}
                accessibilityLabel={`Day ${i}`}
                onPress={() => {
                  const days = on
                    ? commute.days.filter((x) => x !== i)
                    : [...commute.days, i].sort();
                  void save({ commute: { ...commute, days } });
                }}
                style={[x.day, on && { backgroundColor: c.accent }]}
              >
                <Text style={[x.dayText, on && { color: c.onAccent }]}>{d}</Text>
              </Pressable>
            );
          })}
        </View>
        <View style={x.line}>
          <TimeField
            label="Leave"
            value={commute.leave}
            onSave={(leave) => save({ commute: { ...commute, leave } })}
          />
          <TimeField
            label="Back"
            value={commute.back}
            onSave={(back) => save({ commute: { ...commute, back } })}
          />
        </View>
      </View>
      <MailAndCalendar />
      <Topics topics={briefing.news} onChange={(news) => save({ news })} />
      <PhoneLocation />
    </View>
  );
}

function PlaceField({
  label,
  hint,
  place,
  onPick,
}: {
  label: string;
  hint: string;
  place: Place | undefined;
  onPick: (p: Place | null) => void;
}) {
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState(false);
  const [hits, setHits] = useState<Place[]>([]);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (q.trim().length < 3) return setHits([]);
    const t = setTimeout(() => {
      api
        .places(q)
        .then((h) => {
          setHits(h);
          setErr(h.length ? '' : 'Nothing found. Try a postcode.');
        })
        .catch((e: Error) => setErr(e.message));
    }, 500);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <View style={{ gap: 8 }}>
      <View style={x.line}>
        <View style={{ flex: 1 }}>
          <Text style={x.label}>{label}</Text>
          <T.Dim style={{ fontSize: 13 }}>{place ? place.name : hint}</T.Dim>
        </View>
        <Button
          label={editing ? 'Cancel' : place ? 'Change' : 'Set'}
          kind="plain"
          small
          onPress={() => {
            setEditing(!editing);
            setQ('');
          }}
        />
        {place && !editing ? (
          <Pressable hitSlop={8} accessibilityLabel={`Clear ${label}`} onPress={() => onPick(null)}>
            <Ionicons name="close" size={18} color={c.ink3} />
          </Pressable>
        ) : null}
      </View>
      {editing ? (
        <>
          <TextInput
            value={q}
            onChangeText={setQ}
            placeholder="Town, street or postcode"
            placeholderTextColor={c.ink4}
            autoFocus
            style={x.input}
          />
          {hits.map((h) => (
            <Pressable
              key={`${h.lat},${h.lon}`}
              onPress={() => {
                onPick({ ...h, name: h.name.split(', ').slice(0, 2).join(', ') });
                setEditing(false);
                setQ('');
              }}
              style={x.hit}
            >
              <Ionicons name="location-outline" size={16} color={c.ink3} />
              <T.Body style={{ flex: 1, fontSize: 15 }}>{h.name}</T.Body>
            </Pressable>
          ))}
          {err ? <T.Dim>{err}</T.Dim> : null}
        </>
      ) : null}
    </View>
  );
}

function TimeField({
  label,
  value,
  onSave,
}: {
  label: string;
  value: string;
  onSave: (v: string) => void;
}) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const ok = HHMM.test(v);
  return (
    <View style={{ flex: 1, gap: 4 }}>
      <T.Dim style={{ fontSize: 13 }}>{label}</T.Dim>
      <TextInput
        value={v}
        onChangeText={setV}
        onBlur={() => ok && v !== value && onSave(v)}
        onSubmitEditing={() => ok && v !== value && onSave(v)}
        placeholder="08:00"
        placeholderTextColor={c.ink4}
        keyboardType="numbers-and-punctuation"
        style={[x.input, !ok && { borderColor: c.red, borderWidth: 1 }]}
      />
    </View>
  );
}

function Topics({ topics, onChange }: { topics: string[]; onChange: (t: string[]) => void }) {
  const [t, setT] = useState('');
  const add = () => {
    const v = t.trim();
    if (v && !topics.includes(v)) onChange([...topics, v]);
    setT('');
  };
  return (
    <View style={{ gap: 8 }}>
      <Text style={x.label}>News to watch</Text>
      <T.Dim style={{ fontSize: 13 }}>
        Companies, tickers, your line of work, places. Home mentions news only when it touches you.
      </T.Dim>
      {topics.length ? (
        <View style={[x.line, { flexWrap: 'wrap', gap: 6 }]}>
          {topics.map((n) => (
            <Pressable
              key={n}
              onPress={() => onChange(topics.filter((x) => x !== n))}
              style={x.chip}
              accessibilityLabel={`Remove ${n}`}
            >
              <Text style={x.chipText}>{n}</Text>
              <Ionicons name="close" size={14} color={c.ink3} />
            </Pressable>
          ))}
        </View>
      ) : null}
      <TextInput
        value={t}
        onChangeText={setT}
        onSubmitEditing={add}
        onBlur={add}
        placeholder="Add a topic"
        placeholderTextColor={c.ink4}
        style={x.input}
      />
    </View>
  );
}

/** Gmail (app password) and Google Calendar (secret iCal address), read only. Each is tested before it's kept. */
function MailAndCalendar() {
  const q = useQuery({ queryKey: ['accounts'], queryFn: api.accounts });
  const [user, setUser] = useState('');
  const [pass, setPass] = useState('');
  const [ical, setIcal] = useState('');
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState('');
  const put = async (what: string, x: Parameters<typeof api.setAccounts>[0]) => {
    setBusy(what);
    setNote('');
    try {
      await api.setAccounts(x);
      setUser('');
      setPass('');
      setIcal('');
      void q.refetch();
    } catch (e) {
      setNote((e as Error).message);
    }
    setBusy('');
  };
  const st = q.data;
  return (
    <View style={{ gap: 14 }}>
      <View style={{ gap: 8 }}>
        <View style={x.line}>
          <View style={{ flex: 1 }}>
            <Text style={x.label}>Gmail</Text>
            <T.Dim style={{ fontSize: 13 }}>
              {st?.gmail
                ? `Reading ${st.gmail} (read only).`
                : 'Home reads what needs you. Needs an app password: Google Account › Security › 2-Step Verification › App passwords.'}
            </T.Dim>
          </View>
          {st?.gmail ? (
            <Button
              label="Remove"
              kind="plain"
              small
              onPress={() => put('gmail', { gmail: null })}
            />
          ) : null}
        </View>
        {st && !st.gmail ? (
          <>
            <TextInput
              value={user}
              onChangeText={setUser}
              placeholder="you@gmail.com"
              placeholderTextColor={c.ink4}
              autoCapitalize="none"
              keyboardType="email-address"
              style={x.input}
            />
            <TextInput
              value={pass}
              onChangeText={setPass}
              placeholder="App password (16 letters)"
              placeholderTextColor={c.ink4}
              autoCapitalize="none"
              secureTextEntry
              style={x.input}
            />
            <Button
              label={busy === 'gmail' ? 'Checking…' : 'Connect Gmail'}
              kind="soft"
              small
              disabled={!!busy || !user.trim() || !pass.trim()}
              onPress={() => put('gmail', { gmail: { user, pass } })}
            />
          </>
        ) : null}
      </View>
      <View style={{ gap: 8 }}>
        <View style={x.line}>
          <View style={{ flex: 1 }}>
            <Text style={x.label}>Calendar</Text>
            <T.Dim style={{ fontSize: 13 }}>
              {st?.calendar
                ? 'Connected (read only).'
                : 'Today’s events on Home. Google Calendar › Settings › your calendar › “Secret address in iCal format”.'}
            </T.Dim>
          </View>
          {st?.calendar ? (
            <Button label="Remove" kind="plain" small onPress={() => put('ical', { ical: null })} />
          ) : null}
        </View>
        {st && !st.calendar ? (
          <>
            <TextInput
              value={ical}
              onChangeText={setIcal}
              placeholder="https://calendar.google.com/calendar/ical/…/basic.ics"
              placeholderTextColor={c.ink4}
              autoCapitalize="none"
              autoCorrect={false}
              style={x.input}
            />
            <Button
              label={busy === 'ical' ? 'Checking…' : 'Connect calendar'}
              kind="soft"
              small
              disabled={!!busy || !ical.trim()}
              onPress={() => put('ical', { ical })}
            />
          </>
        ) : null}
      </View>
      {note ? <T.Dim style={{ color: c.red }}>{note}</T.Dim> : null}
    </View>
  );
}

/** Android: the app's location access. Web: share once from this browser. */
function PhoneLocation() {
  const [access, setAccess] = useState(() => LifeosNative?.locationAccess() ?? null);
  const [note, setNote] = useState('');
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active' && LifeosNative) setAccess(LifeosNative.locationAccess());
    });
    return () => sub.remove();
  }, []);
  if (LifeosNative && access)
    return (
      <View style={{ gap: 8 }}>
        <Text style={x.label}>Location</Text>
        <T.Dim style={{ fontSize: 13 }}>
          {access === 'always'
            ? 'Allowed all the time: weather where you are, and “tell me when I’m near…” works with the app closed.'
            : access === 'foreground'
              ? 'Allowed while LifeOS is open. “Tell me when I’m near…” needs “Allow all the time”.'
              : 'Off. Location gives weather where you are and “tell me when I’m near…”.'}
        </T.Dim>
        {access !== 'always' ? (
          <Button
            label={access === 'none' ? 'Allow location' : 'Allow all the time'}
            kind="soft"
            small
            icon="location-outline"
            onPress={() => LifeosNative?.askLocation(true)}
          />
        ) : null}
      </View>
    );
  if (Platform.OS !== 'web' || typeof navigator === 'undefined' || !navigator.geolocation)
    return null;
  return (
    <View style={{ gap: 8 }}>
      <Text style={x.label}>Location</Text>
      <T.Dim style={{ fontSize: 13 }}>
        The Android app keeps it current. From a browser you can share it once.
      </T.Dim>
      <Button
        label="Share where I am now"
        kind="soft"
        small
        icon="location-outline"
        onPress={() =>
          navigator.geolocation.getCurrentPosition(
            async (pos) => {
              await api.reportLocation(
                pos.coords.latitude,
                pos.coords.longitude,
                pos.coords.accuracy,
              );
              setNote('Shared.');
            },
            (e) => setNote(e.message),
            { timeout: 15_000 },
          )
        }
      />
      {note ? <T.Dim>{note}</T.Dim> : null}
    </View>
  );
}

const x = StyleSheet.create({
  label: { fontFamily: f.medium, fontSize: 15, color: c.ink },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  day: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.tint,
  },
  dayText: { fontFamily: f.medium, fontSize: 14, color: c.ink3 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 999,
    backgroundColor: c.tint,
  },
  chipText: { fontFamily: f.ui, fontSize: 14, color: c.ink2 },
  hit: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 },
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
