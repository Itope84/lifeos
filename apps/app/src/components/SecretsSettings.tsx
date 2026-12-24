import { SECRET_KINDS, type SecretSummary } from '@lifeos/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { api } from '@/lib/api';
import { c, f } from '@/lib/theme';
import { Button, s, T } from './ui';

const KIND: Record<SecretSummary['kind'], string> = {
  payment_card: 'Card',
  login: 'Sign-in',
  personal_info: 'Personal details',
};

/**
 * Cards, sign-ins and personal details saved for agents. The values stay in the Mac's Keychain; View and Edit fetch
 * them for this device only (the server refuses from the Mac itself, where agents run).
 */
export function SecretsSettings() {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['secrets'], queryFn: api.secrets });
  const [open, setOpen] = useState<{ id: string; mode: 'view' | 'edit' } | null>(null);
  const forget = async (id: string) => {
    await api.forgetSecret(id);
    if (open?.id === id) setOpen(null);
    await qc.invalidateQueries({ queryKey: ['secrets'] });
  };
  return (
    <View style={{ gap: 14 }}>
      <T.Dim>
        When an agent needs to pay, sign in or fill in your details, it asks here with the site and
        amount. You pick one of these or type a new one, and that approves it. LifeOS types it into
        that site only; the agent never sees it. Virtual cards with a limit are a good fit.
      </T.Dim>
      {list.data?.length === 0 ? <T.Dim>Nothing saved yet.</T.Dim> : null}
      <View>
        {(list.data ?? []).map((x) => (
          <View key={x.id} style={[s.row, { gap: 10 }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <View style={{ flex: 1, gap: 2 }}>
                <T.Body style={{ color: c.ink }}>{x.label}</T.Body>
                <T.Dim style={{ fontSize: 13 }}>
                  {KIND[x.kind]}
                  {x.lastUsed ? ` · last used ${new Date(x.lastUsed).toLocaleDateString()}` : ''}
                </T.Dim>
              </View>
              <Button
                label={open?.id === x.id && open.mode === 'view' ? 'Hide' : 'View'}
                kind="plain"
                onPress={() =>
                  setOpen(
                    open?.id === x.id && open.mode === 'view' ? null : { id: x.id, mode: 'view' },
                  )
                }
                small
              />
              <Button
                label="Edit"
                kind="plain"
                onPress={() => setOpen({ id: x.id, mode: 'edit' })}
                small
              />
              <Button label="Forget" kind="plain" onPress={() => void forget(x.id)} small />
            </View>
            {open?.id === x.id ? (
              <Values
                key={`${x.id}-${open.mode}`}
                item={x}
                mode={open.mode}
                done={async () => {
                  setOpen(null);
                  await qc.invalidateQueries({ queryKey: ['secrets'] });
                }}
              />
            ) : null}
          </View>
        ))}
      </View>
    </View>
  );
}

/** One saved secret's values: shown, or in a form to change. */
function Values({
  item,
  mode,
  done,
}: {
  item: SecretSummary;
  mode: 'view' | 'edit';
  done: () => Promise<void>;
}) {
  const q = useQuery({
    queryKey: ['secret-values', item.id],
    queryFn: () => api.viewSecret(item.id),
    gcTime: 0,
    staleTime: 0,
  });
  const [draft, setDraft] = useState<Record<string, string> | null>(null);
  const [site, setSite] = useState(item.site ?? '');
  const [error, setError] = useState('');
  const fields = SECRET_KINDS[item.kind].fields;
  if (q.error)
    return <Text style={{ color: c.red, fontFamily: f.ui }}>{(q.error as Error).message}</Text>;
  if (!q.data) return <T.Dim>Loading…</T.Dim>;
  const values = draft ?? q.data.values;
  if (mode === 'view')
    return (
      <View style={{ gap: 6 }}>
        {item.site ? <Line label="Site" value={item.site} /> : null}
        {fields
          .filter((x) => values[x.key])
          .map((x) => (
            <Line key={x.key} label={x.label} value={values[x.key] ?? ''} />
          ))}
      </View>
    );
  const save = async () => {
    setError('');
    try {
      await api.editSecret(item.id, values, item.kind === 'login' ? site : undefined);
      await done();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <View style={{ gap: 8 }}>
      {item.kind === 'login' ? <Box label="Site" value={site} onChange={setSite} /> : null}
      {fields.map((x) => (
        <Box
          key={x.key}
          label={`${x.label}${x.optional || item.kind === 'personal_info' ? ' (optional)' : ''}`}
          value={values[x.key] ?? ''}
          secure={x.input === 'password'}
          onChange={(v) => setDraft({ ...values, [x.key]: v })}
        />
      ))}
      {error ? <Text style={{ color: c.red, fontFamily: f.ui }}>{error}</Text> : null}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button label="Save" onPress={() => void save()} small />
        <Button label="Cancel" kind="plain" onPress={() => void done()} small />
      </View>
    </View>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flexDirection: 'row', gap: 10 }}>
      <T.Dim style={{ fontSize: 14, width: 130 }}>{label}</T.Dim>
      <Text selectable style={{ fontFamily: f.mono, fontSize: 14, color: c.ink, flex: 1 }}>
        {value}
      </Text>
    </View>
  );
}

function Box({
  label,
  value,
  onChange,
  secure,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  secure?: boolean;
}) {
  return (
    <View style={{ gap: 4 }}>
      <T.Dim style={{ fontSize: 13 }}>{label}</T.Dim>
      <TextInput
        value={value}
        onChangeText={onChange}
        secureTextEntry={secure}
        autoCapitalize="none"
        autoCorrect={false}
        style={{
          fontFamily: f.body,
          fontSize: 16,
          color: c.ink,
          backgroundColor: c.raised,
          borderRadius: 12,
          paddingHorizontal: 12,
          paddingVertical: 10,
        }}
      />
    </View>
  );
}
