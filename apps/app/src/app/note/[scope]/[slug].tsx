import { router, useLocalSearchParams } from 'expo-router';
import { NoteView } from '@/components/NoteView';
import { usePanelChat } from '@/lib/panel';

export default function Note() {
  const { scope, slug, write } = useLocalSearchParams<{
    scope: string;
    slug: string;
    write?: string;
  }>();
  // No agent beside a private note: it couldn't read it.
  usePanelChat(scope === 'private' ? null : 'home');
  return (
    <NoteView
      key={`${scope}/${slug}`}
      scope={scope}
      slug={slug}
      write={write === '1'}
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/notebooks'))}
      onOpen={(id, how) => router.push(`/note/${id}${how?.write ? '?write=1' : ''}` as never)}
      onMoved={(id) => router.replace(`/note/${id}` as never)}
    />
  );
}
