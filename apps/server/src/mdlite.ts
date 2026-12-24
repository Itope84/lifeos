/**
 * Tiny, safe Markdown → HTML for text LifeOS puts in a file itself (panels). Escapes
 * first, then supports only headings, bullet and numbered lists, **bold**, *italic*, `code` and http(s) links;
 * anything else stays plain text, so it can never inject markup.
 */
export const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

const inline = (s: string) =>
  esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(])\*([^\s*][^*]*)\*/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" rel="noopener">$1</a>');

export function markdownHtml(markdown: string): string {
  const out: string[] = [];
  let list: 'ul' | 'ol' | null = null;
  const close = () => {
    if (list) out.push(`</${list}>`);
    list = null;
  };
  const item = (kind: 'ul' | 'ol', html: string) => {
    if (list !== kind) {
      close();
      out.push(`<${kind}>`);
      list = kind;
    }
    out.push(html);
  };
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trim();
    const heading = /^#{1,6}\s+(.+)$/.exec(line);
    const bullet = /^[-*•]\s+(.+)$/.exec(line);
    const num = /^(\d+)[.)]\s+(.+)$/.exec(line);
    if (bullet) item('ul', `<li>${inline(bullet[1] as string)}</li>`);
    // Numbered from the text: a list broken by a paragraph carries on where it was.
    else if (num) item('ol', `<li value="${num[1]}">${inline(num[2] as string)}</li>`);
    else {
      close();
      if (heading) out.push(`<h4>${inline(heading[1] as string)}</h4>`);
      else if (line) out.push(`<p>${inline(line)}</p>`);
    }
  }
  close();
  return out.join('\n');
}
