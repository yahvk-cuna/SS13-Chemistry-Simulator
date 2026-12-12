import { describe, expect, it } from 'vitest';
import { BLOOD_VOLUME_NORMAL, BLOOD_VOLUME_OKAY } from '../constants';
import {
  EFFECT_TRAITS,
  EXTREME_ALLERGY_CANDIDATES,
  REAGENTS,
  REAGENT_LIST,
  getReagentTraits,
  isChemicalAllergyTrigger,
  isExtremeAllergyCandidate,
  isNoAllergyReagent,
  rollRandomAllergies,
} from '../reagents';
import { formatRegimenPlainText } from '../regimenRecipe';
import {
  cloneRegimenDoses,
  cloneRegimenDosesForAppend,
  createDefaultDose,
  createOrUpdateSavedRegimen,
  ensureDoseGroups,
  parseRegimensJson,
  sanitizeDoseEvent,
  serializeRegimensJson,
} from '../regimenStorage';
import {
  REAGENT_SHARE_ORDER,
  buildScenarioShareUrl,
  createBlankScenario,
  decodeScenarioPayload,
  encodeScenarioPayload,
  makeBasePatient,
  parseScenarioFromUrlOrText,
  tryReadScenarioFromHash,
} from '../scenarioShare';
import { runSimulation } from '../simulator';
import type { DoseEvent, SimScenario } from '../types';

function dose(
  reagentId: string,
  volume: number,
  overrides: Partial<DoseEvent> = {},
): DoseEvent {
  return {
    id: `t-${reagentId}-${Math.random()}`,
    reagentId,
    volume,
    method: 'INJECT',
    startTime: 0,
    purity: reagentId === 'libital' || reagentId === 'helbital' || reagentId === 'probital' || reagentId === 'aiuri' || reagentId === 'lenturi' || reagentId === 'hercuri' || reagentId === 'multiver' || reagentId === 'seiver' || reagentId === 'syriniver' || reagentId === 'tirimol' || reagentId === 'convermol' || reagentId === 'penthrite' || reagentId === 'anacea' ? 0.75 : 1.0,
    temp: 300,
    ivRate: 5,
    enabled: true,
    ...overrides,
  };
}

describe('Tianguan13 Pharmacology Simulator', () => {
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

  it('digests oral pills from stomach to blood using exact Tianguan13 stomach drip rate', () => {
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

  it('converts injected Syriniver into Musiver scaled by liver health', () => {
    const healthy = runSimulation(
      makeBasePatient({ tox: 50 }),
      [dose('syriniver', 20, { method: 'INJECT', purity: 0.75 })],
      { durationSeconds: 6, rngMode: 'expected', seed: 1 },
    );
    // 20u injected -> instant 3.0 tox heal, 80% (16u) converted to musiver, 4u syriniver remains
    // Tick 1 metabolizes 0.3u syriniver -> 3.7u, 0.1u musiver -> 15.9u (also syriniver purges 0.27? No, issyrinormusc skips both!)
    const s1 = healthy.snapshots[1];
    expect(s1.bloodReagents.find((r) => r.id === 'syriniver')?.volume).toBeCloseTo(3.7, 2);
    expect(s1.bloodReagents.find((r) => r.id === 'musiver')?.volume).toBeCloseTo(15.9, 2);
    expect(healthy.summary.triggeredODs).toEqual([]);

    const badLiver = runSimulation(
      makeBasePatient({ tox: 50, organs: { liver: 80, heart: 0, lungs: 0, stomach: 0, brain: 0, eyes: 0, ears: 0 } }),
      [dose('syriniver', 20, { method: 'INJECT', purity: 0.75 })],
      { durationSeconds: 6, rngMode: 'expected', seed: 1 },
    );
    // (100 - 80)/100 = 20% converted (4u musiver), 16u syriniver remains -> Syriniver OD (>= 6u)!
    expect(badLiver.summary.triggeredODs).toContain('木泰尔');
  });

  it('handles Multiver unique-med non-purge threshold, 100% purity bonus, and Anacea block', () => {
    // 2 meds at 75% purity -> medibonus=2 < 3 -> Multiver purges Libital
    const twoMeds75 = runSimulation(
      makeBasePatient({ tox: 30, brute: 30 }),
      [dose('multiver', 10, { purity: 0.75 }), dose('libital', 10, { purity: 0.75 })],
      { durationSeconds: 4, rngMode: 'expected', seed: 1 },
    );
    // Libital loses 0.2 (metab) + 3.0 (multiver purge) = 3.2 -> 6.8u left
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

  it('triggers Penthrite + Epinephrine in-body explosion and clears blood', () => {
    const res = runSimulation(
      makeBasePatient({ brute: 20, oxy: 20 }),
      [dose('penthrite', 10, { purity: 0.75 }), dose('epinephrine', 10, { startTime: 4, purity: 1.0 })],
      { durationSeconds: 12, rngMode: 'expected', seed: 1 },
    );
    expect(res.events.some((e) => e.title.includes('体内化学爆炸'))).toBe(true);
    const snapAfter = res.snapshots[2]; // t=4s
    expect(snapAfter.bloodReagents.length).toBe(0);
    expect(snapAfter.brute).toBeGreaterThan(50);
  });

  it('converts Nutriment into Peptides when Probital oral spawns Metafactor', () => {
    const res = runSimulation(
      makeBasePatient({ brute: 50, burn: 20 }),
      [
        dose('probital', 10, { method: 'INGEST', purity: 0.75 }),
        dose('nutriment', 10, { method: 'INGEST', startTime: 2, purity: 0.5 }),
      ],
      { durationSeconds: 20, rngMode: 'expected', seed: 1 },
    );
    expect(res.reagentsSeen).toContain('metafactor');
    expect(res.reagentsSeen).toContain('peptides');
  });

  it('activates Cryoxadone only below 273.15K and heals wounds at counter 33', () => {
    const warm = runSimulation(
      makeBasePatient({ brute: 50, burn: 50, bodyTemp: 310.15 }),
      [dose('cryoxadone', 15, { purity: 1.0 })],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    expect(warm.snapshots[1].brute).toBeCloseTo(50, 2);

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
    expect(cold.snapshots[cold.snapshots.length - 1].health).toBeGreaterThan(95);
  });

  it('stops non-self-consuming reagents when liverless while Higadrite still metabolizes', () => {
    const res = runSimulation(
      makeBasePatient({ brute: 40, liverType: 'none' }),
      [dose('libital', 10, { purity: 0.75 }), dose('higadrite', 10, { purity: 1.0 })],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    // Libital stays at 10u (not metabolized), Higadrite drops 0.4u/tick -> 9.6u on tick 1
    // Higadrite grants TRAIT_STABLELIVER so tox stays 0
    expect(res.snapshots[1].bloodReagents.find((r) => r.id === 'libital')?.volume).toBeCloseTo(10.0, 2);
    expect(res.snapshots[1].bloodReagents.find((r) => r.id === 'higadrite')?.volume).toBeCloseTo(9.6, 2);
    expect(res.snapshots[1].tox).toBeCloseTo(0, 2);
    expect(res.snapshots[1].brute).toBeCloseTo(40, 2);
  });

  it('encodes and decodes blank and complex scenarios cleanly via compact binary shareable URLs', () => {
    expect(new Set(REAGENT_SHARE_ORDER).size).toBe(REAGENT_LIST.length);
    for (const r of REAGENT_LIST) {
      expect(REAGENT_SHARE_ORDER).toContain(r.id);
    }

    const blank = createBlankScenario();
    const blankPayload = encodeScenarioPayload(blank);
    expect(blankPayload).toBe('Aw');
    expect(blankPayload.length).toBeLessThanOrEqual(4);
    const decodedBlank = decodeScenarioPayload(blankPayload);
    expect(decodedBlank.patient).toEqual(blank.patient);
    expect(decodedBlank.doses).toEqual([]);
    expect(decodedBlank.durationSeconds).toBe(0);
    expect(decodedBlank.rngMode).toBe('expected');

    // Legacy v2 blank payload ('Ag') decodes cleanly to 0 (auto) duration
    const decodedLegacyV2Blank = decodeScenarioPayload('Ag');
    expect(decodedLegacyV2Blank.patient).toEqual(blank.patient);
    expect(decodedLegacyV2Blank.doses).toEqual([]);
    expect(decodedLegacyV2Blank.durationSeconds).toBe(0);

    // Legacy v1 blank payload ('AQ') still decodes cleanly to 180s fixed duration
    const decodedLegacyBlank = decodeScenarioPayload('AQ');
    expect(decodedLegacyBlank.patient).toEqual(blank.patient);
    expect(decodedLegacyBlank.doses).toEqual([]);
    expect(decodedLegacyBlank.durationSeconds).toBe(180);

    const typical: SimScenario = {
      patient: makeBasePatient({ brute: 55, burn: 45, tox: 20, oxy: 15 }),
      doses: [
        dose('libital', 15, { method: 'PATCH', startTime: 0, purity: 1.0, groupId: 1 }),
        dose('lenturi', 15, { method: 'PATCH', startTime: 0, purity: 1.0, groupId: 1 }),
        dose('multiver', 10, { method: 'INGEST', startTime: 0, purity: 0.75 }),
      ],
      durationSeconds: 180,
      rngMode: 'expected',
      seed: 42,
    };
    const typicalPayload = encodeScenarioPayload(typical);
    expect(typicalPayload.length).toBeLessThanOrEqual(32);

    const complex: SimScenario = {
      patient: makeBasePatient({
        brute: 55,
        burn: 32.5,
        tox: 18,
        oxy: 12,
        stamina: 40,
        liverType: 'cyber_t2',
        metabolismEfficiency: 1.25,
        bloodVolume: 420,
        bleedFlow: 2.5,
        woundSeverity: 'severe',
        woundCount: 2,
        bodyTemp: 240,
        ambientTemp: 170,
        environment: 'cryo',
        onFire: true,
        fireStacks: 6,
        irradiated: true,
        unconscious: true,
        inStasis: true,
        touchProtection: 0.5,
        husked: true,
        allergies: ['sal_acid', 'atropine'],
        chemicalAllergy: true,
        organs: { liver: 25, heart: 10, lungs: 15, stomach: 5, brain: 30, eyes: 12, ears: 8 },
      }),
      doses: [
        dose('sal_acid', 15, { method: 'PATCH', startTime: 0, purity: 1.0, enabled: true, groupId: 1 }),
        dose('atropine', 10, { method: 'PATCH', startTime: 0, purity: 1.0, enabled: true, groupId: 1 }),
        dose('seiver', 10, { method: 'INJECT', startTime: 6, purity: 0.75, temp: 220, enabled: false }),
        dose('syriniver', 20, { method: 'IV_DRIP', startTime: 4, purity: 0.75, ivRate: 1.5, enabled: true, groupId: 3 }),
      ],
      durationSeconds: 300,
      rngMode: 'random',
      seed: 9876,
    };

    const complexPayload = encodeScenarioPayload(complex);
    expect(complexPayload.length).toBeLessThanOrEqual(100);

    const shareUrl = buildScenarioShareUrl(complex, 'https://chem.example.org/sim/');
    expect(shareUrl.startsWith('https://chem.example.org/sim/#s=')).toBe(true);

    const parsedFromFullUrl = parseScenarioFromUrlOrText(shareUrl);
    expect(parsedFromFullUrl.patient).toEqual(complex.patient);
    expect(parsedFromFullUrl.durationSeconds).toBe(300);
    expect(parsedFromFullUrl.rngMode).toBe('random');
    expect(parsedFromFullUrl.seed).toBe(9876);
    expect(parsedFromFullUrl.doses.length).toBe(4);
    expect(parsedFromFullUrl.doses[0].method).toBe('PATCH');
    expect(parsedFromFullUrl.doses[0].purity).toBe(1);
    expect(parsedFromFullUrl.doses[0].groupId).toBe(1);
    expect(parsedFromFullUrl.doses[1].groupId).toBe(1);
    expect(parsedFromFullUrl.doses[2].temp).toBe(220);
    expect(parsedFromFullUrl.doses[2].enabled).toBe(false);
    expect(parsedFromFullUrl.doses[3].ivRate).toBe(1.5);
    expect(parsedFromFullUrl.doses[3].groupId).toBe(3);

    // Also verify v3 groupId across INGEST, INJECT, TOUCH, VAPOR, default-rate grouped IV_DRIP, and ungrouped custom IV_DRIP
    const ivCheck = decodeScenarioPayload(
      encodeScenarioPayload({
        ...createBlankScenario(),
        doses: [
          dose('salglu_solution', 50, { method: 'IV_DRIP', ivRate: 5, groupId: 7 }),
          dose('epinephrine', 15, { method: 'IV_DRIP', ivRate: 2.5 }),
          dose('multiver', 15, { method: 'INGEST', groupId: 2 }),
          dose('libital', 10, { method: 'INJECT', groupId: 4 }),
          dose('synthflesh', 15, { method: 'TOUCH', groupId: 5 }),
          dose('cryoxadone', 10, { method: 'VAPOR', groupId: 6 }),
        ],
      }),
    );
    expect(ivCheck.doses[0].groupId).toBe(7);
    expect(ivCheck.doses[0].ivRate).toBe(5);
    expect(ivCheck.doses[1].groupId).toBeUndefined();
    expect(ivCheck.doses[1].ivRate).toBe(2.5);
    expect(ivCheck.doses[2].groupId).toBe(2);
    expect(ivCheck.doses[3].groupId).toBe(4);
    expect(ivCheck.doses[4].groupId).toBe(5);
    expect(ivCheck.doses[5].groupId).toBe(6);

    // Legacy v2 payload (PATCH with patchGroup=1, IV_DRIP with ivRate=1.5) decodes cleanly
    const legacyV2Bytes = [0x12, 0x02, 0x20, 0x00, 0x1e, 0x01, 0x23, 0x24, 0x28, 0xad, 0x02];
    const legacyV2Payload = btoa(String.fromCharCode(...legacyV2Bytes))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    const decodedV2 = decodeScenarioPayload(legacyV2Payload);
    expect(decodedV2.durationSeconds).toBe(0);
    expect(decodedV2.doses).toHaveLength(2);
    expect(decodedV2.doses[0].method).toBe('PATCH');
    expect(decodedV2.doses[0].groupId).toBe(1);
    expect(decodedV2.doses[1].method).toBe('IV_DRIP');
    expect(decodedV2.doses[1].ivRate).toBe(1.5);
    expect(decodedV2.doses[1].groupId).toBeUndefined();

    // Legacy JSON dose object with patchGroup normalizes into groupId
    const migratedDose = sanitizeDoseEvent({
      reagentId: 'libital',
      method: 'PATCH',
      volume: 15,
      patchGroup: 3,
    });
    expect(migratedDose?.groupId).toBe(3);

    const hashRead = tryReadScenarioFromHash(new URL(shareUrl).hash);
    expect(hashRead.error).toBeNull();
    expect(hashRead.scenario?.patient).toEqual(complex.patient);

    // Run simulation cleanly on decoded scenario
    const simRes = runSimulation(parsedFromFullUrl.patient, parsedFromFullUrl.doses, {
      durationSeconds: parsedFromFullUrl.durationSeconds,
      rngMode: parsedFromFullUrl.rngMode,
      seed: parsedFromFullUrl.seed,
    });
    expect(simRes.snapshots.length).toBeGreaterThan(10);

    // Also supports bare payload string and #s= fragment; rejects malformed/truncated/JSON strings cleanly
    const fromBare = parseScenarioFromUrlOrText(complexPayload);
    expect(fromBare.patient.allergies).toEqual(['sal_acid', 'atropine']);
    const badHash = tryReadScenarioFromHash('#s=invalid_payload!!!');
    expect(badHash.scenario).toBeNull();
    expect(badHash.error).toBeTruthy();

    const truncatedHash = tryReadScenarioFromHash(`#s=${complexPayload.slice(0, -4)}`);
    expect(truncatedHash.scenario).toBeNull();
    expect(truncatedHash.error).toBeTruthy();

    const legacyJson = tryReadScenarioFromHash('#s=eyJ2IjoxfQ');
    expect(legacyJson.scenario).toBeNull();
    expect(legacyJson.error).toBeTruthy();
  });

  it('simulates proportional 0.75u/t release for composite patches and pauses in stasis', () => {
    const groupedRes = runSimulation(
      makeBasePatient({ brute: 30, burn: 30 }),
      [
        dose('libital', 15, { method: 'PATCH', purity: 1.0, groupId: 1 }),
        dose('lenturi', 15, { method: 'PATCH', purity: 1.0, groupId: 1 }),
      ],
      { durationSeconds: 6, rngMode: 'expected', seed: 1 },
    );

    const s1 = groupedRes.snapshots[1];
    // 15u + 15u share 0.75u/t -> 0.375u each into blood; each metabolizes 0.2u -> 0.175u left
    expect(s1.activeTransfers.length).toBe(1);
    expect(s1.activeTransfers[0].remaining).toBeCloseTo(29.25, 2);
    expect(s1.bloodReagents.find((r) => r.id === 'libital')?.volume).toBeCloseTo(0.175, 3);
    expect(s1.bloodReagents.find((r) => r.id === 'lenturi')?.volume).toBeCloseTo(0.175, 3);

    // Compare with standalone patches (0.75u each -> 0.55u left after 0.2u metabolism)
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
    // 30u + 10u share 4u/t -> 3.0u salglu (metab 0.2u -> 2.8u) + 1.0u libital (metab 0.2u -> 0.8u)
    expect(s1.activeTransfers).toHaveLength(1);
    expect(s1.activeTransfers[0].remaining).toBeCloseTo(36, 2);
    expect(s1.bloodReagents.find((r) => r.id === 'salglu_solution')?.volume).toBeCloseTo(2.8, 2);
    expect(s1.bloodReagents.find((r) => r.id === 'libital')?.volume).toBeCloseTo(0.8, 2);

    // Compare with standalone IV_DRIP (4u each = 8u/t total -> 3.8u libital left after 0.2u metabolism)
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

    // Auto-duration waits for delayed grouped IV_DRIP to start and finish before stopping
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

  it('exports 1:1 WYSIWYG recipe plain text matching explicit groups and conditional timestamps', () => {
    // Single-step plan (all t=0s): must omit timestamps and mirror UI groups 1:1
    const singleStepDoses: DoseEvent[] = [
      dose('libital', 15, { method: 'PATCH', startTime: 0, purity: 1.0, groupId: 1, enabled: true }),
      dose('lenturi', 15, { method: 'PATCH', startTime: 0, purity: 1.0, groupId: 1, enabled: true }),
      dose('multiver', 15, { method: 'INGEST', startTime: 0, purity: 0.75, groupId: 2, enabled: true }),
      dose('salglu_solution', 30, { method: 'INGEST', startTime: 0, purity: 1.0, groupId: 2, enabled: true }),
    ];

    expect(formatRegimenPlainText([], { format: 'multiline' })).toBe('');

    const singleMulti = formatRegimenPlainText(singleStepDoses, {
      format: 'multiline',
      title: '外伤标准救治',
    });
    expect(singleMulti).toContain('【外伤标准救治】');
    expect(singleMulti).not.toContain('原料');
    expect(singleMulti).toContain('成品配制：');
    expect(singleMulti).toContain('复合贴片 #1（30/40u）：利比特 15u（100%） + 伦图里 15u（100%）');
    expect(singleMulti).toContain('复合药丸 #2（45/50u）：多功能解毒剂 15u（75%） + 盐水葡萄糖溶液 30u（100%）');
    expect(singleMulti).not.toContain('t=');

    const singleCompact = formatRegimenPlainText(singleStepDoses, {
      format: 'compact',
    });
    expect(singleCompact).not.toContain('t=');
    expect(singleCompact).toContain('[复合贴片#1 30/40u]');
    expect(singleCompact).toContain('[复合药丸#2 45/50u]');

    // Legacy ungrouped doses normalize into separate 1-drug containers 1:1 rather than bin-packing
    const legacyUngrouped = formatRegimenPlainText(
      [
        dose('libital', 15, { method: 'PATCH', startTime: 0, purity: 1.0 }),
        dose('lenturi', 15, { method: 'PATCH', startTime: 0, purity: 1.0 }),
      ],
      { format: 'multiline' },
    );
    expect(legacyUngrouped).toContain('贴片 #1（15/40u）：利比特 15u（100%）');
    expect(legacyUngrouped).toContain('贴片 #2（15/40u）：伦图里 15u（100%）');

    // Multi-step plan + explicit container groups + incompatible container warning
    const multiStepDoses: DoseEvent[] = [
      dose('penthrite', 10, { method: 'PATCH', startTime: 0, purity: 0.75, groupId: 3, enabled: true }),
      dose('epinephrine', 10, { method: 'PATCH', startTime: 0, purity: 1.0, groupId: 4, enabled: true }),
      dose('seiver', 10, { method: 'INJECT', startTime: 8, purity: 0.75, temp: 220, groupId: 5, enabled: true }),
      dose('syriniver', 20, { method: 'IV_DRIP', startTime: 8, purity: 0.75, ivRate: 1.5, groupId: 6, enabled: true }),
      dose('salglu_solution', 60, { method: 'IV_DRIP', startTime: 10, purity: 1.0, ivRate: 2.5, groupId: 1, enabled: true }),
      dose('atropine', 20, { method: 'IV_DRIP', startTime: 10, purity: 1.0, ivRate: 2.5, groupId: 1, enabled: true }),
      dose('libital', 15, { method: 'PATCH', startTime: 12, purity: 1.0, groupId: 2, enabled: true }),
      dose('aiuri', 15, { method: 'PATCH', startTime: 12, purity: 1.0, groupId: 2, enabled: true }),
      dose('lenturi', 12, { method: 'INGEST', startTime: 4, purity: 0.85, groupId: 7, enabled: false }),
    ];

    const multiRecipe = formatRegimenPlainText(multiStepDoses, {
      format: 'multiline',
      includeDisabled: false,
    });
    expect(multiRecipe).toContain('配制与施药步骤：');
    expect(multiRecipe).toContain('第 1 步 [t=0s]');
    expect(multiRecipe).toContain('第 2 步 [t=8s]');
    expect(multiRecipe).toContain('第 3 步 [t=10s]');
    expect(multiRecipe).toContain('第 4 步 [t=12s]');
    expect(multiRecipe).toContain('复合贴片 #2（30/40u）：利比特 15u（100%） + 艾尤里 15u（100%）');
    expect(multiRecipe).toContain('静脉滴注 #6（20u · 1.5u/t）：木泰尔 20u（75%）');
    expect(multiRecipe).toContain('混合静脉滴注 #1（80u · 2.5u/t）：盐水葡萄糖溶液 60u（100%） + 阿托品 20u（100%）');
    expect(multiRecipe).not.toContain('伦图里');
    expect(multiRecipe).not.toMatch(/彭斯莱特.*肾上腺素/);

    // Explicit INGEST, INJECT, and incompatible container notes
    const explicitPillAndInject = formatRegimenPlainText(
      [
        dose('multiver', 25, { method: 'INGEST', purity: 1.0, groupId: 1 }),
        dose('nutriment', 20, { method: 'INGEST', purity: 1.0, groupId: 1 }),
        dose('libital', 10, { method: 'INJECT', purity: 1.0, groupId: 2 }),
        dose('lenturi', 10, { method: 'INJECT', purity: 1.0, groupId: 2 }),
        dose('penthrite', 5, { method: 'PATCH', purity: 1.0, groupId: 3 }),
        dose('epinephrine', 5, { method: 'PATCH', purity: 1.0, groupId: 3 }),
      ],
      { format: 'multiline' },
    );
    expect(explicitPillAndInject).toContain('复合药丸 #1（45/50u）');
    expect(explicitPillAndInject).toContain('混合注射 #2（20u，超15u针管）');
    expect(explicitPillAndInject).toContain('复合贴片 #3（10/40u，含禁忌混装）');

    const compactAll = formatRegimenPlainText(multiStepDoses, {
      format: 'compact',
      includeDisabled: true,
    });
    expect(compactAll).toContain('[t=0s]');
    expect(compactAll).toContain('[t=4s] [药丸#7 12/50u] 伦图里 12u(85%, 禁用)');
    expect(compactAll).toContain('[t=8s]');
    expect(compactAll).toContain('220K');
    expect(compactAll).toContain('[t=12s]');
  });

  it('ensures every saved/imported dose belongs to a group and remaps colliding groupIds on append', () => {
    const normalized = ensureDoseGroups([
      dose('libital', 15),
      dose('lenturi', 15, { groupId: 2 }),
      dose('sal_acid', 15),
    ]);
    expect(normalized.map((d) => d.groupId)).toEqual([1, 2, 3]);

    const existing = [
      dose('libital', 15, { groupId: 1 }),
      dose('lenturi', 15, { groupId: 1 }),
    ];
    const incoming = [
      dose('sal_acid', 15, { groupId: 1 }),
      dose('aiuri', 15, { groupId: 1 }),
      dose('probital', 15, { method: 'INGEST', groupId: 3 }),
    ];
    const appended = cloneRegimenDosesForAppend(incoming, existing);
    expect(appended.map((d) => d.groupId)).toEqual([2, 2, 3]);
    expect(appended[0].id).not.toBe(incoming[0].id);
  });

  it('saves, overwrites, clones with fresh IDs, and imports/exports regimens via JSON', () => {
    const initialDoses = [
      dose('libital', 15, { purity: 0.75 }),
      dose('lenturi', 15, { purity: 0.75 }),
    ];

    // Auto-named save
    const firstSave = createOrUpdateSavedRegimen([], '', initialDoses);
    expect(firstSave.list.length).toBe(1);
    expect(firstSave.saved.name).toBe('利比特 + 伦图里');
    expect(firstSave.saved.doses.length).toBe(2);

    // Overwrite by same name
    const updatedDoses = [dose('sal_acid', 20, { purity: 1.0 })];
    const overwritten = createOrUpdateSavedRegimen(firstSave.list, '利比特 + 伦图里', updatedDoses);
    expect(overwritten.list.length).toBe(1);
    expect(overwritten.saved.id).toBe(firstSave.saved.id);
    expect(overwritten.saved.doses.length).toBe(1);
    expect(overwritten.saved.doses[0].reagentId).toBe('sal_acid');

    // Cloning assigns fresh unique DoseEvent IDs for replace/append
    const clonedA = cloneRegimenDoses(overwritten.saved.doses);
    const clonedB = cloneRegimenDoses(overwritten.saved.doses);
    expect(clonedA[0].id).not.toBe(clonedB[0].id);

    // JSON export & import roundtrip + invalid reagent filtering
    const json = serializeRegimensJson(overwritten.list);
    const reimported = parseRegimensJson(json);
    expect(reimported.length).toBe(1);
    expect(reimported[0].name).toBe('利比特 + 伦图里');
    expect(reimported[0].doses[0].reagentId).toBe('sal_acid');

    const rawDoseJson = JSON.stringify([
      { reagentId: 'oxandrolone', volume: 18, method: 'INJECT', purity: 1 },
      { reagentId: 'unknown_fake_chem', volume: 10 },
    ]);
    const fromRawArray = parseRegimensJson(rawDoseJson);
    expect(fromRawArray.length).toBe(1);
    expect(fromRawArray[0].doses.length).toBe(1);
    expect(fromRawArray[0].doses[0].reagentId).toBe('oxandrolone');

    // Overwrite by targetId preserves explicit target name
    const overwriteById = createOrUpdateSavedRegimen(overwritten.list, '利比特 + 伦图里', fromRawArray[0].doses, firstSave.saved.id);
    expect(overwriteById.saved.id).toBe(firstSave.saved.id);
    expect(overwriteById.saved.name).toBe('利比特 + 伦图里');
    expect(overwriteById.saved.doses[0].reagentId).toBe('oxandrolone');

    // Default dose presets: 100% purity, INGEST for probital, PATCH for others
    const dSynth = createDefaultDose(REAGENTS.synthflesh);
    expect(dSynth.method).toBe('PATCH');
    expect(dSynth.purity).toBe(1);

    const dProbital = createDefaultDose(REAGENTS.probital);
    expect(dProbital.method).toBe('INGEST');
    expect(dProbital.purity).toBe(1);

    const dSyriniver = createDefaultDose(REAGENTS.syriniver);
    expect(dSyriniver.method).toBe('PATCH');
    expect(dSyriniver.purity).toBe(1);
    expect(dSyriniver.volume).toBe(5);

    const dLibital = createDefaultDose(REAGENTS.libital);
    expect(dLibital.method).toBe('PATCH');
    expect(dLibital.purity).toBe(1);
    expect(dLibital.volume).toBe(15);
  });

  it('normalizes reagent targets and derives consistent mechanism traits', () => {
    const allowedTargets = new Set<string>([...EFFECT_TRAITS, '逆产物']);
    for (const r of REAGENT_LIST) {
      expect(r.targets.length).toBeGreaterThan(0);
      for (const t of r.targets) {
        expect(allowedTargets.has(t)).toBe(true);
        expect(t.includes('测试')).toBe(false);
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

    const rolled = rollRandomAllergies(6);
    expect(rolled.length).toBe(6);
    expect(new Set(rolled).size).toBe(6);
    expect(EXTREME_ALLERGY_CANDIDATES.length).toBe(38);
    for (const id of rolled) {
      expect(isExtremeAllergyCandidate(REAGENTS[id])).toBe(true);
    }
  });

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
    // +6 tox - 3 * 0.19 (vomit relief) = 5.43
    expect(s1.tox).toBeCloseTo(5.43, 2);
    expect(s1.activeAllergens).toContain('水杨酸');
    expect(s1.bloodReagents.find((r) => r.id === 'sal_acid')?.allergyState).toBe('active');
    expect(s1.bloodReagents.find((r) => r.id === 'histamine')?.volume).toBeCloseTo(6.0, 2);

    // 6-organ pool: 10 * 0.19 / 6 = 0.3167 raw; passive healing removes 0.1 (100HP organs) or 0.2 (200HP brain)
    expect(s1.organs.lungs.damage).toBeCloseTo((10 * 0.19) / 6 - 0.1, 2);
    expect(s1.organs.eyes.damage).toBeCloseTo(0, 4);
    expect(s1.organs.ears.damage).toBeCloseTo(0, 4);

    // Both digest 1.5u -> 8.5u before vomit; non-food water purges 19% (-> 6.885u), food nutriment only loses 1.9% (-> 8.339u)
    const waterLeft = s1.stomachReagents.find((r) => r.id === 'water')?.volume ?? 0;
    const nutrimentLeft = s1.stomachReagents.find((r) => r.id === 'nutriment')?.volume ?? 0;
    expect(waterLeft).toBeCloseTo(6.885, 2);
    expect(nutrimentLeft).toBeCloseTo(8.339, 2);

    // By 12s (6 ticks), injected histamine exceeds 30u and triggers histamine OD
    expect(res.summary.triggeredAllergies).toContain('水杨酸');
    expect(res.summary.triggeredODs).toContain('组胺');
  });

  it('blocks Extreme Medicine Allergy with Epinephrine, pauses consumption, and resumes after depletion', () => {
    // Epinephrine metabolizes at 0.1u/tick, so 0.4u lasts Ticks 1..4 and depletes before Tick 5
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
    // Allergen metabolism is paused while Epinephrine is present, yet on_mob_life still heals brute
    expect(s1.bloodReagents.find((r) => r.id === 'sal_acid')?.volume).toBeCloseTo(10.0, 2);
    expect(s1.bloodReagents.find((r) => r.id === 'sal_acid')?.allergyState).toBe('blocked');
    expect(s1.brute).toBeLessThan(50);

    const s4 = res.snapshots[4];
    expect(s4.tox).toBeCloseTo(0, 3);
    expect(s4.bloodReagents.find((r) => r.id === 'sal_acid')?.volume).toBeCloseTo(10.0, 2);

    // Tick 5 (t=10s): Epinephrine gone -> allergy bursts & consumption resumes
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

  it('records blood-entry effective OD even when reagent fully metabolizes in the same tick', () => {
    // 0.15u 75% purity sal_acid (base OD 25u @ 100% -> effective OD 18.75u) fully metabolizes in tick 1 (< 0.2u/tick), leaving bloodReagents empty at every snapshot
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
    // 10u Libital at 75% purity metabolizes at 0.2u/tick -> 50 ticks (100s), plus 10s tail = 110s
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
    // Organ passive healing is still ongoing (liver damage > 0), yet auto mode does not drag out to 2000s
    const last = res.snapshots[res.snapshots.length - 1];
    expect(last.organs.liver.damage).toBeGreaterThan(0);
    expect(last.bloodReagents).toEqual([]);
  });

  it('continues auto simulation past drug depletion for post-drug fatal deterioration and stops as dead', () => {
    // Failing heart stabilized only briefly by 2u Higadrite (wait: Higadrite grants STABLELIVER, not STABLEHEART; use atropine/penthrite? No, failing heart triggers cardiac arrest at step 6 after drug or even during; test failing liver with 0.8u Higadrite -> 2 ticks = 4s)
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
  });

  it('continues auto simulation past drug depletion for natural oxy/stamina recovery and delayed doses', () => {
    // Delayed dose at t=40s + oxy recovery after drug depletion
    const res = runSimulation(
      makeBasePatient({ oxy: 35, stamina: 50 }),
      [dose('salbutamol', 2, { startTime: 40, purity: 1.0 })],
      { durationSeconds: 0, rngMode: 'expected', seed: 1 },
    );
    expect(res.summary.stopReason).toBe('steady');
    expect(res.summary.actualDurationSeconds).toBeGreaterThan(40);
    const last = res.snapshots[res.snapshots.length - 1];
    expect(last.oxy).toBe(0);
    expect(last.stamina).toBe(0);
  });

  it('stops auto simulation at maxDurationSeconds cap with max_cap stopReason when non-convergent', () => {
    const res = runSimulation(
      makeBasePatient({ irradiated: true }),
      [],
      { durationSeconds: 0, maxDurationSeconds: 120, rngMode: 'expected', seed: 1 },
    );
    expect(res.summary.stopReason).toBe('max_cap');
    expect(res.summary.actualDurationSeconds).toBe(120);
  });

  it('round-trips auto (0), extended fixed duration (1200s), and extended startTime (900s) in share URLs', () => {
    const scenario: SimScenario = {
      patient: makeBasePatient({ brute: 25 }),
      doses: [dose('libital', 10, { startTime: 900, purity: 1.0 })],
      durationSeconds: 1200,
      rngMode: 'expected',
      seed: 42,
    };
    const decoded = decodeScenarioPayload(encodeScenarioPayload(scenario));
    expect(decoded.durationSeconds).toBe(1200);
    expect(decoded.doses[0].startTime).toBe(900);

    const autoScenario: SimScenario = {
      patient: makeBasePatient({ burn: 20 }),
      doses: [dose('lenturi', 10, { purity: 1.0 })],
      durationSeconds: 0,
      rngMode: 'expected',
      seed: 42,
    };
    const decodedAuto = decodeScenarioPayload(encodeScenarioPayload(autoScenario));
    expect(decodedAuto.durationSeconds).toBe(0);
  });

  it('decays Saline-Glucose blood dilution multiplier from ~5x down to 1x over ~200s and recovers after clearance', () => {
    // 25u salglu lasts 250s (0.2u/tick), so stacks reach max (200 -> 1.0x) by t=200s
    const longRes = runSimulation(
      makeBasePatient({ bloodVolume: 250 }),
      [dose('salglu_solution', 25, { purity: 1.0 })],
      { durationSeconds: 220, rngMode: 'expected', seed: 1 },
    );

    const s0 = longRes.snapshots[0];
    expect(s0.salineDilutionStacks).toBe(0);
    expect(s0.salineDilutionMultiplier).toBe(5);

    const s1 = longRes.snapshots[1]; // t=2s: stacks = 3 -> mult = 4.94
    const vol1 = s1.bloodReagents.find((r) => r.id === 'salglu_solution')?.volume ?? 0;
    expect(vol1).toBeCloseTo(24.8, 2);
    expect(s1.salineDilutionStacks).toBe(3);
    expect(s1.salineDilutionMultiplier).toBeCloseTo(4.94, 2);
    expect(s1.effectiveBloodVolume - s1.bloodVolume).toBeCloseTo(vol1 * 4.94, 1);

    const s100 = longRes.snapshots[100]; // t=200s: stacks capped at 200 -> mult = 1.0
    const vol100 = s100.bloodReagents.find((r) => r.id === 'salglu_solution')?.volume ?? 0;
    expect(vol100).toBeCloseTo(5.0, 2);
    expect(s100.salineDilutionStacks).toBe(200);
    expect(s100.salineDilutionMultiplier).toBeCloseTo(1.0, 2);
    expect(s100.effectiveBloodVolume - s100.bloodVolume).toBeCloseTo(vol100 * 1.0, 1);

    // Short 2u dose (clears at t=20s, stacks=19 after tick 10 clearance -> decays 2/tick)
    // Partial recovery (re-dose at t=28s, tick 14) keeps residual stacks; full recovery (re-dose at t=60s, tick 30) resets to fresh ~4.94x
    const partialRes = runSimulation(
      makeBasePatient({ bloodVolume: 250 }),
      [
        dose('salglu_solution', 2, { startTime: 0, purity: 1.0 }),
        dose('salglu_solution', 2, { startTime: 28, purity: 1.0 }),
      ],
      { durationSeconds: 32, rngMode: 'expected', seed: 1 },
    );
    const snapPartial = partialRes.snapshots[14]; // t=28s (delivery tick of 2nd dose)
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
    const snapFull = fullRes.snapshots[30]; // t=60s (delivery tick of 2nd dose after full decay)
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
    // ratio = REM * 0.05 = 0.125 -> heal = 0.45 * 0.125 * 2 = 0.1125/tick
    expect(s1.brute).toBeCloseTo(29.89, 2);
    expect(s1.burn).toBeCloseTo(29.89, 2);
    expect(s1.tox).toBeCloseTo(29.89, 2);
    expect(s1.oxy).toBeCloseTo(29.89, 2);
    // After 10 ticks (20s): 0.5u consumed, 1.125 healed per non-breathing damage type
    const s10 = res.snapshots[10];
    expect(s10.bloodReagents.find((r) => r.id === 'diluted_regen_jelly')?.volume).toBeCloseTo(4.5, 2);
    expect(s10.brute).toBeCloseTo(28.875, 1);
    expect(s10.burn).toBeCloseTo(28.875, 1);
    expect(s10.tox).toBeCloseTo(28.875, 1);
    expect(res.summary.triggeredODs).toHaveLength(0);

    // High dose still has no overdose threshold
    const highDose = runSimulation(
      makeBasePatient({ brute: 10 }),
      [dose('diluted_regen_jelly', 100, { purity: 1.0 })],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    expect(highDose.summary.triggeredODs).toHaveLength(0);
  });

  it('purges newly added drugs via Haloperidol and opioids via Naloxone, and triggers Chemical Allergy on /drug', () => {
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
    const fentLeft = naloxRes.snapshots[5].bloodReagents.find((r) => r.id === 'fentanyl')?.volume ?? 0;
    const krokLeft = naloxRes.snapshots[5].bloodReagents.find((r) => r.id === 'krokodil')?.volume ?? 0;
    const impLeft = naloxRes.snapshots[5].bloodReagents.find((r) => r.id === 'impedrezene')?.volume ?? 0;
    const permLeft = naloxRes.snapshots[5].bloodReagents.find((r) => r.id === 'permonid')?.volume ?? 0;
    expect(fentLeft).toBeLessThan(5);
    expect(krokLeft).toBeLessThan(5);
    expect(impLeft).toBeLessThan(5);
    expect(permLeft).toBeLessThan(5);

    expect(isChemicalAllergyTrigger(REAGENTS.methamphetamine)).toBe(true);
    expect(isChemicalAllergyTrigger(REAGENTS.cocaine)).toBe(true);
    expect(isChemicalAllergyTrigger(REAGENTS.mindbreaker)).toBe(false);
    expect(isChemicalAllergyTrigger(REAGENTS.nitrous_oxide)).toBe(false);
  });

  it('simulates Nitrous Oxide anticoagulant blood fountain countered by Coagulant, plus Chloral Hydrate & Zombie Powder', () => {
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
  });

  it('simulates Gore OD gib, Cocaine + Freebase merge reaction, and DemonEye + Twitch heart attack', () => {
    const goreOd = runSimulation(
      makeBasePatient(),
      [dose('gore', 25, { purity: 1.0 })],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    expect(goreOd.summary.finalStat).toBe('DEAD');
    expect(goreOd.summary.triggeredODs).toContain('血腥');

    const cokeMerge = runSimulation(
      makeBasePatient(),
      [dose('cocaine', 5, { purity: 1.0 }), dose('freebase_cocaine', 5, { purity: 1.0 })],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    expect(cokeMerge.snapshots[1].bloodReagents.find((r) => r.id === 'cocaine')).toBeUndefined();
    expect(cokeMerge.snapshots[1].bloodReagents.find((r) => r.id === 'freebase_cocaine')?.volume).toBeGreaterThan(9);

    const heartAttack = runSimulation(
      makeBasePatient(),
      [dose('demoneye', 5, { purity: 1.0 }), dose('twitch', 5, { purity: 1.0 })],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    expect(heartAttack.events.some((e) => e.title.includes('急性心梗'))).toBe(true);
  });

  it('simulates Sulfuric, Fluorosulfuric, and Nitric Acid across INJECT/INGEST/TOUCH/VAPOR/PATCH routes', () => {
    // Sulfuric Acid INJECT 10u: immediate 1.5 * min(6, 10) = 9 brute + systemic tox (1 tox/tick)
    const injAcid = runSimulation(
      makeBasePatient(),
      [dose('acid', 10, { method: 'INJECT', purity: 1.0 })],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    expect(injAcid.snapshots[1].brute).toBeCloseTo(9, 1);
    expect(injAcid.snapshots[1].tox).toBeCloseTo(1, 1);
    expect(injAcid.snapshots[1].burn).toBeCloseTo(0, 2);

    // Sulfuric Acid INGEST 10u: immediate min(6, 10) = 6 brute + stomach digestion
    const ingAcid = runSimulation(
      makeBasePatient(),
      [dose('acid', 10, { method: 'INGEST', purity: 1.0 })],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    expect(ingAcid.snapshots[1].brute).toBeCloseTo(6, 1);

    // Sulfuric Acid TOUCH 20u (simple mode, 0% bio): acid_act deals brute+burn, does NOT enter blood
    const splashAcid = runSimulation(
      makeBasePatient({ touchProtection: 0 }),
      [dose('acid', 20, { method: 'TOUCH', purity: 1.0 })],
      { durationSeconds: 6, rngMode: 'expected', seed: 1 },
    );
    expect(splashAcid.snapshots[1].brute).toBeGreaterThan(6);
    expect(splashAcid.snapshots[1].burn).toBeGreaterThan(12);
    expect(splashAcid.snapshots[1].bloodReagents).toEqual([]);

    // Sulfuric Acid VAPOR 20u: penetrates skin AND triggers acid_act
    const vaporAcid = runSimulation(
      makeBasePatient({ touchProtection: 0 }),
      [dose('acid', 20, { method: 'VAPOR', purity: 1.0 })],
      { durationSeconds: 6, rngMode: 'expected', seed: 1 },
    );
    expect(vaporAcid.snapshots[1].bloodReagents.some((r) => r.id === 'acid')).toBe(true);
    expect(vaporAcid.snapshots[1].burn).toBeGreaterThan(12);

    // Fluorosulfuric & Nitric Acid cause ongoing internal burn in blood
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
    // Simple mode 100% touchProtection blocks splash acid completely
    const simpleBlocked = runSimulation(
      makeBasePatient({ touchProtection: 1 }),
      [dose('fluacid', 20, { method: 'TOUCH', purity: 1.0 })],
      { durationSeconds: 6, rngMode: 'expected', seed: 1 },
    );
    expect(simpleBlocked.snapshots[1].brute).toBe(0);
    expect(simpleBlocked.snapshots[1].burn).toBe(0);

    // Detailed mode: crew preset (head exposed, chest/arms/legs normal clothing integrity=40)
    // Heavy fluacid (acidpwr=42) melts normal clothing quickly, exposing bodyparts to subsequent splash!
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

    // Detailed mode: all acidproof (UNACIDABLE) takes 0 splash damage and never melts
    const acidproof = runSimulation(
      makeBasePatient({
        touchProtection: 1,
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

  it('simulates newly added toxins and pyrotechnic reagents (Amanitin, Delayed, Tetrodotoxin, Bungotoxin, Heparin, CLF3, Berserker, and toxin impurities)', () => {
    // Amanitin: 0 tox during metabolism, massive delayed burst on clearance
    const aman = runSimulation(
      makeBasePatient({ liverType: 'none' }),
      [dose('amanitin', 4, { purity: 1.0 })],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    // Note: liverless stops non-selfConsuming; use organic liver with 4u (>3u tolerance): lasts 20 ticks (40s)
    expect(aman.snapshots[1].tox).toBeGreaterThan(0); // liverless penalty
    const amanOrg = runSimulation(
      makeBasePatient(),
      [dose('amanitin', 5, { purity: 1.0 })],
      { durationSeconds: 60, rngMode: 'expected', seed: 1 },
    );
    expect(amanOrg.snapshots[2].tox).toBe(0);
    expect(amanOrg.snapshots[amanOrg.snapshots.length - 1].tox).toBeGreaterThan(40);
    expect(amanOrg.events.some((e) => e.title.includes('鹅膏蕈氨酸延迟毒素爆发'))).toBe(true);

    // Delayed microcapsules: 0 tox for first 31 ticks (62s), activates at tick 32 (64s)
    const del = runSimulation(
      makeBasePatient(),
      [dose('delayed', 5, { purity: 1.0 })],
      { durationSeconds: 90, rngMode: 'expected', seed: 1 },
    );
    expect(del.snapshots[31].tox).toBe(0);
    expect(del.snapshots[35].tox).toBeGreaterThan(15);

    // Bungotoxin: silent heart damage leading to cardiac arrest (~3 heart dmg/tick, needs >34 ticks above 3u tolerance)
    const bungo = runSimulation(
      makeBasePatient(),
      [dose('bungotoxin', 12, { purity: 1.0 })],
      { durationSeconds: 80, rngMode: 'expected', seed: 1 },
    );
    expect(bungo.snapshots[bungo.snapshots.length - 1].organs.heart.failing).toBe(true);
    expect(bungo.summary.triggeredHeartAttack).toBe(true);

    // Heparin: purges coagulant & grants TRAIT_BLOOD_FOUNTAIN
    const hep = runSimulation(
      makeBasePatient({ bleedFlow: 2 }),
      [dose('heparin', 10, { purity: 1.0 }), dose('coagulant', 5, { purity: 1.0 })],
      { durationSeconds: 10, rngMode: 'expected', seed: 1 },
    );
    expect(hep.snapshots[1].traits).toContain('TRAIT_BLOOD_FOUNTAIN');
    expect(hep.snapshots[3].bloodReagents.find((r) => r.id === 'coagulant')).toBeUndefined();

    // CLF3: contact ignition + burn
    const clf3 = runSimulation(
      makeBasePatient(),
      [dose('clf3', 10, { method: 'TOUCH', purity: 1.0 })],
      { durationSeconds: 12, rngMode: 'expected', seed: 1 },
    );
    expect(clf3.snapshots[1].onFire).toBe(true);
    expect(clf3.snapshots[clf3.snapshots.length - 1].burn).toBeGreaterThan(1);

    // Berserker: cancels stamcrit by setting stamina to 90 and consuming itself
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

    // Formaldehyde low purity (<25%) -> Methanol eye damage
    const meth = runSimulation(
      makeBasePatient(),
      [dose('formaldehyde', 10, { purity: 0.2 })],
      { durationSeconds: 20, rngMode: 'expected', seed: 1 },
    );
    expect(meth.summary.triggeredInverses).toContain('甲醛 → 甲醇');
    expect(meth.snapshots[meth.snapshots.length - 1].organs.eyes.damage).toBeGreaterThan(0);

    // Tetrodotoxin: escalates into brain/lung damage and breath blocking
    const ttx = runSimulation(
      makeBasePatient(),
      [dose('tetrodotoxin', 10, { purity: 1.0 })],
      { durationSeconds: 70, rngMode: 'expected', seed: 1 },
    );
    expect(ttx.snapshots[ttx.snapshots.length - 1].organs.brain.damage).toBeGreaterThan(5);
    expect(ttx.snapshots[ttx.snapshots.length - 1].organs.lungs.damage).toBeGreaterThan(5);
    expect(ttx.events.some((e) => e.title.includes('河豚毒素阻断呼吸'))).toBe(true);
  });
});
