import {
  PATCH_MAX_VOLUME,
  PATCH_TRANSFER_PER_TICK,
  PILL_MAX_VOLUME,
  SSMOBS_DT,
  SYRINGE_MAX_VOLUME,
} from './constants';
import type { GroupBlock } from './doseDnd';
import { REAGENTS, computeEffectiveOD, estimateSlowReleasePeak, isChemicalAllergyTrigger } from './reagents';
import { areReagentsContainerIncompatible } from './regimenRecipe';
import { type ContainerMeta, formatGroupTitle, getContainerMeta } from './regimenStorage';
import type { DeliveryMethod, DoseEvent } from './types';

export interface ContainerGroupSummary {
  groupId: number;
  method: DeliveryMethod;
  startTime: number;
  ivRate: number;
  members: DoseEvent[];
  activeMembers: DoseEvent[];
  activeCount: number;
  totalVol: number;
  allEnabled: boolean;
  someEnabled: boolean;
  meta: ContainerMeta;
  overCap: boolean;
  hasIncompatible: boolean;
  title: string;
}

export interface PreflightWarning {
  level: 'danger' | 'warn' | 'info';
  text: string;
}

export function buildContainerGroupSummaries(groupBlocks: readonly GroupBlock[]): ContainerGroupSummary[] {
  return groupBlocks.map((block) => {
    const members = block.doses;
    const template = members[0];
    const { method, startTime, ivRate } = template;
    const meta = getContainerMeta(method);
    const activeMembers = members.filter((m) => m.enabled && m.volume > 0);
    const totalVol = activeMembers.reduce((sum, m) => sum + m.volume, 0);
    const enabledCount = members.filter((m) => m.enabled).length;

    let hasIncompatible = false;
    for (let i = 0; i < activeMembers.length && !hasIncompatible; i++) {
      for (let j = i + 1; j < activeMembers.length; j++) {
        if (areReagentsContainerIncompatible(activeMembers[i].reagentId, activeMembers[j].reagentId)) {
          hasIncompatible = true;
          break;
        }
      }
    }

    return {
      groupId: block.groupId,
      method,
      startTime,
      ivRate,
      members,
      activeMembers,
      activeCount: activeMembers.length,
      totalVol,
      allEnabled: enabledCount === members.length,
      someEnabled: enabledCount > 0,
      meta,
      overCap: meta.maxVolume !== null && totalVol > meta.maxVolume + 1e-6,
      hasIncompatible,
      title: formatGroupTitle(members, block.groupId, method),
    };
  });
}

export function formatGroupCapBadge(g: ContainerGroupSummary): string {
  const volStr = Number(g.totalVol.toFixed(1));
  if (g.method === 'PATCH') return `${volStr}/${PATCH_MAX_VOLUME}u`;
  if (g.method === 'INGEST') return `${volStr}/${PILL_MAX_VOLUME}u`;
  if (g.method === 'IV_DRIP') return `${volStr}u · ${g.ivRate}u/t`;
  if (g.method === 'INJECT') return `${volStr}/${SYRINGE_MAX_VOLUME}u`;
  return `${volStr}u`;
}

export function formatGroupCapAlert(g: ContainerGroupSummary): string {
  if (!g.overCap) return '';
  if (g.method === 'PATCH') return `超出贴片 ${PATCH_MAX_VOLUME}u 容量上限`;
  if (g.method === 'INGEST') return `超出药丸 ${PILL_MAX_VOLUME}u 容量上限`;
  if (g.method === 'INJECT') return `超出标准针管 ${SYRINGE_MAX_VOLUME}u 容量，需使用大针管或注射枪`;
  if (g.method === 'IV_DRIP') return '超出 200u 血袋容量，需中途更换容器';
  return '';
}

export function computePreflightWarnings(
  doses: readonly DoseEvent[],
  containerGroupSummaries: readonly ContainerGroupSummary[],
  patientAllergySet: ReadonlySet<string>,
  hasChemicalAllergy: boolean,
): PreflightWarning[] {
  const warnings: PreflightWarning[] = [];
  const active = doses.filter((d) => d.enabled && d.volume > 0);
  const ids = new Set(active.map((d) => d.reagentId));

  if (ids.has('penthrite') && (ids.has('epinephrine') || ids.has('atropine'))) {
    warnings.push({
      level: 'danger',
      text: '配伍禁忌：彭斯莱特与肾上腺素/阿托品相遇会立即引发体内爆炸，并清空全部血液试剂。',
    });
  }

  if (ids.has('epinephrine') && ids.has('lexorin')) {
    warnings.push({
      level: 'warn',
      text: '药理冲突：肾上腺素遇到莱克索林时将停止治疗并生成组胺。',
    });
  }

  const groupById = new Map(containerGroupSummaries.map((g) => [g.groupId, g]));

  for (const d of active) {
    const def = REAGENTS[d.reagentId];
    if (!def) continue;
    const effOD = computeEffectiveOD(def, d.purity);
    if (effOD > 0) {
      if (d.method === 'PATCH' || d.method === 'IV_DRIP') {
        const group = d.groupId !== undefined ? groupById.get(d.groupId) : undefined;
        const channelRate =
          d.method === 'PATCH' ? PATCH_TRANSFER_PER_TICK : Math.max(0.5, group?.ivRate ?? d.ivRate);
        const shareRate = group && group.totalVol > 0 ? channelRate * (d.volume / group.totalVol) : channelRate;
        const estPeak = estimateSlowReleasePeak(d.volume, shareRate, def.metabolizationRate * SSMOBS_DT);
        if (estPeak >= effOD - 1e-9) {
          warnings.push({
            level: 'warn',
            text: `过量预警：${def.zhName} 缓释估算峰值 ${estPeak.toFixed(1)}u ≥ 有效过量阈值 ${effOD.toFixed(1)}u。`,
          });
        }
      } else if (d.volume >= effOD) {
        warnings.push({
          level: 'warn',
          text: `过量预警：${def.zhName} 单次 ${d.volume}u ≥ 有效过量阈值 ${effOD.toFixed(1)}u。`,
        });
      }
    }
    if (d.reagentId === 'synthflesh' && (d.method === 'INJECT' || d.method === 'INGEST')) {
      warnings.push({
        level: 'info',
        text: '给药方式提示：合成肉仅通过贴片、接触或蒸气生效，注射与口服无治疗效果。',
      });
    }
  }

  if ((ids.has('calomel') || ids.has('pen_acid')) && active.length > 1) {
    warnings.push({
      level: 'info',
      text: '清血药提示：甘汞与喷替酸会同时加速清除体内共存的其他有效治疗药物。',
    });
  }

  const extremeHits = Array.from(
    new Set(
      active
        .filter((d) => patientAllergySet.has(d.reagentId))
        .map((d) => REAGENTS[d.reagentId]?.zhName ?? d.reagentId),
    ),
  );
  if (extremeHits.length > 0) {
    const hasEpi = ids.has('epinephrine');
    warnings.push({
      level: 'danger',
      text: hasEpi
        ? `命中患者过敏原（${extremeHits.join(' / ')}）：方案含肾上腺素可阻断毒素与组胺，但过敏原消耗会被暂停，耗尽前需清血。`
        : `命中患者过敏原（${extremeHits.join(' / ')}）：每 tick 产生 +6 毒素与 +6u 组胺，并伴随呕吐与内脏损伤。建议改用「无过敏」药物，或联用肾上腺素与苯海拉明。`,
    });
  }

  if (hasChemicalAllergy) {
    const chemHits = Array.from(
      new Set(
        active
          .filter((d) => {
            const def = REAGENTS[d.reagentId];
            return def && isChemicalAllergyTrigger(def);
          })
          .map((d) => REAGENTS[d.reagentId]?.zhName ?? d.reagentId),
      ),
    );
    if (chemHits.length > 0) {
      warnings.push({
        level: 'danger',
        text: `命中「化学过敏」突变（${chemHits.join(' / ')}）：存量 ≥1u 时诱发毒素、失血与呼吸抑制，且不受肾上腺素阻断。`,
      });
    }
  }

  for (const g of containerGroupSummaries) {
    if (g.hasIncompatible) {
      warnings.push({
        level: 'danger',
        text: `${g.title} 配伍禁忌：彭斯莱特不可与肾上腺素或阿托品混合，将立即爆炸。`,
      });
    }
    if (g.overCap && g.meta.maxVolume !== null) {
      if (!g.meta.softCap) {
        warnings.push({
          level: 'warn',
          text: `${g.title} 超出容量上限：共 ${Number(g.totalVol.toFixed(2))}u，超过${g.meta.singleLabel} ${g.meta.maxVolume}u 上限。`,
        });
      } else {
        warnings.push({
          level: 'info',
          text: `${g.title} 共 ${Number(g.totalVol.toFixed(2))}u，${formatGroupCapAlert(g)}。`,
        });
      }
    }
  }

  return warnings;
}
