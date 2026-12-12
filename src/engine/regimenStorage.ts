import {
  DOSE_BOUNDS,
  GROUP_ID_MAX,
  GROUP_ID_MIN,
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
  methodOptionLabel: string;
  maxVolume: number | null;
  softCap: boolean;
  sharedRate: boolean;
  capNote: string;
}

const CONTAINER_META: Record<DeliveryMethod, ContainerMeta> = {
  PATCH: {
    groupLabel: '复合贴片',
    singleLabel: '贴片',
    methodOptionLabel: '贴片 (0.75u/t)',
    maxVolume: PATCH_MAX_VOLUME,
    softCap: false,
    sharedRate: true,
    capNote: '超40u上限',
  },
  IV_DRIP: {
    groupLabel: '混合静滴',
    singleLabel: '静滴',
    methodOptionLabel: '静脉滴注 (IV)',
    maxVolume: IV_BLOOD_PACK_MAX_VOLUME,
    softCap: true,
    sharedRate: true,
    capNote: '超200u血袋',
  },
  INGEST: {
    groupLabel: '复合药丸',
    singleLabel: '药丸',
    methodOptionLabel: '口服 (经胃)',
    maxVolume: PILL_MAX_VOLUME,
    softCap: false,
    sharedRate: false,
    capNote: '超50u上限',
  },
  INJECT: {
    groupLabel: '混合注射',
    singleLabel: '注射',
    methodOptionLabel: '注射 (入血)',
    maxVolume: SYRINGE_MAX_VOLUME,
    softCap: true,
    sharedRate: false,
    capNote: '超15u针管',
  },
  TOUCH: {
    groupLabel: '混合泼洒',
    singleLabel: '泼洒',
    methodOptionLabel: '接触 / 泼洒',
    maxVolume: null,
    softCap: true,
    sharedRate: false,
    capNote: '',
  },
  VAPOR: {
    groupLabel: '混合蒸气',
    singleLabel: '蒸气',
    methodOptionLabel: '蒸气 / 喷雾',
    maxVolume: null,
    softCap: true,
    sharedRate: false,
    capNote: '',
  },
};

export const DELIVERY_METHOD_OPTIONS: ReadonlyArray<{ value: DeliveryMethod; label: string }> = (
  ['INJECT', 'INGEST', 'PATCH', 'IV_DRIP', 'TOUCH', 'VAPOR'] as const
).map((value) => ({ value, label: CONTAINER_META[value].methodOptionLabel }));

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

export function normalizeGroupId(raw: unknown): number | undefined {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined;
  const rounded = Math.round(raw);
  return rounded >= GROUP_ID_MIN && rounded <= GROUP_ID_MAX ? rounded : undefined;
}

export function collectUsedGroupIds(doses: readonly Pick<DoseEvent, 'groupId'>[]): Set<number> {
  const used = new Set<number>();
  for (const d of doses) {
    const gid = normalizeGroupId(d.groupId);
    if (gid !== undefined) used.add(gid);
  }
  return used;
}

export function allocateUnusedGroupId(used: Set<number>): number {
  let n = GROUP_ID_MIN;
  while (used.has(n) && n < GROUP_ID_MAX) n += 1;
  used.add(n);
  return n;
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

/**
 * Ensure every DoseEvent belongs to a valid groupId (1..99).
 * Ungrouped items are assigned distinct unused IDs so simulation equivalence is preserved.
 */
export function ensureDoseGroups(doses: DoseEvent[]): DoseEvent[] {
  const used = collectUsedGroupIds(doses);
  return doses.map((d) => {
    const gid = normalizeGroupId(d.groupId);
    if (gid !== undefined) {
      return d.groupId === gid ? d : { ...d, groupId: gid };
    }
    return { ...d, groupId: allocateUnusedGroupId(used) };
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
  const used = collectUsedGroupIds(existing);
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
  const groupId = normalizeGroupId(obj.groupId ?? obj.patchGroup);

  return {
    id: makeUniqueDoseId(idx),
    reagentId,
    volume: Number(clamp(volumeNum, DOSE_BOUNDS.volume.min, DOSE_BOUNDS.volume.max).toFixed(2)),
    method,
    startTime: Math.round(clamp(startTimeNum, 0, MAX_DURATION_SECONDS)),
    purity: Number(clamp(purityNum, DOSE_BOUNDS.purity.min, DOSE_BOUNDS.purity.max).toFixed(2)),
    temp: Math.round(clamp(tempNum, DOSE_BOUNDS.temp.min, DOSE_BOUNDS.temp.max)),
    ivRate: Number(clamp(ivRateNum, DOSE_BOUNDS.ivRate.min, DOSE_BOUNDS.ivRate.max).toFixed(2)),
    enabled,
    ...(groupId !== undefined ? { groupId } : {}),
  };
}

function sanitizeAndGroupDoses(rawList: readonly unknown[]): DoseEvent[] {
  return ensureDoseGroups(
    rawList
      .map((d, idx) => sanitizeDoseEvent(d, idx))
      .filter((d): d is DoseEvent => d !== null),
  );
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
  const sanitizedDoses = sanitizeAndGroupDoses(doses);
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

  const doses = sanitizeAndGroupDoses(obj.doses);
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
      const doses = sanitizeAndGroupDoses(parsed);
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
