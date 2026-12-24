import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { api } from '@/lib/api';
import { c, f, scheme, themeCss } from '@/lib/theme';
import { T } from './ui';
import { WebHtml } from './WebHtml';

/**
 * A block an agent built for this chat (blocks/<name>.html in its folder), shown in a sealed frame: its own script
 * runs, but it can't reach the network, your sign-in or the app. It gets the fence's data as window.BLOCK_DATA and
 * the theme as CSS variables. Its light or dark is the app's whatever the block says: a frame that disagrees with the
 * page around it is painted on solid white (or black). "Keep" saves it to the household's block library, so any chat can use it.
 */
export function CustomBlock({
  name,
  data,
  url,
  chatId,
}: {
  name: string;
  data: unknown;
  url: string;
  chatId?: string | undefined;
}) {
  const [html, setHtml] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const [kept, setKept] = useState('');
  const lib = useQuery({ queryKey: ['blocks'], queryFn: api.blocks });
  const inLibrary = lib.data?.some((b) => b.name === name);
  useEffect(() => {
    fetch(url)
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`blocks/${name}.html is missing`))))
      .then(setHtml)
      .catch((e: Error) => setErr(e.message));
  }, [url, name]);
  if (err) return <T.Dim style={{ color: c.red }}>{err}</T.Dim>;
  if (html === null) return <View style={{ height: 60 }} />;
  const doc = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:"><style>:root{${themeCss()}color-scheme:${scheme()}!important}html,body{margin:0;padding:0;background:transparent;color:var(--ink);font:16px/1.5 "Avenir Next",-apple-system,system-ui,sans-serif}</style><script>window.BLOCK_DATA=${JSON.stringify(data ?? null).replace(/</g, '\\u003c')};</script></head><body>${html}</body></html>`;
  return (
    <View style={st.wrap}>
      <WebHtml doc={doc} title={name} />
      {chatId && lib.data && !inLibrary ? (
        <Pressable
          disabled={!!kept}
          onPress={async () => {
            try {
              await api.keepBlock(chatId, name);
              setKept('Kept in the block library.');
              void lib.refetch();
            } catch (e) {
              setKept((e as Error).message);
            }
          }}
          hitSlop={6}
          style={{ alignSelf: 'flex-start' }}
        >
          <Text style={st.keep}>{kept || 'Keep this block'}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const st = StyleSheet.create({
  wrap: { gap: 6 },
  keep: { fontFamily: f.ui, fontSize: 13, color: c.ink4 },
});
