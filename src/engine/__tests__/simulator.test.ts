import { describe, expect, it } from 'vitest';
import { BLOOD_VOLUME_NORMAL, BLOOD_VOLUME_OKAY } from '../constants';
import { REAGENTS, isChemicalAllergyTrigger } from '../reagents';
import { createRng, sptProbRate } from '../rng';
import { makeBasePatient } from '../scenarioShare';
import { computeStat, runSimulation } from '../simulator';
import type { DoseEvent } from '../types';

let doseSeq = 0;

function dose(
  reagentId: string,
  volume: number,
  overrides: Partial<DoseEvent> = {},
): DoseEvent {
  doseSeq += 1;
  return {
    id: `t-${doseSeq}-${reagentId}`,
    reagentId,
    volume,
    method: 'INJECT',
    startTime: 0,
    purity: REAGENTS[reagentId]?.defaultPurity ?? 1.0,
    temp: 300,
    ivRate: 5,
    enabled: true,
    ...overrides,
  };
}

describe('Core pharmacology, purity, OD, and delivery routes', () => {
  it('heals exact Libital brute & net liver damage at 75% and 100% purity', () => {
    const res75 = runSimulation(
      makeBasePatient({ brute: 50 }),
      [dose('libital', 10, { purity: 0.75 })],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    // Tick 1: brute 50 -> 47.0 (-3.0), liver 0 + 0.3 - 0.1 passive regen = 0.2
    expect(res75.snapshots[1].brute).toBeCloseTo(47.0, 2);
    expect(res75.snapshots[1].organs.liver.damage).toBeCloseTo(0.2, 2);

    const res100 = runSimulation(
      makeBasePatient({ brute: 50 }),
      [dose('libital', 10, { purity: 1.0 })],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    // Tick 1 at 100% purity: 3 * (1 / 0.75) = 4.0 brute healed
    expect(res100.snapshots[1].brute).toBeCloseTo(46.0, 2);
  });

  it('digests oral pills from stomach to blood using exact Tianguan13 stomach drip rate and halts when stomach fails', () => {
    const res = runSimulation(
      makeBasePatient({ brute: 60 }),
      [dose('sal_acid', 20, { method: 'INGEST', purity: 1.0 })],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    // Tick 1: 20u enters stomach; transfer = (round(0.05*20, 0.05) + max(0.1, 0.25)) * 2 = 2.5u
    // Stomach left: 17.5u; Blood metabolizes 0.2u -> 2.3u left in blood
    const s1 = res.snapshots[1];
    expect(s1.stomachReagents[0]?.volume).toBeCloseTo(17.5, 2);
    expect(s1.bloodReagents[0]?.volume).toBeCloseTo(2.3, 2);

    // Failing stomach stops digestion into bloodstream
    const failingStomach = runSimulation(
      makeBasePatient({
        brute: 60,
        organs: { liver: 0, heart: 0, lungs: 0, stomach: 100, brain: 0, eyes: 0, ears: 0 },
      }),
      [dose('sal_acid', 20, { method: 'INGEST', purity: 1.0 })],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    expect(failingStomach.snapshots[2].stomachReagents[0]?.volume).toBeCloseTo(20, 2);
    expect(failingStomach.snapshots[2].bloodReagents).toEqual([]);
  });

  it('scales overdose threshold with purity and converts reagents below inverse threshold', () => {
    // Probital base OD = 20 @ 75% purity -> 25 @ 100% purity
    const noOd = runSimulation(
      makeBasePatient({ brute: 40 }),
      [dose('probital', 22, { purity: 1.0, method: 'INJECT' })],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    expect(noOd.summary.triggeredODs).toEqual([]);

    const withOd = runSimulation(
      makeBasePatient({ brute: 40 }),
      [dose('probital', 26, { purity: 1.0, method: 'INJECT' })],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    expect(withOd.summary.triggeredODs).toContain('益生泰尔');

    // Lenturi inverse threshold in Tianguan13 is < 0.40 -> lentslurri
    const invLenturi = runSimulation(
      makeBasePatient({ burn: 40 }),
      [dose('lenturi', 10, { purity: 0.35 })],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    expect(invLenturi.snapshots[1].bloodReagents.some((r) => r.id === 'lentslurri')).toBe(true);
    expect(invLenturi.snapshots[1].burn).toBeCloseTo(40, 2);
  });

  it('keeps sticky overdose active even after blood volume drops below threshold', () => {
    const res = runSimulation(
      makeBasePatient({ brute: 80 }),
      [dose('sal_acid', 25.2, { purity: 1.0 })],
      { durationSeconds: 20, rngMode: 'expected', seed: 1 },
    );
    // Tick 1: starts at 25.2 >= 25 -> OD triggered, metabolizes 0.2 -> 25.0
    // Tick 2: starts at 25.0 -> 24.8, still overdosed!
    // Net brute on tick 1: 80 + 4.5(OD) - 4.0(heal) = 80.5; tick 2: 81.0
    expect(res.snapshots[1].brute).toBeCloseTo(80.5, 2);
    expect(res.snapshots[2].bloodReagents[0]?.volume).toBeCloseTo(24.8, 2);
    expect(res.snapshots[2].bloodReagents[0]?.overdosed).toBe(true);
    expect(res.snapshots[2].brute).toBeCloseTo(81.0, 2);
  });

  it('records blood-entry effective OD even when reagent fully metabolizes in the same tick', () => {
    const res = runSimulation(
      makeBasePatient({ brute: 20 }),
      [dose('sal_acid', 0.15, { method: 'INJECT', purity: 0.75 })],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );

    expect(res.reagentsSeen).toContain('sal_acid');
    expect(res.snapshots.every((s) => s.bloodReagents.every((r) => r.id !== 'sal_acid'))).toBe(true);
    expect(res.reagentEffectiveODs.sal_acid).toEqual({
      peakOd: 18.75,
      minOd: 18.75,
      maxOd: 18.75,
    });
  });

  it('converts injected Syriniver into Musiver scaled by liver health', () => {
    const healthy = runSimulation(
      makeBasePatient({ tox: 50 }),
      [dose('syriniver', 20, { method: 'INJECT', purity: 0.75 })],
      { durationSeconds: 6, rngMode: 'expected', seed: 1 },
    );
    const s1 = healthy.snapshots[1];
    expect(s1.bloodReagents.find((r) => r.id === 'syriniver')?.volume).toBeCloseTo(3.7, 2);
    expect(s1.bloodReagents.find((r) => r.id === 'musiver')?.volume).toBeCloseTo(15.9, 2);
    expect(healthy.summary.triggeredODs).toEqual([]);

    const badLiver = runSimulation(
      makeBasePatient({ tox: 50, organs: { liver: 80, heart: 0, lungs: 0, stomach: 0, brain: 0, eyes: 0, ears: 0 } }),
      [dose('syriniver', 20, { method: 'INJECT', purity: 0.75 })],
      { durationSeconds: 6, rngMode: 'expected', seed: 1 },
    );
    expect(badLiver.summary.triggeredODs).toContain('木泰尔');
  });

  it('handles Multiver unique-med non-purge threshold, 100% purity bonus, and Anacea block', () => {
    // 2 meds at 75% purity -> medibonus=2 < 3 -> Multiver purges Libital
    const twoMeds75 = runSimulation(
      makeBasePatient({ tox: 30, brute: 30 }),
      [dose('multiver', 10, { purity: 0.75 }), dose('libital', 10, { purity: 0.75 })],
      { durationSeconds: 4, rngMode: 'expected', seed: 1 },
    );
    expect(twoMeds75.snapshots[1].bloodReagents.find((r) => r.id === 'libital')?.volume).toBeCloseTo(6.8, 2);

    // 2 meds with 100% pure Multiver -> medibonus=3 -> does NOT purge Libital!
    const twoMeds100 = runSimulation(
      makeBasePatient({ tox: 30, brute: 30 }),
      [dose('multiver', 10, { purity: 1.0 }), dose('libital', 10, { purity: 0.75 })],
      { durationSeconds: 4, rngMode: 'expected', seed: 1 },
    );
    expect(twoMeds100.snapshots[1].bloodReagents.find((r) => r.id === 'libital')?.volume).toBeCloseTo(9.8, 2);

    // Anacea blocks Multiver purging of amatoxin
    const blocked = runSimulation(
      makeBasePatient({ tox: 10 }),
      [dose('multiver', 10, { purity: 0.75 }), dose('amatoxin', 10, { purity: 1.0 }), dose('anacea', 5, { purity: 0.75 })],
      { durationSeconds: 4, rngMode: 'expected', seed: 1 },
    );
    expect(blocked.snapshots[1].bloodReagents.find((r) => r.id === 'amatoxin')?.volume).toBeCloseTo(9.6, 2);
  });

  it('simulates proportional 0.75u/t release for composite patches, merges duplicate components, and pauses in stasis', () => {
    const groupedRes = runSimulation(
      makeBasePatient({ brute: 30, burn: 30 }),
      [
        dose('libital', 15, { method: 'PATCH', purity: 1.0, groupId: 1 }),
        dose('lenturi', 15, { method: 'PATCH', purity: 1.0, groupId: 1 }),
      ],
      { durationSeconds: 6, rngMode: 'expected', seed: 1 },
    );

    const s1 = groupedRes.snapshots[1];
    expect(s1.activeTransfers.length).toBe(1);
    expect(s1.activeTransfers[0].remaining).toBeCloseTo(29.25, 2);
    expect(s1.bloodReagents.find((r) => r.id === 'libital')?.volume).toBeCloseTo(0.175, 3);
    expect(s1.bloodReagents.find((r) => r.id === 'lenturi')?.volume).toBeCloseTo(0.175, 3);

    // Duplicate reagentId inside the same group merges with weighted average purity (10u@0.5 + 10u@1.0 -> 20u@0.75)
    const mergedDup = runSimulation(
      makeBasePatient({ brute: 30 }),
      [
        dose('libital', 10, { method: 'PATCH', purity: 0.5, groupId: 1 }),
        dose('libital', 10, { method: 'PATCH', purity: 1.0, groupId: 1 }),
      ],
      { durationSeconds: 4, rngMode: 'expected', seed: 1 },
    );
    expect(mergedDup.snapshots[1].activeTransfers).toHaveLength(1);
    expect(mergedDup.snapshots[1].activeTransfers[0].remaining).toBeCloseTo(19.25, 2);
    expect(mergedDup.snapshots[1].bloodReagents.find((r) => r.id === 'libital')?.purity).toBeCloseTo(0.75, 2);

    // Standalone patches release 0.75u each
    const separateRes = runSimulation(
      makeBasePatient({ brute: 30, burn: 30 }),
      [
        dose('libital', 15, { method: 'PATCH', purity: 1.0 }),
        dose('lenturi', 15, { method: 'PATCH', purity: 1.0 }),
      ],
      { durationSeconds: 6, rngMode: 'expected', seed: 1 },
    );
    expect(separateRes.snapshots[1].bloodReagents.find((r) => r.id === 'libital')?.volume).toBeCloseTo(0.55, 3);

    // Composite patch pauses completely while in stasis
    const stasisRes = runSimulation(
      makeBasePatient({ brute: 30, burn: 30, inStasis: true }),
      [
        dose('libital', 15, { method: 'PATCH', purity: 1.0, groupId: 1 }),
        dose('lenturi', 15, { method: 'PATCH', purity: 1.0, groupId: 1 }),
      ],
      { durationSeconds: 6, rngMode: 'expected', seed: 1 },
    );
    expect(stasisRes.snapshots[1].activeTransfers[0].remaining).toBeCloseTo(30, 2);
    expect(stasisRes.snapshots[1].bloodReagents).toEqual([]);
  });

  it('simulates proportional shared pump rate for grouped IV_DRIP and continues in stasis', () => {
    const groupedIv = runSimulation(
      makeBasePatient({ brute: 30 }),
      [
        dose('salglu_solution', 30, { method: 'IV_DRIP', ivRate: 4, purity: 1.0, groupId: 1 }),
        dose('libital', 10, { method: 'IV_DRIP', ivRate: 4, purity: 1.0, groupId: 1 }),
      ],
      { durationSeconds: 6, rngMode: 'expected', seed: 1 },
    );

    const s1 = groupedIv.snapshots[1];
    expect(s1.activeTransfers).toHaveLength(1);
    expect(s1.activeTransfers[0].remaining).toBeCloseTo(36, 2);
    expect(s1.bloodReagents.find((r) => r.id === 'salglu_solution')?.volume).toBeCloseTo(2.8, 2);
    expect(s1.bloodReagents.find((r) => r.id === 'libital')?.volume).toBeCloseTo(0.8, 2);

    const separateIv = runSimulation(
      makeBasePatient({ brute: 30 }),
      [
        dose('salglu_solution', 30, { method: 'IV_DRIP', ivRate: 4, purity: 1.0 }),
        dose('libital', 10, { method: 'IV_DRIP', ivRate: 4, purity: 1.0 }),
      ],
      { durationSeconds: 6, rngMode: 'expected', seed: 1 },
    );
    expect(separateIv.snapshots[1].activeTransfers).toHaveLength(2);
    expect(separateIv.snapshots[1].bloodReagents.find((r) => r.id === 'libital')?.volume).toBeCloseTo(3.8, 2);

    // Grouped IV_DRIP does NOT pause in stasis
    const stasisIv = runSimulation(
      makeBasePatient({ brute: 30, inStasis: true }),
      [
        dose('salglu_solution', 30, { method: 'IV_DRIP', ivRate: 4, purity: 1.0, groupId: 1 }),
        dose('libital', 10, { method: 'IV_DRIP', ivRate: 4, purity: 1.0, groupId: 1 }),
      ],
      { durationSeconds: 6, rngMode: 'expected', seed: 1 },
    );
    expect(stasisIv.snapshots[1].activeTransfers[0].remaining).toBeCloseTo(36, 2);
    expect(stasisIv.snapshots[1].bloodReagents.find((r) => r.id === 'libital')?.volume).toBeCloseTo(1.0, 2);

    const delayedAuto = runSimulation(
      makeBasePatient({ brute: 20 }),
      [
        dose('salglu_solution', 12, { method: 'IV_DRIP', startTime: 40, ivRate: 4, purity: 1.0, groupId: 2 }),
        dose('libital', 4, { method: 'IV_DRIP', startTime: 40, ivRate: 4, purity: 1.0, groupId: 2 }),
      ],
      { durationSeconds: 0, rngMode: 'expected', seed: 1 },
    );
    expect(delayedAuto.summary.stopReason).toBe('steady');
    expect(delayedAuto.summary.actualDurationSeconds).toBeGreaterThanOrEqual(56);
    expect(delayedAuto.events.some((e) => e.time === 40 && e.title.includes('混合静脉滴注 #2'))).toBe(true);
  });

  it('enforces skin penetration minimum 0.5u threshold on VAPOR/TOUCH routes', () => {
    // 2u * (1 - 0.8) = 0.4u < 0.5u -> blocked from entering blood
    const blocked = runSimulation(
      makeBasePatient({ touchProtection: 0.8 }),
      [dose('libital', 2, { method: 'VAPOR', purity: 1.0 })],
      { durationSeconds: 6, rngMode: 'expected', seed: 1 },
    );
    expect(blocked.reagentsSeen).toEqual([]);

    // 5u * (1 - 0.8) = 1.0u >= 0.5u -> enters blood
    const absorbed = runSimulation(
      makeBasePatient({ touchProtection: 0.8 }),
      [dose('libital', 5, { method: 'VAPOR', purity: 1.0 })],
      { durationSeconds: 6, rngMode: 'expected', seed: 1 },
    );
    expect(absorbed.reagentsSeen).toContain('libital');
  });

  it('decays Saline-Glucose blood dilution multiplier from ~5x down to 1x over ~200s and recovers after clearance', () => {
    const longRes = runSimulation(
      makeBasePatient({ bloodVolume: 250 }),
      [dose('salglu_solution', 25, { purity: 1.0 })],
      { durationSeconds: 220, rngMode: 'expected', seed: 1 },
    );

    const s0 = longRes.snapshots[0];
    expect(s0.salineDilutionStacks).toBe(0);
    expect(s0.salineDilutionMultiplier).toBe(5);

    const s1 = longRes.snapshots[1];
    const vol1 = s1.bloodReagents.find((r) => r.id === 'salglu_solution')?.volume ?? 0;
    expect(vol1).toBeCloseTo(24.8, 2);
    expect(s1.salineDilutionStacks).toBe(3);
    expect(s1.salineDilutionMultiplier).toBeCloseTo(4.94, 2);
    expect(s1.effectiveBloodVolume - s1.bloodVolume).toBeCloseTo(vol1 * 4.94, 1);

    const s100 = longRes.snapshots[100];
    const vol100 = s100.bloodReagents.find((r) => r.id === 'salglu_solution')?.volume ?? 0;
    expect(vol100).toBeCloseTo(5.0, 2);
    expect(s100.salineDilutionStacks).toBe(200);
    expect(s100.salineDilutionMultiplier).toBeCloseTo(1.0, 2);
    expect(s100.effectiveBloodVolume - s100.bloodVolume).toBeCloseTo(vol100 * 1.0, 1);

    const partialRes = runSimulation(
      makeBasePatient({ bloodVolume: 250 }),
      [
        dose('salglu_solution', 2, { startTime: 0, purity: 1.0 }),
        dose('salglu_solution', 2, { startTime: 28, purity: 1.0 }),
      ],
      { durationSeconds: 32, rngMode: 'expected', seed: 1 },
    );
    const snapPartial = partialRes.snapshots[14];
    const volPartial = snapPartial.bloodReagents.find((r) => r.id === 'salglu_solution')?.volume ?? 0;
    const multPartial = (snapPartial.effectiveBloodVolume - snapPartial.bloodVolume) / volPartial;
    expect(multPartial).toBeLessThan(4.9);
    expect(multPartial).toBeGreaterThan(4.5);

    const fullRes = runSimulation(
      makeBasePatient({ bloodVolume: 250 }),
      [
        dose('salglu_solution', 2, { startTime: 0, purity: 1.0 }),
        dose('salglu_solution', 2, { startTime: 60, purity: 1.0 }),
      ],
      { durationSeconds: 64, rngMode: 'expected', seed: 1 },
    );
    const snapFull = fullRes.snapshots[30];
    const volFull = snapFull.bloodReagents.find((r) => r.id === 'salglu_solution')?.volume ?? 0;
    const multFull = (snapFull.effectiveBloodVolume - snapFull.bloodVolume) / volFull;
    expect(multFull).toBeCloseTo(4.94, 2);
  });

  it('simulates Diluted Regenerative Jelly slow 0.05u/tick metabolism, 0.1125/tick omni-heal, and no OD', () => {
    const res = runSimulation(
      makeBasePatient({ brute: 30, burn: 30, tox: 30, oxy: 30 }),
      [dose('diluted_regen_jelly', 5, { purity: 1.0 })],
      { durationSeconds: 20, rngMode: 'expected', seed: 1 },
    );

    const s1 = res.snapshots[1];
    expect(s1.bloodReagents.find((r) => r.id === 'diluted_regen_jelly')?.volume).toBeCloseTo(4.95, 3);
    expect(s1.brute).toBeCloseTo(29.89, 2);
    expect(s1.burn).toBeCloseTo(29.89, 2);
    expect(s1.tox).toBeCloseTo(29.89, 2);
    expect(s1.oxy).toBeCloseTo(29.89, 2);

    const s10 = res.snapshots[10];
    expect(s10.bloodReagents.find((r) => r.id === 'diluted_regen_jelly')?.volume).toBeCloseTo(4.5, 2);
    expect(s10.brute).toBeCloseTo(28.875, 1);
    expect(s10.burn).toBeCloseTo(28.875, 1);
    expect(s10.tox).toBeCloseTo(28.875, 1);
    expect(res.summary.triggeredODs).toHaveLength(0);

    const highDose = runSimulation(
      makeBasePatient({ brute: 10 }),
      [dose('diluted_regen_jelly', 100, { purity: 1.0 })],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    expect(highDose.summary.triggeredODs).toHaveLength(0);
  });
});

describe('In-body chemical reactions, revival, and unhusking', () => {
  it('triggers Penthrite + Epinephrine and Penthrite + Atropine in-body explosions and clears blood', () => {
    const epiExp = runSimulation(
      makeBasePatient({ brute: 20, oxy: 20 }),
      [dose('penthrite', 10, { purity: 0.75 }), dose('epinephrine', 10, { startTime: 4, purity: 1.0 })],
      { durationSeconds: 12, rngMode: 'expected', seed: 1 },
    );
    expect(epiExp.events.some((e) => e.title.includes('体内化学爆炸'))).toBe(true);
    expect(epiExp.summary.triggeredDangerReactions.length).toBeGreaterThan(0);
    expect(epiExp.snapshots[2].bloodReagents).toEqual([]);
    expect(epiExp.snapshots[2].brute).toBeGreaterThan(50);

    const atroExp = runSimulation(
      makeBasePatient({ brute: 10 }),
      [dose('penthrite', 10, { purity: 0.75 }), dose('atropine', 10, { startTime: 4, purity: 1.0 })],
      { durationSeconds: 12, rngMode: 'expected', seed: 1 },
    );
    expect(atroExp.events.some((e) => e.title.includes('体内剧烈爆炸：彭斯莱特 + 阿托品'))).toBe(true);
    expect(atroExp.summary.triggeredDangerReactions.some((t) => t.includes('阿托品'))).toBe(true);
    expect(atroExp.snapshots[2].bloodReagents).toEqual([]);
    // Atropine explosion modifier (+5) deals strictly more brute than Epinephrine at identical 10u reaction
    expect(atroExp.snapshots[2].brute - 10).toBeGreaterThan(epiExp.snapshots[2].brute - 20);
  });

  it('converts Nutriment into Peptides with Metafactor and into Prion Peptides with Probital Failed', () => {
    const goodRes = runSimulation(
      makeBasePatient({ brute: 50, burn: 20 }),
      [
        dose('probital', 10, { method: 'INGEST', purity: 0.75 }),
        dose('nutriment', 10, { method: 'INGEST', startTime: 2, purity: 0.5 }),
      ],
      { durationSeconds: 20, rngMode: 'expected', seed: 1 },
    );
    expect(goodRes.reagentsSeen).toContain('metafactor');
    expect(goodRes.reagentsSeen).toContain('peptides');
    expect(goodRes.summary.triggeredDangerReactions).toEqual([]);

    const badRes = runSimulation(
      makeBasePatient({ brute: 20 }),
      [
        dose('probital_failed', 5, { method: 'INJECT', purity: 1.0 }),
        dose('nutriment', 10, { method: 'INJECT', purity: 1.0 }),
      ],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    expect(badRes.reagentsSeen).toContain('peptides_failed');
    expect(badRes.summary.triggeredDangerReactions.some((t) => t.includes('朊病毒肽'))).toBe(true);
  });

  it('merges Cocaine + Freebase Cocaine into 2x Freebase Cocaine', () => {
    const cokeMerge = runSimulation(
      makeBasePatient(),
      [dose('cocaine', 5, { purity: 1.0 }), dose('freebase_cocaine', 5, { purity: 1.0 })],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    expect(cokeMerge.snapshots[1].bloodReagents.find((r) => r.id === 'cocaine')).toBeUndefined();
    expect(cokeMerge.snapshots[1].bloodReagents.find((r) => r.id === 'freebase_cocaine')?.volume).toBeGreaterThan(9);
  });

  it('unhusks corpses via Synthflesh (>=60u) and Rezadone (>=5u) when burn threshold is met', () => {
    // 40u synthflesh is below 60u threshold -> stays husked
    const tooLittleSynth = runSimulation(
      makeBasePatient({ brute: 110, burn: 100, husked: true }),
      [dose('synthflesh', 40, { method: 'TOUCH', purity: 1.0 })],
      { durationSeconds: 6, rngMode: 'expected', seed: 1 },
    );
    expect(tooLittleSynth.snapshots[1].husked).toBe(true);

    // 60u synthflesh heals 75 burn (100 -> 25 <= 50) and hits 60u -> unhusks!
    const synthUnhusk = runSimulation(
      makeBasePatient({ brute: 110, burn: 100, husked: true }),
      [dose('synthflesh', 60, { method: 'TOUCH', purity: 1.0 })],
      { durationSeconds: 6, rngMode: 'expected', seed: 1 },
    );
    expect(synthUnhusk.snapshots[1].husked).toBe(false);
    expect(synthUnhusk.events.some((e) => e.title.includes('合成肉解除焦尸化'))).toBe(true);

    // Rezadone >=5u unhusks when burn < 50
    const rezaUnhusk = runSimulation(
      makeBasePatient({ brute: 160, burn: 45, husked: true }),
      [dose('rezadone', 6, { method: 'TOUCH', purity: 1.0 })],
      { durationSeconds: 6, rngMode: 'expected', seed: 1 },
    );
    expect(rezaUnhusk.snapshots[1].husked).toBe(false);
    expect(rezaUnhusk.events.some((e) => e.title.includes('瑞扎酮解除焦尸'))).toBe(true);
  });

  it('revives eligible corpses via oral Strange Reagent after 4-tick delay and rejects husked/over-damaged/under-dosed corpses', () => {
    // Eligible corpse: brute 120 + burn 60 = 180 (<=200), needed = (180-100)/5 = 16u; give 20u INGEST
    const revived = runSimulation(
      makeBasePatient({ brute: 120, burn: 60, oxy: 40 }),
      [dose('strange_reagent', 20, { method: 'INGEST', purity: 1.0 })],
      { durationSeconds: 16, rngMode: 'expected', seed: 1 },
    );
    expect(revived.snapshots[0].stat).toBe('DEAD');
    expect(revived.snapshots[3].stat).toBe('DEAD');
    // Tick 4 (t=8s): 4-tick countdown finishes -> revives!
    expect(revived.snapshots[4].stat).not.toBe('DEAD');
    expect(revived.events.some((e) => e.title.includes('奇异试剂复活成功'))).toBe(true);

    // Rejected: husked corpse (HP = -105 -> DEAD, brute+burn = 160 <= 200)
    const huskedFail = runSimulation(
      makeBasePatient({ brute: 110, burn: 50, oxy: 45, husked: true }),
      [dose('strange_reagent', 20, { method: 'INGEST', purity: 1.0 })],
      { durationSeconds: 14, rngMode: 'expected', seed: 1 },
    );
    expect(huskedFail.summary.finalStat).toBe('DEAD');
    expect(huskedFail.events.some((e) => e.detail.includes('焦尸状态'))).toBe(true);

    // Rejected: brute + burn > 200
    const overDmgFail = runSimulation(
      makeBasePatient({ brute: 110, burn: 100 }),
      [dose('strange_reagent', 25, { method: 'INGEST', purity: 1.0 })],
      { durationSeconds: 14, rngMode: 'expected', seed: 1 },
    );
    expect(overDmgFail.summary.finalStat).toBe('DEAD');
    expect(overDmgFail.events.some((e) => e.detail.includes('超过 200 上限'))).toBe(true);

    // Rejected: insufficient dose (totalDmg = 180 -> needs 16u, give 5u)
    const underDoseFail = runSimulation(
      makeBasePatient({ brute: 120, burn: 60, oxy: 30 }),
      [dose('strange_reagent', 5, { method: 'INGEST', purity: 1.0 })],
      { durationSeconds: 14, rngMode: 'expected', seed: 1 },
    );
    expect(underDoseFail.summary.finalStat).toBe('DEAD');
    expect(underDoseFail.events.some((e) => e.title.includes('剂量不足'))).toBe(true);
  });
});

describe('Allergies (Extreme Medicine Allergy & Chemical Allergy mutation)', () => {
  it('simulates Extreme Medicine Allergy toxicity, histamine OD, stomach vomit purge, and organ damage', () => {
    const res = runSimulation(
      makeBasePatient({ allergies: ['sal_acid'] }),
      [
        dose('sal_acid', 10, { purity: 1.0 }),
        dose('water', 10, { method: 'INGEST', purity: 1.0 }),
        dose('nutriment', 10, { method: 'INGEST', purity: 0.5 }),
      ],
      { durationSeconds: 12, rngMode: 'expected', seed: 7 },
    );

    const s1 = res.snapshots[1];
    expect(s1.tox).toBeCloseTo(5.43, 2);
    expect(s1.activeAllergens).toContain('水杨酸');
    expect(s1.bloodReagents.find((r) => r.id === 'sal_acid')?.allergyState).toBe('active');
    expect(s1.bloodReagents.find((r) => r.id === 'histamine')?.volume).toBeCloseTo(6.0, 2);

    expect(s1.organs.lungs.damage).toBeCloseTo((10 * 0.19) / 6 - 0.1, 2);
    expect(s1.organs.eyes.damage).toBeCloseTo(0, 4);
    expect(s1.organs.ears.damage).toBeCloseTo(0, 4);

    const waterLeft = s1.stomachReagents.find((r) => r.id === 'water')?.volume ?? 0;
    const nutrimentLeft = s1.stomachReagents.find((r) => r.id === 'nutriment')?.volume ?? 0;
    expect(waterLeft).toBeCloseTo(6.885, 2);
    expect(nutrimentLeft).toBeCloseTo(8.339, 2);

    expect(res.summary.triggeredAllergies).toContain('水杨酸');
    expect(res.summary.triggeredODs).toContain('组胺');
  });

  it('blocks Extreme Medicine Allergy with Epinephrine, pauses consumption, and resumes after depletion', () => {
    const res = runSimulation(
      makeBasePatient({ brute: 50, allergies: ['sal_acid'] }),
      [
        dose('sal_acid', 10, { purity: 1.0 }),
        dose('epinephrine', 0.4, { purity: 1.0 }),
      ],
      { durationSeconds: 12, rngMode: 'expected', seed: 11 },
    );

    const s1 = res.snapshots[1];
    expect(s1.blockedAllergens).toContain('水杨酸');
    expect(s1.activeAllergens).toEqual([]);
    expect(s1.tox).toBeCloseTo(0, 3);
    expect(s1.bloodReagents.some((r) => r.id === 'histamine')).toBe(false);
    expect(s1.bloodReagents.find((r) => r.id === 'sal_acid')?.volume).toBeCloseTo(10.0, 2);
    expect(s1.bloodReagents.find((r) => r.id === 'sal_acid')?.allergyState).toBe('blocked');
    expect(s1.brute).toBeLessThan(50);

    const s4 = res.snapshots[4];
    expect(s4.tox).toBeCloseTo(0, 3);
    expect(s4.bloodReagents.find((r) => r.id === 'sal_acid')?.volume).toBeCloseTo(10.0, 2);

    const s5 = res.snapshots[5];
    expect(s5.activeAllergens).toContain('水杨酸');
    expect(s5.blockedAllergens).toEqual([]);
    expect(s5.tox).toBeGreaterThan(5);
    expect(s5.bloodReagents.find((r) => r.id === 'histamine')?.volume).toBeCloseTo(6.0, 2);
    expect(s5.bloodReagents.find((r) => r.id === 'sal_acid')?.volume).toBeCloseTo(9.8, 2);
  });

  it('runs Extreme Medicine Allergy cleanly in seeded random mode', () => {
    const res = runSimulation(
      makeBasePatient({ brute: 30, allergies: ['sal_acid'] }),
      [dose('sal_acid', 15, { purity: 1.0 }), dose('water', 15, { method: 'INGEST', purity: 1.0 })],
      { durationSeconds: 60, rngMode: 'random', seed: 123 },
    );
    expect(res.summary.triggeredAllergies).toContain('水杨酸');
    expect(res.events.some((e) => e.category === 'allergy')).toBe(true);
    for (const s of res.snapshots) {
      expect(Number.isFinite(s.health)).toBe(true);
      expect(Number.isFinite(s.tox)).toBe(true);
    }
  });

  it('triggers Chemical Allergy mutation even with Epinephrine, while exempting blacklist and mannitol/mutadone', () => {
    const triggered = runSimulation(
      makeBasePatient({ chemicalAllergy: true }),
      [dose('sal_acid', 15, { purity: 1.0 }), dose('epinephrine', 10, { purity: 1.0 })],
      { durationSeconds: 20, rngMode: 'expected', seed: 5 },
    );
    const lastTrig = triggered.snapshots[triggered.snapshots.length - 1];
    expect(triggered.summary.triggeredAllergies).toContain('化学过敏突变');
    expect(lastTrig.tox).toBeGreaterThan(0);
    expect(lastTrig.bloodVolume).toBeLessThan(BLOOD_VOLUME_NORMAL);
    expect(lastTrig.bloodVolume).toBeGreaterThanOrEqual(BLOOD_VOLUME_OKAY);

    // Floor clamp check: starting just above BLOOD_VOLUME_OKAY (392) clamps drain at 392 (+0.5 regen -> 392.5)
    const floorCheck = runSimulation(
      makeBasePatient({ chemicalAllergy: true, bloodVolume: BLOOD_VOLUME_OKAY + 2 }),
      [dose('sal_acid', 15, { purity: 1.0 })],
      { durationSeconds: 20, rngMode: 'expected', seed: 5 },
    );
    expect(floorCheck.snapshots.every((s) => s.bloodVolume >= BLOOD_VOLUME_OKAY)).toBe(true);
    expect(floorCheck.snapshots[floorCheck.snapshots.length - 1].bloodVolume).toBeCloseTo(BLOOD_VOLUME_OKAY + 0.5, 2);

    const exempt = runSimulation(
      makeBasePatient({ chemicalAllergy: true, brute: 20 }),
      [
        dose('libital', 10, { purity: 0.75 }),
        dose('mannitol', 10, { purity: 1.0 }),
        dose('mutadone', 10, { purity: 1.0 }),
      ],
      { durationSeconds: 20, rngMode: 'expected', seed: 5 },
    );
    expect(exempt.summary.triggeredAllergies).toEqual([]);
    expect(exempt.events.some((e) => e.category === 'allergy')).toBe(false);
  });
});

describe('Physiology, organs, vitals, and RNG primitives', () => {
  it('computes sptProbRate bounds and deterministic Mulberry32 createRng (including seed 0 fallback)', () => {
    expect(sptProbRate(0, 2)).toBe(0);
    expect(sptProbRate(-10, 2)).toBe(0);
    expect(sptProbRate(100, 2)).toBe(1);
    expect(sptProbRate(150, 2)).toBe(1);
    expect(sptProbRate(10, 2)).toBeCloseTo(0.19, 6);

    const r0a = createRng(0);
    const r0b = createRng(1);
    expect([r0a(), r0a(), r0a()]).toEqual([r0b(), r0b(), r0b()]);
  });

  it('evaluates computeStat death thresholds for health, brain damage, and fatal blood loss', () => {
    const empty = new Set<string>();
    expect(computeStat(50, 0, empty, 'STABLE', 560)).toBe('STABLE');
    expect(computeStat(0, 0, empty, 'STABLE', 560)).toBe('SOFT_CRIT');
    expect(computeStat(-30, 0, empty, 'SOFT_CRIT', 560)).toBe('HARD_CRIT');
    expect(computeStat(-100, 0, empty, 'HARD_CRIT', 560)).toBe('DEAD');
    expect(computeStat(100, 200, empty, 'STABLE', 560)).toBe('DEAD');
    expect(computeStat(100, 0, empty, 'STABLE', 112)).toBe('DEAD');
    // Dead stays dead until revived explicitly
    expect(computeStat(100, 0, empty, 'DEAD', 560)).toBe('DEAD');
  });

  it('handles liver toxin tolerance clearance, robotic liver immunity, liverless pause, and 60/120/180/240s failure tiers', () => {
    // Organic liver toxTolerance = 3u -> 2.5u toxin clears safely with 0 tox and 0 liver damage
    const safeClear = runSimulation(
      makeBasePatient(),
      [dose('toxin', 2.5, { purity: 1.0 })],
      { durationSeconds: 20, rngMode: 'expected', seed: 1 },
    );
    expect(safeClear.snapshots[safeClear.snapshots.length - 1].tox).toBe(0);
    expect(safeClear.snapshots[safeClear.snapshots.length - 1].organs.liver.damage).toBe(0);

    // Heavy toxin (30u): organic liver damage is capped at 2*dt = 4/tick (minus 0.1 passive -> 3.9); cyber_t2 takes 0 liver damage
    const heavyOrg = runSimulation(
      makeBasePatient(),
      [dose('toxin', 30, { purity: 1.0 })],
      { durationSeconds: 6, rngMode: 'expected', seed: 1 },
    );
    expect(heavyOrg.snapshots[1].organs.liver.damage).toBeCloseTo(3.9, 2);

    const heavyCyber = runSimulation(
      makeBasePatient({ liverType: 'cyber_t2' }),
      [dose('toxin', 30, { purity: 1.0 })],
      { durationSeconds: 6, rngMode: 'expected', seed: 1 },
    );
    expect(heavyCyber.snapshots[1].organs.liver.damage).toBe(0);

    // Liverless stops non-selfConsuming reagents while Higadrite still metabolizes and grants TRAIT_STABLELIVER
    const liverless = runSimulation(
      makeBasePatient({ brute: 40, liverType: 'none' }),
      [dose('libital', 10, { purity: 0.75 }), dose('higadrite', 10, { purity: 1.0 })],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    expect(liverless.snapshots[1].bloodReagents.find((r) => r.id === 'libital')?.volume).toBeCloseTo(10.0, 2);
    expect(liverless.snapshots[1].bloodReagents.find((r) => r.id === 'higadrite')?.volume).toBeCloseTo(9.6, 2);
    expect(liverless.snapshots[1].tox).toBeCloseTo(0, 2);
    expect(liverless.snapshots[1].brute).toBeCloseTo(40, 2);

    // Failing organic liver ramps across 60s (+0.4/t), 120s (+0.8/t), and 180s (+1.2/t + organ damage)
    const liverFail = runSimulation(
      makeBasePatient({
        organs: { liver: 100, heart: 0, lungs: 0, stomach: 0, brain: 0, eyes: 0, ears: 0 },
      }),
      [],
      { durationSeconds: 200, rngMode: 'expected', seed: 1 },
    );
    expect(liverFail.snapshots[29].tox).toBe(0); // t=58s (<60s)
    expect(liverFail.snapshots[30].tox).toBeCloseTo(0.4, 2); // t=60s (+0.2*2)
    expect(liverFail.snapshots[60].tox - liverFail.snapshots[59].tox).toBeCloseTo(0.8, 2); // t=120s (+0.4*2)
    expect(liverFail.snapshots[90].tox - liverFail.snapshots[89].tox).toBeCloseTo(1.2, 2); // t=180s (+0.6*2)
    expect(liverFail.snapshots[95].organs.heart.damage).toBeGreaterThan(0);
  });

  it('activates Cryoxadone only below 273.15K (healing moderate@33 and severe@66 wounds) and Pyroxadone only above 340.15K', () => {
    const warm = runSimulation(
      makeBasePatient({ brute: 50, burn: 50, bodyTemp: 310.15 }),
      [dose('cryoxadone', 15, { purity: 1.0 })],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    expect(warm.snapshots[1].brute).toBeCloseTo(50, 2);

    const coldModerate = runSimulation(
      makeBasePatient({
        brute: 30,
        burn: 30,
        woundSeverity: 'moderate',
        woundCount: 1,
        bleedFlow: 1.0,
        bodyTemp: 220,
        ambientTemp: 170,
        environment: 'cryo',
        unconscious: true,
      }),
      [dose('cryoxadone', 20, { purity: 1.0 })],
      { durationSeconds: 40, rngMode: 'expected', seed: 1 },
    );
    expect(coldModerate.snapshots[coldModerate.snapshots.length - 1].woundsRemaining).toBe(0);
    expect(coldModerate.events.some((e) => e.detail.includes('达到 33'))).toBe(true);

    const cold = runSimulation(
      makeBasePatient({
        brute: 45,
        burn: 45,
        tox: 30,
        oxy: 30,
        woundSeverity: 'severe',
        woundCount: 2,
        bleedFlow: 1.5,
        bodyTemp: 220,
        ambientTemp: 170,
        environment: 'cryo',
        unconscious: true,
      }),
      [dose('cryoxadone', 30, { purity: 1.0 })],
      { durationSeconds: 120, rngMode: 'expected', seed: 1 },
    );
    expect(cold.snapshots[cold.snapshots.length - 1].woundsRemaining).toBe(0);
    expect(cold.events.some((e) => e.detail.includes('达到 66'))).toBe(true);
    expect(cold.snapshots[cold.snapshots.length - 1].health).toBeGreaterThan(95);

    // Pyroxadone inactive at room temp, heals strongly when bodyTemp > 340.15K
    const pyroCool = runSimulation(
      makeBasePatient({ brute: 40, burn: 40, bodyTemp: 310.15 }),
      [dose('pyroxadone', 10, { purity: 1.0 })],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    expect(pyroCool.snapshots[1].brute).toBeCloseTo(40, 2);

    const pyroHot = runSimulation(
      makeBasePatient({ brute: 40, burn: 40, bodyTemp: 380, ambientTemp: 400, environment: 'hot' }),
      [dose('pyroxadone', 10, { purity: 1.0 })],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    expect(pyroHot.snapshots[1].brute).toBeLessThan(40);
  });

  it('applies heat burn above 340.15K and cold burn below 260.15K in non-cryo environments', () => {
    const heat = runSimulation(
      makeBasePatient({ environment: 'hot', bodyTemp: 420, ambientTemp: 450 }),
      [],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    expect(heat.snapshots[heat.snapshots.length - 1].burn).toBeGreaterThan(5);

    const coldNormal = runSimulation(
      makeBasePatient({ environment: 'normal', bodyTemp: 150, ambientTemp: 150 }),
      [],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    expect(coldNormal.snapshots[coldNormal.snapshots.length - 1].burn).toBeGreaterThan(5);
  });

  it('simulates radiation toxin accumulation and Potassium Iodide / Pentetic Acid protection', () => {
    const unshielded = runSimulation(
      makeBasePatient({ irradiated: true }),
      [],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    expect(unshielded.snapshots[5].tox).toBeCloseTo(5.0, 2);

    // Potassium Iodide halts radiation tox and heals 1 tox/tick while irradiated (10 -> 5 over 5 ticks)
    const kiShielded = runSimulation(
      makeBasePatient({ irradiated: true, tox: 10 }),
      [dose('potass_iodide', 10, { purity: 1.0 })],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    expect(kiShielded.snapshots[5].traits).toContain('TRAIT_HALT_RADIATION_EFFECTS');
    expect(kiShielded.snapshots[5].tox).toBeCloseTo(5.0, 2);

    // Pentetic Acid also grants TRAIT_HALT_RADIATION_EFFECTS and clears tox
    const penShielded = runSimulation(
      makeBasePatient({ irradiated: true, tox: 10 }),
      [dose('pen_acid', 10, { purity: 1.0 })],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    expect(penShielded.snapshots[5].traits).toContain('TRAIT_HALT_RADIATION_EFFECTS');
    expect(penShielded.snapshots[5].tox).toBeCloseTo(0, 2);
  });

  it('simulates breathing in vacuum, lung failure, Epinephrine crit oxy block, and Lexorin breath suppression', () => {
    const vac = runSimulation(
      makeBasePatient({ environment: 'vacuum' }),
      [],
      { durationSeconds: 16, rngMode: 'expected', seed: 1 },
    );
    expect(vac.snapshots[vac.snapshots.length - 1].oxy).toBeGreaterThan(10);

    const lungFail = runSimulation(
      makeBasePatient({
        organs: { liver: 0, heart: 0, lungs: 100, stomach: 0, brain: 0, eyes: 0, ears: 0 },
      }),
      [],
      { durationSeconds: 16, rngMode: 'expected', seed: 1 },
    );
    expect(lungFail.snapshots[lungFail.snapshots.length - 1].oxy).toBeGreaterThan(10);

    // HARD_CRIT patient suffocates without Epinephrine, but Epinephrine blocks crit oxy loss
    const critNoEpi = runSimulation(
      makeBasePatient({ brute: 135 }),
      [],
      { durationSeconds: 20, rngMode: 'expected', seed: 1 },
    );
    const critWithEpi = runSimulation(
      makeBasePatient({ brute: 135 }),
      [dose('epinephrine', 10, { purity: 1.0 })],
      { durationSeconds: 20, rngMode: 'expected', seed: 1 },
    );
    expect(critNoEpi.snapshots[critNoEpi.snapshots.length - 1].oxy).toBeGreaterThan(0);
    expect(critWithEpi.snapshots[critWithEpi.snapshots.length - 1].oxy).toBe(0);

    // Lexorin blocks normal STABLE breathing oxy recovery (-5 on tick 4):
    // tick 3 -> tick 4 adds full +6.67 oxy (45 -> 51.67) rather than +1.67 (46.67)
    const lex = runSimulation(
      makeBasePatient({ oxy: 25 }),
      [dose('lexorin', 10, { purity: 1.0 })],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    expect(lex.snapshots[4].oxy - lex.snapshots[3].oxy).toBeCloseTo(6.67, 1);
    expect(lex.snapshots[4].oxy).toBeCloseTo(51.67, 1);
  });

  it('triggers Stamcrit with +30 buffer (cap 120), resets after 10s without stamina hits, and cancels via Changeling Adrenaline or Berserker', () => {
    const stam = runSimulation(
      makeBasePatient({ stamina: 95 }),
      [dose('staminatoxin', 5, { purity: 1.0 })],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    expect(stam.summary.triggeredStamcrit).toBe(true);
    expect(stam.snapshots[1].stamcrit).toBe(true);
    expect(stam.snapshots[1].stamina).toBe(120);

    // Without stamina hits, stamina stays until t=8s (tick 4) and resets cleanly at t=10s (tick 5)
    const resetRes = runSimulation(
      makeBasePatient({ stamina: 80 }),
      [],
      { durationSeconds: 12, rngMode: 'expected', seed: 1 },
    );
    expect(resetRes.snapshots[4].stamina).toBe(80);
    expect(resetRes.snapshots[5].stamina).toBe(0);
    expect(resetRes.snapshots[5].stamcrit).toBe(false);

    // Changeling Adrenaline consumes 1u (on top of 0.4u normal metabolism -> 3.6u left) to cancel stamcrit
    const chg = runSimulation(
      makeBasePatient({ stamina: 95 }),
      [
        dose('changelingadrenaline', 5, { purity: 1.0 }),
        dose('lidopaine', 10, { purity: 1.0 }),
        dose('staminatoxin', 10, { purity: 1.0 }),
      ],
      { durationSeconds: 6, rngMode: 'expected', seed: 1 },
    );
    expect(chg.events.some((e) => e.title.includes('化形肾上腺素抵消耐力倒地'))).toBe(true);
    expect(chg.snapshots[1].stamina).toBe(90);
    expect(chg.snapshots[1].stamcrit).toBe(false);
    expect(chg.snapshots[1].bloodReagents.find((r) => r.id === 'changelingadrenaline')?.volume).toBeCloseTo(3.6, 2);
    expect(chg.summary.triggeredStamcrit).toBe(false);

    // Changeling Adrenaline depletion (1.4u = 0.4u metab + 1.0u cancel) removes it cleanly without 0u residue
    const chgDeplete = runSimulation(
      makeBasePatient({ stamina: 95 }),
      [
        dose('changelingadrenaline', 1.4, { purity: 1.0 }),
        dose('lidopaine', 10, { purity: 1.0 }),
        dose('staminatoxin', 10, { purity: 1.0 }),
      ],
      { durationSeconds: 6, rngMode: 'expected', seed: 1 },
    );
    expect(chgDeplete.snapshots[1].stamina).toBe(90);
    expect(chgDeplete.snapshots[1].bloodReagents.find((r) => r.id === 'changelingadrenaline')).toBeUndefined();
    expect(chgDeplete.snapshots[1].traits).not.toContain('TRAIT_SLEEPIMMUNE');

    // Berserker removes itself immediately in the same tick (no 0u snapshot residue) to cancel stamcrit
    const berk = runSimulation(
      makeBasePatient({ stamina: 99 }),
      [
        dose('berserker', 5, { purity: 1.0 }),
        dose('staminatoxin', 10, { purity: 1.0 }),
        dose('bonehurtingjuice', 10, { purity: 1.0 }),
      ],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    expect(berk.events.some((e) => e.title.includes('狂战士毒素抵消耐力倒地'))).toBe(true);
    expect(berk.snapshots[1].stamina).toBe(90);
    expect(berk.snapshots[1].stamcrit).toBe(false);
    expect(berk.snapshots[1].bloodReagents.find((r) => r.id === 'berserker')).toBeUndefined();
  });
});

describe('Auto-duration stopping conditions', () => {
  it('auto-stops blank scenarios at minimum 30s with steady stopReason', () => {
    const res = runSimulation(makeBasePatient(), [], {
      durationSeconds: 0,
      rngMode: 'expected',
      seed: 1,
    });
    expect(res.summary.stopReason).toBe('steady');
    expect(res.summary.actualDurationSeconds).toBe(30);
    expect(res.snapshots[res.snapshots.length - 1]?.time).toBe(30);
  });

  it('auto-stops shortly after drug depletion without waiting for slow organ passive healing', () => {
    const res = runSimulation(
      makeBasePatient({
        brute: 40,
        organs: { liver: 50, heart: 0, lungs: 0, stomach: 0, brain: 0, eyes: 0, ears: 0 },
      }),
      [dose('libital', 10, { purity: 0.75 })],
      { durationSeconds: 0, rngMode: 'expected', seed: 1 },
    );
    expect(res.summary.stopReason).toBe('steady');
    expect(res.summary.actualDurationSeconds).toBe(110);
    const last = res.snapshots[res.snapshots.length - 1];
    expect(last.organs.liver.damage).toBeGreaterThan(0);
    expect(last.bloodReagents).toEqual([]);
  });

  it('continues auto simulation past drug depletion for post-drug fatal deterioration and deadProcess drugs', () => {
    const res = runSimulation(
      makeBasePatient({
        tox: 40,
        organs: { liver: 100, heart: 0, lungs: 0, stomach: 0, brain: 0, eyes: 0, ears: 0 },
      }),
      [dose('higadrite', 0.8, { purity: 1.0 })],
      { durationSeconds: 0, rngMode: 'expected', seed: 1 },
    );
    expect(res.summary.stopReason).toBe('dead');
    expect(res.summary.finalStat).toBe('DEAD');
    expect(res.summary.deathTime).not.toBeNull();
    expect(res.summary.actualDurationSeconds).toBeGreaterThan(res.summary.deathTime!);

    // Dead patient with deadProcess drug (neurine) waits until neurine finishes metabolizing
    const deadWithNeurine = runSimulation(
      makeBasePatient({
        brute: 120,
        burn: 100,
        organs: { liver: 0, heart: 0, lungs: 0, stomach: 0, brain: 80, eyes: 0, ears: 0 },
      }),
      [dose('neurine', 10, { purity: 1.0 })],
      { durationSeconds: 0, rngMode: 'expected', seed: 1 },
    );
    expect(deadWithNeurine.summary.stopReason).toBe('dead');
    expect(deadWithNeurine.snapshots[deadWithNeurine.snapshots.length - 1].bloodReagents).toEqual([]);
    expect(deadWithNeurine.summary.actualDurationSeconds).toBeGreaterThan(30);
  });

  it('continues auto simulation for natural oxy/stamina recovery, delayed doses, stasis steady, and max_cap', () => {
    const delayed = runSimulation(
      makeBasePatient({ oxy: 35, stamina: 50 }),
      [dose('salbutamol', 2, { startTime: 40, purity: 1.0 })],
      { durationSeconds: 0, rngMode: 'expected', seed: 1 },
    );
    expect(delayed.summary.stopReason).toBe('steady');
    expect(delayed.summary.actualDurationSeconds).toBeGreaterThan(40);
    const last = delayed.snapshots[delayed.snapshots.length - 1];
    expect(last.oxy).toBe(0);
    expect(last.stamina).toBe(0);

    // Stasis patient auto-stops steady cleanly once stamina is 0
    const stasisAuto = runSimulation(
      makeBasePatient({ brute: 80, inStasis: true }),
      [dose('libital', 10, { purity: 1.0 })],
      { durationSeconds: 0, rngMode: 'expected', seed: 1 },
    );
    expect(stasisAuto.summary.stopReason).toBe('steady');
    expect(stasisAuto.summary.actualDurationSeconds).toBe(30);

    // Non-convergent radiation stops at maxDurationSeconds cap
    const capped = runSimulation(
      makeBasePatient({ irradiated: true }),
      [],
      { durationSeconds: 0, maxDurationSeconds: 120, rngMode: 'expected', seed: 1 },
    );
    expect(capped.summary.stopReason).toBe('max_cap');
    expect(capped.summary.actualDurationSeconds).toBe(120);
  });
});

describe('Drugs, acids, clothing protection, and toxins', () => {
  it('purges drugs via Haloperidol and opioids via Naloxone, and classifies /drug chemical allergy triggers', () => {
    const haloRes = runSimulation(
      makeBasePatient(),
      [dose('methamphetamine', 10, { purity: 1.0 }), dose('haloperidol', 10, { purity: 1.0 })],
      { durationSeconds: 20, rngMode: 'expected', seed: 1 },
    );
    const methLeft = haloRes.snapshots[5].bloodReagents.find((r) => r.id === 'methamphetamine')?.volume ?? 0;
    expect(methLeft).toBeLessThan(4);

    const naloxRes = runSimulation(
      makeBasePatient(),
      [
        dose('fentanyl', 10, { purity: 1.0 }),
        dose('krokodil', 10, { purity: 1.0 }),
        dose('impedrezene', 10, { purity: 1.0 }),
        dose('permonid', 10, { purity: 1.0 }),
        dose('naloxone', 15, { purity: 1.0 }),
      ],
      { durationSeconds: 20, rngMode: 'expected', seed: 1 },
    );
    for (const id of ['fentanyl', 'krokodil', 'impedrezene', 'permonid']) {
      const left = naloxRes.snapshots[5].bloodReagents.find((r) => r.id === id)?.volume ?? 0;
      expect(left, `${id} purged by naloxone`).toBeLessThan(5);
    }

    expect(isChemicalAllergyTrigger(REAGENTS.methamphetamine)).toBe(true);
    expect(isChemicalAllergyTrigger(REAGENTS.cocaine)).toBe(true);
    expect(isChemicalAllergyTrigger(REAGENTS.mindbreaker)).toBe(false);
    expect(isChemicalAllergyTrigger(REAGENTS.nitrous_oxide)).toBe(false);
  });

  it('simulates Nitrous Oxide anticoagulant blood fountain countered by Coagulant', () => {
    const n2oOnly = runSimulation(
      makeBasePatient({ bleedFlow: 1.0 }),
      [dose('nitrous_oxide', 10, { purity: 1.0 })],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    expect(n2oOnly.snapshots[2].traits).toContain('TRAIT_BLOOD_FOUNTAIN');
    expect(n2oOnly.snapshots[2].bleedFlow).toBeGreaterThan(1.0);
    expect(n2oOnly.snapshots[2].drowsiness).toBeGreaterThan(0);

    const n2oWithCoag = runSimulation(
      makeBasePatient({ bleedFlow: 1.0 }),
      [dose('nitrous_oxide', 10, { purity: 1.0 }), dose('coagulant', 10, { purity: 1.0 })],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    expect(n2oWithCoag.snapshots[2].traits).not.toContain('TRAIT_BLOOD_FOUNTAIN');
    expect(n2oWithCoag.snapshots[2].bleedFlow).toBeLessThan(1.0);
  });

  it('simulates Chloral Hydrate inverse, oral Zombie Powder fakedeath, Gore OD gib, and DemonEye + Twitch heart attack', () => {
    const lowPurityChloral = runSimulation(
      makeBasePatient(),
      [dose('chloralhydrate', 10, { purity: 0.2 })],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    expect(lowPurityChloral.snapshots[1].bloodReagents.some((r) => r.id === 'chloralax')).toBe(true);
    expect(lowPurityChloral.snapshots[5].tox).toBeGreaterThan(0);

    const oralZombie = runSimulation(
      makeBasePatient(),
      [dose('zombiepowder', 10, { method: 'INGEST', purity: 0.75 })],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    expect(oralZombie.snapshots[2].traits).toContain('TRAIT_FAKEDEATH');

    const goreOd = runSimulation(
      makeBasePatient(),
      [dose('gore', 25, { purity: 1.0 })],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    expect(goreOd.summary.finalStat).toBe('DEAD');
    expect(goreOd.summary.triggeredODs).toContain('血腥');

    const heartAttack = runSimulation(
      makeBasePatient(),
      [dose('demoneye', 5, { purity: 1.0 }), dose('twitch', 5, { purity: 1.0 })],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    expect(heartAttack.events.some((e) => e.title.includes('急性心梗'))).toBe(true);
  });

  it('simulates Sulfuric, Fluorosulfuric, and Nitric Acid across INJECT/INGEST/TOUCH/VAPOR routes', () => {
    const injAcid = runSimulation(
      makeBasePatient(),
      [dose('acid', 10, { method: 'INJECT', purity: 1.0 })],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    expect(injAcid.snapshots[1].brute).toBeCloseTo(9, 1);
    expect(injAcid.snapshots[1].tox).toBeCloseTo(1, 1);
    expect(injAcid.snapshots[1].burn).toBeCloseTo(0, 2);

    const ingAcid = runSimulation(
      makeBasePatient(),
      [dose('acid', 10, { method: 'INGEST', purity: 1.0 })],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    expect(ingAcid.snapshots[1].brute).toBeCloseTo(6, 1);

    const splashAcid = runSimulation(
      makeBasePatient({ touchProtection: 0 }),
      [dose('acid', 20, { method: 'TOUCH', purity: 1.0 })],
      { durationSeconds: 6, rngMode: 'expected', seed: 1 },
    );
    expect(splashAcid.snapshots[1].brute).toBeGreaterThan(6);
    expect(splashAcid.snapshots[1].burn).toBeGreaterThan(12);
    expect(splashAcid.snapshots[1].bloodReagents).toEqual([]);

    const vaporAcid = runSimulation(
      makeBasePatient({ touchProtection: 0 }),
      [dose('acid', 20, { method: 'VAPOR', purity: 1.0 })],
      { durationSeconds: 6, rngMode: 'expected', seed: 1 },
    );
    expect(vaporAcid.snapshots[1].bloodReagents.some((r) => r.id === 'acid')).toBe(true);
    expect(vaporAcid.snapshots[1].burn).toBeGreaterThan(12);

    const flu = runSimulation(
      makeBasePatient(),
      [dose('fluacid', 15, { method: 'INJECT', purity: 0.75 })],
      { durationSeconds: 40, rngMode: 'expected', seed: 1 },
    );
    expect(flu.snapshots[1].brute).toBeCloseTo(18, 1);
    expect(flu.snapshots[flu.snapshots.length - 1].burn).toBeGreaterThan(5);

    const nit = runSimulation(
      makeBasePatient(),
      [dose('nitracid', 15, { method: 'INJECT', purity: 0.75 })],
      { durationSeconds: 20, rngMode: 'expected', seed: 1 },
    );
    expect(nit.snapshots[1].brute).toBeCloseTo(27, 1);
    expect(nit.snapshots[nit.snapshots.length - 1].burn).toBeGreaterThan(10);
  });

  it('simulates simple vs detailed 4-zone clothing protection, acid melt-through, and acidproof immunity', () => {
    const simpleBlocked = runSimulation(
      makeBasePatient({ touchProtection: 1 }),
      [dose('fluacid', 20, { method: 'TOUCH', purity: 1.0 })],
      { durationSeconds: 6, rngMode: 'expected', seed: 1 },
    );
    expect(simpleBlocked.snapshots[1].brute).toBe(0);
    expect(simpleBlocked.snapshots[1].burn).toBe(0);

    const detailedMelt = runSimulation(
      makeBasePatient({
        clothingProtection: {
          mode: 'detailed',
          zones: { head: 'none', chest: 'normal', arms: 'normal', legs: 'normal' },
          integrity: 40,
        },
      }),
      [
        dose('fluacid', 30, { method: 'TOUCH', startTime: 0, purity: 1.0 }),
        dose('fluacid', 30, { method: 'TOUCH', startTime: 20, purity: 1.0 }),
      ],
      { durationSeconds: 30, rngMode: 'expected', seed: 1 },
    );
    expect(detailedMelt.snapshots[1].clothingZones.head.coverage).toBe('none');
    expect(detailedMelt.snapshots[1].clothingZones.chest.integrity).toBeLessThan(40);
    expect(detailedMelt.events.some((e) => e.title.includes('衣物被酸熔穿'))).toBe(true);
    const afterMelt = detailedMelt.snapshots[detailedMelt.snapshots.length - 1];
    expect(afterMelt.clothingZones.chest.melted).toBe(true);
    expect(afterMelt.burn).toBeGreaterThan(25);

    const acidproof = runSimulation(
      makeBasePatient({
        touchProtection: 0,
        clothingProtection: {
          mode: 'detailed',
          zones: { head: 'acidproof', chest: 'acidproof', arms: 'acidproof', legs: 'acidproof' },
          integrity: 200,
        },
      }),
      [dose('fluacid', 50, { method: 'TOUCH', purity: 1.0 })],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    expect(acidproof.snapshots[acidproof.snapshots.length - 1].brute).toBe(0);
    expect(acidproof.snapshots[acidproof.snapshots.length - 1].burn).toBe(0);
    expect(acidproof.snapshots[acidproof.snapshots.length - 1].clothingZones.chest.melted).toBe(false);
  });

  it('simulates delayed-onset toxins (Amanitin clearance burst and Delayed microcapsules)', () => {
    const amanOrg = runSimulation(
      makeBasePatient(),
      [dose('amanitin', 5, { purity: 1.0 })],
      { durationSeconds: 60, rngMode: 'expected', seed: 1 },
    );
    expect(amanOrg.snapshots[2].tox).toBe(0);
    expect(amanOrg.snapshots[amanOrg.snapshots.length - 1].tox).toBeGreaterThan(40);
    expect(amanOrg.events.some((e) => e.title.includes('鹅膏蕈氨酸延迟毒素爆发'))).toBe(true);

    const del = runSimulation(
      makeBasePatient(),
      [dose('delayed', 5, { purity: 1.0 })],
      { durationSeconds: 90, rngMode: 'expected', seed: 1 },
    );
    expect(del.snapshots[31].tox).toBe(0);
    expect(del.snapshots[35].tox).toBeGreaterThan(15);
  });

  it('simulates organ-targeted toxins (Bungotoxin cardiac arrest, Tetrodotoxin neuro/breath block, Formaldehyde->Methanol eye damage)', () => {
    const bungo = runSimulation(
      makeBasePatient(),
      [dose('bungotoxin', 12, { purity: 1.0 })],
      { durationSeconds: 80, rngMode: 'expected', seed: 1 },
    );
    expect(bungo.snapshots[bungo.snapshots.length - 1].organs.heart.failing).toBe(true);
    expect(bungo.summary.triggeredHeartAttack).toBe(true);

    const ttx = runSimulation(
      makeBasePatient(),
      [dose('tetrodotoxin', 10, { purity: 1.0 })],
      { durationSeconds: 70, rngMode: 'expected', seed: 1 },
    );
    expect(ttx.snapshots[ttx.snapshots.length - 1].organs.brain.damage).toBeGreaterThan(5);
    expect(ttx.snapshots[ttx.snapshots.length - 1].organs.lungs.damage).toBeGreaterThan(5);
    expect(ttx.events.some((e) => e.title.includes('河豚毒素阻断呼吸'))).toBe(true);

    const meth = runSimulation(
      makeBasePatient(),
      [dose('formaldehyde', 10, { purity: 0.2 })],
      { durationSeconds: 20, rngMode: 'expected', seed: 1 },
    );
    expect(meth.summary.triggeredInverses).toContain('甲醛 → 甲醇');
    expect(meth.snapshots[meth.snapshots.length - 1].organs.eyes.damage).toBeGreaterThan(0);
  });

  it('simulates Heparin anticoagulant purge and CLF3 contact ignition', () => {
    const hep = runSimulation(
      makeBasePatient({ bleedFlow: 2 }),
      [dose('heparin', 10, { purity: 1.0 }), dose('coagulant', 5, { purity: 1.0 })],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    expect(hep.snapshots[1].traits).toContain('TRAIT_BLOOD_FOUNTAIN');
    expect(hep.snapshots[3].bloodReagents.find((r) => r.id === 'coagulant')).toBeUndefined();

    const clf3 = runSimulation(
      makeBasePatient(),
      [dose('clf3', 10, { method: 'TOUCH', purity: 1.0 })],
      { durationSeconds: 12, rngMode: 'expected', seed: 1 },
    );
    expect(clf3.snapshots[1].onFire).toBe(true);
    expect(clf3.snapshots[clf3.snapshots.length - 1].burn).toBeGreaterThan(1);
  });

  it('logs slow-release inverse conversion once per patch or IV drip component without per-tick spam', () => {
    const patchRes = runSimulation(
      makeBasePatient(),
      [dose('libital', 30, { method: 'PATCH', purity: 0.2, groupId: 1 })],
      { durationSeconds: 60, rngMode: 'expected', seed: 1 },
    );
    const patchInverseEvents = patchRes.events.filter((e) => e.title.startsWith('纯度过低逆转：'));
    expect(patchInverseEvents).toHaveLength(1);
    expect(patchInverseEvents[0].time).toBe(2);
    expect(patchInverseEvents[0].detail).toContain('缓释入血期间持续转化为');
    expect(patchRes.summary.triggeredInverses).toContain('利比特 → 力比多油');
    expect(patchRes.reagentsSeen).toContain('libitoil');
    expect(patchRes.snapshots.some((s) => s.bloodReagents.some((r) => r.id === 'libitoil' && r.volume > 1))).toBe(
      true,
    );

    const ivRes = runSimulation(
      makeBasePatient(),
      [dose('libital', 30, { method: 'IV_DRIP', ivRate: 2, purity: 0.2, groupId: 1 })],
      { durationSeconds: 40, rngMode: 'expected', seed: 1 },
    );
    expect(ivRes.events.filter((e) => e.title.startsWith('纯度过低逆转：'))).toHaveLength(1);

    const twoPatches = runSimulation(
      makeBasePatient(),
      [
        dose('libital', 10, { method: 'PATCH', purity: 0.2, startTime: 0, groupId: 1 }),
        dose('libital', 10, { method: 'PATCH', purity: 0.2, startTime: 20, groupId: 2 }),
      ],
      { durationSeconds: 40, rngMode: 'expected', seed: 1 },
    );
    const twoPatchEvents = twoPatches.events.filter((e) => e.title.startsWith('纯度过低逆转：'));
    expect(twoPatchEvents).toHaveLength(2);
    expect(twoPatchEvents.map((e) => e.time)).toEqual([2, 20]);

    const twoInjects = runSimulation(
      makeBasePatient(),
      [
        dose('libital', 10, { method: 'INJECT', purity: 0.2, startTime: 0 }),
        dose('libital', 10, { method: 'INJECT', purity: 0.2, startTime: 20 }),
      ],
      { durationSeconds: 40, rngMode: 'expected', seed: 1 },
    );
    expect(twoInjects.events.filter((e) => e.title.startsWith('纯度过低逆转：'))).toHaveLength(2);

    const stasisPatch = runSimulation(
      makeBasePatient({ inStasis: true }),
      [dose('libital', 20, { method: 'PATCH', purity: 0.2, groupId: 1 })],
      { durationSeconds: 20, rngMode: 'expected', seed: 1 },
    );
    expect(stasisPatch.events.filter((e) => e.title.startsWith('纯度过低逆转：'))).toHaveLength(0);
  });
});
