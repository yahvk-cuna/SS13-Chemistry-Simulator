import { describe, expect, it } from 'vitest';
import {
  crossCheckExpectedVsActual,
  diffSmokeBaselines,
  type SmokeConditionFingerprint,
  type SmokeSnapshot,
} from '../../../scripts/baseline-lib';
import {
  evalSimpleNumericExpr,
  hashDmProcBody,
  isPathInTypecache,
  parseAllergyBlacklist,
  parseDmMacros,
  parseDmReagentFiles,
  resolveDmReagent,
} from '../../../scripts/upstream-dm-parser';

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
