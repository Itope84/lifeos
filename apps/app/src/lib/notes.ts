/**
 * What a note's live blocks and files belong to: its notebook. They're asked for where a chat's are, with this in place
 * of the chat's id (server: notebooks.ts).
 */
export const noteHome = (scope: string, slug: string) => `note~${scope}~${slug.split('~')[0]}`;
export const isNoteHome = (id?: string) => !!id?.startsWith('note~');

/** A note's name (its "# " first line) and the rest, for editing them apart. */
export function splitNote(text: string): { title: string; body: string } {
  const m = /^\s*#[ \t]+(.*)(?:\n+|$)/.exec(text);
  return m
    ? { title: (m[1] ?? '').trim(), body: text.slice(m[0].length) }
    : { title: '', body: text };
}
export const joinNote = (title: string, body: string) =>
  title.trim() ? `# ${title.trim()}\n\n${body}` : body;
/** Has sections to edit one at a time. */
export const hasSections = (text: string) => /^##\s/m.test(text);
