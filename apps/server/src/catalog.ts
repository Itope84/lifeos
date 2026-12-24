/**
 * Claude's live model catalog. Claude Code lists each family
 * under an alias (opus, sonnet, haiku, fable) with the version it points to now; a new release shows up when the
 * Agent SDK is updated (the owner updates it by hand), with no code change here. Until the catalog has been read,
 * the versions below stand in.
 */

export interface CatalogModel {
  id: string;
  label: string;
}

/** The newest version of each family known without the catalog (the picker's list if it can't be read). */
const FALLBACK: CatalogModel[] = [
  { id: 'claude-opus-5-6', label: 'Opus 5.6' },
  { id: 'claude-sonnet-5-6', label: 'Sonnet 5.6' },
  { id: 'claude-haiku-5-5', label: 'Haiku 5.5' },
];

let models: CatalogModel[] = FALLBACK;
let live = false;

/** "claude-opus-5-6" → { family: "opus", version: [5, 6] }; null for anything else (dated ids too). */
export function parseClaude(id: string): { family: string; version: number[] } | null {
  const m = /^claude-([a-z]+)((?:-\d{1,2})+)$/.exec(id);
  if (!m?.[1] || !m[2]) return null;
  return { family: m[1], version: m[2].slice(1).split('-').map(Number) };
}

const newer = (a: number[], b: number[]) => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d) return d > 0;
  }
  return false;
};

/**
 * Takes Claude Code's catalog (supportedModels): one row per family alias, the version it resolves to. "default" and
 * the pinned older versions are left out.
 */
export function setClaudeCatalog(
  rows: { value: string; resolvedModel?: string; displayName: string }[],
) {
  const out: CatalogModel[] = [];
  for (const r of rows) {
    const id = r.resolvedModel ?? r.value;
    if (r.value === 'default' || r.value.startsWith('claude-') || !parseClaude(id)) continue;
    if (!out.some((m) => m.id === id)) out.push({ id, label: r.displayName });
  }
  if (!out.length) return;
  models = out;
  live = true;
}

/** The picker's Claude list: the newest of each family. */
export const claudeModels = () => models;

/** Whether the live catalog has been read (only then are chats moved to a newer version). */
export const catalogLive = () => live;

/** The newest version of a family ("opus" → "claude-opus-5-6"), or undefined if the catalog has none. */
export function latestOf(family: string): string | undefined {
  return models.find((m) => parseClaude(m.id)?.family === family)?.id;
}

/**
 * A Claude model string with families resolved: "opus@high" → "claude-opus-5-6@high". Anything else is returned as
 * it is (ChatGPT and OpenCode models, exact Claude versions).
 */
export function resolveModel(model: string): string {
  const [name = model, effort] = model.split('@');
  if (!/^[a-z]+$/.test(name)) return model;
  const id = latestOf(name);
  return id ? (effort ? `${id}@${effort}` : id) : model;
}

/**
 * The same model on the newest version of its family, when the live catalog has a newer one ("claude-opus-5-5@high"
 * → "claude-opus-5-6@high"); otherwise unchanged. Never moves to an older version.
 */
export function upgradeModel(model: string): string {
  const [name = model, effort] = model.split('@');
  const was = parseClaude(name);
  if (!was || !live) return model;
  const id = latestOf(was.family);
  const now = id && parseClaude(id);
  if (!id || !now || !newer(now.version, was.version)) return model;
  return effort ? `${id}@${effort}` : id;
}
