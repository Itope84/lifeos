import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import { useLive } from './live';

/** The chat list, refetched whenever the server says it changed. */
export function useChats() {
  const version = useLive((s) => s.listVersion);
  return useQuery({ queryKey: ['chats', version], queryFn: api.chats, placeholderData: (p) => p });
}

/** The first message of a new Learn topic. */
export function learnPrompt(text: string) {
  return `${text}\n\nThis is a new Learn topic. Ask me one or two short questions about what I already know and why I want this, then build page.md: one lesson if this fits a sitting, or, for a long subject, a course (intro, outline of chapters, Chapter 1 only).`;
}
