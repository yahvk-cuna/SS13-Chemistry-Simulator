import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { EFFECT_TRAITS, MECHANISM_TRAITS } from '../src/engine/reagents';
import type { ReagentCategory } from '../src/engine/types';
import {
  ALL_VALID_TRAITS,
  filterReagents,
  formatQueryOutput,
  parseReagentLineRanges,
  renderReagentIndexMarkdown,
} from './reagent-index-lib';

const VALID_CATEGORIES = new Set<ReagentCategory>([
  'c2',
  'superior',
  'unique',
  'special',
  'drug',
  'toxin',
  'inverse',
  'helper',
]);

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '..');
const REAGENTS_TS_PATH = resolve(ROOT_DIR, 'src/engine/reagents.ts');
const OUTPUT_MD_PATH = resolve(ROOT_DIR, 'docs/REAGENT_INDEX.md');

function printHelp(): void {
  console.log(
    [
      '用法:',
      '  bun run reagents -- [--trait <特征>]... [--category <分类>] [关键词...]',
      '  bun run reagents -- --traits        列出全部可用特征名',
      '  bun run docs:gen                    生成/更新 docs/REAGENT_INDEX.md',
      '  bun run reagents -- --check         校验 docs/REAGENT_INDEX.md 是否最新',
    ].join('\n'),
  );
}

function main(): void {
  const args = process.argv.slice(2);
  let writeMode = false;
  let checkMode = false;
  let listTraitsMode = false;
  let category: ReagentCategory | undefined;
  const traits: string[] = [];
  const keywords: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--help' || arg === '-h') {
      printHelp();
      return;
    }
    if (arg === '--write') {
      writeMode = true;
      continue;
    }
    if (arg === '--check') {
      checkMode = true;
      continue;
    }
    if (arg === '--traits') {
      listTraitsMode = true;
      continue;
    }
    if (arg === '--trait' || arg === '-t') {
      const value = args[++i];
      if (!value) {
        console.error('缺少 --trait 参数值');
        process.exit(1);
      }
      traits.push(value);
      continue;
    }
    if (arg === '--category' || arg === '-c') {
      const value = args[++i] as ReagentCategory | undefined;
      if (!value || !VALID_CATEGORIES.has(value)) {
        console.error(
          `无效分类: ${value ?? '(空)'}；可选值: ${Array.from(VALID_CATEGORIES).join(', ')}`,
        );
        process.exit(1);
      }
      category = value;
      continue;
    }
    if (arg.startsWith('-')) {
      console.error(`未知选项: ${arg}`);
      printHelp();
      process.exit(1);
    }
    keywords.push(arg);
  }

  if (listTraitsMode) {
    console.log(`机制特征 (${MECHANISM_TRAITS.length}): ${MECHANISM_TRAITS.join('、')}`);
    console.log(`作用靶点 (${EFFECT_TRAITS.length}): ${EFFECT_TRAITS.join('、')}`);
    return;
  }

  if (writeMode || checkMode) {
    const expected = renderReagentIndexMarkdown();
    if (writeMode) {
      mkdirSync(dirname(OUTPUT_MD_PATH), { recursive: true });
      writeFileSync(OUTPUT_MD_PATH, expected, 'utf8');
      console.log(`已生成 docs/REAGENT_INDEX.md (${Buffer.byteLength(expected, 'utf8')} bytes)`);
      return;
    }
    if (!existsSync(OUTPUT_MD_PATH)) {
      console.error('docs/REAGENT_INDEX.md 不存在，请先运行 `bun run docs:gen`。');
      process.exit(1);
    }
    const actual = readFileSync(OUTPUT_MD_PATH, 'utf8');
    if (actual !== expected) {
      console.error('docs/REAGENT_INDEX.md 已过期，请运行 `bun run docs:gen` 更新。');
      process.exit(1);
    }
    console.log('docs/REAGENT_INDEX.md 已是最新。');
    return;
  }

  const invalidTraits = traits.filter((t) => !ALL_VALID_TRAITS.includes(t));
  if (invalidTraits.length > 0) {
    console.error(`无效特征: ${invalidTraits.join('、')}`);
    console.error(`可用特征: ${ALL_VALID_TRAITS.join('、')}`);
    process.exit(1);
  }

  const sourceText = readFileSync(REAGENTS_TS_PATH, 'utf8');
  const lineRanges = parseReagentLineRanges(sourceText);
  const matches = filterReagents({ traits, category, keywords }, lineRanges);
  console.log(formatQueryOutput(matches));
}

main();
