import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Caps, IDLE_CLOSE_MS } from './caps.ts';

const ECHO = join(tmpdir(), 'lifeos-caps-test-echo.mjs');

describe('Caps idle close', () => {
  let caps: Caps | undefined;
  afterEach(async () => {
    await caps?.stop();
    rmSync(ECHO, { force: true });
  });

  it('closes an app server nobody has used, and starts it again on the next call', async () => {
    const { writeFileSync } = await import('node:fs');
    writeFileSync(
      ECHO,
      `import { McpServer } from '${import.meta.resolve('@modelcontextprotocol/sdk/server/mcp.js')}';
import { StdioServerTransport } from '${import.meta.resolve('@modelcontextprotocol/sdk/server/stdio.js')}';
const s = new McpServer({ name: 'echo', version: '1' });
s.tool('ping', async () => ({ content: [{ type: 'text', text: 'pong ' + process.pid }] }));
await s.connect(new StdioServerTransport());
`,
    );
    caps = new Caps(mkdtempSync(join(tmpdir(), 'lifeos-caps-')), {
      echo: { about: 'test', command: [process.execPath, ECHO] },
    });
    const first = await caps.call('p1', 'echo', 'ping', {});
    await caps.closeIdle(Date.now() + 1000);
    expect(await caps.call('p1', 'echo', 'ping', {})).toBe(first);
    await caps.closeIdle(Date.now() + IDLE_CLOSE_MS + 1000);
    const again = await caps.call('p1', 'echo', 'ping', {});
    expect(again).toMatch(/^pong \d+$/);
    expect(again).not.toBe(first);
  });
});

describe('Remote apps', () => {
  it('fills header keys from the environment and leaves an app out when its key is missing', async () => {
    const { resolveHeaders } = await import('./caps.ts');
    process.env.LIFEOS_TEST_KEY = 'k1';
    expect(resolveHeaders({ 'X-Key': '$LIFEOS_TEST_KEY', Plain: 'v' })).toEqual({
      'X-Key': 'k1',
      Plain: 'v',
    });
    expect(resolveHeaders({ 'X-Key': '$LIFEOS_TEST_MISSING' })).toBeNull();
    const caps = new Caps(mkdtempSync(join(tmpdir(), 'lifeos-caps-')), {
      ok: { about: 'a', url: 'https://example.com/mcp', headers: { K: '$LIFEOS_TEST_KEY' } },
      off: { about: 'b', url: 'https://example.com/mcp', headers: { K: '$LIFEOS_TEST_MISSING' } },
    });
    const person = { id: 'p', name: 'P', shell: true, admin: true };
    expect(caps.appsForMcp(person)).toEqual(['ok']);
    await caps.stop();
  });
});
