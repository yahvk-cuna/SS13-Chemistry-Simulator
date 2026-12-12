import { describe, expect, it } from 'vitest';
import { REAGENTS, REAGENT_LIST } from '../reagents';
import { createDefaultDose, sanitizeDoseEvent } from '../regimenStorage';
import {
  REAGENT_SHARE_ORDER,
  buildScenarioShareUrl,
  createBlankScenario,
  decodeScenarioPayload,
  encodeScenarioPayload,
  getScenarioHistoryUrl,
  makeBasePatient,
  parseScenarioFromUrlOrText,
  tryReadScenarioFromHash,
} from '../scenarioShare';
import {
  SCENARIO_STORAGE_KEY,
  clearScenarioStorage,
  loadScenarioFromStorage,
  saveScenarioToStorage,
  type StorageLike,
} from '../scenarioStorage';
import { runSimulation } from '../simulator';
import type { DoseEvent, SimScenario } from '../types';

function createFakeStorage(): { storage: StorageLike; map: Map<string, string> } {
  const map = new Map<string, string>();
  const storage: StorageLike = {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
  return { storage, map };
}

function makeShareDose(reagentId: string, volume: number, overrides: Partial<DoseEvent> = {}): DoseEvent {
  return {
    id: `share-${reagentId}`,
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

function encodeRawBytes(bytes: number[]): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

describe('scenarioStorage', () => {
  it('round-trips a full scenario including doses, allergies, and chemicalAllergy', () => {
    const { storage, map } = createFakeStorage();
    const scenario: SimScenario = {
      patient: makeBasePatient({
        brute: 45,
        burn: 18,
        liverType: 'cyber_t2',
        allergies: ['libital', 'epinephrine'],
        chemicalAllergy: true,
        organs: {
          liver: 30,
          heart: 12,
          lungs: 0,
          stomach: 5,
          brain: 0,
          eyes: 0,
          ears: 0,
        },
      }),
      doses: [
        {
          ...createDefaultDose(REAGENTS.libital),
          method: 'PATCH',
          volume: 15,
          purity: 0.75,
          groupId: 1,
        },
        {
          ...createDefaultDose(REAGENTS.epinephrine),
          method: 'IV_DRIP',
          volume: 20,
          startTime: 10,
          ivRate: 2.5,
          enabled: false,
        },
      ],
      durationSeconds: 300,
      rngMode: 'random',
      seed: 98765,
    };

    const saved = saveScenarioToStorage(scenario, storage);
    expect(saved).toBe(true);
    expect(typeof map.get(SCENARIO_STORAGE_KEY)).toBe('string');
    expect((map.get(SCENARIO_STORAGE_KEY) ?? '').length).toBeGreaterThan(0);

    const loaded = loadScenarioFromStorage(storage);
    expect(loaded).not.toBeNull();
    expect(loaded?.patient).toEqual(scenario.patient);
    expect(loaded?.durationSeconds).toBe(scenario.durationSeconds);
    expect(loaded?.rngMode).toBe(scenario.rngMode);
    expect(loaded?.seed).toBe(scenario.seed);
    expect(loaded?.patient.allergies).toEqual(['libital', 'epinephrine']);
    expect(loaded?.patient.chemicalAllergy).toBe(true);
    expect(loaded?.doses).toHaveLength(2);
    expect(loaded?.doses.map(({ id: _id, ...rest }) => rest)).toEqual(
      scenario.doses.map(({ id: _id, ...rest }) => rest),
    );
  });

  it('returns null when storage is empty', () => {
    const { storage } = createFakeStorage();
    expect(loadScenarioFromStorage(storage)).toBeNull();
  });

  it('returns null when storage contains a corrupted payload string', () => {
    const { storage, map } = createFakeStorage();
    map.set(SCENARIO_STORAGE_KEY, 'not!valid!payload');
    expect(loadScenarioFromStorage(storage)).toBeNull();

    map.set(SCENARIO_STORAGE_KEY, 'AQ_corrupted_truncated');
    expect(loadScenarioFromStorage(storage)).toBeNull();
  });

  it('silently handles storage exceptions without throwing', () => {
    const throwingStorage: StorageLike = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {
        throw new Error('SecurityError');
      },
    };
    const scenario: SimScenario = {
      patient: makeBasePatient({ tox: 20 }),
      doses: [],
      durationSeconds: 180,
      rngMode: 'expected',
      seed: 42,
    };

    expect(() => saveScenarioToStorage(scenario, throwingStorage)).not.toThrow();
    expect(saveScenarioToStorage(scenario, throwingStorage)).toBe(false);

    expect(() => loadScenarioFromStorage(throwingStorage)).not.toThrow();
    expect(loadScenarioFromStorage(throwingStorage)).toBeNull();

    expect(() => clearScenarioStorage(throwingStorage)).not.toThrow();
    expect(clearScenarioStorage(throwingStorage)).toBe(false);

    expect(saveScenarioToStorage(scenario, null)).toBe(false);
    expect(loadScenarioFromStorage(null)).toBeNull();
    expect(clearScenarioStorage(null)).toBe(false);
  });

  it('returns null after clearing stored scenario', () => {
    const { storage } = createFakeStorage();
    const scenario: SimScenario = {
      patient: makeBasePatient({ brute: 30, chemicalAllergy: true }),
      doses: [createDefaultDose(REAGENTS.aiuri)],
      durationSeconds: 120,
      rngMode: 'expected',
      seed: 42,
    };

    expect(saveScenarioToStorage(scenario, storage)).toBe(true);
    expect(loadScenarioFromStorage(storage)).not.toBeNull();

    expect(clearScenarioStorage(storage)).toBe(true);
    expect(loadScenarioFromStorage(storage)).toBeNull();
  });

  it('round-trips auto duration (0) and extended fixed duration (1200s)', () => {
    const { storage } = createFakeStorage();
    const autoScenario: SimScenario = {
      patient: makeBasePatient({ brute: 15 }),
      doses: [createDefaultDose(REAGENTS.libital)],
      durationSeconds: 0,
      rngMode: 'expected',
      seed: 42,
    };
    expect(saveScenarioToStorage(autoScenario, storage)).toBe(true);
    expect(loadScenarioFromStorage(storage)?.durationSeconds).toBe(0);

    const longScenario: SimScenario = {
      ...autoScenario,
      durationSeconds: 1200,
    };
    expect(saveScenarioToStorage(longScenario, storage)).toBe(true);
    expect(loadScenarioFromStorage(storage)?.durationSeconds).toBe(1200);
  });
});

describe('scenarioShare binary v1/v2/v3 encoding & URL sync', () => {
  it('encodes and decodes blank v3, legacy v2/v1 blank, and complex v3 scenarios cleanly', () => {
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
    const decodedLegacyV1Blank = decodeScenarioPayload('AQ');
    expect(decodedLegacyV1Blank.patient).toEqual(blank.patient);
    expect(decodedLegacyV1Blank.doses).toEqual([]);
    expect(decodedLegacyV1Blank.durationSeconds).toBe(180);

    const typical: SimScenario = {
      patient: makeBasePatient({ brute: 55, burn: 45, tox: 20, oxy: 15 }),
      doses: [
        makeShareDose('libital', 15, { method: 'PATCH', startTime: 0, purity: 1.0, groupId: 1 }),
        makeShareDose('lenturi', 15, { method: 'PATCH', startTime: 0, purity: 1.0, groupId: 1 }),
        makeShareDose('multiver', 10, { method: 'INGEST', startTime: 0, purity: 0.75 }),
      ],
      durationSeconds: 180,
      rngMode: 'expected',
      seed: 42,
    };
    expect(encodeScenarioPayload(typical).length).toBeLessThanOrEqual(32);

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
        makeShareDose('sal_acid', 15, { method: 'PATCH', startTime: 0, purity: 1.0, enabled: true, groupId: 1 }),
        makeShareDose('atropine', 10, { method: 'PATCH', startTime: 0, purity: 1.0, enabled: true, groupId: 1 }),
        makeShareDose('seiver', 10, { method: 'INJECT', startTime: 6, purity: 0.75, temp: 220, enabled: false }),
        makeShareDose('syriniver', 20, { method: 'IV_DRIP', startTime: 4, purity: 0.75, ivRate: 1.5, enabled: true, groupId: 3 }),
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

    const hashRead = tryReadScenarioFromHash(new URL(shareUrl).hash);
    expect(hashRead.error).toBeNull();
    expect(hashRead.scenario?.patient).toEqual(complex.patient);

    const fromBare = parseScenarioFromUrlOrText(complexPayload);
    expect(fromBare.patient.allergies).toEqual(['sal_acid', 'atropine']);

    const simRes = runSimulation(parsedFromFullUrl.patient, parsedFromFullUrl.doses, {
      durationSeconds: parsedFromFullUrl.durationSeconds,
      rngMode: parsedFromFullUrl.rngMode,
      seed: parsedFromFullUrl.seed,
    });
    expect(simRes.snapshots.length).toBeGreaterThan(10);
  });

  it('round-trips v3 groupId across all delivery methods and extended duration/startTime', () => {
    const ivCheck = decodeScenarioPayload(
      encodeScenarioPayload({
        ...createBlankScenario(),
        doses: [
          makeShareDose('salglu_solution', 50, { method: 'IV_DRIP', ivRate: 5, groupId: 7 }),
          makeShareDose('epinephrine', 15, { method: 'IV_DRIP', ivRate: 2.5 }),
          makeShareDose('multiver', 15, { method: 'INGEST', groupId: 2 }),
          makeShareDose('libital', 10, { method: 'INJECT', groupId: 4 }),
          makeShareDose('synthflesh', 15, { method: 'TOUCH', groupId: 5 }),
          makeShareDose('cryoxadone', 10, { method: 'VAPOR', groupId: 6 }),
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

    const extended: SimScenario = {
      patient: makeBasePatient({ brute: 25 }),
      doses: [makeShareDose('libital', 10, { startTime: 900, purity: 1.0 })],
      durationSeconds: 1200,
      rngMode: 'expected',
      seed: 42,
    };
    const decodedExt = decodeScenarioPayload(encodeScenarioPayload(extended));
    expect(decodedExt.durationSeconds).toBe(1200);
    expect(decodedExt.doses[0].startTime).toBe(900);
  });

  it('decodes non-blank legacy v1 and v2 payloads and migrates legacy patchGroup field', () => {
    // Legacy v1 non-blank payload: header=0x19 (v1 | hasPatient | hasDoses), pMask=0x01 (brute=30),
    // 1 dose: PATCH with patchGroup=2, libital (idx=0), volume=15 (0x1e)
    const legacyV1Payload = encodeRawBytes([0x19, 0x01, 0x3c, 0x01, 0x20, 0x00, 0x1e, 0x02]);
    const decodedV1 = decodeScenarioPayload(legacyV1Payload);
    expect(decodedV1.durationSeconds).toBe(180);
    expect(decodedV1.patient.brute).toBe(30);
    expect(decodedV1.doses).toHaveLength(1);
    expect(decodedV1.doses[0]).toMatchObject({
      reagentId: 'libital',
      method: 'PATCH',
      volume: 15,
      groupId: 2,
    });

    // Legacy v2 payload (PATCH with patchGroup=1, IV_DRIP with ivRate=1.5) decodes cleanly
    const legacyV2Payload = encodeRawBytes([0x12, 0x02, 0x20, 0x00, 0x1e, 0x01, 0x23, 0x24, 0x28, 0xad, 0x02]);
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
  });

  it('rejects malformed, truncated, unsupported-version, invalid-seed-flag, and unknown-reagent payloads', () => {
    const complexPayload = encodeScenarioPayload({
      patient: makeBasePatient({ brute: 40, burn: 20 }),
      doses: [makeShareDose('libital', 15)],
      durationSeconds: 180,
      rngMode: 'expected',
      seed: 42,
    });

    expect(tryReadScenarioFromHash('#s=invalid_payload!!!').error).toBeTruthy();
    expect(tryReadScenarioFromHash(`#s=${complexPayload.slice(0, -4)}`).error).toBeTruthy();
    expect(tryReadScenarioFromHash('#s=eyJ2IjoxfQ').error).toBeTruthy();

    // Unsupported version (version=7)
    expect(() => decodeScenarioPayload(encodeRawBytes([0x07]))).toThrow(/版本/);
    // Custom seed bit set without random mode bit
    expect(() => decodeScenarioPayload(encodeRawBytes([0x83]))).toThrow(/随机种子/);
    // Unknown reagent index (idx=9999)
    expect(() => decodeScenarioPayload(encodeRawBytes([0x13, 0x01, 0x01, 0x8f, 0x4e, 0x1e]))).toThrow(/未知的药品索引/);
  });

  it('returns clean pathname + search without hash for blank scenarios and decodable #s= for non-blank', () => {
    const blank = createBlankScenario();
    expect(getScenarioHistoryUrl(blank, { pathname: '/sim/', search: '?v=1' })).toBe('/sim/?v=1');

    const scenario: SimScenario = {
      patient: makeBasePatient({ brute: 42, burn: 15 }),
      doses: [createDefaultDose(REAGENTS.libital)],
      durationSeconds: 180,
      rngMode: 'expected',
      seed: 42,
    };
    const url = getScenarioHistoryUrl(scenario, { pathname: '/', search: '' });
    expect(url.startsWith('/#s=')).toBe(true);
    const { scenario: decoded, error } = tryReadScenarioFromHash(url.slice(1));
    expect(error).toBeNull();
    expect(decoded?.patient.brute).toBe(42);
    expect(decoded?.patient.burn).toBe(15);
    expect(decoded?.doses).toHaveLength(1);
    expect(decoded?.doses[0].reagentId).toBe('libital');
  });

  it('round-trips detailed clothingProtection config in #s= hash while preserving simple default', () => {
    const scenario: SimScenario = {
      patient: makeBasePatient({
        touchProtection: 0.25,
        clothingProtection: {
          mode: 'detailed',
          zones: { head: 'none', chest: 'acidproof', arms: 'normal', legs: 'normal' },
          integrity: 150,
        },
      }),
      doses: [createDefaultDose(REAGENTS.acid)],
      durationSeconds: 0,
      rngMode: 'expected',
      seed: 42,
    };
    const url = getScenarioHistoryUrl(scenario, { pathname: '/', search: '' });
    const { scenario: decoded, error } = tryReadScenarioFromHash(url.slice(1));
    expect(error).toBeNull();
    expect(decoded?.patient.clothingProtection).toEqual({
      mode: 'detailed',
      zones: { head: 'none', chest: 'acidproof', arms: 'normal', legs: 'normal' },
      integrity: 150,
    });
    expect(decoded?.doses[0].reagentId).toBe('acid');
  });
});
