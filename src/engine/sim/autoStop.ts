import {
  BLOOD_VOLUME_NORMAL,
  BODYTEMP_COLD_DAMAGE_LIMIT,
  BODYTEMP_HEAT_DAMAGE_LIMIT,
  CHEMICAL_VOLUME_ROUNDING,
  CLOTHING_ZONE_META,
  roundStep,
} from '../constants';
import { REAGENTS } from '../reagents';
import type { SimMutableState } from '../types';
import type { ScheduledDosePlan } from './delivery';

export function evaluateAutoStopState(
  state: SimMutableState,
  plan: ScheduledDosePlan,
  allergySet: Set<string>,
  coreTempDelta: number,
): 'steady' | 'dead' | null {
  // 1. Drug & delivery activity precondition
  if (plan.firedPatchGroups.size < plan.sortedPatchGroupIds.length) return null;
  if (plan.firedIvGroups.size < plan.sortedIvGroupIds.length) return null;
  if (plan.firedDoseIds.size < plan.standaloneDoses.length) return null;
  if (state.activeTransfers.some((tr) => tr.method !== 'PATCH' || !state.inStasis)) return null;
  if (
    !state.inStasis &&
    state.stat !== 'DEAD' &&
    !state.organs.stomach.failing &&
    state.stomach.some(
      (r) => r.volume >= CHEMICAL_VOLUME_ROUNDING && (REAGENTS[r.id]?.metabolizationRate ?? 0) > 0,
    )
  ) {
    return null;
  }
  if (state.delayedReviveTicks !== null) return null;

  if (state.inStasis) {
    if (state.blood.some((r) => r.volume >= CHEMICAL_VOLUME_ROUNDING && Boolean(REAGENTS[r.id]?.ignoreStasis))) {
      return null;
    }
  } else if (state.stat === 'DEAD') {
    if (state.blood.some((r) => r.volume >= CHEMICAL_VOLUME_ROUNDING && Boolean(REAGENTS[r.id]?.deadProcess))) {
      return null;
    }
  } else {
    const curLiverless = state.liverType === 'none' || state.organs.liver.failing;
    const hasEpi =
      (state.blood.find((r) => r.id === 'epinephrine')?.volume ?? 0) >= CHEMICAL_VOLUME_ROUNDING;
    const hasActiveBloodReagent = state.blood.some((inst) => {
      if (inst.volume < CHEMICAL_VOLUME_ROUNDING) return false;
      const def = REAGENTS[inst.id];
      if (!def) return false;
      return !curLiverless || Boolean(def.selfConsuming) || (allergySet.has(inst.id) && !hasEpi);
    });
    if (hasActiveBloodReagent) return null;
  }

  // 2. Deterministic physiological steady-state check
  if (state.inStasis) {
    return state.stamina <= 0 && !state.stamcrit ? 'steady' : null;
  }
  if (state.stat === 'DEAD') {
    return 'dead';
  }

  if (state.stat !== 'STABLE') return null;
  if ((state.liverType === 'none' || state.organs.liver.failing) && !state.traits.has('TRAIT_STABLELIVER')) {
    return null;
  }
  if ((state.heartAttack || state.organs.heart.failing) && !state.traits.has('TRAIT_STABLEHEART')) {
    return null;
  }
  if (state.organs.lungs.failing) return null;
  if (state.oxy > 0 || state.losebreath >= 1 || state.failedLastBreath || state.environment === 'vacuum') {
    return null;
  }
  if (state.bleedFlow > 0) return null;
  if (roundStep(0.01 * (BLOOD_VOLUME_NORMAL - state.effectiveBloodVolume), 0.25) > 0) return null;
  if (state.onFire) return null;
  if (state.environment !== 'cryo') {
    if (state.coreTemp > BODYTEMP_HEAT_DAMAGE_LIMIT || state.coreTemp < BODYTEMP_COLD_DAMAGE_LIMIT) {
      return null;
    }
    if (
      (state.ambientTemp > BODYTEMP_HEAT_DAMAGE_LIMIT || state.bodyTemp > BODYTEMP_HEAT_DAMAGE_LIMIT) &&
      coreTempDelta > 0.05
    ) {
      return null;
    }
    if (
      (state.ambientTemp < BODYTEMP_COLD_DAMAGE_LIMIT || state.bodyTemp < BODYTEMP_COLD_DAMAGE_LIMIT) &&
      coreTempDelta < -0.05
    ) {
      return null;
    }
  }
  if (state.irradiated && !state.traits.has('TRAIT_HALT_RADIATION_EFFECTS')) return null;
  if (state.stamina > 0 || state.stamcrit) return null;
  if (
    state.clothingMode === 'detailed' &&
    CLOTHING_ZONE_META.some((m) => state.clothingZones[m.zone].acidVolume > 0 && !state.clothingZones[m.zone].melted)
  ) {
    return null;
  }

  return 'steady';
}
