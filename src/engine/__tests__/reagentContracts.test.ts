import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ALLERGY_BLACKLIST_IDS,
  EFFECT_TRAITS,
  EXTREME_ALLERGY_CANDIDATES,
  LEGACY_REAGENT_ID_MAP,
  PURITY_DEPENDENT_EFFECT_IDS,
  REAGENTS,
  REAGENT_LIST,
  STOMACH_FOOD_IDS,
  getReagentTraits,
  computePurityEffectInfo,
  estimateSlowReleasePeak,
  isChemicalAllergyTrigger,
  isExtremeAllergyCandidate,
  isNoAllergyReagent,
  rollRandomAllergies,
} from '../reagents';
import { createRng } from '../rng';
import { makeBasePatient } from '../scenarioShare';
import { runSimulation } from '../simulator';
import type { DoseEvent, ReagentDef, SimResult } from '../types';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ENGINE_DIR = resolve(__dirname, '..');

function makeSmokeDose(
  reagentId: string,
  volume: number,
  purity: number,
  method: DoseEvent['method'] = 'INJECT',
): DoseEvent {
  return {
    id: `smoke-${reagentId}-${method}`,
    reagentId,
    volume,
    method,
    startTime: 0,
    purity,
    temp: 300,
    ivRate: 5,
    enabled: true,
    groupId: 1,
  };
}

function collectFiniteViolations(res: SimResult, label: string, violations: string[]): void {
  if (res.snapshots.length <= 1) {
    violations.push(`${label}: expected >1 snapshots, got ${res.snapshots.length}`);
    return;
  }
  for (const snap of res.snapshots) {
    if (
      !Number.isFinite(snap.brute) ||
      !Number.isFinite(snap.burn) ||
      !Number.isFinite(snap.tox) ||
      !Number.isFinite(snap.oxy) ||
      !Number.isFinite(snap.stamina) ||
      !Number.isFinite(snap.health) ||
      !Number.isFinite(snap.bloodVolume) ||
      !Number.isFinite(snap.effectiveBloodVolume) ||
      !Number.isFinite(snap.bleedFlow) ||
      !Number.isFinite(snap.bodyTemp) ||
      !Number.isFinite(snap.coreTemp)
    ) {
      violations.push(`${label} @t=${snap.time}s: non-finite vital metric`);
    }
    if (
      snap.brute < 0 ||
      snap.burn < 0 ||
      snap.tox < 0 ||
      snap.oxy < 0 ||
      snap.stamina < 0 ||
      snap.bloodVolume < 0
    ) {
      violations.push(`${label} @t=${snap.time}s: negative damage or blood volume`);
    }

    const organs = snap.organs;
    for (const slot of ['liver', 'heart', 'lungs', 'stomach', 'brain', 'eyes', 'ears'] as const) {
      const dmg = organs[slot].damage;
      if (!Number.isFinite(dmg) || dmg < 0) {
        violations.push(`${label} @t=${snap.time}s: invalid organ ${slot} damage=${dmg}`);
      }
    }

    for (const r of snap.bloodReagents) {
      if (!Number.isFinite(r.volume) || r.volume <= 0) {
        violations.push(`${label} @t=${snap.time}s: invalid blood reagent ${r.id} vol=${r.volume}`);
      }
    }
    for (const r of snap.stomachReagents) {
      if (!Number.isFinite(r.volume) || r.volume <= 0) {
        violations.push(`${label} @t=${snap.time}s: invalid stomach reagent ${r.id} vol=${r.volume}`);
      }
    }
  }
}

describe('reagent registry contracts & invariants', () => {
  it('maintains valid metadata bounds and referential closure across all reagents and sets', () => {
    for (const def of REAGENT_LIST) {
      expect(def.id.trim().length, `non-empty id`).toBeGreaterThan(0);
      expect(def.zhName.trim().length, `${def.id}: zhName`).toBeGreaterThan(0);
      expect(def.enName.trim().length, `${def.id}: enName`).toBeGreaterThan(0);
      expect(def.defaultPurity, `${def.id}: defaultPurity > 0`).toBeGreaterThan(0);
      expect(def.defaultPurity, `${def.id}: defaultPurity <= 1`).toBeLessThanOrEqual(1);
      expect(def.metabolizationRate, `${def.id}: metabolizationRate >= 0`).toBeGreaterThanOrEqual(0);
      expect(def.overdoseThreshold, `${def.id}: overdoseThreshold >= 0`).toBeGreaterThanOrEqual(0);
      expect(def.inverseChemVal, `${def.id}: inverseChemVal >= 0`).toBeGreaterThanOrEqual(0);
      expect(def.inverseChemVal, `${def.id}: inverseChemVal <= 1`).toBeLessThanOrEqual(1);

      if (def.inverseChemVal > 0) {
        expect(def.inverseChemId, `${def.id}: inverseChemId required when inverseChemVal > 0`).toBeTruthy();
      }
      if (def.inverseChemId) {
        const inv = REAGENTS[def.inverseChemId];
        expect(inv, `${def.id}: inverseChemId '${def.inverseChemId}' exists`).toBeDefined();
      }

      if (def.deprecated?.replacedBy) {
        expect(
          REAGENTS[def.deprecated.replacedBy],
          `${def.id}: deprecated.replacedBy '${def.deprecated.replacedBy}' exists`,
        ).toBeDefined();
      }
    }

    for (const id of ALLERGY_BLACKLIST_IDS) {
      expect(REAGENTS[id], `ALLERGY_BLACKLIST_IDS contains unknown '${id}'`).toBeDefined();
    }
    for (const id of PURITY_DEPENDENT_EFFECT_IDS) {
      expect(REAGENTS[id], `PURITY_DEPENDENT_EFFECT_IDS contains unknown '${id}'`).toBeDefined();
    }
    for (const id of STOMACH_FOOD_IDS) {
      expect(REAGENTS[id], `STOMACH_FOOD_IDS contains unknown '${id}'`).toBeDefined();
    }
    for (const [legacyId, targetId] of Object.entries(LEGACY_REAGENT_ID_MAP)) {
      expect(REAGENTS[targetId], `LEGACY_REAGENT_ID_MAP['${legacyId}'] -> unknown '${targetId}'`).toBeDefined();
    }
  });

  it('normalizes reagent targets and derives consistent mechanism traits', () => {
    const allowedTargets = new Set<string>([...EFFECT_TRAITS, '逆产物']);
    for (const r of REAGENT_LIST) {
      expect(r.targets.length, `${r.id}: non-empty targets`).toBeGreaterThan(0);
      for (const t of r.targets) {
        expect(allowedTargets.has(t), `${r.id}: unknown target '${t}'`).toBe(true);
      }
    }

    const neurineTraits = getReagentTraits(REAGENTS.neurine);
    expect(neurineTraits).toContain('大脑');
    expect(neurineTraits).toContain('死后生效');
    expect(neurineTraits).toContain('无肝可代');
    expect(neurineTraits).toContain('有逆反应');
  });

  it('classifies upstream allergy blacklist, no-allergy trait, and candidate rolls accurately', () => {
    const noAllergyIds = [
      'libital',
      'lenturi',
      'probital',
      'synthflesh',
      'coagulant',
      'seraka_extract',
      'banana_peel',
      'epinephrine',
      'diphenhydramine',
      'synaphydramine',
      'salglu_solution',
      'albuterol',
      'insulin',
      'regen_jelly',
      'diluted_regen_jelly',
      'strange_reagent',
      'determination',
      'honey',
      'peptides',
    ];
    for (const id of noAllergyIds) {
      const def = REAGENTS[id];
      expect(isNoAllergyReagent(def)).toBe(true);
      expect(getReagentTraits(def)).toContain('无过敏');
      expect(isExtremeAllergyCandidate(def)).toBe(false);
    }

    for (const id of ['granibitaluri', 'sal_acid', 'atropine', 'mannitol', 'mutadone']) {
      const def = REAGENTS[id];
      expect(isExtremeAllergyCandidate(def)).toBe(true);
      expect(isNoAllergyReagent(def)).toBe(false);
      expect(getReagentTraits(def)).not.toContain('无过敏');
    }

    for (const id of ['toxin', 'amatoxin', 'histamine', 'libitoil']) {
      const def = REAGENTS[id];
      expect(isNoAllergyReagent(def)).toBe(false);
      expect(isExtremeAllergyCandidate(def)).toBe(false);
    }

    expect(isChemicalAllergyTrigger(REAGENTS.mannitol)).toBe(false);
    expect(isChemicalAllergyTrigger(REAGENTS.mutadone)).toBe(false);
    expect(isChemicalAllergyTrigger(REAGENTS.sal_acid)).toBe(true);
    expect(isChemicalAllergyTrigger(REAGENTS.granibitaluri)).toBe(true);

    expect(EXTREME_ALLERGY_CANDIDATES.map((r) => r.id)).toEqual(
      REAGENT_LIST.filter(isExtremeAllergyCandidate).map((r) => r.id),
    );
    expect(EXTREME_ALLERGY_CANDIDATES.length).toBeGreaterThan(20);

    const rolled = rollRandomAllergies(6, createRng(42));
    expect(rolled.length).toBe(6);
    expect(new Set(rolled).size).toBe(6);
    for (const id of rolled) {
      expect(isExtremeAllergyCandidate(REAGENTS[id])).toBe(true);
    }
  });

  it('passes 5-condition numerical safety smoke matrix for every built-in reagent', () => {
    const violations: string[] = [];
    const runOne = (def: ReagentDef, label: string, patient: ReturnType<typeof makeBasePatient>, d: DoseEvent) => {
      const resExpected = runSimulation(patient, [d], {
        durationSeconds: 20,
        rngMode: 'expected',
        seed: 42,
      });
      collectFiniteViolations(resExpected, `${def.id}/${label}/expected`, violations);

      const resRandom = runSimulation(patient, [d], {
        durationSeconds: 20,
        rngMode: 'random',
        seed: 42,
      });
      collectFiniteViolations(resRandom, `${def.id}/${label}/random`, violations);
    };

    for (const def of REAGENT_LIST) {
      // 1. Normal living injured patient
      runOne(
        def,
        'normal',
        makeBasePatient({ brute: 40, burn: 40, tox: 20, oxy: 20 }),
        makeSmokeDose(def.id, 15, def.defaultPurity),
      );

      // 2. Low-purity inverse trigger (or 0.2 low purity fallback)
      const lowPurity =
        def.inverseChemVal > 0 ? Math.max(0.05, Number((def.inverseChemVal - 0.1).toFixed(2))) : 0.2;
      runOne(
        def,
        'low_purity',
        makeBasePatient({ brute: 30, burn: 30, tox: 15, oxy: 15 }),
        makeSmokeDose(def.id, 15, lowPurity),
      );

      // 3. Overdose volume (syriniver converts 80% on inject in healthy liver, so scale 5x to reach OD)
      const odVol =
        def.overdoseThreshold > 0
          ? def.id === 'syriniver'
            ? def.overdoseThreshold * 5 + 10
            : def.overdoseThreshold + 10
          : 40;
      runOne(
        def,
        'od',
        makeBasePatient({ brute: 20, burn: 20, tox: 10, oxy: 10 }),
        makeSmokeDose(def.id, odVol, def.defaultPurity),
      );

      // 4. Dead patient
      runOne(
        def,
        'dead',
        makeBasePatient({ brute: 120, burn: 100 }),
        makeSmokeDose(def.id, 15, def.defaultPurity),
      );

      // 5. Stasis patient
      runOne(
        def,
        'stasis',
        makeBasePatient({ brute: 40, burn: 40, inStasis: true }),
        makeSmokeDose(def.id, 15, def.defaultPurity),
      );
    }

    expect(violations).toEqual([]);
  });

  it('passes TOUCH/VAPOR/INGEST route exposure safety checks for every reagent with exposeMob', () => {
    const violations: string[] = [];
    const routes: DoseEvent['method'][] = ['TOUCH', 'VAPOR', 'INGEST'];
    const exposeReagents = REAGENT_LIST.filter((r) => typeof r.exposeMob === 'function');
    expect(exposeReagents.length).toBeGreaterThan(20);

    for (const def of exposeReagents) {
      for (const method of routes) {
        const living = makeBasePatient({
          brute: 35,
          burn: 35,
          touchProtection: 0,
          clothingProtection: {
            mode: 'detailed',
            zones: { head: 'none', chest: 'normal', arms: 'normal', legs: 'normal' },
            integrity: 50,
          },
        });
        const deadHusked = makeBasePatient({ brute: 110, burn: 100, husked: true, touchProtection: 0 });
        const d = makeSmokeDose(def.id, 30, def.defaultPurity, method);

        for (const rngMode of ['expected', 'random'] as const) {
          collectFiniteViolations(
            runSimulation(living, [d], { durationSeconds: 16, rngMode, seed: 42 }),
            `${def.id}/${method}/living/${rngMode}`,
            violations,
          );
          collectFiniteViolations(
            runSimulation(deadHusked, [d], { durationSeconds: 16, rngMode, seed: 42 }),
            `${def.id}/${method}/dead/${rngMode}`,
            violations,
          );
        }
      }
    }

    expect(violations).toEqual([]);
  });
});

describe('dual-mode RNG contract', () => {
  it('forbids raw Math.random() calls in simulation engine modules', () => {
    const allowedFiles = new Set(['regimenStorage.ts']);
    const violations: string[] = [];

    const scanDir = (dir: string, prefix = '') => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          if (entry.name === '__tests__') continue;
          scanDir(resolve(dir, entry.name), `${prefix}${entry.name}/`);
          continue;
        }
        if (!entry.name.endsWith('.ts')) continue;
        const rel = `${prefix}${entry.name}`;
        if (allowedFiles.has(rel)) continue;
        const content = readFileSync(resolve(dir, entry.name), 'utf8');
        if (/\bMath\.random\s*\(/.test(content)) {
          violations.push(rel);
        }
      }
    };
    scanDir(ENGINE_DIR);

    expect(violations).toEqual([]);
  });

  it('produces identical snapshots for identical seeds in random mode', () => {
    const patient = makeBasePatient({
      brute: 30,
      tox: 10,
      allergies: ['sal_acid'],
      chemicalAllergy: true,
    });
    const doses = [
      makeSmokeDose('sal_acid', 20, 1.0, 'INJECT'),
      makeSmokeDose('coagulant', 30, 1.0, 'INJECT'),
    ];
    const runA = runSimulation(patient, doses, { durationSeconds: 60, rngMode: 'random', seed: 1337 });
    const runB = runSimulation(patient, doses, { durationSeconds: 60, rngMode: 'random', seed: 1337 });

    expect(runA.snapshots).toEqual(runB.snapshots);
    expect(runA.summary).toEqual(runB.summary);
  });

  it('converges Monte-Carlo random runs toward expected mode on representative stochastic mechanics', () => {
    const cases: {
      name: string;
      patient: ReturnType<typeof makeBasePatient>;
      doses: DoseEvent[];
      durationSeconds: number;
      metric: (r: SimResult) => number;
      tolerance: number;
    }[] = [
      {
        name: 'strange_reagent living randRange brute damage',
        patient: makeBasePatient(),
        doses: [makeSmokeDose('strange_reagent', 15, 1.0)],
        durationSeconds: 40,
        metric: (r) => r.snapshots[r.snapshots.length - 1].brute,
        tolerance: 1.5,
      },
      {
        name: 'extreme drug allergy stochastic organ damage (liver)',
        // Non-zero initial liver damage prevents passive healing (-0.1/tick) from clamping at 0 (avoiding Jensen bias)
        patient: makeBasePatient({
          allergies: ['sal_acid'],
          organs: { liver: 20, heart: 0, lungs: 0, stomach: 0, brain: 0, eyes: 0, ears: 0 },
        }),
        doses: [makeSmokeDose('sal_acid', 15, 1.0)],
        durationSeconds: 30,
        metric: (r) => r.snapshots[r.snapshots.length - 1].organs.liver.damage,
        tolerance: 2.0,
      },
      {
        name: 'extreme drug allergy tox with stochastic vomit relief',
        patient: makeBasePatient({ allergies: ['sal_acid'] }),
        doses: [makeSmokeDose('sal_acid', 15, 1.0)],
        durationSeconds: 30,
        metric: (r) => r.snapshots[r.snapshots.length - 1].tox,
        tolerance: 2.0,
      },
      {
        name: 'chemical allergy mutation multi-branch tox accumulation',
        patient: makeBasePatient({ chemicalAllergy: true }),
        doses: [makeSmokeDose('sal_acid', 15, 1.0)],
        durationSeconds: 40,
        metric: (r) => r.snapshots[r.snapshots.length - 1].tox,
        tolerance: 2.5,
      },
    ];

    const sampleCount = 200;
    for (const c of cases) {
      const expRes = runSimulation(c.patient, c.doses, {
        durationSeconds: c.durationSeconds,
        rngMode: 'expected',
        seed: 1,
      });
      const expectedVal = c.metric(expRes);
      expect(expectedVal, `${c.name}: expected value must be non-zero`).toBeGreaterThan(0);

      let sum = 0;
      for (let seed = 1; seed <= sampleCount; seed++) {
        const randRes = runSimulation(c.patient, c.doses, {
          durationSeconds: c.durationSeconds,
          rngMode: 'random',
          seed,
        });
        sum += c.metric(randRes);
      }
      const meanVal = sum / sampleCount;
      expect(
        Math.abs(meanVal - expectedVal),
        `${c.name}: mean=${meanVal.toFixed(2)} vs expected=${expectedVal.toFixed(2)}`,
      ).toBeLessThanOrEqual(c.tolerance);
    }
  });

  it('computes purity visual states and multipliers consistently across all reagent categories', () => {
    const libital = REAGENTS.libital;
    const libFull = computePurityEffectInfo(libital, 1.0, REAGENTS[libital.inverseChemId!]?.zhName);
    expect(libFull.state).toBe('full');
    expect(libFull.multiplier).toBeCloseTo(1 / 0.75, 5);
    expect(libFull.badgeText).toBe('满纯 1.33×');

    const libStd = computePurityEffectInfo(libital, 0.75, REAGENTS[libital.inverseChemId!]?.zhName);
    expect(libStd.state).toBe('partial');
    expect(libStd.multiplier).toBeCloseTo(1, 5);
    expect(libStd.badgeText).toBe('1.00×');

    const libHalf = computePurityEffectInfo(libital, 0.5, REAGENTS[libital.inverseChemId!]?.zhName);
    expect(libHalf.state).toBe('partial');
    expect(libHalf.multiplier).toBeCloseTo(0.5 / 0.75, 5);
    expect(libHalf.badgeText).toBe('0.67×');

    const libInv = computePurityEffectInfo(libital, 0.2, REAGENTS[libital.inverseChemId!]?.zhName);
    expect(libInv.state).toBe('inverse');
    expect(libInv.multiplier).toBeNull();
    expect(libInv.badgeText).toBe(`逆→${REAGENTS[libital.inverseChemId!]?.zhName} 91%`);
    expect(libInv.inversePurity).toBeCloseTo(Math.min(1 - 0.3 + 0.2 + 0.01, 1), 5);

    const salAcid = REAGENTS.sal_acid;
    expect(computePurityEffectInfo(salAcid, 1.0)).toMatchObject({
      state: 'full',
      badgeText: '满纯 1.00×',
    });
    expect(computePurityEffectInfo(salAcid, 0.75)).toMatchObject({
      state: 'partial',
      badgeText: '0.75×',
    });

    const epi = REAGENTS.epinephrine;
    const epiFull = computePurityEffectInfo(epi, 1.0);
    const epiHalf = computePurityEffectInfo(epi, 0.5);
    expect(epiFull).toEqual(epiHalf);
    expect(epiFull.state).toBe('independent');
    expect(epiFull.multiplier).toBeNull();
    expect(epiFull.badgeText).toBe('纯度无关');

    const salb = REAGENTS.salbutamol;
    expect(computePurityEffectInfo(salb, 1.0)).toEqual(computePurityEffectInfo(salb, 0.5));
    expect(computePurityEffectInfo(salb, 1.0).state).toBe('independent');
    expect(computePurityEffectInfo(salb, 0.2, REAGENTS[salb.inverseChemId!]?.zhName)).toMatchObject({
      state: 'inverse',
      badgeText: `逆→${REAGENTS[salb.inverseChemId!]?.zhName} 96%`,
    });

    expect(computePurityEffectInfo(REAGENTS.synthflesh, 1.0)).toMatchObject({
      state: 'full',
      multiplier: null,
      badgeText: '满纯 产毒50%',
    });
    expect(computePurityEffectInfo(REAGENTS.synthflesh, 0.75)).toMatchObject({
      state: 'partial',
      multiplier: null,
      badgeText: '产毒 56%',
    });

    expect(computePurityEffectInfo(REAGENTS.morphine, 1.0)).toMatchObject({
      state: 'full',
      multiplier: 1,
      badgeText: '满纯 副1.00×',
    });
    expect(computePurityEffectInfo(REAGENTS.morphine, 0.5)).toMatchObject({
      state: 'partial',
      multiplier: 1.5,
      badgeText: '副伤 1.50×',
    });

    expect(computePurityEffectInfo(REAGENTS.nooartrium, 1.0)).toMatchObject({
      state: 'full',
      multiplier: null,
      badgeText: '满纯 副伤0%',
    });
    expect(computePurityEffectInfo(REAGENTS.nooartrium, 0.75)).toMatchObject({
      state: 'partial',
      multiplier: null,
      badgeText: '副伤 25%',
    });

    expect(computePurityEffectInfo(REAGENTS.krokodil, 1.0)).toMatchObject({
      state: 'full',
      multiplier: null,
      badgeText: '满纯 常规',
    });
    expect(computePurityEffectInfo(REAGENTS.krokodil, 0.6)).toMatchObject({
      state: 'partial',
      multiplier: null,
      badgeText: '≤60% 坏死',
    });

    for (const def of REAGENT_LIST) {
      const invName = def.inverseChemId ? REAGENTS[def.inverseChemId]?.zhName : undefined;
      for (const p of [def.defaultPurity, 1.0]) {
        const info = computePurityEffectInfo(def, p, invName);
        expect(info.badgeText.length, `${def.id}@${p}: non-empty badgeText`).toBeGreaterThan(0);
        expect(info.badgeText).not.toMatch(/NaN|Infinity/);
      }
    }
  });

  it('estimates slow-release OD peak concentrations accurately in O(1) time', () => {
    expect(estimateSlowReleasePeak(30, 0.375, 0.4)).toBeCloseTo(0.375, 6);
    expect(estimateSlowReleasePeak(0.2, 0.375, 0.4)).toBeCloseTo(0.2, 6);
    expect(estimateSlowReleasePeak(25, 0.75, 0)).toBeCloseTo(25, 6);
    expect(estimateSlowReleasePeak(0.3, 0.1, 0.05)).toBeCloseTo(0.2, 6);

    const salAcid = REAGENTS.sal_acid;
    const salOut = salAcid.metabolizationRate * 2;
    const salSafePeak = estimateSlowReleasePeak(33.5, 0.75, salOut);
    expect(salSafePeak).toBeCloseTo(24.7, 5);
    expect(salSafePeak).toBeLessThan(salAcid.overdoseThreshold);

    const salSafeSim = runSimulation(
      makeBasePatient(),
      [makeSmokeDose('sal_acid', 33.5, salAcid.defaultPurity, 'PATCH')],
      { durationSeconds: 0, rngMode: 'expected', seed: 1 },
    );
    expect(salSafeSim.summary.triggeredODs).toEqual([]);

    const salOdPeak = estimateSlowReleasePeak(34, 0.75, salOut);
    expect(salOdPeak).toBeCloseTo(25, 5);
    expect(salOdPeak).toBeGreaterThanOrEqual(salAcid.overdoseThreshold);

    const salOdSim = runSimulation(
      makeBasePatient(),
      [makeSmokeDose('sal_acid', 34, salAcid.defaultPurity, 'PATCH')],
      { durationSeconds: 0, rngMode: 'expected', seed: 1 },
    );
    expect(salOdSim.summary.triggeredODs).toContain(salAcid.zhName);

    const epi = REAGENTS.epinephrine;
    const epiOdPeak = estimateSlowReleasePeak(40, 2, epi.metabolizationRate * 2);
    expect(epiOdPeak).toBeCloseTo(38.1, 5);
    expect(epiOdPeak).toBeGreaterThanOrEqual(epi.overdoseThreshold);

    const epiOdSim = runSimulation(
      makeBasePatient(),
      [{ ...makeSmokeDose('epinephrine', 40, epi.defaultPurity, 'IV_DRIP'), ivRate: 2 }],
      { durationSeconds: 0, rngMode: 'expected', seed: 1 },
    );
    expect(epiOdSim.summary.triggeredODs).toContain(epi.zhName);
  });
});
