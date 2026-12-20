import { parseDocument } from 'yaml';
import { SCHEMA_VERSION } from './schema.ts';

export const SUPPORTED_SCHEMA_VERSIONS = [1] as const;

export type UpgradeResult =
  | { ok: true; data: unknown; fromVersion: number; toVersion: number }
  | { ok: false; message: string; version: number };

type UpgradeStep = (raw: Record<string, unknown>) => Record<string, unknown>;

/**
 * Version 2 is a synthetic compatibility step used to exercise the upgrade
 * machinery. It is not a published format; it intentionally carries the same
 * meaning as v1 so callers can test a future version change without changing
 * current serialized output.
 */
const UPGRADES = new Map<string, UpgradeStep>([
  ['1:2', (raw) => ({ ...raw, schema: 2 })],
  ['2:1', (raw) => ({ ...raw, schema: 1 })],
]);

export function upgradeRecipeFrontmatter(
  raw: unknown,
  targetVersion: number = SCHEMA_VERSION,
): UpgradeResult {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, message: 'Frontmatter must be an object.', version: targetVersion };
  }

  const record = raw as Record<string, unknown>;
  const sourceVersion =
    typeof record.schema === 'number' && Number.isInteger(record.schema) ? record.schema : -1;
  if (sourceVersion === -1) {
    return {
      ok: false,
      message: 'A recipe must declare its integer `schema` version.',
      version: targetVersion,
    };
  }
  if (sourceVersion === targetVersion) {
    return { ok: true, data: record, fromVersion: sourceVersion, toVersion: targetVersion };
  }

  const step = UPGRADES.get(`${sourceVersion}:${targetVersion}`);
  if (!step) {
    return {
      ok: false,
      message: `No format upgrade path from schema ${sourceVersion} to ${targetVersion}.`,
      version: sourceVersion,
    };
  }
  return {
    ok: true,
    data: step(record),
    fromVersion: sourceVersion,
    toVersion: targetVersion,
  };
}

export function upgradeRecipeText(
  source: string,
  targetVersion: number = SCHEMA_VERSION,
): UpgradeResult {
  const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match)
    return {
      ok: false,
      message: 'A recipe must start with a frontmatter block.',
      version: targetVersion,
    };
  const yamlDoc = parseDocument(match[1] ?? '');
  if (yamlDoc.errors.length > 0) {
    return {
      ok: false,
      message: yamlDoc.errors[0]?.message ?? 'Invalid YAML.',
      version: targetVersion,
    };
  }
  return upgradeRecipeFrontmatter(yamlDoc.toJS({ mapAsMap: false }), targetVersion);
}
