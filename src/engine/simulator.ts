import {
  AUTO_MIN_DURATION_SECONDS,
  AUTO_TAIL_TICKS,
  CHEMICAL_QUANTISATION_LEVEL,
  CHEMICAL_VOLUME_ROUNDING,
  CLOTHING_ZONE_META,
  LIVER_PRESETS,
  MAX_DURATION_SECONDS,
  MAX_HEALTH,
  REM,
  SSMOBS_DT,
  clamp,
  roundStep,
} from './constants';
import { runInBodyReactions } from './reactions';
import { REAGENTS, computeEffectiveOD } from './reagents';
import { createRng, sptProbRate } from './rng';
import { applyAcidAct, stepDetailedClothingAcid } from './sim/acidClothing';
import {
  type AllergySessionState,
  type TickAllergyTracker,
  createTickAllergyTracker,
  finalizeTickAllergy,
  processExtremeAllergy,
  stepChemicalAllergy,
} from './sim/allergy';
import { evaluateAutoStopState } from './sim/autoStop';
import {
  enqueueScheduledDoses,
  prepareScheduledDoses,
  stepActiveTransfers,
  stepStomachDigestion,
} from './sim/delivery';
import {
  applyStomachVomit,
  buildSimSummary,
  computeStat,
  createInitialState,
  syncTraits,
  takeSnapshot,
} from './sim/state';
import {
  stepBloodAndBleeding,
  stepBreathing,
  stepDelayedRevival,
  stepOrgansAndFailure,
  stepRadiation,
  stepStaminaAndDebuffs,
  stepTemperature,
  stepWounds,
} from './sim/vitals';
import type {
  DoseEvent,
  PatientConfig,
  ReagentDef,
  ReagentInstance,
  SimContext,
  SimEvent,
  SimOptions,
  SimResult,
  SimStopReason,
  TickSnapshot,
} from './types';

export { computeStat };

export function runSimulation(
  patient: PatientConfig,
  doses: DoseEvent[],
  options: SimOptions,
): SimResult {
  const dt = SSMOBS_DT;
  const isAutoDuration = options.durationSeconds <= 0;
  const effectiveCapSeconds = isAutoDuration
    ? clamp(options.maxDurationSeconds ?? MAX_DURATION_SECONDS, AUTO_MIN_DURATION_SECONDS, MAX_DURATION_SECONDS)
    : clamp(options.durationSeconds, dt, MAX_DURATION_SECONDS);
  const maxTicks = Math.max(1, Math.floor(effectiveCapSeconds / dt));
  const rng = createRng(options.seed);
  const state = createInitialState(patient);
  const events: SimEvent[] = [];
  const reagentsSeenSet = new Set<string>();
  const triggeredODs = new Set<string>();
  const triggeredInverses = new Set<string>();
  const triggeredReactions = new Set<string>();
  const triggeredDangerReactions = new Set<string>();
  const allergySession: AllergySessionState = {
    allergySet: new Set(state.allergies),
    prevActiveAllergenIds: new Set<string>(),
    prevBlockedAllergenIds: new Set<string>(),
    wasChemicalAllergyActive: false,
    triggeredAllergies: new Set<string>(),
  };
  let triggeredHeartAttack = state.heartAttack;
  let triggeredStamcrit = state.stamcrit;
  let triggeredSleep = false;

  const bloodOdStats = new Map<string, { peakVol: number; peakOd: number; minOd: number; maxOd: number }>();

  function recordBloodOd(id: string, rawOd: number, vol: number): void {
    if (rawOd <= 0) return;
    const od = Number(rawOd.toFixed(2));
    const prev = bloodOdStats.get(id);
    if (!prev) {
      bloodOdStats.set(id, { peakVol: vol, peakOd: od, minOd: od, maxOd: od });
      return;
    }
    if (vol >= prev.peakVol) {
      prev.peakVol = vol;
      prev.peakOd = od;
    }
    prev.minOd = Math.min(prev.minOd, od);
    prev.maxOd = Math.max(prev.maxOd, od);
  }

  function addEvent(
    severity: SimEvent['severity'],
    category: SimEvent['category'],
    title: string,
    detail: string,
  ): void {
    events.push({ time: ctx.time, tick: ctx.tick, severity, category, title, detail });
    if (category === 'reaction') {
      triggeredReactions.add(title);
      if (severity === 'danger') triggeredDangerReactions.add(title);
    }
  }

  const ctx: SimContext = {
    dt,
    tick: 0,
    time: 0,
    rngMode: options.rngMode,
    rng,
    chance: (percentPerSec: number) => {
      const rate = sptProbRate(percentPerSec, dt);
      if (options.rngMode === 'expected') return rate;
      return rng() < rate ? 1 : 0;
    },
    discreteChance: (percentPerSec: number) => {
      const rate = sptProbRate(percentPerSec, dt);
      if (options.rngMode === 'expected') return rate >= 0.5;
      return rng() < rate;
    },
    randRange: (min: number, max: number) => {
      if (options.rngMode === 'expected') return (min + max) / 2;
      return min + rng() * (max - min);
    },
    state,
    addBloodReagent: (reagentId, amount, purity, temp, isLivingHolder = true, options) =>
      addToHolder(state.blood, reagentId, amount, purity, temp ?? state.chemTemp, isLivingHolder, true, options),
    removeBloodReagent: (reagentId, amount) => removeFromHolder(state.blood, reagentId, amount, true),
    getBloodReagent: (reagentId) => state.blood.find((r) => r.id === reagentId && r.volume > 0),
    getTotalReagentAmount: (reagentId) => {
      const b = state.blood.find((r) => r.id === reagentId)?.volume ?? 0;
      const s = state.stomach.find((r) => r.id === reagentId)?.volume ?? 0;
      return b + s;
    },
    adjustOrganDamage: (slot, amount, maximum, requireOrganic = false) => {
      const org = state.organs[slot];
      if (!org || org.maxHealth <= 0) return 0;
      if (requireOrganic && org.robotic) return 0;
      const cap = maximum !== undefined ? clamp(maximum, 0, org.maxHealth) : org.maxHealth;
      if (cap < org.damage && amount > 0) return 0;
      const prev = org.damage;
      org.damage = clamp(org.damage + amount, 0, cap);
      if (org.damage >= org.maxHealth && !org.failing) {
        org.failing = true;
        addEvent('danger', 'organ', `${org.label}功能衰竭`, `${org.label}损伤达到 ${org.maxHealth}，器官停止运作。`);
      }
      return prev - org.damage;
    },
    addEvent: (severity, category, title, detail) => addEvent(severity, category, title, detail),
    markStaminaHit: () => {
      state.staminaHitThisTick = true;
    },
    applyAcidAct: (acidpwr, volume, sourceLabel = '强酸') => applyAcidAct(ctx, acidpwr, volume, sourceLabel),
    adjustFireStacks: (delta, maxCap = 20) => {
      state.fireStacks = clamp(state.fireStacks + delta, 0, maxCap);
      if (state.fireStacks <= 0) state.onFire = false;
    },
    igniteMob: () => {
      if (state.fireStacks > 0 && !state.onFire) {
        state.onFire = true;
        addEvent('danger', 'status', '体表着火', `体表火焰层数 ${state.fireStacks.toFixed(1)}，开始持续升温并灼烧。`);
      }
    },
    hasHeadCover: () =>
      state.clothingMode === 'detailed'
        ? state.clothingZones.head.coverage !== 'none' && !state.clothingZones.head.melted
        : state.touchProtection >= 0.5,
    hasRadProtection: () =>
      state.clothingMode === 'detailed'
        ? CLOTHING_ZONE_META.every(
            (m) => state.clothingZones[m.zone].coverage !== 'none' && !state.clothingZones[m.zone].melted,
          ) && state.touchProtection >= 0.75
        : state.touchProtection >= 1,
    triggerVomit: (opts) => {
      if (opts?.loseBlood) {
        state.bloodVolume = Math.max(0, state.bloodVolume - 20);
        if (opts.sourceLabel) {
          addEvent('warn', 'status', `呕血（${opts.sourceLabel}）`, '触发剧烈吐血，流失 20u 血液。');
        }
        return;
      }
      applyStomachVomit(state, 1, opts?.purgeNonFood !== false);
    },
  };

  function addToHolder(
    holder: ReagentInstance[],
    reagentId: string,
    rawAmount: number,
    rawPurity: number | undefined,
    temp: number,
    isLivingHolder: boolean,
    isBlood: boolean,
    options?: { suppressInverseEvent?: boolean; inverseSourceLabel?: string },
  ): number {
    const def = REAGENTS[reagentId];
    if (!def || !Number.isFinite(rawAmount) || rawAmount <= 0) return 0;
    let amount = roundStep(rawAmount, CHEMICAL_QUANTISATION_LEVEL);
    if (amount <= 0) return 0;
    const purity = rawPurity ?? def.defaultPurity;

    // Purity inversion check on REAGENT_HOLDER_ALIVE (mob_life.dm:182)
    if (isLivingHolder && purity < 1 && def.inverseChemVal > 0 && purity < def.inverseChemVal && def.inverseChemId) {
      const invId = def.inverseChemId;
      const invDef = REAGENTS[invId];
      if (invDef) {
        const canAddInv = amount >= CHEMICAL_VOLUME_ROUNDING || holder.some((r) => r.id === invId);
        if (!canAddInv) return 0;
        const invPurity = Math.min(1 - def.inverseChemVal + purity + 0.01, 1);
        triggeredInverses.add(`${def.zhName} → ${invDef.zhName}`);
        if (!options?.suppressInverseEvent) {
          const detail = options?.inverseSourceLabel
            ? `${def.zhName} 纯度 ${(purity * 100).toFixed(0)}% 低于逆阈值 ${(def.inverseChemVal * 100).toFixed(0)}%，${options.inverseSourceLabel} 缓释入血期间持续转化为 ${invDef.zhName} (纯度 ${(invPurity * 100).toFixed(0)}%)。`
            : `${def.zhName} 纯度 ${(purity * 100).toFixed(0)}% 低于逆阈值 ${(def.inverseChemVal * 100).toFixed(0)}%，入体转化为 ${invDef.zhName} (纯度 ${(invPurity * 100).toFixed(0)}%)。`;
          addEvent(
            'warn',
            'reaction',
            `纯度过低逆转：${def.zhName} → ${invDef.zhName}`,
            detail,
          );
        }
        return addToHolder(holder, invId, amount, invPurity, temp, false, isBlood);
      }
    }

    if (isBlood) {
      reagentsSeenSet.add(reagentId);
      const totalBloodVol = state.blood.reduce((sum, r) => sum + r.volume, 0);
      if (totalBloodVol + amount > 0) {
        state.chemTemp = (state.chemTemp * totalBloodVol + temp * amount) / (totalBloodVol + amount);
      }
    }

    const existing = holder.find((r) => r.id === reagentId);
    if (existing) {
      const total = existing.volume + amount;
      existing.purity = (existing.creationPurity * existing.volume + purity * amount) / total;
      existing.creationPurity = existing.purity;
      existing.ph = (existing.ph * existing.volume + def.ph * amount) / total;
      existing.volume = total;
      if (isBlood) {
        recordBloodOd(reagentId, existing.overdoseThreshold, existing.volume);
      }
      return amount;
    }

    if (amount < CHEMICAL_VOLUME_ROUNDING) return 0;

    const inst: ReagentInstance = {
      id: reagentId,
      volume: amount,
      purity,
      creationPurity: purity,
      ph: def.ph,
      metabolizationRate: def.metabolizationRate,
      overdoseThreshold: def.overdoseThreshold,
      overdosed: false,
      currentCycle: 0,
      metabolizing: false,
      data: {},
    };

    if (isBlood) {
      inst.overdoseThreshold = computeEffectiveOD(def, inst.creationPurity);
      recordBloodOd(reagentId, inst.overdoseThreshold, inst.volume);
      holder.push(inst);
      def.onMobAdd?.(ctx, inst);
    } else {
      holder.push(inst);
    }

    return amount;
  }

  function removeFromHolder(
    holder: ReagentInstance[],
    reagentId: string,
    rawAmount: number,
    isBlood: boolean,
  ): number {
    const amount = roundStep(rawAmount, CHEMICAL_QUANTISATION_LEVEL);
    if (amount <= 0) return 0;
    const idx = holder.findIndex((r) => r.id === reagentId);
    if (idx === -1) return 0;
    const inst = holder[idx];
    const removed = Math.min(inst.volume, amount);
    inst.volume -= removed;
    if (inst.volume < CHEMICAL_VOLUME_ROUNDING) {
      cleanupRemoved(holder, idx, isBlood);
    }
    return removed;
  }

  function cleanupRemoved(holder: ReagentInstance[], idx: number, isBlood: boolean): void {
    const inst = holder[idx];
    holder.splice(idx, 1);
    if (!isBlood) return;
    const def = REAGENTS[inst.id];
    if (inst.metabolizing) {
      inst.metabolizing = false;
      def?.onMobEndMetabolize?.(ctx, inst);
    }
    def?.onMobDelete?.(ctx, inst);
  }

  function deliverReagentNow(
    reagentId: string,
    volume: number,
    method: DoseEvent['method'],
    purity: number,
    temp: number,
  ): void {
    const def = REAGENTS[reagentId];
    if (!def || volume <= 0) return;

    if (method === 'INJECT' || method === 'IV_DRIP') {
      addToHolder(state.blood, reagentId, volume, purity, temp, true, true);
      def.exposeMob?.(ctx, 'INJECT', volume, purity, temp, state.touchProtection);
      runInBodyReactions(ctx);
      return;
    }

    if (method === 'INGEST') {
      addToHolder(state.stomach, reagentId, volume, purity, temp, true, false);
      def.exposeMob?.(ctx, 'INGEST', volume, purity, temp, state.touchProtection);
      runInBodyReactions(ctx);
      return;
    }

    if (method === 'TOUCH' || method === 'VAPOR') {
      def.exposeMob?.(ctx, method, volume, purity, temp, state.touchProtection);
      const canPenetrate =
        method === 'TOUCH' ? def.penetratesSkin === 'TOUCH_VAPOR' : def.penetratesSkin !== 'NONE';
      if (canPenetrate) {
        const amt = roundStep(volume * (1 - state.touchProtection), 0.1);
        if (amt >= 0.5) {
          addToHolder(state.blood, reagentId, amt, purity, temp, true, true);
          runInBodyReactions(ctx);
        }
      }
    }
  }

  function processSingleBloodReagent(
    inst: ReagentInstance,
    def: ReagentDef,
    isLiverless: boolean,
    isDead: boolean,
    allergyTracker: TickAllergyTracker,
  ): void {
    const stopMetabolism = processExtremeAllergy(ctx, inst, def, allergySession, allergyTracker);

    if (isLiverless && !def.selfConsuming) {
      if (inst.metabolizing) {
        inst.metabolizing = false;
        def.onMobEndMetabolize?.(ctx, inst);
      }
      return;
    }

    let metabolizingOut = inst.metabolizationRate * dt;
    if (!def.unaffectedByMetabolism) {
      if (def.reverseMetabolism) metabolizingOut /= state.metabolismEfficiency;
      else metabolizingOut *= state.metabolismEfficiency;
    }
    const metabolizedVol = Math.min(metabolizingOut, inst.volume);
    const ratio = REM * metabolizedVol;

    if (!inst.metabolizing) {
      inst.metabolizing = true;
      def.onMobMetabolize?.(ctx, inst);
      syncTraits(state);
    }

    if (!isDead) {
      if (inst.overdoseThreshold > 0 && inst.volume >= inst.overdoseThreshold && !inst.overdosed) {
        inst.overdosed = true;
        triggeredODs.add(def.zhName);
        addEvent(
          'danger',
          'overdose',
          `药物过量 (OD)：${def.zhName}`,
          `血液浓度 ${inst.volume.toFixed(2)}u 达到过量阈值 ${inst.overdoseThreshold.toFixed(2)}u。`,
        );
        def.overdoseStart?.(ctx, inst);
      }
      if (inst.overdosed) {
        def.overdoseProcess?.(ctx, inst, ratio, dt);
      }
    }

    inst.currentCycle += 1;
    def.onMobLife?.(ctx, inst, ratio, dt);
    if (isDead) {
      def.onMobDead?.(ctx, inst, ratio, dt);
    }

    if (!stopMetabolism) {
      if (def.metabolizeReagent) {
        def.metabolizeReagent(ctx, inst, metabolizedVol, dt);
      } else {
        inst.volume = Math.max(0, inst.volume - metabolizedVol);
      }
    }
  }

  function updateHealthAndStat(): void {
    const prevStat = state.stat;
    state.health = roundStep(
      MAX_HEALTH - state.brute - state.burn - state.tox - state.oxy,
      0.01,
    );
    state.stat = computeStat(
      state.health,
      state.organs.brain.damage,
      state.traits,
      state.stat,
      state.effectiveBloodVolume,
    );

    if (state.stat !== prevStat) {
      if (state.stat === 'DEAD') {
        addEvent('danger', 'vital', '患者死亡', `t=${ctx.time}s 时生命值降至 ${state.health.toFixed(1)}（或脑伤/失血致死）。`);
      } else if (state.stat === 'HARD_CRIT') {
        addEvent('danger', 'vital', '进入重危状态 (Hard Crit)', `生命值 ${state.health.toFixed(1)} <= -30，呼吸停滞并持续恶化。`);
      } else if (state.stat === 'SOFT_CRIT') {
        addEvent('warn', 'vital', '进入轻危状态 (Soft Crit)', `生命值 ${state.health.toFixed(1)} <= 0。`);
      } else if (state.stat === 'STABLE') {
        addEvent('good', 'vital', '脱离危急恢复稳定', `生命值回升至 ${state.health.toFixed(1)}。`);
      }
    }
  }

  const snapshots: TickSnapshot[] = [takeSnapshot(state, 0, 0)];
  let fullHealTime: number | null =
    state.health >= MAX_HEALTH && state.brute === 0 && state.burn === 0 && state.tox === 0 && state.oxy === 0
      ? 0
      : null;

  const dosePlan = prepareScheduledDoses(doses);
  let stopReason: SimStopReason | null = null;
  let lastSteadyKind: 'steady' | 'dead' | null = null;
  let steadyStreak = 0;

  for (let tick = 1; tick <= maxTicks; tick++) {
    const time = tick * dt;
    ctx.tick = tick;
    ctx.time = time;
    state.staminaHitThisTick = false;

    const allergyTracker = createTickAllergyTracker();

    // 1 / 1b / 1c. Scheduled delivery, sustained release & detailed clothing acid
    enqueueScheduledDoses(ctx, dosePlan, deliverReagentNow);
    stepActiveTransfers(ctx);
    stepDetailedClothingAcid(ctx);

    // 2. Stomach digestion
    stepStomachDigestion(ctx);

    // 3. Delayed strange reagent revival
    stepDelayedRevival(ctx);

    // 4. Bloodstream temperature equalization & reagent metabolism
    state.chemTemp += (state.bodyTemp - state.chemTemp) * 0.25;
    const liver = state.organs.liver;
    const liverPreset = LIVER_PRESETS[state.liverType];
    const liverless = state.liverType === 'none' || liver.failing;
    const dead = state.stat === 'DEAD';

    if (state.inStasis) {
      for (const inst of [...state.blood]) {
        const def = REAGENTS[inst.id];
        if (!def?.ignoreStasis) continue;
        processSingleBloodReagent(inst, def, false, false, allergyTracker);
      }
    } else if (dead) {
      for (const inst of [...state.blood]) {
        const def = REAGENTS[inst.id];
        if (!def?.deadProcess) continue;
        processSingleBloodReagent(inst, def, liverless, true, allergyTracker);
      }
    } else {
      const liverHealthPct = liverPreset.liverless ? 0 : (liver.maxHealth - liver.damage) / liver.maxHealth;
      const liverTolerance = liverPreset.liverless ? 0 : liverPreset.toxTolerance * liverHealthPct;
      let totalToxinLiverDmg = 0;

      for (const inst of [...state.blood]) {
        if (inst.volume < CHEMICAL_VOLUME_ROUNDING) continue;
        const def = REAGENTS[inst.id];
        if (!def) continue;

        const stomachAmt = state.stomach.find((s) => s.id === inst.id)?.volume ?? 0;
        const totalAmt = inst.volume + stomachAmt;

        if (def.isToxin && !liverless && !liverPreset.liverless) {
          if (totalAmt <= liverTolerance * (def.liverToleranceMultiplier ?? 1)) {
            const cleared = inst.metabolizationRate * state.metabolismEfficiency * dt;
            inst.volume = Math.max(0, inst.volume - cleared);
            continue;
          }
        }

        processSingleBloodReagent(inst, def, liverless, false, allergyTracker);

        if (def.isToxin && !liverless && !liverPreset.liverless && !liver.robotic) {
          const effToxpwr = typeof inst.data.toxpwr === 'number' ? inst.data.toxpwr : (def.toxpwr ?? 0);
          totalToxinLiverDmg +=
            ((totalAmt / 15) * effToxpwr * (def.liverDamageMultiplier ?? 1)) /
            liverPreset.liverResistance;
        }
      }

      if (totalToxinLiverDmg > 0 && !liverPreset.liverless) {
        ctx.adjustOrganDamage('liver', Math.min(totalToxinLiverDmg * dt, 2 * dt));
      }
    }

    for (let i = state.blood.length - 1; i >= 0; i--) {
      if (state.blood[i].volume < CHEMICAL_VOLUME_ROUNDING) {
        cleanupRemoved(state.blood, i, true);
      }
    }
    syncTraits(state);

    // 4b. Chemical allergy genetic mutation
    stepChemicalAllergy(ctx, allergySession, allergyTracker);

    // 5–11. Physiology steps
    stepWounds(ctx);
    if (stepOrgansAndFailure(ctx)) triggeredHeartAttack = true;
    stepBreathing(ctx, tick);
    stepBloodAndBleeding(ctx);
    const coreTempDelta = stepTemperature(ctx);
    stepRadiation(ctx);
    const staminaRes = stepStaminaAndDebuffs(ctx);
    if (staminaRes.stamcrit) triggeredStamcrit = true;
    if (staminaRes.sleep) triggeredSleep = true;

    // 12. Final health & stat update
    updateHealthAndStat();
    if (
      fullHealTime === null &&
      state.stat === 'STABLE' &&
      state.brute <= 0.1 &&
      state.burn <= 0.1 &&
      state.tox <= 0.1 &&
      state.oxy <= 0.1
    ) {
      fullHealTime = time;
    }

    const allergyInfo = finalizeTickAllergy(allergySession, allergyTracker);
    snapshots.push(takeSnapshot(state, tick, time, allergyInfo));

    if (isAutoDuration) {
      const kind = evaluateAutoStopState(state, dosePlan, allergySession.allergySet, coreTempDelta);
      if (kind !== null) {
        steadyStreak = kind === lastSteadyKind ? steadyStreak + 1 : 1;
        lastSteadyKind = kind;
        if (time >= AUTO_MIN_DURATION_SECONDS && steadyStreak >= AUTO_TAIL_TICKS + 1) {
          stopReason = kind;
          break;
        }
      } else {
        lastSteadyKind = null;
        steadyStreak = 0;
      }
    }
  }

  const finalStopReason: SimStopReason = isAutoDuration ? (stopReason ?? 'max_cap') : 'fixed';
  const summary = buildSimSummary(snapshots, state, {
    dt,
    stopReason: finalStopReason,
    fullHealTime,
    triggeredODs,
    triggeredInverses,
    triggeredReactions,
    triggeredDangerReactions,
    triggeredAllergies: allergySession.triggeredAllergies,
    triggeredHeartAttack,
    triggeredStamcrit,
    triggeredSleep,
  });

  const reagentEffectiveODs: SimResult['reagentEffectiveODs'] = {};
  for (const [id, st] of bloodOdStats.entries()) {
    reagentEffectiveODs[id] = {
      peakOd: st.peakOd,
      minOd: st.minOd,
      maxOd: st.maxOd,
    };
  }

  return {
    snapshots,
    events,
    summary,
    reagentsSeen: Array.from(reagentsSeenSet),
    reagentEffectiveODs,
  };
}
