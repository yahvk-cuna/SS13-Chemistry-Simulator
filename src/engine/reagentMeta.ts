import type { ReagentDef } from './types';

/**
 * Reagents whose own therapeutic, side-effect, or toxic intensity depends on their own purity.
 * Excludes `super_melatonin`, which boosts other medicines' purity rather than scaling its own effect.
 */
export const PURITY_DEPENDENT_EFFECT_IDS: ReadonlySet<string> = new Set([
  // c2
  'libital',
  'helbital',
  'probital',
  'aiuri',
  'lenturi',
  'hercuri',
  'synthflesh',
  'multiver',
  'seiver',
  'syriniver',
  'musiver',
  'tirimol',
  'convermol',
  'penthrite',
  // superior
  'sal_acid',
  'oxandrolone',
  // unique
  'mannitol',
  'neurine',
  'ephedrine',
  'oculine',
  'inacusiate',
  'antihol',
  'morphine',
  // inverse
  'herignis',
  'monover',
  'technetium',
  'nooartrium',
  // toxins & anesthetics
  'toxin',
  'amatoxin',
  'anacea',
  'lexorin',
  'chloralhydrate',
  'fentanyl',
  'zombiepowder',
  'acid',
  'fluacid',
  'nitracid',
  'industrial_waste',
  'c4_b_gone',
  'plasma',
  'hot_ice',
  'carpotoxin',
  'ghoulpowder',
  'plantbgone',
  'weedkiller',
  'pestkiller',
  'pestkiller_organic',
  'spore',
  'spore_burning',
  'fakebeer',
  'coffeepowder',
  'teapowder',
  'mushroom_powder',
  'mutetoxin',
  'formaldehyde',
  'venom',
  'cyanide',
  'bad_food',
  'initropidril',
  'sulfonal',
  'coniine',
  'curare',
  'rotatium',
  'leadacetate',
  'hunterspider',
  'viperspider',
  'tetrodotoxin',
  'gatfruit',
  'berserker',
  // drugs
  'krokodil',
  'opium',
  'heroin',
  'blacktar',
  'blacktar_liquid',
  'quaalude',
  'thc',
  'thc_concentrated',
]);

/** Whether a reagent's own per-tick / exposure effect is independent of its own purity. */
export function isPurityIndependentEffect(def: ReagentDef): boolean {
  return !PURITY_DEPENDENT_EFFECT_IDS.has(def.id);
}

/**
 * Compatibility map for historical local reagent IDs renamed in later versions.
 * Keeps localStorage saved regimens and exported JSON files migrating seamlessly.
 */
export const LEGACY_REAGENT_ID_MAP: Readonly<Record<string, string>> = {};

export function resolveReagentId(rawId: string): string {
  const trimmed = rawId.trim();
  return LEGACY_REAGENT_ID_MAP[trimmed] ?? trimmed;
}

const DISPLAY_COLOR_OVERRIDES: Readonly<Record<string, string>> = {
  '#000000': '#94a3b8',
  '#1b1b1b': '#94a3b8',
  '#1d3535': '#64748b',
  '#273333': '#64748b',
  '#353535': '#64748b',
  '#0000c8': '#4f7cff',
  '#002f06': '#22c55e',
  '#3c0b0b': '#f87171',
  '#300040': '#c084fc',
  '#2c1f63': '#818cf8',
};

export function getDisplayColor(hex: string): string {
  return DISPLAY_COLOR_OVERRIDES[hex.toLowerCase()] ?? hex;
}

export function computeEffectiveOD(def: ReagentDef, purity: number): number {
  if (!def.overdoseThreshold) return 0;
  return Math.max(0, def.overdoseThreshold + (purity - def.defaultPurity) * def.overdoseThreshold);
}

/**
 * Fast O(1) linear estimate of peak blood volume at the OD check step (after release, before
 * metabolism) for a slow-release dose (`PATCH` / `IV_DRIP`) under baseline metabolism efficiency.
 */
export function estimateSlowReleasePeak(
  volume: number,
  releaseRatePerTick: number,
  metabRatePerTick: number,
): number {
  if (!Number.isFinite(volume) || !Number.isFinite(releaseRatePerTick) || volume <= 0 || releaseRatePerTick <= 0) {
    return 0;
  }
  const rOut = Number.isFinite(metabRatePerTick) && metabRatePerTick > 0 ? metabRatePerTick : 0;
  if (releaseRatePerTick <= rOut) {
    return Math.min(volume, releaseRatePerTick);
  }
  const k = Math.floor(volume / releaseRatePerTick + 1e-9);
  if (k <= 0) return volume;
  const rem = volume - k * releaseRatePerTick;
  const bK = k * releaseRatePerTick - (k - 1) * rOut;
  const bRem = rem > 1e-6 ? volume - k * rOut : 0;
  return Math.max(0, bK, bRem);
}

export type PurityVisualState = 'inverse' | 'full' | 'partial' | 'independent';

export interface PurityEffectInfo {
  state: PurityVisualState;
  multiplier: number | null;
  badgeText: string;
  inversePurity: number | null;
}

/**
 * Derive visual purity state and effective scaling multiplier for a reagent dose.
 * Keeps inverse-reaction detection active for all reagents, treats purity-independent
 * reagents uniformly without distinguishing full vs partial purity, and matches engine formulas.
 */
export function computePurityEffectInfo(
  def: ReagentDef,
  purity: number,
  inverseReagentZhName?: string,
): PurityEffectInfo {
  const p = Math.min(1, Math.max(0, Number.isFinite(purity) ? purity : def.defaultPurity));

  if (p < 1 && def.inverseChemVal > 0 && p < def.inverseChemVal) {
    const invPurity = Math.min(1 - def.inverseChemVal + p + 0.01, 1);
    const invPurityPct = Math.round(invPurity * 100);
    const invName = inverseReagentZhName ?? '逆产物';
    return {
      state: 'inverse',
      multiplier: null,
      badgeText: `逆→${invName} ${invPurityPct}%`,
      inversePurity: invPurity,
    };
  }

  if (isPurityIndependentEffect(def)) {
    return {
      state: 'independent',
      multiplier: null,
      badgeText: '纯度无关',
      inversePurity: null,
    };
  }

  const isFull = p >= 1 - 1e-4;
  const state: PurityVisualState = isFull ? 'full' : 'partial';

  if (def.id === 'synthflesh') {
    const toxPct = Math.round((0.5 + 0.25 * (1 - p)) * 100);
    return {
      state,
      multiplier: null,
      badgeText: isFull ? `满纯 产毒${toxPct}%` : `产毒 ${toxPct}%`,
      inversePurity: null,
    };
  }

  if (def.id === 'morphine') {
    const sideMult = 2 - p;
    return {
      state,
      multiplier: sideMult,
      badgeText: isFull ? `满纯 副${sideMult.toFixed(2)}×` : `副伤 ${sideMult.toFixed(2)}×`,
      inversePurity: null,
    };
  }

  if (def.id === 'nooartrium') {
    const impPct = Math.round((1 - p) * 100);
    return {
      state,
      multiplier: null,
      badgeText: isFull ? '满纯 副伤0%' : `副伤 ${impPct}%`,
      inversePurity: null,
    };
  }

  if (def.id === 'krokodil') {
    const necRisk = p <= 0.6 + 1e-4;
    return {
      state,
      multiplier: null,
      badgeText: isFull ? '满纯 常规' : necRisk ? '≤60% 坏死' : '常规',
      inversePurity: null,
    };
  }

  const base = def.defaultPurity || 1;
  const mult = p / base;
  const multStr = `${mult.toFixed(2)}×`;
  return {
    state,
    multiplier: mult,
    badgeText: isFull ? `满纯 ${multStr}` : multStr,
    inversePurity: null,
  };
}

/**
 * Upstream `GLOB.allergy_reagent_blacklist` (code/datums/quirks/negative_quirks/allergic.dm).
 * Includes `/medicine/c2/*` (except `granibitaluri`, which lives at `/medicine/granibitaluri`),
 * `/medicine/coagulant/*`, and explicit emergency/special medicines.
 */
export const ALLERGY_BLACKLIST_IDS: ReadonlySet<string> = new Set([
  // /datum/reagent/medicine/c2/*
  'libital',
  'helbital',
  'probital',
  'aiuri',
  'lenturi',
  'hercuri',
  'synthflesh',
  'multiver',
  'seiver',
  'syriniver',
  'musiver',
  'tirimol',
  'convermol',
  'penthrite',
  // /datum/reagent/medicine/coagulant/*
  'coagulant',
  'banana_peel',
  'seraka_extract',
  // Explicit emergency & special medicine entries
  'adminordrazine',
  'albuterol',
  'changelingadrenaline',
  'changelinghaste',
  'cordiolis_hepatico',
  'diphenhydramine',
  'epinephrine',
  'insulin',
  'muscle_stimulant',
  'godblood',
  'protozine',
  'regen_jelly',
  'diluted_regen_jelly',
  'salglu_solution',
  'sansufentanyl',
  'strange_reagent',
  'synaphydramine',
  'syndicate_nanites',
]);

/** Non-`/medicine` therapeutic reagents exempt from both medicine allergies. */
const NON_MED_THERAPEUTIC_IDS: ReadonlySet<string> = new Set(['determination', 'honey', 'peptides']);

/** Food reagents treated specially when purging non-food chemicals during vomit. */
export const STOMACH_FOOD_IDS: ReadonlySet<string> = new Set(['nutriment', 'peptides', 'sugar', 'honey']);

export function isExtremeAllergyCandidate(def: ReagentDef): boolean {
  return def.isMedicine && !def.deprecated && !ALLERGY_BLACKLIST_IDS.has(def.id);
}

export function isChemicalAllergyTrigger(def: ReagentDef): boolean {
  return (
    (def.isMedicine || Boolean(def.isDrug)) &&
    !ALLERGY_BLACKLIST_IDS.has(def.id) &&
    def.id !== 'mannitol' &&
    def.id !== 'mutadone'
  );
}

export function isNoAllergyReagent(def: ReagentDef): boolean {
  return def.isMedicine ? ALLERGY_BLACKLIST_IDS.has(def.id) : NON_MED_THERAPEUTIC_IDS.has(def.id);
}

export type HandbookCategoryGroup = 'all' | 'medicine' | 'drug' | 'toxin' | 'inverse' | 'helper';

export const HANDBOOK_CATEGORY_GROUPS: ReadonlyArray<{
  id: HandbookCategoryGroup;
  label: string;
}> = [
  { id: 'all', label: '全部' },
  { id: 'medicine', label: '医疗药物' },
  { id: 'drug', label: '毒品' },
  { id: 'toxin', label: '毒素' },
  { id: 'inverse', label: '逆产物' },
  { id: 'helper', label: '辅助 / 底物' },
];

export const REAGENT_CATEGORY_LABELS: Readonly<Record<ReagentDef['category'], string>> = {
  c2: 'C2 医疗药',
  superior: '高阶医疗药',
  unique: '专效医疗药',
  special: '特殊医疗药',
  drug: '毒品',
  toxin: '毒素',
  inverse: '逆产物',
  helper: '辅助/底物',
};

export function getReagentHandbookGroup(def: ReagentDef): Exclude<HandbookCategoryGroup, 'all'> {
  if (
    def.category === 'c2' ||
    def.category === 'superior' ||
    def.category === 'unique' ||
    def.category === 'special'
  ) {
    return 'medicine';
  }
  return def.category;
}

export const MECHANISM_TRAITS = [
  '无过敏',
  '纯度无关效果',
  '无过量(无OD)',
  '有过量(OD)',
  '有逆反应',
  '无肝可代',
  '死后生效',
  '阿片类',
] as const;

export const EFFECT_TRAITS = [
  '全伤',
  '钝伤',
  '烧伤',
  '毒素',
  '窒息',
  '耐力',
  '止血',
  '补血',
  '伤口愈合',
  '清毒清除',
  '危急抢救',
  '止痛',
  '大脑',
  '心脏',
  '肝脏',
  '肺部',
  '胃部',
  '眼睛',
  '耳朵',
  '辐射',
  '专效解毒',
  '抗晕止吐',
  '镇静催眠',
  '促醒清醒',
  '致幻/神经',
  '温控灭火',
  '尸体复活',
  '催化/底物',
] as const;

/**
 * Derive unified filterable traits combining reagent targets and source-code pharmacology flags.
 */
export function getReagentTraits(def: ReagentDef): string[] {
  const traits = new Set<string>(def.targets);
  if (isNoAllergyReagent(def)) traits.add('无过敏');
  if (isPurityIndependentEffect(def)) traits.add('纯度无关效果');
  if (def.overdoseThreshold === 0) traits.add('无过量(无OD)');
  else traits.add('有过量(OD)');
  if (def.inverseChemVal > 0) traits.add('有逆反应');
  if (def.selfConsuming) traits.add('无肝可代');
  if (def.deadProcess) traits.add('死后生效');
  if (def.isOpioid) traits.add('阿片类');
  return Array.from(traits);
}
