import {
  EFFECT_TRAITS,
  MECHANISM_TRAITS,
  REAGENT_LIST,
  getReagentTraits,
  isNoAllergyReagent,
  isPurityIndependentEffect,
} from '../src/engine/reagents';
import type { ReagentCategory, ReagentDef } from '../src/engine/types';

export interface LineRange {
  start: number;
  end: number;
}

export interface ReagentQueryOptions {
  traits?: string[];
  category?: ReagentCategory;
  keywords?: string[];
}

export interface ReagentQueryMatch {
  reagent: ReagentDef;
  traits: string[];
  lineRange?: LineRange;
}

function formatNumber(n: number): string {
  return Number(n.toFixed(4)).toString();
}

function escapeMarkdownCell(text: string): string {
  return text.replace(/\|/g, '\\|');
}

/**
 * Parse 1-based [start, end] line ranges of each top-level entry inside `ALL_REAGENTS`
 * in `src/engine/reagents.ts` (supports both `{ ... }` object literals and `makeXxx({ ... })` calls).
 */
export function parseReagentLineRanges(sourceText: string): Map<string, LineRange> {
  const lines = sourceText.split(/\r?\n/);
  const result = new Map<string, LineRange>();

  let inArray = false;
  let currentStart = -1;
  let currentId: string | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNo = i + 1;

    if (!inArray) {
      if (/^const ALL_REAGENTS\b/.test(line)) {
        inArray = true;
      }
      continue;
    }

    if (/^\];\s*$/.test(line)) {
      break;
    }

    if (currentStart === -1) {
      if (/^  (?:\{|make[A-Za-z0-9_]+\(\{)\s*$/.test(line)) {
        currentStart = lineNo;
        currentId = null;
      }
      continue;
    }

    if (currentId === null) {
      const idMatch = /^\s+id:\s*'([^']+)'/.exec(line);
      if (idMatch) {
        currentId = idMatch[1];
      }
    }

    if (/^  \}\)?,\s*$/.test(line)) {
      if (currentId !== null) {
        result.set(currentId, { start: currentStart, end: lineNo });
      }
      currentStart = -1;
      currentId = null;
    }
  }

  return result;
}

export function formatReagentKeyNotes(def: ReagentDef): string {
  const notes: string[] = [];

  if (def.isMedicine && isNoAllergyReagent(def)) {
    notes.push('无过敏');
  } else if (!def.isMedicine && isNoAllergyReagent(def)) {
    notes.push('非药豁免过敏');
  }

  if (!isPurityIndependentEffect(def)) {
    notes.push('纯度影响药效');
  }

  if (def.inverseChemVal > 0) {
    const pct = formatNumber(def.inverseChemVal * 100);
    notes.push(def.inverseChemId ? `逆→\`${def.inverseChemId}\`(<${pct}%)` : `逆(<${pct}%)`);
  }

  if (def.selfConsuming) notes.push('无肝可代');
  if (def.deadProcess) notes.push('死后生效');
  if (def.ignoreStasis) notes.push('无视静滞');
  if (def.isToxin) notes.push('毒素');
  if (def.category === 'inverse') notes.push('逆产物');
  if (def.isOpioid) notes.push('阿片类');
  if (def.isDrug) notes.push('违禁药');
  if (def.isAlcohol) notes.push('酒精');

  return notes.length > 0 ? notes.join(' · ') : '—';
}

export function formatReagentRateAndOd(def: ReagentDef): string {
  const rate = `${formatNumber(def.metabolizationRate)}u/s`;
  const od = def.overdoseThreshold > 0 ? `OD ${formatNumber(def.overdoseThreshold)}u` : '无OD';
  const purity = def.defaultPurity < 1 ? ` · ${formatNumber(def.defaultPurity * 100)}%` : '';
  return `${rate} · ${od}${purity}`;
}

export function renderReagentIndexMarkdown(reagents: readonly ReagentDef[] = REAGENT_LIST): string {
  const lines: string[] = [
    '# 内置试剂速查索引（REAGENT_INDEX）',
    '',
    '> 本文档由 `bun run docs:gen` 基于 [src/engine/reagents.ts](../src/engine/reagents.ts) 自动生成，请勿手动编辑。',
    '> 按多特征交集筛选或获取 `reagents.ts` 实时行号请运行：`bun run reagents -- [--trait <特征>] [--category <分类>] [关键词]`。',
    '> 上游 `Tianguan13` 对应 `.dm` 源码路径映射（按归类默认文件 + 例外清单）见 [UPSTREAM_CACHE.md](UPSTREAM_CACHE.md) 第 2 节。',
    '',
    `- **收录总数**：${reagents.length} 种`,
    `- **机制特征（\`--trait\`）**：${MECHANISM_TRAITS.map((t) => `\`${t}\``).join('、')}`,
    `- **作用靶点（\`--trait\`）**：${EFFECT_TRAITS.map((t) => `\`${t}\``).join('、')}`,
    '',
    '| ID | 中文名 | 归类 | 作用靶点 | 代谢 / OD / 基准纯度 | 关键机制 / 逆产物 |',
    '| :--- | :--- | :--- | :--- | :--- | :--- |',
  ];

  for (const def of reagents) {
    const targets = def.targets.length > 0 ? def.targets.join('、') : '—';
    const row = [
      `\`${def.id}\``,
      escapeMarkdownCell(def.zhName),
      def.category,
      escapeMarkdownCell(targets),
      escapeMarkdownCell(formatReagentRateAndOd(def)),
      escapeMarkdownCell(formatReagentKeyNotes(def)),
    ].join(' | ');
    lines.push(`| ${row} |`);
  }

  lines.push('');
  return lines.join('\n');
}

export function filterReagents(
  options: ReagentQueryOptions,
  lineRanges?: ReadonlyMap<string, LineRange>,
  reagents: readonly ReagentDef[] = REAGENT_LIST,
): ReagentQueryMatch[] {
  const requiredTraits = (options.traits ?? []).map((t) => t.trim()).filter(Boolean);
  const keywords = (options.keywords ?? []).map((k) => k.trim().toLowerCase()).filter(Boolean);

  const matches: ReagentQueryMatch[] = [];

  for (const def of reagents) {
    if (options.category && def.category !== options.category) {
      continue;
    }

    const traits = getReagentTraits(def);
    if (requiredTraits.length > 0) {
      const traitSet = new Set(traits);
      const ok = requiredTraits.every((req) => traitSet.has(req));
      if (!ok) continue;
    }

    if (keywords.length > 0) {
      const haystack = [
        def.id,
        def.enName,
        def.zhName,
        ...(def.aliases ?? []),
        ...def.targets,
        def.inverseChemId ?? '',
        def.summaryZh,
      ]
        .join('\n')
        .toLowerCase();
      const ok = keywords.every((kw) => haystack.includes(kw));
      if (!ok) continue;
    }

    matches.push({
      reagent: def,
      traits,
      lineRange: lineRanges?.get(def.id),
    });
  }

  return matches;
}

export function formatQueryOutput(matches: readonly ReagentQueryMatch[]): string {
  if (matches.length === 0) {
    return '未找到匹配的试剂。可用 `bun run reagents -- --traits` 查看全部特征名。';
  }

  const lines: string[] = [`共匹配 ${matches.length} 种试剂：`];
  for (const { reagent: def, lineRange } of matches) {
    const loc = lineRange ? `L${lineRange.start}-L${lineRange.end}` : 'L?';
    const targets = def.targets.length > 0 ? def.targets.join('、') : '—';
    const aliases = def.aliases && def.aliases.length > 0 ? ` [${def.aliases.join('/')}]` : '';
    lines.push(
      `- ${def.id} (${def.zhName} / ${def.enName}${aliases}) | ${def.category} | ${loc} | 靶点: ${targets} | ${formatReagentRateAndOd(def)} | ${formatReagentKeyNotes(def)}`,
    );
  }
  return lines.join('\n');
}

export const ALL_VALID_TRAITS: readonly string[] = [...MECHANISM_TRAITS, ...EFFECT_TRAITS];
