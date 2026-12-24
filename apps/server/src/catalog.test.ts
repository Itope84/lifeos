import { describe, expect, it } from 'vitest';
import {
  claudeModels,
  latestOf,
  parseClaude,
  resolveModel,
  setClaudeCatalog,
  upgradeModel,
} from './catalog.ts';
import { tierModel } from './limits.ts';

describe('Claude catalog', () => {
  it('reads families from version ids, not dated or odd ones', () => {
    expect(parseClaude('claude-opus-5-6')).toEqual({ family: 'opus', version: [5, 6] });
    expect(parseClaude('claude-sonnet-5')).toEqual({ family: 'sonnet', version: [5] });
    expect(parseClaude('claude-haiku-4-5-20251001')).toBeNull();
    expect(parseClaude('gpt-6.2-sol')).toBeNull();
  });

  it('before the catalog is read: resolves families from the built-in list and moves no chat', () => {
    expect(resolveModel('opus@high')).toBe('claude-opus-5-6@high');
    expect(upgradeModel('claude-opus-5-5@high')).toBe('claude-opus-5-5@high');
  });

  it('takes the newest of each family from the live catalog, and follows a new release', () => {
    // As Claude Code's supportedModels lists it on 22 Dec, then with an imagined Opus 5.7.
    const rows = [
      { value: 'default', resolvedModel: 'claude-opus-5-6', displayName: 'Default (recommended)' },
      { value: 'opus', resolvedModel: 'claude-opus-5-6', displayName: 'Opus 5.6' },
      { value: 'claude-opus-5-5', resolvedModel: 'claude-opus-5-5', displayName: 'Opus 5.5' },
      { value: 'sonnet', resolvedModel: 'claude-sonnet-5-6', displayName: 'Sonnet 5.6' },
      { value: 'fable', resolvedModel: 'claude-fable-5-2', displayName: 'Fable 5.2' },
      { value: 'haiku', resolvedModel: 'claude-haiku-5-5', displayName: 'Haiku 5.5' },
      { value: 'claude-haiku-4-5-20251001', displayName: 'Haiku 4.5' },
    ];
    setClaudeCatalog(rows);
    expect(claudeModels().map((m) => m.label)).toEqual([
      'Opus 5.6',
      'Sonnet 5.6',
      'Fable 5.2',
      'Haiku 5.5',
    ]);
    expect(tierModel(4, 'claude')).toBe('claude-opus-5-6@high');
    expect(tierModel(2, 'claude')).toBe('claude-sonnet-5-6@medium');
    expect(tierModel(2, 'codex')).toBe('gpt-6.2-sol@medium');
    expect(upgradeModel('claude-sonnet-5-5@medium')).toBe('claude-sonnet-5-6@medium');
    expect(upgradeModel('claude-haiku-5-5')).toBe('claude-haiku-5-5');
    expect(upgradeModel('gpt-6.2-sol@medium')).toBe('gpt-6.2-sol@medium');

    setClaudeCatalog(
      rows.map((r) =>
        r.value === 'opus'
          ? { ...r, resolvedModel: 'claude-opus-5-7', displayName: 'Opus 5.7' }
          : r,
      ),
    );
    expect(latestOf('opus')).toBe('claude-opus-5-7');
    expect(upgradeModel('claude-opus-5-6@high')).toBe('claude-opus-5-7@high');
    // Never down: a chat already on a newer version than the catalog stays.
    expect(upgradeModel('claude-opus-5-8')).toBe('claude-opus-5-8');
  });
});
