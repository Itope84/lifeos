import { type Approval, askFields, type SecretAsk, type SecretField } from '@lifeos/shared';
import { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { api } from '@/lib/api';
import { c, f } from '@/lib/theme';
import { Button, Check, T } from './ui';

/**
 * An agent's ask for a card, a sign-in or personal details: pick a saved one or type it. Giving it approves the
 * payment, sign-in or form; the agent never sees the values (LifeOS types them into the page on the named site).
 */
export function SecretForm({ a }: { a: Approval & { secret: SecretAsk } }) {
  const ask = a.secret;
  const card = ask.kind === 'payment_card';
  const personal = ask.kind === 'personal_info';
  const [picked, setPicked] = useState<string | null>(ask.saved[0]?.id ?? null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [save, setSave] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const typing = picked === null;
  // A saved set of personal details may lack some of what's asked: those are typed here.
  const have = ask.saved.find((x) => x.id === picked)?.fields;
  const shown = askFields(ask).filter(
    (x) => typing || (personal && have !== undefined && !have.includes(x.key)),
  );
  const ready = shown.every((x) => x.optional || values[x.key]?.trim());

  const give = () => {
    setSent(true);
    setError('');
    const typed = Object.fromEntries(shown.map((x) => [x.key, values[x.key] ?? '']));
    api
      .giveSecret(a.id, picked ? { savedId: picked, values: typed, save } : { values: typed, save })
      .catch((e: Error) => {
        setError(e.message);
        setSent(false);
      });
  };
  const no = () => {
    setSent(true);
    api.decide(a.id, 'no').catch(() => setSent(false));
  };

  return (
    <View style={{ gap: 12 }}>
      <Text style={st.what}>
        <Text style={st.strong}>{a.chatTitle}</Text> wants to{' '}
        {card ? 'pay' : personal ? 'give your details to' : 'sign in to'}{' '}
        <Text style={st.strong}>{ask.site}</Text>
        {ask.amount ? (
          <>
            {' '}
            · <Text style={st.strong}>{ask.amount}</Text>
          </>
        ) : null}
      </Text>
      <T.Dim>{ask.reason}</T.Dim>
      {ask.saved.length ? (
        <View style={{ gap: 6 }}>
          {ask.saved.map((s) => (
            <Choice
              key={s.id}
              on={picked === s.id}
              label={s.label}
              onPress={() => setPicked(s.id)}
            />
          ))}
          <Choice
            on={typing}
            label={card ? 'Another card' : personal ? 'Other details' : 'Another sign-in'}
            onPress={() => setPicked(null)}
          />
        </View>
      ) : null}
      {shown.length ? (
        <View style={{ gap: 8 }}>
          {typing ? null : <T.Dim style={{ fontSize: 13 }}>Not saved yet:</T.Dim>}
          {shown.map((x) => (
            <Field
              key={x.key}
              field={x}
              value={values[x.key] ?? ''}
              onChange={(v) => setValues((o) => ({ ...o, [x.key]: v }))}
            />
          ))}
          <Pressable onPress={() => setSave(!save)} style={st.row}>
            <Check on={save} onPress={() => setSave(!save)} />
            <T.Body style={{ fontSize: 15 }}>
              {typing ? 'Save for next time' : 'Add to the saved details'} (in the Mac’s Keychain)
            </T.Body>
          </Pressable>
        </View>
      ) : null}
      {error ? <Text style={{ color: c.red, fontFamily: f.ui }}>{error}</Text> : null}
      <View style={st.buttons}>
        <Button
          label={
            card
              ? `Approve${ask.amount ? ` ${ask.amount}` : ''}`
              : personal
                ? 'Approve'
                : 'Approve sign-in'
          }
          onPress={give}
          disabled={sent || !ready}
          small
        />
        <Button label="No" kind="plain" onPress={no} disabled={sent} small />
      </View>
      <T.Dim style={{ fontSize: 13 }}>
        The agent never sees these. LifeOS types them into {ask.site} only, for this one{' '}
        {card ? 'payment' : personal ? 'form' : 'sign-in'}.
      </T.Dim>
    </View>
  );
}

function Choice({ on, label, onPress }: { on: boolean; label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[st.choice, on && st.choiceOn]}>
      <View style={[st.radio, on && st.radioOn]} />
      <Text style={st.choiceText}>{label}</Text>
    </Pressable>
  );
}

function Field({
  field,
  value,
  onChange,
}: {
  field: SecretField;
  value: string;
  onChange: (v: string) => void;
}) {
  const web = Platform.OS === 'web';
  return (
    <View style={{ gap: 4 }}>
      <T.Dim style={{ fontSize: 13 }}>
        {field.label}
        {field.optional ? ' (if asked)' : ''}
      </T.Dim>
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={field.placeholder}
        placeholderTextColor={c.ink4}
        secureTextEntry={field.input === 'password'}
        autoCapitalize={
          ['name', 'first_name', 'last_name', 'town', 'county', 'country'].includes(field.key)
            ? 'words'
            : field.key === 'postcode' || field.key === 'vehicle_registration'
              ? 'characters'
              : field.key.startsWith('address')
                ? 'words'
                : 'none'
        }
        autoCorrect={false}
        keyboardType={
          field.input === 'number'
            ? 'number-pad'
            : field.input === 'email'
              ? 'email-address'
              : field.input === 'phone'
                ? 'phone-pad'
                : 'default'
        }
        // The phone's or browser's own autofill offers saved cards and passwords.
        {...(web
          ? { autoComplete: field.autofill as never }
          : { autoComplete: (field.autofill ?? 'off') as never })}
        style={st.input}
      />
    </View>
  );
}

const st = StyleSheet.create({
  what: { fontFamily: f.ui, fontSize: 16, lineHeight: 23, color: c.ink2 },
  strong: { fontWeight: '600', color: c.ink },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 4 },
  input: {
    fontFamily: f.body,
    fontSize: 16,
    color: c.ink,
    backgroundColor: c.raised,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  choice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: c.raised,
  },
  choiceOn: { backgroundColor: c.select },
  radio: { width: 16, height: 16, borderRadius: 8, borderWidth: 2, borderColor: c.ink4 },
  radioOn: { borderColor: c.accent, backgroundColor: c.accent },
  choiceText: { fontFamily: f.ui, fontSize: 15, color: c.ink },
});
