import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const str = (description: string) => ({ type: 'string', description });
const tool = (
  name: string,
  description: string,
  properties: Record<string, unknown>,
  required: string[] = [],
) => ({
  name,
  description,
  inputSchema: { type: 'object' as const, properties, required, additionalProperties: false },
  annotations: { readOnlyHint: name !== 'note_add', destructiveHint: false, openWorldHint: false },
});

/** The panel's own tools, the same for both providers. */
export const PANEL_TOOLS = [
  tool(
    'notes_read',
    "The panel's shared notes: what anyone has found, with sources. Look here before searching or reading.",
    { match: str('Only notes with this text in them') },
  ),
  tool(
    'note_add',
    "Add what you found to the shared notes, for everyone. Facts, not opinions. Notes can't be changed: if one looks wrong, add a challenge to it. Returns any new notes from the others.",
    {
      kind: {
        type: 'string',
        enum: ['fact', 'not_found', 'challenge'],
        description:
          'fact: something a source says. not_found: what you looked for and where, without luck. challenge: why another note may be wrong',
      },
      text: str('The finding in a sentence or two, with figures and dates'),
      source: str('The page address or the file it came from (needed for a fact)'),
      sure: { type: 'string', enum: ['high', 'medium', 'low'] },
      about: str('For a challenge: the note it is about, e.g. n3'),
    },
    ['kind', 'text'],
  ),
  tool('files_list', "The files you can read: this chat's, and its repo's in a coding chat.", {
    match: str('Only paths with this text in them'),
  }),
  tool(
    'files_search',
    'Find text inside those files.',
    { text: str('The text to find'), match: str('Only in paths with this text in them') },
    ['text'],
  ),
  tool(
    'file_read',
    'Read one of those files.',
    { path: str('Its path as files_list gives it'), from_line: { type: 'integer', minimum: 1 } },
    ['path'],
  ),
];

/** One MCP request over HTTP (stateless: every request stands alone). */
export async function panelMcp(
  req: Request,
  call: (name: string, args: Record<string, unknown>) => Promise<string>,
): Promise<Response> {
  const server = new Server({ name: 'panel', version: '1.0.0' }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: PANEL_TOOLS }));
  server.setRequestHandler(CallToolRequestSchema, async (r) => {
    try {
      const text = await call(r.params.name, r.params.arguments ?? {});
      return { content: [{ type: 'text', text }] };
    } catch (e) {
      return { content: [{ type: 'text', text: (e as Error).message }], isError: true };
    }
  });
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(req);
}
