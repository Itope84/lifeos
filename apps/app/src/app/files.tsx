import { router, useLocalSearchParams } from 'expo-router';
import { FilesGallery } from '@/components/FilesGallery';
import { usePanelChat } from '@/lib/panel';

export default function Files() {
  usePanelChat(null);
  const { chat } = useLocalSearchParams<{ chat?: string }>();
  return (
    <FilesGallery
      chat={chat}
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/'))}
    />
  );
}
