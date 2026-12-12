import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ALLERGY_BLACKLIST_IDS,
  LEGACY_REAGENT_ID_MAP,
  PURITY_DEPENDENT_EFFECT_IDS,
  REAGENTS,
  REAGENT_LIST,
  STOMACH_FOOD_IDS,
} from '../reagents';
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
    id: `smoke-${reagentId}`,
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

function assertFiniteResult(res: SimResult, label: string): void {
  expect(res.snapshots.length, `${label}: snapshots non-empty`).toBeGreaterThan(1);
  for (const snap of res.snapshots) {
    const nums = [
      snap.brute,
      snap.burn,
      snap.tox,
      snap.oxy,
      snap.stamina,
      snap.health,
      snap.bloodVolume,
      snap.effectiveBloodVolume,
      snap.bleedFlow,
      snap.bodyTemp,
      snap.coreTemp,
    ];
    for (const v of nums) {
      expect(Number.isFinite(v), `${label} @t=${snap.time}s finite`).toBe(true);
    }
    expect(snap.brute, `${label} brute >= 0`).toBeGreaterThanOrEqual(0);
    expect(snap.burn, `${label} burn >= 0`).toBeGreaterThanOrEqual(0);
    expect(snap.tox, `${label} tox >= 0`).toBeGreaterThanOrEqual(0);
    expect(snap.oxy, `${label} oxy >= 0`).toBeGreaterThanOrEqual(0);
    expect(snap.stamina, `${label} stamina >= 0`).toBeGreaterThanOrEqual(0);
    expect(snap.bloodVolume, `${label} bloodVolume >= 0`).toBeGreaterThanOrEqual(0);

    for (const [slot, org] of Object.entries(snap.organs)) {
      expect(Number.isFinite(org.damage), `${label} organ ${slot} finite`).toBe(true);
      expect(org.damage, `${label} organ ${slot} >= 0`).toBeGreaterThanOrEqual(0);
    }

    for (const r of [...snap.bloodReagents, ...snap.stomachReagents]) {
      expect(Number.isFinite(r.volume), `${label} reagent ${r.id} finite`).toBe(true);
      expect(r.volume, `${label} reagent ${r.id} > 0`).toBeGreaterThan(0);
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

  it('passes 5-condition numerical safety smoke matrix for every built-in reagent', () => {
    const runOne = (def: ReagentDef, label: string, patient: ReturnType<typeof makeBasePatient>, d: DoseEvent) => {
      const resExpected = runSimulation(patient, [d], {
        durationSeconds: 20,
        rngMode: 'expected',
        seed: 42,
      });
      assertFiniteResult(resExpected, `${def.id}/${label}/expected`);

      const resRandom = runSimulation(patient, [d], {
        durationSeconds: 20,
        rngMode: 'random',
        seed: 42,
      });
      assertFiniteResult(resRandom, `${def.id}/${label}/random`);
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

      // 3. Overdose volume (or heavy dose 40u when no OD)
      const odVol = def.overdoseThreshold > 0 ? def.overdoseThreshold + 10 : 40;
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
  }, 15_000);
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
        name: 'coagulant OD embolism heart damage',
        patient: makeBasePatient({ brute: 10 }),
        doses: [makeSmokeDose('coagulant', 25, 1.0)],
        durationSeconds: 40,
        metric: (r) => r.snapshots[r.snapshots.length - 1].organs.heart.damage,
        tolerance: 1.5,
      },
      {
        name: 'extreme drug allergy organ damage & tox',
        patient: makeBasePatient({ allergies: ['sal_acid'] }),
        doses: [makeSmokeDose('sal_acid', 15, 1.0)],
        durationSeconds: 30,
        metric: (r) => r.snapshots[r.snapshots.length - 1].tox,
        tolerance: 6.0,
      },
      {
        name: 'chemical allergy mutation tox accumulation',
        patient: makeBasePatient({ chemicalAllergy: true }),
        doses: [makeSmokeDose('sal_acid', 15, 1.0)],
        durationSeconds: 40,
        metric: (r) => r.snapshots[r.snapshots.length - 1].tox,
        tolerance: 6.0,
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
      expect(Math.abs(meanVal - expectedVal), `${c.name}: mean=${meanVal.toFixed(2)} vs expected=${expectedVal.toFixed(2)}`).toBeLessThanOrEqual(
        c.tolerance,
      );
    }
  });
});
