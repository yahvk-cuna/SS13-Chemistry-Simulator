import type { MobStat, OrganSlot, ReagentDef, TickSnapshot } from '../engine/types';

export interface OrganDisplayMeta {
  slot: OrganSlot;
  label: string;
  defaultMaxHealth: number;
  chartColor: string;
  chartDash?: string;
}

export const ORGAN_META: readonly OrganDisplayMeta[] = [
  { slot: 'liver', label: '肝脏', defaultMaxHealth: 100, chartColor: '#f59e0b' },
  { slot: 'heart', label: '心脏', defaultMaxHealth: 100, chartColor: '#ef4444', chartDash: '8 3' },
  { slot: 'lungs', label: '肺', defaultMaxHealth: 100, chartColor: '#38bdf8', chartDash: '3 3' },
  { slot: 'stomach', label: '胃', defaultMaxHealth: 100, chartColor: '#84cc16', chartDash: '8 3 2 3' },
  { slot: 'brain', label: '大脑', defaultMaxHealth: 200, chartColor: '#ec4899', chartDash: '2 3' },
  { slot: 'eyes', label: '眼睛', defaultMaxHealth: 50, chartColor: '#a78bfa', chartDash: '12 3 3 3' },
  { slot: 'ears', label: '耳朵', defaultMaxHealth: 100, chartColor: '#14b8a6', chartDash: '5 2 2 2 2 2' },
];

export interface DamageDisplayMeta {
  key: 'brute' | 'burn' | 'tox' | 'oxy' | 'stamina';
  label: string;
  shortLabel: string;
  cssVar: string;
  hexColor: string;
  sliderMax: number;
  isHealthDamage: boolean;
}

export const DAMAGE_META: readonly DamageDisplayMeta[] = [
  { key: 'brute', label: '钝伤 (Brute)', shortLabel: '钝伤', cssVar: 'var(--c-brute)', hexColor: '#ef4444', sliderMax: 200, isHealthDamage: true },
  { key: 'burn', label: '烧伤 (Burn)', shortLabel: '烧伤', cssVar: 'var(--c-burn)', hexColor: '#f59e0b', sliderMax: 200, isHealthDamage: true },
  { key: 'tox', label: '毒素 (Tox)', shortLabel: '毒素', cssVar: 'var(--c-tox)', hexColor: '#22c55e', sliderMax: 200, isHealthDamage: true },
  { key: 'oxy', label: '窒息 (Oxy)', shortLabel: '窒息', cssVar: 'var(--c-oxy)', hexColor: '#38bdf8', sliderMax: 200, isHealthDamage: true },
  { key: 'stamina', label: '耐力损耗', shortLabel: '耐力', cssVar: 'var(--c-stamina)', hexColor: '#a78bfa', sliderMax: 120, isHealthDamage: false },
];

export const TRAIT_LABELS: Readonly<Record<string, string>> = {
  TRAIT_ANALGESIA: '无痛觉(止痛)',
  TRAIT_STABLEHEART: '心脏稳态',
  TRAIT_STABLELIVER: '肝脏稳态',
  TRAIT_NOCRITDAMAGE: '免危急恶化',
  TRAIT_NOHARDCRIT: '免重危',
  TRAIT_NOSOFTCRIT: '免轻危',
  TRAIT_NODEATH: '免疫死亡',
  TRAIT_HALT_RADIATION_EFFECTS: '免疫辐射伤害',
  TRAIT_VIRUS_RESISTANCE: '抗病毒感染',
  TRAIT_BATON_RESISTANCE: '抗电棍击倒',
  TRAIT_SLEEPIMMUNE: '免疫睡眠',
  TRAIT_COAGULATING: '凝血止血中',
  TRAIT_EASYBLEED: '易出血体质',
  TRAIT_IMMUNODEFICIENCY: '免疫缺陷',
  TRAIT_PACIFISM: '和平主义',
  TRAIT_FEARLESS: '无畏镇定',
  TRAIT_STIMULATED: '兴奋激活',
  TRAIT_STUNIMMUNE: '免疫眩晕',
  TRAIT_HARDLY_WOUNDED: '抗创伤',
  TRAIT_BLOOD_FOUNTAIN: '抗凝出血加速',
  TRAIT_FAKEDEATH: '假死昏迷',
  TRAIT_INVISIBLE_MAN: '隐身(土星-X)',
  TRAIT_DISFIGURED: '面部毁容',
  TRAIT_EMOTEMUTE: '无法做动作',
  TRAIT_ANTICONVULSANT: '抗惊厥',
  TRAIT_RDS_SUPPRESSED: '抑制现实扭曲',
  TRAIT_PARALYSIS: '肢体麻痹',
};

export function getMobStatColor(stat: MobStat, deadColor = 'var(--danger)'): string {
  if (stat === 'STABLE') return 'var(--good)';
  if (stat === 'SOFT_CRIT') return 'var(--warn)';
  if (stat === 'HARD_CRIT') return 'var(--danger)';
  return deadColor;
}

export function getOrganDamagePct(organ: { damage: number; maxHealth: number }): number {
  return organ.maxHealth > 0 ? (organ.damage / organ.maxHealth) * 100 : 100;
}

export function getSnapshotAtTime(snapshots: readonly TickSnapshot[], time: number): TickSnapshot {
  const idx = Math.min(snapshots.length - 1, Math.max(0, Math.round(time / 2)));
  return snapshots[idx] ?? snapshots[0];
}

export function formatSigned(val: number, decimals = 1): string {
  const normalized = Math.abs(val) < 0.5 * 10 ** -decimals ? 0 : val;
  const sign = normalized > 0 ? '+' : '';
  return `${sign}${normalized.toFixed(decimals)}`;
}

export function matchesReagentSearch(def: ReagentDef, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (
    def.zhName.toLowerCase().includes(q) ||
    def.enName.toLowerCase().includes(q) ||
    def.id.toLowerCase().includes(q) ||
    Boolean(def.aliases?.some((a) => a.toLowerCase().includes(q)))
  );
}
