import { Ionicons } from '@expo/vector-icons';
import { createContext, useContext, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { c, f } from '@/lib/theme';

/**
 * A page you can work on: tick its checklists, fill in its inputs, and (in edit mode) rewrite a section.
 * Provided by the page view (and the phones' block embed); absent in chat replies, where all of this is
 * read-only. What you enter is saved into the page itself, so the agent reads it on its next turn.
 */
export interface PageEdit {
  check: (text: string, nth: number, checked: boolean) => Promise<void>;
  input: (target: { name: string; label: string; nth: number }, value: string) => Promise<void>;
  /** Edit mode: pencils beside the headings. */
  editing: boolean;
  editSection: (heading: string, nth: number) => void;
}

export const PageEditContext = createContext<PageEdit | null>(null);

/** `[ ] text` or `[x] text` at the start of a list item. */
export function checkItem(item: string): { checked: boolean; text: string } | null {
  const m = /^\[([ xX])\]\s+([\s\S]*)$/.exec(item);
  return m ? { checked: m[1] !== ' ', text: m[2] ?? '' } : null;
}

export interface InputModel {
  name: string;
  label: string;
  kind: 'text' | 'long' | 'date' | 'choice';
  options: string[];
  value: string;
}

/** An ```input block: label, kind, options, value (a JSON string, or bare text). */
export function parseInput(name: string, body: string): InputModel {
  const field = (k: string) =>
    body
      .split('\n')
      .map((l) => new RegExp(`^\\s*${k}\\s*:(.*)$`).exec(l)?.[1])
      .find((v) => v !== undefined)
      ?.trim() ?? '';
  const read = (v: string) => {
    if (v.startsWith('"'))
      try {
        const s = JSON.parse(v);
        if (typeof s === 'string') return s;
      } catch {
        // Bare text that happens to start with a quote.
      }
    return v;
  };
  const kind = field('kind');
  return {
    name,
    label: read(field('label')),
    kind: kind === 'long' || kind === 'date' || kind === 'choice' ? kind : 'text',
    options: field('options')
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean),
    value: read(field('value')),
  };
}

/** A checklist item: a box you can tick when the page allows it. */
export function CheckRow({
  item,
  nth,
  children,
}: {
  item: { checked: boolean; text: string };
  nth: number;
  children: React.ReactNode;
}) {
  const edit = useContext(PageEditContext);
  const [checked, setChecked] = useState(item.checked);
  useEffect(() => setChecked(item.checked), [item.checked]);
  const toggle = async () => {
    if (!edit) return;
    const next = !checked;
    setChecked(next);
    try {
      await edit.check(item.text, nth, next);
    } catch {
      setChecked(!next);
    }
  };
  return (
    <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
      <Pressable
        onPress={toggle}
        disabled={!edit}
        hitSlop={8}
        accessibilityRole="checkbox"
        accessibilityState={{ checked }}
        style={[st.box, checked && st.boxOn]}
      >
        {checked ? <Ionicons name="checkmark" size={14} color={c.onAccent} /> : null}
      </Pressable>
      <View style={[{ flex: 1 }, checked && { opacity: 0.6 }]}>{children}</View>
    </View>
  );
}

/** An input the agent asked you to fill in. Saved when you leave the field (or pick an option). */
export function InputBlock({ model, nth = 0 }: { model: InputModel; nth?: number }) {
  const edit = useContext(PageEditContext);
  const [value, setValue] = useState(model.value);
  const [saved, setSaved] = useState(model.value);
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  useEffect(() => {
    setValue(model.value);
    setSaved(model.value);
  }, [model.value]);
  const save = async (v: string) => {
    if (!edit || v === saved) return;
    setState('saving');
    try {
      await edit.input({ name: model.name, label: model.label, nth }, v);
      setSaved(v);
      setState('saved');
    } catch {
      setState('failed');
    }
  };
  return (
    <View style={st.input}>
      {model.label ? <Text style={st.label}>{model.label}</Text> : null}
      {model.kind === 'choice' ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {model.options.map((o) => (
            <Pressable
              key={o}
              disabled={!edit}
              onPress={() => {
                const v = value === o ? '' : o;
                setValue(v);
                void save(v);
              }}
              style={[st.choice, value === o && st.choiceOn]}
            >
              <Text style={[st.choiceText, value === o && { color: c.onAccent }]}>{o}</Text>
            </Pressable>
          ))}
        </View>
      ) : edit ? (
        <TextInput
          value={value}
          onChangeText={setValue}
          onBlur={() => void save(value)}
          multiline={model.kind === 'long'}
          placeholder={model.kind === 'date' ? 'YYYY-MM-DD' : 'Type here'}
          placeholderTextColor={c.ink4}
          style={[st.field, model.kind === 'long' && { minHeight: 90, textAlignVertical: 'top' }]}
        />
      ) : (
        <Text style={[st.value, !value && { color: c.ink4 }]}>{value || 'Not filled in'}</Text>
      )}
      {state !== 'idle' ? (
        <Text style={[st.state, state === 'failed' && { color: c.red }]}>
          {state === 'saving'
            ? 'Saving…'
            : state === 'saved'
              ? 'Saved'
              : "Couldn't save. Try again."}
        </Text>
      ) : null}
    </View>
  );
}

/** The pencil beside a heading in edit mode. */
export function SectionPencil({ heading, nth }: { heading: string; nth: number }) {
  const edit = useContext(PageEditContext);
  if (!edit?.editing) return null;
  return (
    <Pressable
      onPress={() => edit.editSection(heading, nth)}
      hitSlop={10}
      accessibilityLabel={`Edit ${heading}`}
      style={st.pencil}
    >
      <Ionicons name="pencil" size={15} color={c.accent} />
    </Pressable>
  );
}

const st = StyleSheet.create({
  box: {
    width: 20,
    height: 20,
    marginTop: 2,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: c.ink4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boxOn: { backgroundColor: c.accent, borderColor: c.accent },
  input: { borderWidth: 1, borderColor: c.rule, borderRadius: 10, padding: 12, gap: 8 },
  label: { fontFamily: f.medium, fontSize: 14, color: c.ink2 },
  field: {
    fontFamily: f.body,
    fontSize: 16,
    color: c.ink,
    borderWidth: 1,
    borderColor: c.ruleStrong,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  value: { fontFamily: f.body, fontSize: 16, color: c.ink },
  choice: {
    borderWidth: 1,
    borderColor: c.ruleStrong,
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  choiceOn: { backgroundColor: c.accent, borderColor: c.accent },
  choiceText: { fontFamily: f.medium, fontSize: 14, color: c.ink2 },
  state: { fontFamily: f.body, fontSize: 12, color: c.ink4 },
  pencil: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: c.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
