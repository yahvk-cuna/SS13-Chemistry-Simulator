import { REAGENTS } from './reagents';
import { ensureDoseGroups, getContainerMeta } from './regimenStorage';
import type { DeliveryMethod, DoseEvent } from './types';

export type PlainTextRecipeFormat = 'multiline' | 'compact';

export interface PlainTextRecipeOptions {
  format: PlainTextRecipeFormat;
  title?: string;
  includeDisabled?: boolean;
}

/**
 * Upstream in-container explosion pairs that must never be packed into the same patch or pill.
 */
export function areReagentsContainerIncompatible(aId: string, bId: string): boolean {
  return (
    (aId === 'penthrite' && (bId === 'epinephrine' || bId === 'atropine')) ||
    (bId === 'penthrite' && (aId === 'epinephrine' || aId === 'atropine'))
  );
}

function formatNumberTrim(val: number, decimals = 2): string {
  return Number(val.toFixed(decimals)).toString();
}

interface RecipeIngredient {
  reagentId: string;
  volume: number;
  pct: number;
  temp: number;
  enabled: boolean;
}

function mergeIngredients(items: RecipeIngredient[]): RecipeIngredient[] {
  const merged = new Map<string, RecipeIngredient>();
  for (const item of items) {
    const key = `${item.reagentId}|${item.pct}|${item.temp}|${item.enabled ? 1 : 0}`;
    const prev = merged.get(key);
    if (prev) {
      prev.volume = Number((prev.volume + item.volume).toFixed(4));
    } else {
      merged.set(key, { ...item });
    }
  }
  return Array.from(merged.values());
}

function formatIngredientText(ing: RecipeIngredient, style: PlainTextRecipeFormat): string {
  const def = REAGENTS[ing.reagentId];
  const zhName = def?.zhName ?? ing.reagentId;
  const vol = formatNumberTrim(ing.volume);
  const extras: string[] = [`${ing.pct}%`];
  if (ing.reagentId === 'seiver' && ing.temp !== 300) {
    extras.push(`${ing.temp}K`);
  }
  if (!ing.enabled) {
    extras.push('禁用');
  }
  return style === 'multiline'
    ? `${zhName} ${vol}u（${extras.join(', ')}）`
    : `${zhName} ${vol}u(${extras.join(', ')})`;
}

function toRecipeIngredient(d: DoseEvent): RecipeIngredient {
  return {
    reagentId: d.reagentId,
    volume: d.volume,
    pct: Math.round(d.purity * 100),
    temp: d.reagentId === 'seiver' ? Math.round(d.temp) : 300,
    enabled: d.enabled,
  };
}

function hasIncompatiblePair(items: RecipeIngredient[]): boolean {
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      if (areReagentsContainerIncompatible(items[i].reagentId, items[j].reagentId)) {
        return true;
      }
    }
  }
  return false;
}

interface StepEntry {
  multiline: string;
  compact: string;
}

const RECIPE_METHOD_ORDER: readonly DeliveryMethod[] = ['PATCH', 'INGEST', 'INJECT', 'IV_DRIP', 'TOUCH', 'VAPOR'];

const RECIPE_LABEL_OVERRIDES: Partial<
  Record<
    DeliveryMethod,
    {
      singleLabel?: string;
      groupLabel?: string;
      compactSingle?: string;
      compactGroup?: string;
      showMaxCap?: boolean;
      hasRate?: boolean;
    }
  >
> = {
  PATCH: { showMaxCap: true },
  INGEST: { showMaxCap: true },
  IV_DRIP: { singleLabel: '静脉滴注', groupLabel: '混合静脉滴注', hasRate: true },
  TOUCH: { compactSingle: '接触', compactGroup: '混合接触' },
};

function collectStepGroups(stepDoses: DoseEvent[], method: DeliveryMethod): [number, DoseEvent[]][] {
  const map = new Map<number, DoseEvent[]>();
  for (const d of stepDoses) {
    if (d.method === method && d.groupId !== undefined) {
      const arr = map.get(d.groupId) ?? [];
      arr.push(d);
      map.set(d.groupId, arr);
    }
  }
  return Array.from(map.entries()).sort(([a], [b]) => a - b);
}

function formatGroupRecipeEntry(method: DeliveryMethod, gid: number, groupDoses: DoseEvent[]): StepEntry {
  const meta = getContainerMeta(method);
  const ov = RECIPE_LABEL_OVERRIDES[method];
  const merged = mergeIngredients(groupDoses.map(toRecipeIngredient));
  const totalVol = merged.reduce((sum, i) => sum + i.volume, 0);
  const isComposite = new Set(merged.map((i) => i.reagentId)).size >= 2;

  const singleLabel = ov?.singleLabel ?? meta.singleLabel;
  const groupLabel = ov?.groupLabel ?? meta.groupLabel;
  const compactSingle = ov?.compactSingle ?? meta.singleLabel;
  const compactGroup = ov?.compactGroup ?? meta.groupLabel;

  const baseLabel = `${isComposite ? groupLabel : singleLabel} #${gid}`;
  const compactLabel = `${isComposite ? compactGroup : compactSingle}#${gid}`;

  const volStr =
    ov?.showMaxCap && meta.maxVolume !== null
      ? `${formatNumberTrim(totalVol)}/${meta.maxVolume}u`
      : `${formatNumberTrim(totalVol)}u`;
  const ratePart = ov?.hasRate ? ` · ${formatNumberTrim(Math.max(0.5, groupDoses[0].ivRate))}u/t` : '';
  const overNote = meta.maxVolume !== null && totalVol > meta.maxVolume + 1e-6 && meta.capNote ? `，${meta.capNote}` : '';
  const incompatNote = hasIncompatiblePair(merged) ? '，含禁忌混装' : '';
  const metaText = `${volStr}${ratePart}${overNote}${incompatNote}`;

  const multiBody = merged.map((m) => formatIngredientText(m, 'multiline')).join(' + ');
  const compactBody = merged.map((m) => formatIngredientText(m, 'compact')).join(' + ');

  return {
    multiline: `${baseLabel}（${metaText}）：${multiBody}`,
    compact: `[${compactLabel} ${metaText}] ${compactBody}`,
  };
}

/**
 * Format doses as a structured medical recipe (multiline checklist or compact single-line summary),
 * matching container groups 1:1 and omitting times on single-step plans.
 */
export function formatRegimenPlainText(doses: DoseEvent[], options: PlainTextRecipeOptions): string {
  const includeDisabled = Boolean(options.includeDisabled);
  const grouped = ensureDoseGroups(doses.filter((d) => REAGENTS[d.reagentId] && d.volume > 0));
  const items = grouped.filter((d) => includeDisabled || d.enabled);
  if (items.length === 0) return '';

  const cleanTitle = options.title?.trim() ?? '';

  // Effective delivery time (each group shares its earliest member time, matching simulator.ts)
  const groupStartMap = new Map<number, number>();
  for (const d of items) {
    const gid = d.groupId!;
    const t = Math.round(d.startTime);
    const prev = groupStartMap.get(gid);
    if (prev === undefined || t < prev) groupStartMap.set(gid, t);
  }

  const getEffectiveTime = (d: DoseEvent): number =>
    groupStartMap.get(d.groupId!) ?? Math.round(d.startTime);

  const distinctTimes = Array.from(new Set(items.map(getEffectiveTime))).sort((a, b) => a - b);
  const isMultiStep = distinctTimes.length > 1;

  const stepResults: { time: number; entries: StepEntry[] }[] = [];

  for (const t of distinctTimes) {
    const stepDoses = items.filter((d) => getEffectiveTime(d) === t);
    const entries: StepEntry[] = [];

    for (const method of RECIPE_METHOD_ORDER) {
      for (const [gid, groupDoses] of collectStepGroups(stepDoses, method)) {
        entries.push(formatGroupRecipeEntry(method, gid, groupDoses));
      }
    }

    stepResults.push({ time: t, entries });
  }

  if (options.format === 'compact') {
    const compactText = isMultiStep
      ? stepResults
          .map((step) => `[t=${step.time}s] ${step.entries.map((e) => e.compact).join(' | ')}`)
          .join(' → ')
      : stepResults
          .flatMap((step) => step.entries.map((e) => e.compact))
          .join(' | ');
    return cleanTitle ? `${cleanTitle}: ${compactText}` : compactText;
  }

  const lines: string[] = [`【${cleanTitle || '给药配方'}】`];

  if (!isMultiStep) {
    lines.push('成品配制：');
    const allEntries = stepResults.flatMap((s) => s.entries);
    allEntries.forEach((entry, idx) => {
      lines.push(`  ${idx + 1}. ${entry.multiline}`);
    });
  } else {
    lines.push('配制与施药步骤：');
    stepResults.forEach((step, idx) => {
      lines.push(`  第 ${idx + 1} 步 [t=${step.time}s]`);
      for (const entry of step.entries) {
        lines.push(`    - ${entry.multiline}`);
      }
    });
  }

  return lines.join('\n');
}
