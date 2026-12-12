import {
  BLOOD_REGEN_FACTOR,
  BLOOD_VOLUME_NORMAL,
  BODYTEMP_AREA_SKIN_CHANGE_RATE,
  BODYTEMP_COLD_DAMAGE_LIMIT,
  BODYTEMP_COOLING_MAX,
  BODYTEMP_CORE_CHANGE_RATE,
  BODYTEMP_CORE_SKIN_CHANGE_RATE,
  BODYTEMP_HEAT_DAMAGE_LIMIT,
  BODYTEMP_HEATING_MAX,
  BODYTEMP_NORMAL,
  BODYTEMP_SKIN_CORE_CHANGE_RATE,
  CHEMICAL_VOLUME_ROUNDING,
  COLD_DAMAGE_LEVEL_1,
  COLD_DAMAGE_LEVEL_2,
  COLD_DAMAGE_LEVEL_3,
  MAX_STAMINA,
  SALINE_DILUTION_CAP,
  SALINE_GLUCOSE_MAX_STACKS,
  STAMINA_REGEN_TIME,
  STANDARD_ORGAN_HEALING,
  clamp,
  getTempChangeAmount,
  roundStep,
} from '../constants';
import { damageRandomOrgan } from '../rng';
import type { OrganSlot, SimContext } from '../types';
import { computeSalineDilutionMultiplier, syncTraits } from './state';

const LIVER_FAIL_TARGETS: readonly OrganSlot[] = ['heart', 'lungs', 'stomach', 'eyes', 'ears'];

export function stepDelayedRevival(ctx: SimContext): void {
  const { state } = ctx;
  if (state.stat !== 'DEAD' || state.delayedReviveTicks === null) return;
  state.delayedReviveTicks -= 1;
  if (state.delayedReviveTicks <= 0) {
    state.delayedReviveTicks = null;
    const healEach = state.delayedReviveHealing / 2;
    state.brute = Math.max(0, state.brute - healEach);
    state.burn = Math.max(0, state.burn - healEach);
    state.oxy = Math.max(0, state.oxy - 40);
    state.stat = 'SOFT_CRIT';
    ctx.addEvent(
      'good',
      'vital',
      '奇异试剂复活成功！',
      `尸体恢复生命体征，回复 ${state.delayedReviveHealing.toFixed(1)} 点外伤。`,
    );
  }
}

export function stepWounds(ctx: SimContext): void {
  const { state } = ctx;
  if (state.woundCount <= 0) return;
  const thresh = state.woundSeverity === 'critical' ? 99 : state.woundSeverity === 'severe' ? 66 : 33;
  while (state.woundCount > 0 && state.woundCounter >= thresh) {
    state.woundCounter -= thresh;
    state.woundCount -= 1;
    state.bleedFlow = Math.max(0, state.bleedFlow * (state.woundCount / (state.woundCount + 1)));
    const sevLabel = state.woundSeverity === 'critical' ? '危重' : state.woundSeverity === 'severe' ? '重度' : '中度';
    ctx.addEvent(
      'good',
      'status',
      '重度伤口愈合！',
      `治疗计数器达到 ${thresh}，治愈 1 处${sevLabel}伤口（剩余 ${state.woundCount} 处）。`,
    );
  }
}

export function stepOrgansAndFailure(ctx: SimContext): boolean {
  const { state, dt } = ctx;
  if (state.inStasis || state.stat === 'DEAD') return false;

  for (const slot of Object.keys(state.organs) as OrganSlot[]) {
    const org = state.organs[slot];
    if (org.maxHealth <= 0 || org.robotic || org.failing || org.damage <= 0) continue;
    org.damage = Math.max(0, org.damage - STANDARD_ORGAN_HEALING * org.maxHealth * dt);
  }

  if (state.liverType === 'none') {
    if (!state.traits.has('TRAIT_STABLELIVER')) {
      state.tox += 0.6 * dt;
      damageRandomOrgan(ctx, LIVER_FAIL_TARGETS, 0.5 * dt);
    }
  } else if (state.organs.liver.failing && !state.traits.has('TRAIT_STABLELIVER')) {
    state.liverFailureTime += dt;
    const ft = state.liverFailureTime;
    if (ft >= 60 && ft < 120) {
      state.tox += 0.2 * dt;
      state.disgust += 0.1 * dt;
    } else if (ft >= 120 && ft < 180) {
      state.tox += 0.4 * dt;
      state.drowsiness += 0.5 * dt;
      state.disgust += 0.3 * dt;
    } else if (ft >= 180 && ft < 240) {
      state.tox += 0.6 * dt;
      damageRandomOrgan(ctx, LIVER_FAIL_TARGETS, 0.2 * dt);
      state.drowsiness += 1 * dt;
      state.disgust += 0.6 * dt;
    } else if (ft >= 240) {
      state.tox += 0.8 * dt;
      damageRandomOrgan(ctx, LIVER_FAIL_TARGETS, 0.5 * dt);
      state.drowsiness += 1.6 * dt;
      state.disgust += 1.2 * dt;
    }
  } else if (state.liverFailureTime > 0) {
    state.liverFailureTime = Math.max(0, state.liverFailureTime - 1);
  }

  if (state.organs.heart.failing && !state.traits.has('TRAIT_STABLEHEART')) {
    state.heartAttack = true;
  }
  if (state.heartAttack && !state.traits.has('TRAIT_STABLEHEART')) {
    state.oxy += 4 * dt;
    state.brute += 1 * dt;
    state.unconscious = true;
    return true;
  }
  return false;
}

export function stepBreathing(ctx: SimContext, tick: number): void {
  const { state } = ctx;
  if (state.inStasis || state.stat === 'DEAD') return;

  let nextBreath = 4;
  if (state.organs.lungs.damage > state.organs.lungs.highThreshold) nextBreath -= 1;
  if (state.organs.heart.damage > state.organs.heart.highThreshold) nextBreath -= 1;

  if (tick % nextBreath !== 0 && !state.failedLastBreath) return;

  const breathBlocking = state.blood.some(
    (r) =>
      r.metabolizing &&
      (r.id === 'lexorin' || (r.id === 'tetrodotoxin' && r.currentCycle > 28)),
  );
  if (breathBlocking) return;

  if (state.organs.lungs.failing || state.stat === 'HARD_CRIT') {
    state.losebreath += 1;
  } else if (state.stat === 'SOFT_CRIT') {
    state.losebreath += 0.25;
  }

  if (state.losebreath >= 1 || state.environment === 'vacuum') {
    if (state.losebreath >= 1) state.losebreath = Math.max(0, state.losebreath - 1);
    state.failedLastBreath = true;
    const epiActive = state.blood.some((r) => r.id === 'epinephrine' && r.metabolizing);
    if (state.health >= 0) {
      state.oxy += 3;
    } else if (!state.traits.has('TRAIT_NOCRITDAMAGE') && !epiActive) {
      state.oxy += 1;
    }
  } else {
    state.failedLastBreath = false;
    if (state.stat === 'STABLE' && state.oxy > 0) {
      state.oxy = Math.max(0, state.oxy - 5);
    }
  }
}

export function stepBloodAndBleeding(ctx: SimContext): void {
  const { state, dt } = ctx;

  if (state.salineDilutionStacks > 0) {
    const hasSalglu = state.blood.some(
      (r) => r.id === 'salglu_solution' && r.volume >= CHEMICAL_VOLUME_ROUNDING,
    );
    if (hasSalglu) {
      if (state.stat !== 'DEAD') {
        state.salineDilutionStacks = Math.min(SALINE_GLUCOSE_MAX_STACKS, state.salineDilutionStacks + dt);
      }
    } else {
      state.salineDilutionStacks = Math.max(0, state.salineDilutionStacks - dt);
    }
  }

  if (!state.inStasis && state.stat !== 'DEAD') {
    const heartMult =
      state.heartAttack && !state.traits.has('TRAIT_STABLEHEART')
        ? 0
        : clamp((state.organs.heart.maxHealth - state.organs.heart.damage) / state.organs.heart.maxHealth, 0, 1);

    if (heartMult > 0 && state.bloodVolume < BLOOD_VOLUME_NORMAL && state.bodyTemp >= 260) {
      state.bloodVolume = Math.min(
        BLOOD_VOLUME_NORMAL,
        state.bloodVolume + BLOOD_REGEN_FACTOR * heartMult * dt,
      );
    }

    if (state.bleedFlow > 0) {
      const bled = state.bleedFlow * state.bleedMod * dt;
      state.bloodVolume = Math.max(0, state.bloodVolume - bled);
      if (state.traits.has('TRAIT_BLOOD_FOUNTAIN')) {
        state.bleedFlow = Math.min(10, state.bleedFlow + 0.25);
      } else if (!state.traits.has('TRAIT_EASYBLEED')) {
        state.bleedFlow = Math.max(0, state.bleedFlow - 0.02 * dt);
      }
    }
  }

  const salgluVol = state.blood.find((r) => r.id === 'salglu_solution')?.volume ?? 0;
  const salineMult =
    salgluVol > 0 && state.salineDilutionStacks > 0
      ? computeSalineDilutionMultiplier(state.salineDilutionStacks)
      : 0;
  state.effectiveBloodVolume =
    state.bloodVolume < SALINE_DILUTION_CAP
      ? Math.min(BLOOD_VOLUME_NORMAL, state.bloodVolume + salgluVol * salineMult)
      : state.bloodVolume;

  if (!state.inStasis && state.stat !== 'DEAD') {
    const effRatio = state.effectiveBloodVolume / BLOOD_VOLUME_NORMAL;
    const targetOxy = Math.max((1 - effRatio) * 100, 0);
    if (targetOxy > 0 && state.oxy < targetOxy) {
      state.oxy += roundStep(0.01 * (BLOOD_VOLUME_NORMAL - state.effectiveBloodVolume), 0.25) * dt;
    }
  }
}

export function stepTemperature(ctx: SimContext): number {
  const { state, dt } = ctx;
  const prevCoreTemp = state.coreTemp;

  if (state.environment === 'cryo') {
    state.bodyTemp += (state.ambientTemp - state.bodyTemp) * 0.45;
    state.coreTemp += (state.bodyTemp - state.coreTemp) * 0.4;
  } else if (!state.inStasis) {
    if (state.stat !== 'DEAD') {
      const nat = getTempChangeAmount(BODYTEMP_NORMAL - state.coreTemp, BODYTEMP_CORE_CHANGE_RATE * dt);
      state.coreTemp += state.metabolismEfficiency * nat;
    }
    const skinCoreChange = getTempChangeAmount(state.bodyTemp - state.coreTemp, BODYTEMP_SKIN_CORE_CHANGE_RATE * dt);
    state.coreTemp += skinCoreChange;

    const areaDiff = state.ambientTemp - state.bodyTemp;
    if (!state.onFire || areaDiff > 0) {
      const areaChange = getTempChangeAmount(areaDiff, BODYTEMP_AREA_SKIN_CHANGE_RATE * dt);
      state.bodyTemp += clamp(areaChange, BODYTEMP_COOLING_MAX, BODYTEMP_HEATING_MAX);
    }
    if (!state.onFire) {
      const coreSkinDiff = state.coreTemp - state.bodyTemp;
      let coreSkinChange = getTempChangeAmount(coreSkinDiff, BODYTEMP_CORE_SKIN_CHANGE_RATE * dt);
      coreSkinChange =
        coreSkinDiff > 0 ? Math.min(coreSkinChange, coreSkinDiff) : Math.max(coreSkinChange, coreSkinDiff);
      state.bodyTemp += coreSkinChange;
    } else {
      state.bodyTemp += Math.min(45, state.fireStacks * 3) * dt;
      state.burn += state.fireStacks * 0.15 * dt;
    }

    if (state.stat !== 'DEAD' || state.burn < 100) {
      if (state.coreTemp > BODYTEMP_HEAT_DAMAGE_LIMIT) {
        const fireMod = state.onFire ? state.fireStacks / 50 : 0;
        const base = Math.max(1.01, 2 - fireMod);
        const burnDmg =
          Math.max(Math.log(Math.max(1, state.coreTemp - BODYTEMP_NORMAL)) / Math.log(base) - 5, 0) * 0.5 * dt;
        state.burn += burnDmg;
      } else if (state.coreTemp < BODYTEMP_COLD_DAMAGE_LIMIT) {
        if (state.coreTemp >= 201) state.burn += COLD_DAMAGE_LEVEL_1 * dt;
        else if (state.coreTemp >= 120) state.burn += COLD_DAMAGE_LEVEL_2 * dt;
        else state.burn += COLD_DAMAGE_LEVEL_3 * dt;
      }
    }
  }

  return state.coreTemp - prevCoreTemp;
}

export function stepRadiation(ctx: SimContext): void {
  const { state, dt } = ctx;
  if (!state.inStasis && state.stat !== 'DEAD' && state.irradiated && !state.traits.has('TRAIT_HALT_RADIATION_EFFECTS')) {
    state.tox += 0.5 * dt;
  }
}

export function stepStaminaAndDebuffs(ctx: SimContext): { stamcrit: boolean; sleep: boolean } {
  const { state, dt } = ctx;
  let stamcritTriggered = false;

  if (state.staminaHitThisTick) {
    state.timeSinceStaminaDamage = 0;
  } else {
    state.timeSinceStaminaDamage += dt;
    if (state.timeSinceStaminaDamage >= STAMINA_REGEN_TIME && state.stamina > 0) {
      state.stamina = 0;
      state.stamcrit = false;
    }
  }

  if (state.stamina >= 100 && !state.stamcrit && state.stat !== 'DEAD') {
    const chgAdr = state.blood.find((r) => r.id === 'changelingadrenaline' && r.metabolizing);
    const berserkerInst = state.blood.find((r) => r.id === 'berserker' && r.metabolizing);
    if (chgAdr && chgAdr.volume > 0) {
      ctx.removeBloodReagent('changelingadrenaline', Math.min(chgAdr.volume, 1));
      syncTraits(state);
      state.stamina = 90;
      ctx.addEvent('info', 'status', '化形肾上腺素抵消耐力倒地', '消耗 1u 药液并将耐力损耗锁定在 90。');
    } else if (berserkerInst && berserkerInst.volume > 0) {
      ctx.removeBloodReagent('berserker', berserkerInst.volume);
      syncTraits(state);
      state.stamina = 90;
      ctx.addEvent('info', 'status', '狂战士毒素抵消耐力倒地', '一次性耗尽体内狂战士毒素并将耐力损耗锁定在 90。');
    } else {
      state.stamcrit = true;
      state.stamina = Math.min(MAX_STAMINA, state.stamina + 30);
      stamcritTriggered = true;
      ctx.addEvent('warn', 'status', '耐力崩溃倒地 (Stamcrit)', '耐力损耗达 100，进入失能倒地状态 (+30 缓冲耐力损耗)。');
    }
  }

  state.drowsiness = Math.max(0, state.drowsiness - dt);
  state.sleeping = Math.max(0, state.sleeping - dt);
  state.dizzy = Math.max(0, state.dizzy - dt);
  state.jitter = Math.max(0, state.jitter - dt);
  state.confusion = Math.max(0, state.confusion - dt);
  state.eyeBlur = Math.max(0, state.eyeBlur - dt);
  state.disgust = Math.max(0, state.disgust - 0.25 * dt);

  return { stamcrit: stamcritTriggered, sleep: state.sleeping > 0 };
}
