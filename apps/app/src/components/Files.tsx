import { Ionicons } from '@expo/vector-icons';
import type { Artifact, ArtifactKind } from '@lifeos/shared';
import { useQuery } from '@tanstack/react-query';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { api } from '@/lib/api';
import { openFile, saveFile } from '@/lib/files';
import { useLive } from '@/lib/live';
import { c, f } from '@/lib/theme';

export const fileIcon: Record<ArtifactKind, keyof typeof Ionicons.glyphMap> = {
  document: 'document-text-outline',
  slides: 'easel-outline',
  sheet: 'grid-outline',
  page: 'globe-outline',
  image: 'image-outline',
  audio: 'musical-notes-outline',
  video: 'film-outline',
  other: 'document-outline',
};

/** "PPTX · 36 KB". */
export function fileLine(a: Artifact) {
  const ext = a.name.includes('.') ? a.name.split('.').pop()?.toUpperCase() : '';
  const size =
    a.size >= 1_048_576
      ? `${(a.size / 1_048_576).toFixed(1)} MB`
      : a.size >= 1024
        ? `${Math.round(a.size / 1024)} KB`
        : `${a.size} bytes`;
  return ext ? `${ext} · ${size}` : size;
}

const field = (source: string, key: string) =>
  new RegExp(`^\\s*${key}:[ \\t]*(.+)$`, 'm')
    .exec(source)?.[1]
    ?.trim()
    .replace(/^["']|["']$/g, '');

/** The ```file block an agent places in a reply or page. */
export function FileCard({ source, chatId }: { source: string; chatId?: string | undefined }) {
  const path = field(source, 'path') ?? '';
  const version = useLive((x) => x.listVersion);
  const busy = useLive((x) => (chatId ? !!x.busy[chatId] : false));
  const q = useQuery({
    queryKey: ['fileinfo', chatId, path, version, busy],
    queryFn: () => api.fileInfo(chatId ?? '', path),
    enabled: !!chatId && !!path,
    retry: false,
    placeholderData: (p) => p,
  });
  const missing = !path || !chatId || (q.error as { status?: number } | null)?.status === 404;
  const file = missing ? undefined : q.data;
  const name = field(source, 'title') ?? file?.name ?? path.split('/').pop() ?? 'File';
  return (
    <View style={[st.card, missing && { backgroundColor: 'transparent' }]}>
      <Pressable
        onPress={() => file && void openFile(file)}
        disabled={!file}
        style={st.main}
        accessibilityRole="button"
        accessibilityLabel={`Open ${name}`}
      >
        <View style={st.icon}>
          <Ionicons
            name={missing ? 'help-outline' : fileIcon[file?.kind ?? 'other']}
            size={20}
            color={missing ? c.ink4 : c.accent}
          />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={st.name} numberOfLines={2}>
            {name}
          </Text>
          <Text style={st.line}>
            {missing ? 'This file is missing.' : file ? fileLine(file) : '…'}
          </Text>
        </View>
      </Pressable>
      {file ? (
        <Pressable
          onPress={() => saveFile(file)}
          hitSlop={10}
          accessibilityLabel={`Download ${name}`}
        >
          <Ionicons name="download-outline" size={20} color={c.ink3} />
        </Pressable>
      ) : null}
    </View>
  );
}

const st = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: c.rule,
    backgroundColor: c.surface,
  },
  main: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 },
  icon: {
    width: 40,
    height: 40,
    borderRadius: 10,
    backgroundColor: c.tint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: { fontFamily: f.medium, fontSize: 16, color: c.ink },
  line: { fontFamily: f.body, fontSize: 13, color: c.ink4 },
});
