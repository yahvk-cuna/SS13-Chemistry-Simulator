import {
  BLOOD_VOLUME_NORMAL,
  BLOOD_VOLUME_SURVIVE,
  BRAIN_DAMAGE_DEATH,
  CHEMICAL_VOLUME_ROUNDING,
  CLOTHING_DEFAULT_INTEGRITY,
  CLOTHING_ZONE_META,
  EYES_HIGH_THRESHOLD,
  EYES_LOW_THRESHOLD,
  EYES_MAX_HEALTH,
  HEALTH_THRESHOLD_DEAD,
  HEALTH_THRESHOLD_FULLCRIT,
  LIVER_PRESETS,
  MAX_HEALTH,
  MAX_STAMINA,
  SALINE_GLUCOSE_BASE_MULTIPLIER,
  SALINE_GLUCOSE_STACK_DILUTION,
  STANDARD_ORGAN_THRESHOLD,
  clamp,
  roundStep,
} from '../constants';
import { makeDefaultClothingProtection } from '../patientDefaults';
import { REAGENTS, STOMACH_FOOD_IDS } from '../reagents';
import type {
  ClothingZone,
  ClothingZoneRuntimeState,
  ClothingZoneSnapshot,
  MobStat,
  OrganSlot,
  OrganState,
  PatientConfig,
  ReagentInstance,
  ReagentSnapshot,
  SimMutableState,
  SimStopReason,
  SimSummary,
  TickSnapshot,
} from '../types';

export interface TickAllergyInfo {
  activeAllergens: string[];
  blockedAllergens: string[];
  stateById: Map<string, 'active' | 'blocked'>;
}

export function makeOrgan(
  slot: OrganSlot,
  label: string,
  damage: number,
  maxHealth = STANDARD_ORGAN_THRESHOLD,
  lowThreshold = maxHealth * 0.1,
  highThreshold = maxHealth * 0.45,
  robotic = false,
): OrganState {
  const clamped = clamp(damage, 0, maxHealth);
  return {
    slot,
    label,
    damage: clamped,
    maxHealth,
    lowThreshold,
    highThreshold,
    robotic,
    failing: maxHealth > 0 && clamped >= maxHealth,
  };
}

export function computeStat(
  health: number,
  brainDmg: number,
  traits: Set<string>,
  currentStat: MobStat,
  effectiveBlood: number,
): MobStat {
  if (currentStat === 'DEAD') return 'DEAD';
  if ((health <= HEALTH_THRESHOLD_DEAD || brainDmg >= BRAIN_DAMAGE_DEATH) && !traits.has('TRAIT_NODEATH')) {
    return 'DEAD';
  }
  if (effectiveBlood <= BLOOD_VOLUME_SURVIVE && !traits.has('TRAIT_NODEATH')) {
    return 'DEAD';
  }
  if (health <= HEALTH_THRESHOLD_FULLCRIT && !traits.has('TRAIT_NOHARDCRIT')) {
    return 'HARD_CRIT';
  }
  if (health <= 0 && !traits.has('TRAIT_NOSOFTCRIT')) {
    return 'SOFT_CRIT';
  }
  return 'STABLE';
}

export function organStatusLabel(organ: OrganState): string {
  if (organ.maxHealth <= 0 || organ.failing || organ.damage >= organ.maxHealth) return '无功能';
  if (organ.damage > organ.highThreshold) return '严重损伤';
  if (organ.damage > organ.lowThreshold) return '轻微损伤';
  return '正常';
}

export function createInitialState(patient: PatientConfig): SimMutableState {
  const liverPreset = LIVER_PRESETS[patient.liverType];
  const organs: Record<OrganSlot, OrganState> = {
    liver: liverPreset.liverless
      ? makeOrgan('liver', '肝脏', 0, 0, 0, 0, false)
      : makeOrgan(
          'liver',
          '肝脏',
          patient.organs.liver,
          liverPreset.maxHealth,
          liverPreset.maxHealth * 0.1,
          liverPreset.maxHealth * 0.45,
          liverPreset.robotic,
        ),
    heart: makeOrgan('heart', '心脏', patient.organs.heart),
    lungs: makeOrgan('lungs', '肺', patient.organs.lungs),
    stomach: makeOrgan('stomach', '胃', patient.organs.stomach),
    brain: makeOrgan(
      'brain',
      '大脑',
      patient.organs.brain,
      BRAIN_DAMAGE_DEATH,
      BRAIN_DAMAGE_DEATH * 0.1,
      BRAIN_DAMAGE_DEATH * 0.45,
    ),
    eyes: makeOrgan('eyes', '眼睛', patient.organs.eyes, EYES_MAX_HEALTH, EYES_LOW_THRESHOLD, EYES_HIGH_THRESHOLD),
    ears: makeOrgan('ears', '耳朵', patient.organs.ears),
  };

  if (liverPreset.liverless) {
    organs.liver.failing = true;
  }

  const health = roundStep(
    MAX_HEALTH - patient.brute - patient.burn - patient.tox - patient.oxy,
    0.01,
  );
  const stat = computeStat(health, organs.brain.damage, new Set(), 'STABLE', patient.bloodVolume);

  const cp = patient.clothingProtection ?? makeDefaultClothingProtection();
  const maxInt = clamp(Math.round(cp.integrity ?? CLOTHING_DEFAULT_INTEGRITY), 10, 1000);
  const clothingZones = {} as Record<ClothingZone, ClothingZoneRuntimeState>;
  for (const meta of CLOTHING_ZONE_META) {
    const cov = cp.zones?.[meta.zone] ?? (meta.zone === 'head' ? 'none' : 'normal');
    clothingZones[meta.zone] = {
      zone: meta.zone,
      label: meta.label,
      coverage: cov,
      integrity: cov === 'normal' ? maxInt : 0,
      maxIntegrity: cov === 'normal' ? maxInt : 0,
      acidPower: 0,
      acidVolume: 0,
      melted: false,
    };
  }

  return {
    brute: patient.brute,
    burn: patient.burn,
    tox: patient.tox,
    oxy: patient.oxy,
    stamina: clamp(patient.stamina, 0, MAX_STAMINA),
    stamcrit: patient.stamina >= 100,
    timeSinceStaminaDamage: 0,
    staminaHitThisTick: false,
    health,
    stat,
    bloodVolume: clamp(patient.bloodVolume, 0, BLOOD_VOLUME_NORMAL),
    effectiveBloodVolume: clamp(patient.bloodVolume, 0, BLOOD_VOLUME_NORMAL),
    salineDilutionStacks: 0,
    bleedFlow: Math.max(0, patient.bleedFlow),
    woundCount: patient.woundSeverity === 'none' ? 0 : Math.max(0, patient.woundCount),
    woundSeverity: patient.woundSeverity,
    woundCounter: 0,
    bodyTemp: patient.bodyTemp,
    coreTemp: patient.bodyTemp,
    ambientTemp: patient.ambientTemp,
    environment: patient.environment,
    chemTemp: patient.bodyTemp,
    onFire: patient.onFire,
    fireStacks: patient.onFire ? Math.max(1, patient.fireStacks) : 0,
    irradiated: patient.irradiated,
    unconscious: patient.unconscious,
    inStasis: patient.inStasis,
    touchProtection: clamp(patient.touchProtection, 0, 1),
    clothingMode: cp.mode ?? 'simple',
    clothingZones,
    disfigured: false,
    husked: patient.husked,
    allergies: [...(patient.allergies ?? [])],
    chemicalAllergy: Boolean(patient.chemicalAllergy),
    losebreath: 0,
    failedLastBreath: false,
    drowsiness: 0,
    sleeping: 0,
    dizzy: 0,
    jitter: 0,
    confusion: 0,
    disgust: 0,
    eyeBlur: 0,
    heartAttack: organs.heart.failing,
    liverFailureTime: 0,
    liverType: patient.liverType,
    metabolismEfficiency: patient.metabolismEfficiency || 1.0,
    organs,
    blood: [],
    stomach: [],
    activeTransfers: [],
    traits: new Set<string>(),
    delayedReviveTicks: null,
    delayedReviveHealing: 0,
    bleedMod: 1,
    lungPressureMod: 1,
  };
}

export function syncTraits(state: SimMutableState): void {
  const next = new Set<string>();
  for (const inst of state.blood) {
    const def = REAGENTS[inst.id];
    if (!def) continue;
    if (def.addedTraits) {
      for (const t of def.addedTraits) next.add(t);
    }
    if (inst.metabolizing && def.metabolizedTraits) {
      for (const t of def.metabolizedTraits) {
        if (inst.id === 'modafinil' && inst.overdosed && Number(inst.data.odProgress ?? 0) >= 82 && t === 'TRAIT_SLEEPIMMUNE') {
          continue;
        }
        next.add(t);
      }
    }
  }
  const penthrite = state.blood.find((r) => r.id === 'penthrite');
  if (penthrite && penthrite.overdosed) {
    next.delete('TRAIT_STABLEHEART');
  }
  const n2o = state.blood.find((r) => r.id === 'nitrous_oxide' && r.metabolizing);
  if (n2o && !next.has('TRAIT_COAGULATING')) {
    next.add('TRAIT_BLOOD_FOUNTAIN');
  }
  const zombie = state.blood.find((r) => r.id === 'zombiepowder' && r.metabolizing);
  if (zombie && zombie.data.fakeDeathActive) {
    next.add('TRAIT_FAKEDEATH');
  }
  if (state.liverType === 'none' || state.organs.liver.failing) {
    next.delete('TRAIT_INVISIBLE_MAN');
  }
  if (state.disfigured) {
    next.add('TRAIT_DISFIGURED');
  }
  state.traits = next;
}

export function computeSalineDilutionMultiplier(stacks: number): number {
  return stacks > 0
    ? Math.max(0, SALINE_GLUCOSE_BASE_MULTIPLIER - stacks * SALINE_GLUCOSE_STACK_DILUTION)
    : SALINE_GLUCOSE_BASE_MULTIPLIER;
}

export function applyStomachVomit(
  state: SimMutableState,
  weight: number,
  purgeNonFood = true,
): void {
  if (weight <= 0) return;
  state.tox = Math.max(0, state.tox - 3 * weight);
  if (state.stomach.length === 0) return;
  if (weight >= 1) {
    for (const bit of state.stomach) {
      bit.volume = Math.max(0, bit.volume * 0.9);
      if (purgeNonFood && !STOMACH_FOOD_IDS.has(bit.id)) {
        bit.volume = Math.max(0, bit.volume - Math.min(bit.volume, 10));
      }
    }
  } else {
    for (const bit of state.stomach) {
      const extraPurge = purgeNonFood && !STOMACH_FOOD_IDS.has(bit.id) ? Math.min(bit.volume * 0.9, 10) : 0;
      const lost = weight * (bit.volume * 0.1 + extraPurge);
      bit.volume = Math.max(0, bit.volume - lost);
    }
  }
  state.stomach = state.stomach.filter((r) => r.volume >= CHEMICAL_VOLUME_ROUNDING);
}

function snapshotReagent(
  inst: ReagentInstance,
  allergyState?: 'active' | 'blocked',
): ReagentSnapshot {
  const def = REAGENTS[inst.id];
  return {
    id: inst.id,
    zhName: def?.zhName ?? inst.id,
    enName: def?.enName ?? inst.id,
    color: def?.color ?? '#94a3b8',
    volume: Number(inst.volume.toFixed(3)),
    purity: Number(inst.creationPurity.toFixed(3)),
    overdoseThreshold: Number(inst.overdoseThreshold.toFixed(2)),
    overdosed: inst.overdosed,
    currentCycle: inst.currentCycle,
    metabolizing: inst.metabolizing,
    ...(allergyState ? { allergyState } : {}),
  };
}

export function takeSnapshot(
  state: SimMutableState,
  tick: number,
  time: number,
  allergyInfo?: TickAllergyInfo,
): TickSnapshot {
  const organsSnap = {} as TickSnapshot['organs'];
  for (const slot of Object.keys(state.organs) as OrganSlot[]) {
    const org = state.organs[slot];
    organsSnap[slot] = {
      damage: Number(org.damage.toFixed(2)),
      maxHealth: org.maxHealth,
      failing: org.failing,
      statusZh: organStatusLabel(org),
    };
  }
  const clothingSnap = {} as Record<ClothingZone, ClothingZoneSnapshot>;
  for (const meta of CLOTHING_ZONE_META) {
    const z = state.clothingZones[meta.zone];
    clothingSnap[meta.zone] = {
      coverage: z.coverage,
      integrity: Number(z.integrity.toFixed(1)),
      maxIntegrity: z.maxIntegrity,
      acidVolume: Number(z.acidVolume.toFixed(1)),
      melted: z.melted,
    };
  }
  return {
    tick,
    time,
    health: Number(state.health.toFixed(2)),
    stat: state.stat,
    brute: Number(state.brute.toFixed(2)),
    burn: Number(state.burn.toFixed(2)),
    tox: Number(state.tox.toFixed(2)),
    oxy: Number(state.oxy.toFixed(2)),
    stamina: Number(state.stamina.toFixed(2)),
    stamcrit: state.stamcrit,
    bloodVolume: Number(state.bloodVolume.toFixed(2)),
    effectiveBloodVolume: Number(state.effectiveBloodVolume.toFixed(2)),
    salineDilutionStacks: Number(state.salineDilutionStacks.toFixed(1)),
    salineDilutionMultiplier: Number(computeSalineDilutionMultiplier(state.salineDilutionStacks).toFixed(2)),
    bleedFlow: Number(state.bleedFlow.toFixed(2)),
    woundCounter: Number(state.woundCounter.toFixed(1)),
    woundsRemaining: state.woundCount,
    bodyTemp: Number(state.bodyTemp.toFixed(2)),
    coreTemp: Number(state.coreTemp.toFixed(2)),
    chemTemp: Number(state.chemTemp.toFixed(2)),
    losebreath: Number(state.losebreath.toFixed(2)),
    drowsiness: Number(state.drowsiness.toFixed(1)),
    sleeping: Number(state.sleeping.toFixed(1)),
    dizzy: Number(state.dizzy.toFixed(1)),
    jitter: Number(state.jitter.toFixed(1)),
    confusion: Number(state.confusion.toFixed(1)),
    disgust: Number(state.disgust.toFixed(1)),
    eyeBlur: Number(state.eyeBlur.toFixed(1)),
    heartAttack: state.heartAttack,
    husked: state.husked,
    onFire: state.onFire,
    fireStacks: Number(state.fireStacks.toFixed(2)),
    disfigured: state.disfigured,
    clothingMode: state.clothingMode,
    clothingZones: clothingSnap,
    organs: organsSnap,
    traits: Array.from(state.traits),
    bloodReagents: state.blood.map((r) => snapshotReagent(r, allergyInfo?.stateById.get(r.id))),
    stomachReagents: state.stomach.map((r) => snapshotReagent(r)),
    activeTransfers: state.activeTransfers.map((t) => ({
      label: t.label,
      reagentId: t.reagentId,
      remaining: Number(t.remaining.toFixed(2)),
    })),
    activeAllergens: allergyInfo?.activeAllergens ?? [],
    blockedAllergens: allergyInfo?.blockedAllergens ?? [],
  };
}

export interface SimSummaryTrackers {
  dt: number;
  stopReason: SimStopReason;
  fullHealTime: number | null;
  triggeredODs: Set<string>;
  triggeredInverses: Set<string>;
  triggeredReactions: Set<string>;
  triggeredDangerReactions: Set<string>;
  triggeredAllergies: Set<string>;
  triggeredHeartAttack: boolean;
  triggeredStamcrit: boolean;
  triggeredSleep: boolean;
}

export function buildSimSummary(
  snapshots: TickSnapshot[],
  state: SimMutableState,
  trackers: SimSummaryTrackers,
): SimSummary {
  const first = snapshots[0];
  const last = snapshots[snapshots.length - 1];
  let minHealth = first.health;
  let maxHealth = first.health;
  let critDuration = 0;
  let deathTime: number | null = first.stat === 'DEAD' ? 0 : null;

  for (let i = 0; i < snapshots.length; i++) {
    const s = snapshots[i];
    if (s.health < minHealth) minHealth = s.health;
    if (s.health > maxHealth) maxHealth = s.health;
    if (i > 0 && (s.stat === 'SOFT_CRIT' || s.stat === 'HARD_CRIT')) {
      critDuration += trackers.dt;
    }
    if (deathTime === null && s.stat === 'DEAD') {
      deathTime = s.time;
    }
  }

  let worstOrgan = {
    slot: 'liver' as OrganSlot,
    label: '肝脏',
    damage: 0,
    maxHealth: 100,
    failing: false,
  };
  let worstPct = -1;
  for (const s of snapshots) {
    for (const slot of Object.keys(s.organs) as OrganSlot[]) {
      const o = s.organs[slot];
      const pct = o.maxHealth > 0 ? o.damage / o.maxHealth : 0;
      if (pct > worstPct) {
        worstPct = pct;
        worstOrgan = {
          slot,
          label: state.organs[slot].label,
          damage: o.damage,
          maxHealth: o.maxHealth,
          failing: o.failing,
        };
      }
    }
  }

  return {
    initialHealth: first.health,
    finalHealth: last.health,
    minHealth,
    maxHealth,
    finalStat: last.stat,
    actualDurationSeconds: last.time,
    stopReason: trackers.stopReason,
    deathTime,
    fullHealTime: trackers.fullHealTime,
    critDuration,
    healedBrute: Number((first.brute - last.brute).toFixed(2)),
    healedBurn: Number((first.burn - last.burn).toFixed(2)),
    healedTox: Number((first.tox - last.tox).toFixed(2)),
    healedOxy: Number((first.oxy - last.oxy).toFixed(2)),
    worstOrgan,
    triggeredODs: Array.from(trackers.triggeredODs),
    triggeredInverses: Array.from(trackers.triggeredInverses),
    triggeredReactions: Array.from(trackers.triggeredReactions),
    triggeredDangerReactions: Array.from(trackers.triggeredDangerReactions),
    triggeredAllergies: Array.from(trackers.triggeredAllergies),
    triggeredHeartAttack: trackers.triggeredHeartAttack,
    triggeredStamcrit: trackers.triggeredStamcrit,
    triggeredSleep: trackers.triggeredSleep,
  };
}
