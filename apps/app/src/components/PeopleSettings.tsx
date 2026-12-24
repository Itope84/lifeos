import { Ionicons } from '@expo/vector-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Platform, Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { api, type PersonView } from '@/lib/api';
import { c, f } from '@/lib/theme';
import { QrCode } from './QrCode';
import { Button, Card, T } from './ui';

/**
 * Settings › People. The owner adds people, gives each a one-use sign-in code, sets their shell access and
 * ownership, and signs devices out. Everyone else sees only themselves and their own devices.
 */
export function PeopleSettings({
  admin,
  meId,
  show = 'all',
}: {
  admin: boolean;
  meId: string;
  /** "me": your own devices (Settings › Devices); "others": everyone else (Settings › People). */
  show?: 'all' | 'me' | 'others';
}) {
  const qc = useQueryClient();
  const people = useQuery({ queryKey: ['people'], queryFn: api.people });
  const [name, setName] = useState('');
  const [shell, setShell] = useState(false);
  const [note, setNote] = useState('');
  const [code, setCode] = useState<{ who: string; code: string } | null>(null);
  const [qr, setQr] = useState<{ who: string; link: string; expiresAt: string } | null>(null);
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ['people'] });
    await qc.invalidateQueries({ queryKey: ['me'] });
  };
  const add = async () => {
    setNote('');
    try {
      const r = await api.addPerson(name.trim(), shell);
      setCode({ who: r.person.name, code: r.code });
      setName('');
      setShell(false);
      await refresh();
    } catch (e) {
      setNote((e as Error).message);
    }
  };
  return (
    <View style={{ gap: 12 }}>
      {code ? <CodeCard who={code.who} code={code.code} onClose={() => setCode(null)} /> : null}
      {qr ? <QrCard {...qr} onClose={() => setQr(null)} /> : null}
      {(people.data ?? [])
        .filter((p) => show === 'all' || (show === 'me') === (p.id === meId))
        .map((p) => (
          <PersonCard
            key={p.id}
            p={p}
            me={p.id === meId}
            admin={admin}
            onCode={async () => {
              try {
                setCode({ who: p.name, code: (await api.invite(p.id)).code });
              } catch (e) {
                setNote((e as Error).message);
              }
            }}
            onEnrol={async () => {
              try {
                setQr({ who: p.name, ...(await api.enrol(p.id)) });
              } catch (e) {
                setNote((e as Error).message);
              }
            }}
            onChange={refresh}
          />
        ))}
      {admin && show !== 'me' ? (
        <Card>
          <Text style={x.name}>Add someone</Text>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="Their name"
            placeholderTextColor={c.ink4}
            style={x.input}
            onSubmitEditing={() => name.trim() && void add()}
          />
          <View style={x.line}>
            <T.Body style={{ flex: 1 }}>Shell access (commands and code)</T.Body>
            <Switch value={shell} onValueChange={setShell} {...toggle} />
          </View>
          <Button label="Add and get a sign-in code" onPress={add} disabled={!name.trim()} small />
        </Card>
      ) : null}
      {note ? <T.Dim style={{ color: c.red }}>{note}</T.Dim> : null}
      {people.error ? <T.Dim style={{ color: c.red }}>{people.error.message}</T.Dim> : null}
    </View>
  );
}

function PersonCard({
  p,
  me,
  admin,
  onCode,
  onEnrol,
  onChange,
}: {
  p: PersonView;
  me: boolean;
  admin: boolean;
  onCode: () => void;
  onEnrol: () => void;
  onChange: () => Promise<void>;
}) {
  const [err, setErr] = useState('');
  const change = async (patch: { shell?: boolean; admin?: boolean }) => {
    setErr('');
    try {
      await api.changePerson(p.id, patch);
      await onChange();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const signOut = async (device: string) => {
    try {
      await api.signOutDevice(p.id, device);
      await onChange();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <Card>
      <View style={x.line}>
        <Text style={[x.name, { flex: 1 }]}>
          {p.name}
          {me ? <Text style={x.tag}> · you</Text> : null}
          {p.admin ? <Text style={x.tag}> · owner</Text> : null}
        </Text>
      </View>
      {admin ? (
        <>
          <View style={x.line}>
            <T.Body style={{ flex: 1 }}>Shell access</T.Body>
            <Switch value={p.shell} onValueChange={(v) => change({ shell: v })} {...toggle} />
          </View>
          {!me ? (
            <View style={x.line}>
              <T.Body style={{ flex: 1 }}>Owner (manages people and access)</T.Body>
              <Switch value={p.admin} onValueChange={(v) => change({ admin: v })} {...toggle} />
            </View>
          ) : null}
        </>
      ) : null}
      <Text style={x.sub}>
        {p.devices.length
          ? `Signed in on ${p.devices.length} device${p.devices.length > 1 ? 's' : ''}`
          : 'Not signed in anywhere yet'}
      </Text>
      {p.devices.map((d) => (
        <View key={d.id} style={x.device}>
          <View style={{ flex: 1 }}>
            <Text style={x.deviceName}>
              {d.label}
              {d.current ? <Text style={x.tag}> · this one</Text> : null}
              {d.certificate ? <Text style={x.tag}> · works outside home</Text> : null}
            </Text>
            <Text style={x.when}>
              {d.lastUsed ? `Last used ${ago(d.lastUsed)}` : `Added ${ago(d.createdAt)}`}
            </Text>
          </View>
          {!d.current ? (
            <Pressable
              onPress={() => signOut(d.id)}
              hitSlop={8}
              accessibilityLabel={`Sign out ${d.label}`}
            >
              <Ionicons name="log-out-outline" size={20} color={c.ink3} />
            </Pressable>
          ) : null}
        </View>
      ))}
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <Button
          label="Add a phone (QR)"
          icon="qr-code-outline"
          kind="soft"
          small
          onPress={onEnrol}
        />
        <Button label="Sign-in code" icon="key-outline" kind="plain" small onPress={onCode} />
        {p.devices.some((d) => !d.current) && (admin || me) ? (
          <Button
            label="Sign out everywhere else"
            kind="plain"
            small
            onPress={async () => {
              for (const d of p.devices.filter((d) => !d.current)) await signOut(d.id);
            }}
          />
        ) : null}
      </View>
      {err ? <T.Dim style={{ color: c.red }}>{err}</T.Dim> : null}
    </Card>
  );
}

function CodeCard({ who, code, onClose }: { who: string; code: string; onClose: () => void }) {
  const where = Platform.OS === 'web' ? `${window.location.origin}/connect` : 'LifeOS';
  return (
    <Card hot>
      <View style={x.line}>
        <Text style={[x.name, { flex: 1 }]}>Sign-in code for {who}</Text>
        <Pressable onPress={onClose} hitSlop={8} accessibilityLabel="Close">
          <Ionicons name="close" size={20} color={c.ink3} />
        </Pressable>
      </View>
      <Text style={x.code} selectable>
        {code.replace(/(\d{3})(\d{3})/, '$1 $2')}
      </Text>
      <T.Dim>
        On the new device, open {where} and enter this code. It works once, for 30 minutes. They can
        then add LifeOS to their home screen and connect their own apps in Settings.
      </T.Dim>
    </Card>
  );
}

/** The QR a new phone scans with its Camera: the app there sets itself up, certificate and sign-in. */
function QrCard({
  who,
  link,
  expiresAt,
  onClose,
}: {
  who: string;
  link: string;
  expiresAt: string;
  onClose: () => void;
}) {
  const until = new Date(expiresAt).toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
  });
  return (
    <Card hot>
      <View style={x.line}>
        <Text style={[x.name, { flex: 1 }]}>Add a phone for {who}</Text>
        <Pressable onPress={onClose} hitSlop={8} accessibilityLabel="Close">
          <Ionicons name="close" size={20} color={c.ink3} />
        </Pressable>
      </View>
      <QrCode value={link} />
      <T.Dim>
        On the phone, install LifeOS, then point its Camera at this code. It sets itself up, works
        at home and outside, and signs in as {who}. Works once, until {until}.
      </T.Dim>
    </Card>
  );
}

function ago(iso: string): string {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 90) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

/** Switch colours: accent track, plain knob (the web's own knob colour is teal otherwise). */
const toggle = {
  trackColor: { true: c.accent, false: c.select },
  thumbColor: c.ink,
  activeThumbColor: c.ink,
} as object;

const x = StyleSheet.create({
  name: { fontFamily: f.head, fontSize: 17, color: c.ink },
  tag: { fontFamily: f.ui, fontSize: 13, color: c.ink4, fontWeight: '400' },
  sub: { fontFamily: f.ui, fontSize: 13, color: c.ink3 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  device: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4 },
  deviceName: { fontFamily: f.medium, fontSize: 15, color: c.ink2 },
  when: { fontFamily: f.ui, fontSize: 12, color: c.ink4 },
  code: { fontFamily: f.mono, fontSize: 34, letterSpacing: 4, color: c.ink },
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
