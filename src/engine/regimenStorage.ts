import {
  IV_BLOOD_PACK_MAX_VOLUME,
  MAX_DURATION_SECONDS,
  PATCH_MAX_VOLUME,
  PILL_MAX_VOLUME,
  SYRINGE_MAX_VOLUME,
  clamp,
} from './constants';
import { REAGENTS, resolveReagentId } from './reagents';
import type { DeliveryMethod, DoseEvent, ReagentDef, SavedRegimen } from './types';

export interface ContainerMeta {
  groupLabel: string;
  singleLabel: string;
  maxVolume: number | null;
  softCap: boolean;
  sharedRate: boolean;
  capNote: string;
}

const CONTAINER_META: Record<DeliveryMethod, ContainerMeta> = {
  PATCH: {
    groupLabel: '复合贴片',
    singleLabel: '贴片',
    maxVolume: PATCH_MAX_VOLUME,
    softCap: false,
    sharedRate: true,
    capNote: '超40u上限',
  },
  IV_DRIP: {
    groupLabel: '混合静滴',
    singleLabel: '静滴',
    maxVolume: IV_BLOOD_PACK_MAX_VOLUME,
    softCap: true,
    sharedRate: true,
    capNote: '超200u血袋',
  },
  INGEST: {
    groupLabel: '复合药丸',
    singleLabel: '药丸',
    maxVolume: PILL_MAX_VOLUME,
    softCap: false,
    sharedRate: false,
    capNote: '超50u上限',
  },
  INJECT: {
    groupLabel: '混合注射',
    singleLabel: '注射',
    maxVolume: SYRINGE_MAX_VOLUME,
    softCap: true,
    sharedRate: false,
    capNote: '超15u针管',
  },
  TOUCH: {
    groupLabel: '混合泼洒',
    singleLabel: '泼洒',
    maxVolume: null,
    softCap: true,
    sharedRate: false,
    capNote: '',
  },
  VAPOR: {
    groupLabel: '混合蒸气',
    singleLabel: '蒸气',
    maxVolume: null,
    softCap: true,
    sharedRate: false,
    capNote: '',
  },
};

export function getContainerMeta(method: DeliveryMethod): ContainerMeta {
  return CONTAINER_META[method];
}

export const SAVED_REGIMENS_STORAGE_KEY = 'ss13_chem_sim_saved_regimens_v1';

export const VALID_METHODS: Set<DeliveryMethod> = new Set([
  'INJECT',
  'INGEST',
  'PATCH',
  'TOUCH',
  'VAPOR',
  'IV_DRIP',
]);

function makeUniqueDoseId(idx: number): string {
  return `dose-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`;
}

function makeUniqueRegimenId(): string {
  return `reg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Create a default DoseEvent from a ReagentDef (100% purity; INGEST for probital, PATCH for others).
 */
export function createDefaultDose(def: ReagentDef): DoseEvent {
  const defaultMethod: DeliveryMethod = def.id === 'probital' ? 'INGEST' : 'PATCH';
  return {
    id: makeUniqueDoseId(0),
    reagentId: def.id,
    volume: def.id === 'syriniver' ? 5 : 15,
    method: defaultMethod,
    startTime: 0,
    purity: 1,
    temp: 300,
    ivRate: 5,
    enabled: true,
  };
}

function allocateUnusedGroupId(used: Set<number>): number {
  let n = 1;
  while (used.has(n) && n < 99) n += 1;
  used.add(n);
  return n;
}

/**
 * Ensure every DoseEvent belongs to a valid groupId (1..99).
 * Ungrouped items are assigned distinct unused IDs so simulation equivalence is preserved.
 */
export function ensureDoseGroups(doses: DoseEvent[]): DoseEvent[] {
  const used = new Set<number>();
  for (const d of doses) {
    if (typeof d.groupId === 'number' && Number.isFinite(d.groupId)) {
      const rounded = Math.round(d.groupId);
      if (rounded >= 1 && rounded <= 99) {
        used.add(rounded);
      }
    }
  }
  return doses.map((d) => {
    if (typeof d.groupId === 'number' && Number.isFinite(d.groupId)) {
      const rounded = Math.round(d.groupId);
      if (rounded >= 1 && rounded <= 99) {
        return d.groupId === rounded ? d : { ...d, groupId: rounded };
      }
    }
    const gid = allocateUnusedGroupId(used);
    return { ...d, groupId: gid };
  });
}

/**
 * Deep-copy DoseEvent items with fresh unique IDs so replacing or appending regimens never creates duplicates.
 */
export function cloneRegimenDoses(doses: DoseEvent[]): DoseEvent[] {
  return doses.map((d, idx) => ({
    ...d,
    id: makeUniqueDoseId(idx),
  }));
}

/**
 * Normalize and clone incoming regimen doses for appending without colliding with existing groupIds.
 */
export function cloneRegimenDosesForAppend(incoming: DoseEvent[], existing: DoseEvent[]): DoseEvent[] {
  const normalized = ensureDoseGroups(incoming);
  const used = new Set<number>();
  for (const d of existing) {
    if (typeof d.groupId === 'number' && Number.isFinite(d.groupId)) {
      const rounded = Math.round(d.groupId);
      if (rounded >= 1 && rounded <= 99) {
        used.add(rounded);
      }
    }
  }

  const gidMap = new Map<number, number>();
  for (const d of normalized) {
    const srcGid = d.groupId!;
    if (!gidMap.has(srcGid)) {
      if (!used.has(srcGid)) {
        used.add(srcGid);
        gidMap.set(srcGid, srcGid);
      } else {
        gidMap.set(srcGid, allocateUnusedGroupId(used));
      }
    }
  }

  return cloneRegimenDoses(normalized).map((d) => ({
    ...d,
    groupId: gidMap.get(d.groupId!) ?? d.groupId,
  }));
}

/**
 * Format a group's display title: `<药名><载体>` for 1-drug groups, `<混合载体> #<groupId>` for 2+ drugs.
 */
export function formatGroupTitle(members: DoseEvent[], groupId: number, method: DeliveryMethod): string {
  const meta = getContainerMeta(method);
  if (members.length === 1) {
    const def = REAGENTS[members[0].reagentId];
    return `${def?.zhName ?? members[0].reagentId}${meta.singleLabel}`;
  }
  return `${meta.groupLabel} #${groupId}`;
}

/**
 * Validate and normalize an untrusted dose object, returning null if its reagentId is unknown.
 */
export function sanitizeDoseEvent(raw: unknown, idx = 0): DoseEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const rawReagentId = typeof obj.reagentId === 'string' ? obj.reagentId.trim() : '';
  const reagentId = resolveReagentId(rawReagentId);
  const def = REAGENTS[reagentId];
  if (!def) return null;

  const rawMethod = typeof obj.method === 'string' ? (obj.method as DeliveryMethod) : 'INJECT';
  const method: DeliveryMethod = VALID_METHODS.has(rawMethod) ? rawMethod : 'INJECT';

  const volumeNum = typeof obj.volume === 'number' && Number.isFinite(obj.volume) ? obj.volume : 15;
  const purityNum = typeof obj.purity === 'number' && Number.isFinite(obj.purity) ? obj.purity : def.defaultPurity;
  const startTimeNum = typeof obj.startTime === 'number' && Number.isFinite(obj.startTime) ? obj.startTime : 0;
  const tempNum = typeof obj.temp === 'number' && Number.isFinite(obj.temp) ? obj.temp : 300;
  const ivRateNum = typeof obj.ivRate === 'number' && Number.isFinite(obj.ivRate) ? obj.ivRate : 5;
  const enabled = typeof obj.enabled === 'boolean' ? obj.enabled : true;
  let groupId: number | undefined;
  const rawGroup = obj.groupId ?? obj.patchGroup;
  if (typeof rawGroup === 'number' && Number.isFinite(rawGroup)) {
    const rounded = Math.round(rawGroup);
    if (rounded >= 1 && rounded <= 99) {
      groupId = rounded;
    }
  }

  return {
    id: makeUniqueDoseId(idx),
    reagentId,
    volume: Number(clamp(volumeNum, 0.1, 500).toFixed(2)),
    method,
    startTime: Math.round(clamp(startTimeNum, 0, MAX_DURATION_SECONDS)),
    purity: Number(clamp(purityNum, 0.05, 1).toFixed(2)),
    temp: Math.round(clamp(tempNum, 5, 1200)),
    ivRate: Number(clamp(ivRateNum, 0.5, 20).toFixed(2)),
    enabled,
    ...(groupId !== undefined ? { groupId } : {}),
  };
}

/**
 * Generate a concise fallback name when saving without user input.
 */
export function buildDefaultRegimenName(doses: DoseEvent[]): string {
  const valid = doses.filter((d) => REAGENTS[d.reagentId]);
  if (valid.length === 0) return '空给药方案';
  const active = valid.filter((d) => d.enabled);
  const source = active.length > 0 ? active : valid;
  const names: string[] = [];
  for (const d of source) {
    const zh = REAGENTS[d.reagentId]?.zhName;
    if (zh && !names.includes(zh)) names.push(zh);
    if (names.length >= 3) break;
  }
  const head = names.join(' + ');
  return valid.length > names.length ? `${head} 等${valid.length}项` : head;
}

/**
 * Insert or overwrite a saved regimen entry (matching by targetId or trimmed name) and move it to the top.
 */
export function createOrUpdateSavedRegimen(
  existing: SavedRegimen[],
  nameInput: string,
  doses: DoseEvent[],
  targetId?: string,
): { list: SavedRegimen[]; saved: SavedRegimen } {
  const sanitizedDoses = ensureDoseGroups(
    doses
      .map((d, idx) => sanitizeDoseEvent(d, idx))
      .filter((d): d is DoseEvent => d !== null),
  );
  const cleanName = nameInput.trim() || buildDefaultRegimenName(sanitizedDoses);
  const now = Date.now();

  const matched =
    (targetId ? existing.find((item) => item.id === targetId) : undefined) ??
    existing.find((item) => item.name.trim() === cleanName);

  const saved: SavedRegimen = {
    id: matched ? matched.id : makeUniqueRegimenId(),
    name: cleanName,
    updatedAt: now,
    doses: cloneRegimenDoses(sanitizedDoses),
  };

  const list = [saved, ...existing.filter((item) => item.id !== saved.id)];
  return { list, saved };
}

/**
 * Serialize saved regimens as versioned JSON for clipboard/file export.
 */
export function serializeRegimensJson(regimens: SavedRegimen[]): string {
  return JSON.stringify({ version: 1, regimens }, null, 2);
}

function normalizeRegimenRecord(raw: unknown, idx: number): SavedRegimen | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.doses)) return null;

  const doses = ensureDoseGroups(
    obj.doses
      .map((d, dIdx) => sanitizeDoseEvent(d, dIdx))
      .filter((d): d is DoseEvent => d !== null),
  );
  if (doses.length === 0) return null;

  const rawName = typeof obj.name === 'string' ? obj.name.trim() : '';
  const name = rawName || buildDefaultRegimenName(doses);
  const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : `${makeUniqueRegimenId()}-${idx}`;
  const updatedAt =
    typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) ? obj.updatedAt : Date.now();

  return { id, name, updatedAt, doses };
}

/**
 * Parse exported JSON in any supported shape ({ regimens }, SavedRegimen[], SavedRegimen, or DoseEvent[]).
 */
export function parseRegimensJson(jsonText: string): SavedRegimen[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('JSON 格式无效，请检查内容是否完整。');
  }

  const normalized: SavedRegimen[] = [];

  if (Array.isArray(parsed)) {
    const looksLikeRegimens = parsed.some(
      (item) => item && typeof item === 'object' && Array.isArray((item as Record<string, unknown>).doses),
    );
    if (looksLikeRegimens) {
      parsed.forEach((item, idx) => {
        const reg = normalizeRegimenRecord(item, idx);
        if (reg) normalized.push(reg);
      });
    } else {
      const doses = ensureDoseGroups(
        parsed
          .map((d, idx) => sanitizeDoseEvent(d, idx))
          .filter((d): d is DoseEvent => d !== null),
      );
      if (doses.length > 0) {
        normalized.push({
          id: makeUniqueRegimenId(),
          name: buildDefaultRegimenName(doses),
          updatedAt: Date.now(),
          doses,
        });
      }
    }
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.regimens)) {
      obj.regimens.forEach((item, idx) => {
        const reg = normalizeRegimenRecord(item, idx);
        if (reg) normalized.push(reg);
      });
    } else if (Array.isArray(obj.doses)) {
      const reg = normalizeRegimenRecord(obj, 0);
      if (reg) normalized.push(reg);
    }
  }

  if (normalized.length === 0) {
    throw new Error('未在 JSON 中找到有效的给药方案或已知药品 ID。');
  }

  return normalized;
}

/**
 * Safely read saved regimens from browser localStorage.
 */
export function loadSavedRegimensFromStorage(): SavedRegimen[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(SAVED_REGIMENS_STORAGE_KEY);
    if (!raw) return [];
    return parseRegimensJson(raw);
  } catch {
    return [];
  }
}

/**
 * Safely persist saved regimens to browser localStorage.
 */
export function saveRegimensToStorage(list: SavedRegimen[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(SAVED_REGIMENS_STORAGE_KEY, serializeRegimensJson(list));
  } catch {
    // Ignore storage quota or private-browsing write failures cleanly
  }
}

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

const RECIPE_METHOD_ORDER: DeliveryMethod[] = ['PATCH', 'INGEST', 'INJECT', 'IV_DRIP', 'TOUCH', 'VAPOR'];

const RECIPE_METHOD_FORMAT: Record<
  DeliveryMethod,
  {
    singleLabel: string;
    groupLabel: string;
    compactSingle: string;
    compactGroup: string;
    showMaxCap?: boolean;
    maxCap: number | null;
    overNote: string;
    hasRate?: boolean;
  }
> = {
  PATCH: {
    singleLabel: '贴片',
    groupLabel: '复合贴片',
    compactSingle: '贴片',
    compactGroup: '复合贴片',
    showMaxCap: true,
    maxCap: PATCH_MAX_VOLUME,
    overNote: '，超40u上限',
  },
  INGEST: {
    singleLabel: '药丸',
    groupLabel: '复合药丸',
    compactSingle: '药丸',
    compactGroup: '复合药丸',
    showMaxCap: true,
    maxCap: PILL_MAX_VOLUME,
    overNote: '，超50u上限',
  },
  INJECT: {
    singleLabel: '注射',
    groupLabel: '混合注射',
    compactSingle: '注射',
    compactGroup: '混合注射',
    maxCap: SYRINGE_MAX_VOLUME,
    overNote: '，超15u针管',
  },
  IV_DRIP: {
    singleLabel: '静脉滴注',
    groupLabel: '混合静脉滴注',
    compactSingle: '静滴',
    compactGroup: '混合静滴',
    maxCap: IV_BLOOD_PACK_MAX_VOLUME,
    overNote: '，超200u血袋',
    hasRate: true,
  },
  TOUCH: {
    singleLabel: '泼洒',
    groupLabel: '混合泼洒',
    compactSingle: '接触',
    compactGroup: '混合接触',
    maxCap: null,
    overNote: '',
  },
  VAPOR: {
    singleLabel: '蒸气',
    groupLabel: '混合蒸气',
    compactSingle: '蒸气',
    compactGroup: '混合蒸气',
    maxCap: null,
    overNote: '',
  },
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
  const cfg = RECIPE_METHOD_FORMAT[method];
  const merged = mergeIngredients(groupDoses.map(toRecipeIngredient));
  const totalVol = merged.reduce((sum, i) => sum + i.volume, 0);
  const isComposite = new Set(merged.map((i) => i.reagentId)).size >= 2;

  const baseLabel = `${isComposite ? cfg.groupLabel : cfg.singleLabel} #${gid}`;
  const compactLabel = `${isComposite ? cfg.compactGroup : cfg.compactSingle}#${gid}`;

  const volStr = cfg.showMaxCap && cfg.maxCap !== null
    ? `${formatNumberTrim(totalVol)}/${cfg.maxCap}u`
    : `${formatNumberTrim(totalVol)}u`;
  const ratePart = cfg.hasRate ? ` · ${formatNumberTrim(Math.max(0.5, groupDoses[0].ivRate))}u/t` : '';
  const overNote = cfg.maxCap !== null && totalVol > cfg.maxCap + 1e-6 ? cfg.overNote : '';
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
