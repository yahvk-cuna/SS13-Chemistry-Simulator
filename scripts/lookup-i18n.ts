import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import {
  formatLookupOutput,
  lookupTerm,
  type GlossaryValue,
  type HashPairCatalog,
  type I18nCatalog,
  type TypeVarsCatalog,
} from './lookup-i18n-lib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '..');
const UPSTREAM_DIR = resolve(ROOT_DIR, '../Tianguan13');

function printHelp(): void {
  console.log(
    [
      '用法:',
      '  bun run i18n -- [--fuzzy] [--all] [--limit <N>] <关键词...>',
      '',
      '选项:',
      '  -f, --fuzzy        直接进行子串匹配（默认先忽略大小写精确匹配，无结果时自动回退子串）',
      '  -a, --all          扩展查询 obj.json / mob.json / type_vars.json',
      '  -n, --limit <N>    每个来源最多展示条数（默认 15）',
      '  -h, --help         显示帮助',
      '',
      '说明:',
      '  按 AGENTS.md 中文术语优先级依次查询 ../Tianguan13 下的：',
      '  [P1] tools/i18n/mt/glossary.zh-Hans.json（含 note）',
      '  [P2] strings/i18n/zh-Hans/tgui.json',
      '  [P2] strings/i18n/en/datum.json + strings/i18n/zh-Hans/datum.json（哈希两跳）',
      '  [P2] strings/i18n/health_scan_labels.json',
    ].join('\n'),
  );
}

function readJsonFile<T>(relPath: string): T {
  const fullPath = resolve(UPSTREAM_DIR, relPath);
  if (!existsSync(fullPath)) {
    throw new Error(`缺少上游词库文件: ${relPath}`);
  }
  return JSON.parse(readFileSync(fullPath, 'utf8')) as T;
}

function loadHashPair(scope: 'datum' | 'obj' | 'mob'): HashPairCatalog {
  return {
    en: readJsonFile<Record<string, string>>(`strings/i18n/en/${scope}.json`),
    zh: readJsonFile<Record<string, string>>(`strings/i18n/zh-Hans/${scope}.json`),
  };
}

function loadCatalog(includeAll: boolean): I18nCatalog {
  const healthRaw = readJsonFile<{ 'zh-Hans'?: Record<string, string> }>(
    'strings/i18n/health_scan_labels.json',
  );

  const catalog: I18nCatalog = {
    glossary: readJsonFile<Record<string, GlossaryValue>>('tools/i18n/mt/glossary.zh-Hans.json'),
    tgui: readJsonFile<Record<string, string>>('strings/i18n/zh-Hans/tgui.json'),
    datum: loadHashPair('datum'),
    healthScan: healthRaw['zh-Hans'] ?? {},
  };

  if (includeAll) {
    catalog.obj = loadHashPair('obj');
    catalog.mob = loadHashPair('mob');
    catalog.typeVars = readJsonFile<TypeVarsCatalog>('strings/i18n/type_vars.json');
  }

  return catalog;
}

function main(): void {
  const args = process.argv.slice(2);
  let fuzzy = false;
  let includeAll = false;
  let limit = 15;
  const queries: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--help' || arg === '-h') {
      printHelp();
      return;
    }
    if (arg === '--fuzzy' || arg === '-f') {
      fuzzy = true;
      continue;
    }
    if (arg === '--all' || arg === '-a') {
      includeAll = true;
      continue;
    }
    if (arg === '--limit' || arg === '-n') {
      const raw = args[++i];
      const parsed = Number.parseInt(raw ?? '', 10);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        console.error(`无效的 --limit 数值: ${raw ?? '(空)'}`);
        process.exit(1);
      }
      limit = parsed;
      continue;
    }
    if (arg.startsWith('-')) {
      console.error(`未知选项: ${arg}`);
      printHelp();
      process.exit(1);
    }
    queries.push(arg);
  }

  if (queries.length === 0) {
    printHelp();
    process.exit(1);
  }

  if (!existsSync(UPSTREAM_DIR)) {
    console.error(
      '无法读取上游仓库 ../Tianguan13（目录不存在或无访问权限），请确认同级目录下存在 Tianguan13 仓库并具备读取权限。',
    );
    process.exit(1);
  }

  let catalog: I18nCatalog;
  try {
    catalog = loadCatalog(includeAll);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`读取上游 ../Tianguan13 官汉词库失败：${message}`);
    process.exit(1);
  }

  const results = queries.map((q) => lookupTerm(catalog, q, { fuzzy, limit }));
  console.log(formatLookupOutput(results));
}

main();
