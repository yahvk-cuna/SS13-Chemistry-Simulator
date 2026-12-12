import { BLOOD_VOLUME_OKAY, CHEMICAL_VOLUME_ROUNDING } from '../constants';
import { REAGENTS, isChemicalAllergyTrigger } from '../reagents';
import { sptProbRate } from '../rng';
import type { OrganSlot, ReagentDef, ReagentInstance, SimContext } from '../types';
import { applyStomachVomit, type TickAllergyInfo } from './state';

const ALLERGY_ORGAN_POOL: ReadonlyArray<OrganSlot | 'appendix'> = [
  'brain',
  'appendix',
  'lungs',
  'heart',
  'liver',
  'stomach',
];

const ALLERGY_CORE_ORGANS: ReadonlyArray<OrganSlot> = ['brain', 'lungs', 'heart', 'liver', 'stomach'];

export interface AllergySessionState {
  allergySet: Set<string>;
  prevActiveAllergenIds: Set<string>;
  prevBlockedAllergenIds: Set<string>;
  wasChemicalAllergyActive: boolean;
  triggeredAllergies: Set<string>;
}

export interface TickAllergyTracker {
  activeIds: Set<string>;
  blockedIds: Set<string>;
  activeNames: Set<string>;
  blockedNames: Set<string>;
  stateById: Map<string, 'active' | 'blocked'>;
}

export function createTickAllergyTracker(): TickAllergyTracker {
  return {
    activeIds: new Set<string>(),
    blockedIds: new Set<string>(),
    activeNames: new Set<string>(),
    blockedNames: new Set<string>(),
    stateById: new Map<string, 'active' | 'blocked'>(),
  };
}

export function finalizeTickAllergy(
  session: AllergySessionState,
  tracker: TickAllergyTracker,
): TickAllergyInfo {
  session.prevActiveAllergenIds = tracker.activeIds;
  session.prevBlockedAllergenIds = tracker.blockedIds;
  return {
    activeAllergens: Array.from(tracker.activeNames),
    blockedAllergens: Array.from(tracker.blockedNames),
    stateById: tracker.stateById,
  };
}

/**
 * Extreme Medicine Allergy hook (allergic.dm:76-90).
 * Returns true if epinephrine blocks metabolism of this allergen.
 */
export function processExtremeAllergy(
  ctx: SimContext,
  inst: ReagentInstance,
  def: ReagentDef,
  session: AllergySessionState,
  tracker: TickAllergyTracker,
): boolean {
  if (!session.allergySet.has(inst.id)) return false;
  const { state, dt } = ctx;
  const hasEpi =
    (state.blood.find((r) => r.id === 'epinephrine')?.volume ?? 0) >= CHEMICAL_VOLUME_ROUNDING;

  if (hasEpi) {
    tracker.blockedIds.add(inst.id);
    tracker.blockedNames.add(def.zhName);
    tracker.stateById.set(inst.id, 'blocked');
    if (!session.prevBlockedAllergenIds.has(inst.id)) {
      ctx.addEvent(
        'warn',
        'allergy',
        `肾上腺素阻断过敏：${def.zhName}`,
        `体内存在肾上腺素，已抑制 ${def.zhName} 的过敏毒素与组胺生成，但同时暂停其代谢消耗（在肾上腺素耗尽前需及时清血）。`,
      );
    }
    return true;
  }

  session.triggeredAllergies.add(def.zhName);
  tracker.activeIds.add(inst.id);
  tracker.activeNames.add(def.zhName);
  tracker.stateById.set(inst.id, 'active');
  if (!session.prevActiveAllergenIds.has(inst.id)) {
    ctx.addEvent(
      'danger',
      'allergy',
      `药物过敏爆发：${def.zhName}`,
      `患者对 ${def.zhName} 极端过敏，每 tick 产生 +${3 * dt} 毒素、+${3 * dt}u 组胺及 ${(sptProbRate(10, dt) * 100).toFixed(0)}% 呕吐/内脏损伤风险！可用肾上腺素阻断并配合苯海拉明清组胺及清血。`,
    );
  }
  state.tox += 3 * dt;
  ctx.addBloodReagent('histamine', 3 * dt, 1, state.chemTemp, true);

  const pVomit = sptProbRate(10, dt);
  if (ctx.rngMode === 'expected') {
    applyStomachVomit(state, pVomit, true);
    const expectedOrganLoss = (10 * pVomit) / ALLERGY_ORGAN_POOL.length;
    for (const slot of ALLERGY_CORE_ORGANS) {
      ctx.adjustOrganDamage(slot, expectedOrganLoss);
    }
  } else if (ctx.rng() < pVomit) {
    applyStomachVomit(state, 1, true);
    const chosen = ALLERGY_ORGAN_POOL[Math.floor(ctx.rng() * ALLERGY_ORGAN_POOL.length)];
    if (chosen !== 'appendix') {
      ctx.adjustOrganDamage(chosen, 10);
      ctx.addEvent(
        'warn',
        'allergy',
        `过敏呕吐与内脏损伤（${def.zhName}）`,
        `触发急性呕吐（毒素 -3，排出胃内残留），并对「${state.organs[chosen].label}」造成 +10 损伤。`,
      );
    } else {
      ctx.addEvent(
        'warn',
        'allergy',
        `过敏呕吐（${def.zhName}）`,
        '触发急性呕吐（毒素 -3，排出胃内残留）；器官损伤随机命中未建模的阑尾（5 项核心内脏未受损）。',
      );
    }
  }
  return false;
}

/**
 * Step 4b: Chemical Allergy Genetic Mutation (body.dm:861-896).
 */
export function stepChemicalAllergy(
  ctx: SimContext,
  session: AllergySessionState,
  tracker: TickAllergyTracker,
): void {
  const { state, dt } = ctx;
  if (!state.chemicalAllergy || state.inStasis || state.stat === 'DEAD') {
    session.wasChemicalAllergyActive = false;
    return;
  }

  const dangerInsts = state.blood.filter((inst) => {
    if (!inst.metabolizing || inst.volume < 1) return false;
    const d = REAGENTS[inst.id];
    return Boolean(d && isChemicalAllergyTrigger(d));
  });

  if (dangerInsts.length === 0) {
    if (session.wasChemicalAllergyActive) {
      session.wasChemicalAllergyActive = false;
      ctx.addEvent('info', 'allergy', '化学过敏突变缓解', '血液中已无正在代谢的 ≥1u 非豁免药物。');
    }
    return;
  }

  session.triggeredAllergies.add('化学过敏突变');
  tracker.activeNames.add('化学过敏突变');
  for (const inst of dangerInsts) {
    if (!tracker.stateById.has(inst.id)) {
      tracker.stateById.set(inst.id, 'active');
    }
  }
  if (!session.wasChemicalAllergyActive) {
    session.wasChemicalAllergyActive = true;
    const names = dangerInsts.map((i) => REAGENTS[i.id]?.zhName ?? i.id).join(' / ');
    ctx.addEvent(
      'danger',
      'allergy',
      '化学过敏突变发作',
      `正在代谢非豁免药物（${names}，存量 ≥1u），引发全身毒素、失血与呼吸抑制！不受肾上腺素阻断，请改用「无过敏」药物或甘露醇/突变酮。`,
    );
  }

  const pGate = sptProbRate(80, dt);
  if (ctx.rngMode === 'expected') {
    const pTox = pGate * sptProbRate(33, dt);
    if (state.disgust < 100) state.disgust = Math.min(100, state.disgust + 24 * pTox);
    state.tox += 3 * pTox;

    const pBlood = pGate * sptProbRate(12, dt);
    if (state.jitter < 36) state.jitter = Math.min(36, state.jitter + 6 * pBlood);
    if (state.dizzy < 36) state.dizzy = Math.min(36, state.dizzy + 6 * pBlood);
    if (state.bloodVolume > BLOOD_VOLUME_OKAY) {
      state.bloodVolume = Math.max(BLOOD_VOLUME_OKAY, state.bloodVolume - 18 * pBlood);
    }

    const pBreath = pGate * sptProbRate(6, dt);
    if (state.confusion < 12) state.confusion = Math.min(12, state.confusion + 4 * pBreath);
    if (state.losebreath < 4) {
      state.losebreath = Math.min(4, state.losebreath + (4 - state.losebreath) * pBreath);
    }
  } else if (ctx.rng() < pGate) {
    if (ctx.rng() < sptProbRate(33, dt)) {
      if (state.disgust < 100) state.disgust = Math.min(100, state.disgust + 24);
      state.tox += [2, 3, 4][Math.floor(ctx.rng() * 3)];
    }
    if (ctx.rng() < sptProbRate(12, dt)) {
      if (state.jitter < 36) state.jitter = Math.min(36, state.jitter + 6);
      if (state.dizzy < 36) state.dizzy = Math.min(36, state.dizzy + 6);
      if (state.bloodVolume > BLOOD_VOLUME_OKAY) {
        const bloodLoss = [12, 16, 20, 24][Math.floor(ctx.rng() * 4)];
        state.bloodVolume = Math.max(BLOOD_VOLUME_OKAY, state.bloodVolume - bloodLoss);
      }
    }
    if (ctx.rng() < sptProbRate(6, dt)) {
      if (state.confusion < 12) state.confusion = Math.min(12, state.confusion + 4);
      state.losebreath = Math.max(state.losebreath, 4);
    }
  }
}
