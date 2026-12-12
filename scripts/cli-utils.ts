import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { GlossaryValue, HashPairCatalog, I18nCatalog, TypeVarsCatalog } from './lookup-i18n-lib';

export const SCRIPTS_DIR = dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = resolve(SCRIPTS_DIR, '..');
export const UPSTREAM_DIR = resolve(ROOT_DIR, '../Tianguan13');
export const MANIFEST_PATH = resolve(SCRIPTS_DIR, 'upstream-manifest.json');
export const FIXTURES_DIR = resolve(ROOT_DIR, 'src/engine/__tests__/fixtures');
export const SMOKE_SNAPSHOT_PATH = resolve(FIXTURES_DIR, 'reagent-smoke.snapshot.json');
export const INTERACTION_SNAPSHOT_PATH = resolve(FIXTURES_DIR, 'golden-interactions.snapshot.json');

export function readJsonFile<T>(filePath: string): T {
  return JSON.parse(readFileSync(filePath, 'utf8')) as T;
}

export function readJsonOrEmpty<T>(filePath: string): T {
  if (!existsSync(filePath)) return {} as T;
  return readJsonFile<T>(filePath);
}

export function writeJsonFile(filePath: string, data: unknown): void {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
}

export function parseListFlag(args: readonly string[], flag: string): string[] | null {
  const idx = args.indexOf(flag);
  if (idx === -1) return null;
  const val = args[idx + 1];
  if (!val || val.startsWith('--')) return [];
  return val
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function loadUpstreamI18nCatalog(upstreamDir: string, includeAll = false): I18nCatalog {
  const readUpstreamJson = <T>(relPath: string): T => {
    const fullPath = resolve(upstreamDir, relPath);
    if (!existsSync(fullPath)) {
      throw new Error(`缺少上游词库文件: ${relPath}`);
    }
    return readJsonFile<T>(fullPath);
  };

  const loadHashPair = (scope: 'datum' | 'obj' | 'mob'): HashPairCatalog => ({
    en: readUpstreamJson<Record<string, string>>(`strings/i18n/en/${scope}.json`),
    zh: readUpstreamJson<Record<string, string>>(`strings/i18n/zh-Hans/${scope}.json`),
  });

  const healthRaw = readUpstreamJson<{ 'zh-Hans'?: Record<string, string> }>(
    'strings/i18n/health_scan_labels.json',
  );

  const catalog: I18nCatalog = {
    glossary: readUpstreamJson<Record<string, GlossaryValue>>('tools/i18n/mt/glossary.zh-Hans.json'),
    tgui: readUpstreamJson<Record<string, string>>('strings/i18n/zh-Hans/tgui.json'),
    datum: loadHashPair('datum'),
    healthScan: healthRaw['zh-Hans'] ?? {},
  };

  if (includeAll) {
    catalog.obj = loadHashPair('obj');
    catalog.mob = loadHashPair('mob');
    catalog.typeVars = readUpstreamJson<TypeVarsCatalog>('strings/i18n/type_vars.json');
  }

  return catalog;
}
