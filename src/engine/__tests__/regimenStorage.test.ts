import { describe, expect, it } from 'vitest';
import { DOSE_BOUNDS, MAX_DURATION_SECONDS } from '../constants';
import { REAGENTS } from '../reagents';
import { formatRegimenPlainText } from '../regimenRecipe';
import {
  buildDefaultRegimenName,
  cloneRegimenDoses,
  cloneRegimenDosesForAppend,
  createDefaultDose,
  createOrUpdateSavedRegimen,
  ensureDoseGroups,
  parseRegimensJson,
  sanitizeDoseEvent,
  serializeRegimensJson,
} from '../regimenStorage';
import type { DoseEvent } from '../types';

let seq = 0;

function makeDose(reagentId: string, volume: number, overrides: Partial<DoseEvent> = {}): DoseEvent {
  seq += 1;
  return {
    id: `reg-test-${seq}-${reagentId}`,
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

describe('regimenRecipe (formatRegimenPlainText)', () => {
  it('exports 1:1 WYSIWYG single-step and multi-step recipes with conditional timestamps and container notes', () => {
    const singleStepDoses: DoseEvent[] = [
      makeDose('libital', 15, { method: 'PATCH', startTime: 0, purity: 1.0, groupId: 1, enabled: true }),
      makeDose('lenturi', 15, { method: 'PATCH', startTime: 0, purity: 1.0, groupId: 1, enabled: true }),
      makeDose('multiver', 15, { method: 'INGEST', startTime: 0, purity: 0.75, groupId: 2, enabled: true }),
      makeDose('salglu_solution', 30, { method: 'INGEST', startTime: 0, purity: 1.0, groupId: 2, enabled: true }),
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

    const singleCompact = formatRegimenPlainText(singleStepDoses, { format: 'compact' });
    expect(singleCompact).not.toContain('t=');
    expect(singleCompact).toContain('[复合贴片#1 30/40u]');
    expect(singleCompact).toContain('[复合药丸#2 45/50u]');

    // Legacy ungrouped doses normalize into separate 1-drug containers 1:1 rather than bin-packing
    const legacyUngrouped = formatRegimenPlainText(
      [
        makeDose('libital', 15, { method: 'PATCH', startTime: 0, purity: 1.0 }),
        makeDose('lenturi', 15, { method: 'PATCH', startTime: 0, purity: 1.0 }),
      ],
      { format: 'multiline' },
    );
    expect(legacyUngrouped).toContain('贴片 #1（15/40u）：利比特 15u（100%）');
    expect(legacyUngrouped).toContain('贴片 #2（15/40u）：伦图里 15u（100%）');

    // Multi-step plan + explicit container groups + disabled toggle
    const multiStepDoses: DoseEvent[] = [
      makeDose('penthrite', 10, { method: 'PATCH', startTime: 0, purity: 0.75, groupId: 3, enabled: true }),
      makeDose('epinephrine', 10, { method: 'PATCH', startTime: 0, purity: 1.0, groupId: 4, enabled: true }),
      makeDose('seiver', 10, { method: 'INJECT', startTime: 8, purity: 0.75, temp: 220, groupId: 5, enabled: true }),
      makeDose('syriniver', 20, { method: 'IV_DRIP', startTime: 8, purity: 0.75, ivRate: 1.5, groupId: 6, enabled: true }),
      makeDose('salglu_solution', 60, { method: 'IV_DRIP', startTime: 10, purity: 1.0, ivRate: 2.5, groupId: 1, enabled: true }),
      makeDose('atropine', 20, { method: 'IV_DRIP', startTime: 10, purity: 1.0, ivRate: 2.5, groupId: 1, enabled: true }),
      makeDose('libital', 15, { method: 'PATCH', startTime: 12, purity: 1.0, groupId: 2, enabled: true }),
      makeDose('aiuri', 15, { method: 'PATCH', startTime: 12, purity: 1.0, groupId: 2, enabled: true }),
      makeDose('lenturi', 12, { method: 'INGEST', startTime: 4, purity: 0.85, groupId: 7, enabled: false }),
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

    // Explicit INGEST, INJECT over-syringe note, and incompatible container warning
    const explicitPillAndInject = formatRegimenPlainText(
      [
        makeDose('multiver', 25, { method: 'INGEST', purity: 1.0, groupId: 1 }),
        makeDose('nutriment', 20, { method: 'INGEST', purity: 1.0, groupId: 1 }),
        makeDose('libital', 10, { method: 'INJECT', purity: 1.0, groupId: 2 }),
        makeDose('lenturi', 10, { method: 'INJECT', purity: 1.0, groupId: 2 }),
        makeDose('penthrite', 5, { method: 'PATCH', purity: 1.0, groupId: 3 }),
        makeDose('epinephrine', 5, { method: 'PATCH', purity: 1.0, groupId: 3 }),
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
});

describe('regimenStorage', () => {
  it('ensures every dose belongs to a group and remaps colliding groupIds on append', () => {
    const normalized = ensureDoseGroups([
      makeDose('libital', 15),
      makeDose('lenturi', 15, { groupId: 2 }),
      makeDose('sal_acid', 15),
    ]);
    expect(normalized.map((d) => d.groupId)).toEqual([1, 2, 3]);

    const existing = [
      makeDose('libital', 15, { groupId: 1 }),
      makeDose('lenturi', 15, { groupId: 1 }),
    ];
    const incoming = [
      makeDose('sal_acid', 15, { groupId: 1 }),
      makeDose('aiuri', 15, { groupId: 1 }),
      makeDose('probital', 15, { method: 'INGEST', groupId: 3 }),
    ];
    const appended = cloneRegimenDosesForAppend(incoming, existing);
    expect(appended.map((d) => d.groupId)).toEqual([2, 2, 3]);
    expect(appended[0].id).not.toBe(incoming[0].id);
  });

  it('saves, overwrites, clones with fresh IDs, and sets default dose presets', () => {
    const initialDoses = [
      makeDose('libital', 15, { purity: 0.75 }),
      makeDose('lenturi', 15, { purity: 0.75 }),
    ];

    const firstSave = createOrUpdateSavedRegimen([], '', initialDoses);
    expect(firstSave.list.length).toBe(1);
    expect(firstSave.saved.name).toBe('利比特 + 伦图里');
    expect(firstSave.saved.doses.length).toBe(2);

    const updatedDoses = [makeDose('sal_acid', 20, { purity: 1.0 })];
    const overwritten = createOrUpdateSavedRegimen(firstSave.list, '利比特 + 伦图里', updatedDoses);
    expect(overwritten.list.length).toBe(1);
    expect(overwritten.saved.id).toBe(firstSave.saved.id);
    expect(overwritten.saved.doses[0].reagentId).toBe('sal_acid');

    const clonedA = cloneRegimenDoses(overwritten.saved.doses);
    const clonedB = cloneRegimenDoses(overwritten.saved.doses);
    expect(clonedA[0].id).not.toBe(clonedB[0].id);

    const overwriteById = createOrUpdateSavedRegimen(
      overwritten.list,
      '外伤方案',
      [makeDose('oxandrolone', 18)],
      firstSave.saved.id,
    );
    expect(overwriteById.saved.id).toBe(firstSave.saved.id);
    expect(overwriteById.saved.name).toBe('外伤方案');
    expect(overwriteById.saved.doses[0].reagentId).toBe('oxandrolone');

    // Default dose presets: 100% purity, INGEST for probital, 5u for syriniver, PATCH for others
    expect(createDefaultDose(REAGENTS.synthflesh)).toMatchObject({ method: 'PATCH', purity: 1, volume: 15 });
    expect(createDefaultDose(REAGENTS.probital)).toMatchObject({ method: 'INGEST', purity: 1, volume: 15 });
    expect(createDefaultDose(REAGENTS.syriniver)).toMatchObject({ method: 'PATCH', purity: 1, volume: 5 });
    expect(createDefaultDose(REAGENTS.libital)).toMatchObject({ method: 'PATCH', purity: 1, volume: 15 });
  });

  it('imports and exports all 4 supported JSON shapes and rejects malformed or empty JSON', () => {
    const saved = createOrUpdateSavedRegimen([], '急救包', [makeDose('sal_acid', 20, { purity: 1.0 })]);

    // 1. Versioned envelope { version: 1, regimens }
    const reimported = parseRegimensJson(serializeRegimensJson(saved.list));
    expect(reimported).toHaveLength(1);
    expect(reimported[0].name).toBe('急救包');
    expect(reimported[0].doses[0].reagentId).toBe('sal_acid');

    // 2. SavedRegimen[] array
    const fromRegimenArray = parseRegimensJson(
      JSON.stringify([
        { name: '方案A', doses: [{ reagentId: 'libital', volume: 15 }] },
        { name: '空方案', doses: [{ reagentId: 'nonexistent', volume: 10 }] },
      ]),
    );
    expect(fromRegimenArray).toHaveLength(1);
    expect(fromRegimenArray[0].name).toBe('方案A');

    // 3. Single SavedRegimen object
    const fromSingleRegimen = parseRegimensJson(
      JSON.stringify({ name: '单方案', doses: [{ reagentId: 'aiuri', volume: 12 }] }),
    );
    expect(fromSingleRegimen).toHaveLength(1);
    expect(fromSingleRegimen[0].name).toBe('单方案');
    expect(fromSingleRegimen[0].doses[0].reagentId).toBe('aiuri');

    // 4. Raw DoseEvent[] array with invalid reagent filtering
    const fromRawArray = parseRegimensJson(
      JSON.stringify([
        { reagentId: 'oxandrolone', volume: 18, method: 'INJECT', purity: 1 },
        { reagentId: 'unknown_fake_chem', volume: 10 },
      ]),
    );
    expect(fromRawArray).toHaveLength(1);
    expect(fromRawArray[0].doses).toHaveLength(1);
    expect(fromRawArray[0].doses[0].reagentId).toBe('oxandrolone');

    // Invalid JSON and empty/unknown-only payloads throw descriptive errors
    expect(() => parseRegimensJson('{not json')).toThrow(/JSON 格式无效/);
    expect(() => parseRegimensJson(JSON.stringify([{ reagentId: 'fake_only', volume: 5 }]))).toThrow(/未在 JSON 中找到/);
    expect(() => parseRegimensJson(JSON.stringify({ regimens: [] }))).toThrow(/未在 JSON 中找到/);
  });

  it('clamps out-of-range fields in sanitizeDoseEvent and formats default names cleanly', () => {
    const clamped = sanitizeDoseEvent({
      reagentId: 'libital',
      method: 'BOGUS_METHOD',
      volume: 9999,
      purity: -5,
      startTime: 99999,
      temp: -50,
      ivRate: 0.01,
      groupId: 999,
    });
    expect(clamped).toMatchObject({
      reagentId: 'libital',
      method: 'INJECT',
      volume: DOSE_BOUNDS.volume.max,
      purity: DOSE_BOUNDS.purity.min,
      startTime: MAX_DURATION_SECONDS,
      temp: DOSE_BOUNDS.temp.min,
      ivRate: DOSE_BOUNDS.ivRate.min,
    });
    expect(clamped?.groupId).toBeUndefined();
    expect(sanitizeDoseEvent(null)).toBeNull();
    expect(sanitizeDoseEvent({ reagentId: 'unknown' })).toBeNull();

    expect(buildDefaultRegimenName([])).toBe('空给药方案');
    expect(
      buildDefaultRegimenName([
        makeDose('libital', 10),
        makeDose('lenturi', 10),
        makeDose('aiuri', 10),
        makeDose('multiver', 10),
      ]),
    ).toBe('利比特 + 伦图里 + 艾尤里 等4项');
    // Falls back to disabled doses when none are enabled
    expect(buildDefaultRegimenName([makeDose('libital', 10, { enabled: false })])).toBe('利比特');
  });
});
