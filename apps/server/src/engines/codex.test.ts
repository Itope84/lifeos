import { describe, expect, it } from 'vitest';
import { splitModel, unwrapShell } from './codex.ts';

describe('Codex engine helpers', () => {
  it('reads the effort off a model string', () => {
    expect(splitModel('gpt-6.2-sol@medium')).toEqual({ model: 'gpt-6.2-sol', effort: 'medium' });
    expect(splitModel('gpt-6-luna')).toEqual({ model: 'gpt-6-luna' });
  });

  it('shows the Gate the command, not the shell wrapper', () => {
    expect(unwrapShell("/bin/zsh -lc 'ls /tmp | head -3'")).toBe('ls /tmp | head -3');
    expect(unwrapShell("/bin/zsh -lc 'echo '\\''hi'\\'''")).toBe("echo 'hi'");
    expect(unwrapShell('git status')).toBe('git status');
    // With a single quote inside, Codex wraps the command in double quotes.
    expect(
      unwrapShell(
        String.raw`/bin/zsh -lc "life lifeos block_show '{\"name\":\"picnic\",\"cost\":\"\$5\"}'"`,
      ),
    ).toBe(`life lifeos block_show '{"name":"picnic","cost":"$5"}'`);
    expect(unwrapShell(`/bin/zsh -lc 'a "b" '"'"'c'"'"`)).toBe(`a "b" 'c'`);
    // Anything the outer shell would expand, or more after the command, is left as it is for the Gate to refuse.
    for (const cmd of [
      '/bin/zsh -lc "life $(rm x)"',
      '/bin/zsh -lc "life `rm x`"',
      '/bin/zsh -lc "life" ; rm x',
      "/bin/zsh -lc 'life' && rm x",
      '/bin/zsh -lc "life',
    ])
      expect(unwrapShell(cmd)).toBe(cmd);
  });
});
