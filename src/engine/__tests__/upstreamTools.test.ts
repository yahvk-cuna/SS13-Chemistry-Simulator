import { describe, expect, it } from 'vitest';
import {
  crossCheckExpectedVsActual,
  diffSmokeBaselines,
  type SmokeConditionFingerprint,
  type SmokeSnapshot,
} from '../../../scripts/baseline-lib';
import {
  formatLookupOutput,
  lookupTerm,
  type I18nCatalog,
} from '../../../scripts/lookup-i18n-lib';
import {
  compareDeclarativeFields,
  formatAuditReportMarkdown,
  type UpstreamAuditReport,
} from '../../../scripts/upstream-audit-lib';
import {
  evalSimpleNumericExpr,
  hashDmProcBody,
  isPathInTypecache,
  parseAllergyBlacklist,
  parseDmMacros,
  parseDmReagentFiles,
  resolveDmReagent,
  type ResolvedDmReagent,
} from '../../../scripts/upstream-dm-parser';
import { REAGENTS } from '../reagents';

function makeFp(hp: number, liver = 0): SmokeConditionFingerprint {
  return {
    hp,
    stat: 'STABLE',
    brute: 100 - hp,
    burn: 0,
    tox: 0,
    oxy: 0,
    blood: 560,
    peakLiver: liver,
    peakHeart: 0,
    peakLungs: 0,
    peakBrain: 0,
    remVol: 0,
    od: [],
    inv: false,
  };
}

function makeSmokeEntry(hp: number, liver = 0) {
  return {
    normal: makeFp(hp, liver),
    low_purity: makeFp(hp, liver),
    od: makeFp(hp, liver),
    dead: makeFp(-100, liver),
    stasis: makeFp(hp, liver),
  };
}

describe('upstream DM parser & proc fingerprinter', () => {
  it('folds comments, whitespace, and LANG() i18n keys when hashing DM procs', () => {
    const v1 = `
/datum/reagent/medicine/foo/on_mob_life(mob/living/carbon/M, dt, ratio)
\t// old comment
\tM.adjust_brute_loss(-2 * ratio * dt)
\tto_chat(M, span_notice(LANG("datum.1111111111111111", null)))
`;
    const v2 = `
/datum/reagent/medicine/foo/on_mob_life(mob/living/carbon/M, dt, ratio)
\t/* reformatted block comment */
\tM.adjust_brute_loss(-2 *   ratio * dt)

\tto_chat(M, span_notice(LANG("datum.9999999999999999", null)))
`;
    const v3 = `
/datum/reagent/medicine/foo/on_mob_life(mob/living/carbon/M, dt, ratio)
\tM.adjust_brute_loss(-3 * ratio * dt)
\tto_chat(M, span_notice(LANG("datum.9999999999999999", null)))
`;

    expect(hashDmProcBody(v1)).toBe(hashDmProcBody(v2));
    expect(hashDmProcBody(v1)).not.toBe(hashDmProcBody(v3));
  });

  it('merges ancestry vars, New() chemical_flags |=, modular overrides, and flags complex expressions', () => {
    const macros = parseDmMacros([
      '#define REAGENTS_METABOLISM 0.2',
      '#define REAGENT_STANDARD_PURITY 0.75',
    ]);
    expect(evalSimpleNumericExpr('0.5 * REAGENTS_METABOLISM', macros)).toMatchObject({
      ok: true,
      value: 0.1,
    });
    expect(evalSimpleNumericExpr('rand(1, 5) * REAGENTS_METABOLISM', macros).ok).toBe(false);

    const parsed = parseDmReagentFiles([
      {
        relPath: 'base.dm',
        content: `
/datum/reagent
\tvar/metabolization_rate = REAGENTS_METABOLISM
\tvar/ph = 7
\tvar/overdose_threshold = 0
\tvar/purity = 1
\tvar/creation_purity = 1
\tvar/inverse_chem_val = 0.25
\tvar/inverse_chem = /datum/reagent/inverse
\tvar/penetrates_skin = VAPOR
\tvar/chemical_flags = NONE

/datum/reagent/medicine
\tabstract_type = /datum/reagent/medicine

/datum/reagent/medicine/New()
\t. = ..()
\tchemical_flags |= REAGENT_REVERSE_METABOLISM

/datum/reagent/medicine/c2
\tabstract_type = /datum/reagent/medicine/c2
\tmetabolization_rate = 0.5 * REAGENTS_METABOLISM
\tpurity = REAGENT_STANDARD_PURITY
\tcreation_purity = REAGENT_STANDARD_PURITY

/datum/reagent/medicine/c2/demo
\tname = "Demo"
\tph = 6.5
\toverdose_threshold = 20
\tchemical_flags = REAGENT_CAN_BE_SYNTHESIZED

/datum/reagent/medicine/c2/demo/on_mob_life(M, dt, ratio)
\tM.adjust_brute_loss(-1 * ratio * dt)
`,
      },
      {
        relPath: 'modular_skyrat/override.dm',
        content: `
/datum/reagent/medicine/c2/demo/expose_mob(M, methods, vol)
\tM.adjust_burn_loss(-vol)
`,
      },
    ]);

    const resolved = resolveDmReagent('/datum/reagent/medicine/c2/demo', parsed, macros);
    expect(resolved).not.toBeNull();
    expect(resolved!.metabolizationRate).toMatchObject({ ok: true, value: 0.1 });
    expect(resolved!.purity).toMatchObject({ ok: true, value: 0.75 });
    expect(resolved!.chemicalFlags).toContain('REAGENT_REVERSE_METABOLISM');
    expect(resolved!.chemicalFlags).toContain('REAGENT_CAN_BE_SYNTHESIZED');
    expect(resolved!.overrideFiles).toEqual(['modular_skyrat/override.dm']);
    expect(resolved!.procHashes.on_mob_life).toBeTruthy();
    expect(resolved!.procHashes.expose_mob).toBeTruthy();
  });

  it('parses allergy_reagent_blacklist typecache prefixes accurately', () => {
    const src = `
GLOBAL_LIST_INIT(allergy_reagent_blacklist, typecacheof(list(
\t/datum/reagent/medicine/epinephrine,
\t/datum/reagent/medicine/c2,
)))
`;
    const list = parseAllergyBlacklist(src);
    expect(list).toEqual(['/datum/reagent/medicine/c2', '/datum/reagent/medicine/epinephrine']);
    expect(isPathInTypecache('/datum/reagent/medicine/c2/libital', list)).toBe(true);
    expect(isPathInTypecache('/datum/reagent/medicine/epinephrine', list)).toBe(true);
    expect(isPathInTypecache('/datum/reagent/medicine/sal_acid', list)).toBe(false);
  });
});

describe('baseline diff clustering & E-vs-A cross-check', () => {
  it('clusters uniform drifts (>=3 reagents) and separates individual outliers', () => {
    const saved: SmokeSnapshot = {
      a: makeSmokeEntry(80, 0),
      b: makeSmokeEntry(80, 0),
      c: makeSmokeEntry(80, 0),
      outlier_x: makeSmokeEntry(80, 0),
      unchanged: makeSmokeEntry(80, 0),
    };
    const current: SmokeSnapshot = {
      a: makeSmokeEntry(80, 0.5),
      b: makeSmokeEntry(80, 0.5),
      c: makeSmokeEntry(80, 0.5),
      outlier_x: makeSmokeEntry(90, 0),
      unchanged: makeSmokeEntry(80, 0),
    };

    const diff = diffSmokeBaselines(saved, current, 3);
    expect(diff.totalDrifted).toBe(4);
    expect(diff.clusters).toHaveLength(1);
    expect(diff.clusters[0].count).toBe(3);
    expect(diff.clusters[0].reagentIds).toEqual(['a', 'b', 'c']);
    expect(diff.outliers.map((o) => o.reagentId)).toEqual(['outlier_x']);
  });

  it('computes A∩E, A-E (unexpected), and E-A (expected unchanged) accurately', () => {
    const cc = crossCheckExpectedVsActual(['libital', 'aiuri', 'prohol'], ['libital', 'sal_acid']);
    expect(cc.inBoth).toEqual(['libital']);
    expect(cc.unexpectedDrift).toEqual(['sal_acid']);
    expect(cc.expectedUnchanged).toEqual(['aiuri', 'prohol']);
  });
});

describe('upstream i18n lookup & audit report helpers', () => {
  it('resolves upstream i18n lookup priority, two-hop datum hashes, notes, and fuzzy fallback', () => {
    const catalog: I18nCatalog = {
      glossary: {
        Syriniver: { zh: '木泰尔', note: '试剂名，勿另创音译' },
        Stasis: '静滞',
      },
      tgui: {
        Stasis: '静滞',
      },
      datum: {
        en: { 'datum.318efdb9335406cd': 'Syriniver' },
        zh: { 'datum.318efdb9335406cd': '木泰尔' },
      },
      healthScan: {
        'Minor Damage': '轻微损伤',
      },
      obj: {
        en: { 'obj.834f4e416479629a': 'syriniver bottle' },
        zh: { 'obj.834f4e416479629a': '木泰尔瓶' },
      },
      typeVars: {
        name: { '/obj/item/reagent_containers/cup/bottle/syriniver': 'obj.834f4e416479629a' },
      },
    };

    const exact = lookupTerm(catalog, 'syriniver');
    expect(exact.usedFuzzyFallback).toBe(false);
    expect(exact.groups.map((g) => g.source)).toEqual([
      'glossary.zh-Hans.json',
      'en+zh-Hans/datum.json',
    ]);
    expect(exact.groups[0].hits[0]).toMatchObject({
      en: 'Syriniver',
      zh: '木泰尔',
      note: '试剂名，勿另创音译',
    });
    expect(exact.groups[1].hits[0]).toMatchObject({
      en: 'Syriniver',
      zh: '木泰尔',
      key: 'datum.318efdb9335406cd',
    });

    const fuzzyFallback = lookupTerm(catalog, 'bottle/syriniver');
    expect(fuzzyFallback.usedFuzzyFallback).toBe(true);
    expect(fuzzyFallback.groups.some((g) => g.source === 'type_vars.json')).toBe(true);

    const rendered = formatLookupOutput([exact]);
    expect(rendered).toContain('[P1] glossary.zh-Hans.json');
    expect(rendered).toContain('note: 试剂名，勿另创音译');
  });

  it('compares declarative fields, respects intentionalDiffs, flags unresolved expressions, and formats audit markdown', () => {
    const def = REAGENTS.libital;
    const dmMatch: ResolvedDmReagent = {
      typePath: '/datum/reagent/medicine/c2/libital',
      file: 'code/modules/reagents/chemistry/reagents/medicine_reagents.dm',
      overrideFiles: [],
      isAbstract: false,
      name: 'Libital',
      color: def.color,
      metabolizationRate: { ok: true, value: def.metabolizationRate, raw: String(def.metabolizationRate) },
      overdoseThreshold: { ok: true, value: def.overdoseThreshold, raw: String(def.overdoseThreshold) },
      ph: { ok: true, value: def.ph, raw: String(def.ph) },
      purity: { ok: true, value: def.defaultPurity, raw: String(def.defaultPurity) },
      creationPurity: { ok: true, value: def.defaultPurity, raw: String(def.defaultPurity) },
      inverseChemVal: { ok: true, value: def.inverseChemVal, raw: String(def.inverseChemVal) },
      inverseChemPath: '/datum/reagent/inverse/libitoil',
      inverseChemRaw: '/datum/reagent/inverse/libitoil',
      toxpwr: null,
      liverDamageMultiplier: null,
      penetratesSkin: 'VAPOR',
      chemicalFlags: ['REAGENT_REVERSE_METABOLISM'],
      selfConsuming: Boolean(def.selfConsuming),
      procHashes: {},
      procDetails: {},
      unresolvedFields: [],
    };
    const pathToLocalId = new Map<string, string>([
      ['/datum/reagent/inverse/libitoil', 'libitoil'],
    ]);
    const blacklist = ['/datum/reagent/medicine/c2'];

    const clean = compareDeclarativeFields(def, dmMatch, blacklist, pathToLocalId);
    expect(clean.mismatches).toEqual([]);
    expect(clean.needsAiRead).toEqual([]);

    // Drift in OD, deadProcess flag, skin penetration, allergy blacklist, plus unresolved expression
    const dmDrifted: ResolvedDmReagent = {
      ...dmMatch,
      overdoseThreshold: { ok: true, value: def.overdoseThreshold + 5, raw: String(def.overdoseThreshold + 5) },
      ph: { ok: false, raw: 'rand(4, 6)' },
      penetratesSkin: 'TOUCH|VAPOR',
      chemicalFlags: ['REAGENT_REVERSE_METABOLISM', 'REAGENT_DEAD_PROCESS'],
      inverseChemRaw: 'null',
      inverseChemPath: null,
      unresolvedFields: [{ field: 'ph', raw: 'rand(4, 6)' }],
    };

    // Pass a non-empty blacklist excluding libital so allergyBlacklist drift check executes
    const driftedBlacklist = ['/datum/reagent/medicine/epinephrine'];
    const drifted = compareDeclarativeFields(def, dmDrifted, driftedBlacklist, pathToLocalId);
    expect(drifted.mismatches.map((m) => m.field)).toEqual(
      expect.arrayContaining([
        'overdoseThreshold',
        'deadProcess',
        'penetratesSkin',
        'allergyBlacklist',
        'inverseChemVal',
      ]),
    );
    expect(drifted.needsAiRead).toEqual([{ field: 'ph', raw: 'rand(4, 6)' }]);

    // intentionalDiffs suppresses documented divergences
    const suppressed = compareDeclarativeFields(def, dmDrifted, driftedBlacklist, pathToLocalId, {
      overdoseThreshold: 'intentional',
      ph: 'intentional',
      deadProcess: 'intentional',
      penetratesSkin: 'intentional',
      allergyBlacklist: 'intentional',
      inverseChemVal: 'intentional',
    });
    expect(suppressed.mismatches).toEqual([]);
    expect(suppressed.needsAiRead).toEqual([]);

    // formatAuditReportMarkdown renders clean and issue reports accurately
    const cleanReport: UpstreamAuditReport = {
      manifestBaseCommit: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      upstreamHeadCommit: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      upstreamHeadDate: '2026-12-13',
      p0CoreChanges: [],
      p3AddedUpstreamPaths: [],
      p3RemovedReagentIds: [],
      expectedAffectedIds: [],
      tasks: [],
      hasIssues: false,
    };
    expect(formatAuditReportMarkdown(cleanReport)).toContain('STATUS: CLEAN');

    const issueReport: UpstreamAuditReport = {
      ...cleanReport,
      p0CoreChanges: [{ file: 'code/modules/reagents/chemistry/reagents.dm', status: 'M', statSummary: '1 file changed' }],
      p3AddedUpstreamPaths: [{ typePath: '/datum/reagent/medicine/new_chem', file: 'med.dm', name: 'New Chem' }],
      p3RemovedReagentIds: ['old_chem'],
      expectedAffectedIds: ['libital'],
      tasks: [
        {
          reagentId: 'libital',
          zhName: '利比特',
          enName: 'Libital',
          typePath: dmDrifted.typePath,
          upstreamFiles: [dmDrifted.file],
          localLineRange: { start: 100, end: 150 },
          shareSlotIndex: 0,
          coupledSets: {
            inverseChemId: 'libitoil',
            inAllergyBlacklist: true,
            inPurityDependent: true,
            inStomachFood: false,
          },
          procChanges: [
            {
              proc: 'on_mob_life',
              status: 'changed',
              previousHash: 'old',
              currentHash: 'new',
              files: [dmDrifted.file],
              snippet: '// diff snippet',
            },
          ],
          fieldMismatches: drifted.mismatches,
          needsAiRead: drifted.needsAiRead,
          i18nSuggestion: {
            currentZhName: '利比特',
            upstreamTopZh: '利比特',
            upstreamSource: 'glossary.zh-Hans.json',
            drifted: false,
          },
          missingInUpstream: false,
        },
      ],
      hasIssues: true,
    };
    const md = formatAuditReportMarkdown(issueReport);
    expect(md).toContain('P0 Core Engine');
    expect(md).toContain('P3 Unmapped Upstream');
    expect(md).toContain('P3 Built-in Reagents Missing');
    expect(md).toContain('### libital (利比特 / Libital)');
    expect(md).toContain('NEEDS_AI_READ');
    expect(md).toContain('Proc hash changes:');
  });
});
