import { resolve } from 'node:path';
import { REAGENT_LIST } from '../src/engine/reagents';
import { makeBasePatient } from '../src/engine/scenarioShare';
import { runSimulation } from '../src/engine/simulator';
import type { DoseEvent, MobStat, PatientConfig, ReagentDef, SimResult, SimStopReason } from '../src/engine/types';
import { ROOT_DIR, readJsonOrEmpty } from './cli-utils';

export type SmokeConditionName = 'normal' | 'low_purity' | 'od' | 'dead' | 'stasis';

export const SMOKE_CONDITIONS: readonly SmokeConditionName[] = [
  'normal',
  'low_purity',
  'od',
  'dead',
  'stasis',
] as const;

export interface SmokeConditionFingerprint {
  hp: number;
  stat: MobStat;
  brute: number;
  burn: number;
  tox: number;
  oxy: number;
  blood: number;
  peakLiver: number;
  peakHeart: number;
  peakLungs: number;
  peakBrain: number;
  remVol: number;
  od: string[];
  inv: boolean;
}

export type SmokeSnapshot = Record<string, Record<SmokeConditionName, SmokeConditionFingerprint>>;

export interface InteractionFingerprint {
  stopReason: SimStopReason;
  endTime: number;
  finalHealth: number;
  finalStat: MobStat;
  husked: boolean;
  woundsRemaining: number;
  netBrute: number;
  netBurn: number;
  netTox: number;
  netOxy: number;
  peakLiver: number;
  peakHeart: number;
  peakLungs: number;
  peakBrain: number;
  triggeredODs: string[];
  triggeredAllergies: string[];
  triggeredDangerReactions: string[];
}

export type InteractionSnapshot = Record<string, InteractionFingerprint>;

export interface FieldDelta {
  field: string;
  before: number | string | boolean | string[];
  after: number | string | boolean | string[];
  delta?: number;
}

export interface ReagentSmokeDrift {
  reagentId: string;
  status: 'added' | 'removed' | 'changed';
  conditions: Partial<Record<SmokeConditionName, FieldDelta[]>>;
  signature: string;
}

export interface DriftCluster {
  signature: string;
  count: number;
  reagentIds: string[];
}

export interface SmokeDiffReport {
  changedReagentIds: string[];
  addedReagentIds: string[];
  removedReagentIds: string[];
  clusters: DriftCluster[];
  outliers: ReagentSmokeDrift[];
  totalDrifted: number;
}

export interface InteractionDrift {
  scenarioId: string;
  status: 'added' | 'removed' | 'changed';
  deltas: FieldDelta[];
}

export interface ExpectedVsActualReport {
  expected: string[];
  actual: string[];
  inBoth: string[]; // A ∩ E
  unexpectedDrift: string[]; // A - E
  expectedUnchanged: string[]; // E - A
}

function r2(n: number): number {
  const rounded = Math.round(n * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function makeDose(
  reagentId: string,
  volume: number,
  purity: number,
  overrides: Partial<DoseEvent> = {},
): DoseEvent {
  return {
    id: `base-${reagentId}-${overrides.groupId ?? 1}`,
    reagentId,
    volume,
    method: 'INJECT',
    startTime: 0,
    purity,
    temp: 300,
    ivRate: 5,
    enabled: true,
    groupId: 1,
    ...overrides,
  };
}

function peakOrgan(res: SimResult, slot: 'liver' | 'heart' | 'lungs' | 'brain'): number {
  let peak = 0;
  for (const s of res.snapshots) {
    const dmg = s.organs[slot].damage;
    if (dmg > peak) peak = dmg;
  }
  return r2(peak);
}

function summarizeSmokeRun(def: ReagentDef, res: SimResult): SmokeConditionFingerprint {
  const last = res.snapshots[res.snapshots.length - 1];
  const remVol =
    last.bloodReagents.reduce((acc, r) => acc + r.volume, 0) +
    last.stomachReagents.reduce((acc, r) => acc + r.volume, 0);
  const invId = def.inverseChemId;
  const invSeen = invId
    ? res.reagentsSeen.includes(invId) ||
      res.snapshots.some((s) => s.bloodReagents.some((r) => r.id === invId))
    : false;

  return {
    hp: r2(last.health),
    stat: last.stat,
    brute: r2(last.brute),
    burn: r2(last.burn),
    tox: r2(last.tox),
    oxy: r2(last.oxy),
    blood: r2(last.bloodVolume),
    peakLiver: peakOrgan(res, 'liver'),
    peakHeart: peakOrgan(res, 'heart'),
    peakLungs: peakOrgan(res, 'lungs'),
    peakBrain: peakOrgan(res, 'brain'),
    remVol: r2(remVol),
    od: [...res.summary.triggeredODs].sort(),
    inv: invSeen,
  };
}

export function computeSmokeForReagent(def: ReagentDef): Record<SmokeConditionName, SmokeConditionFingerprint> {
  const run = (patient: PatientConfig, volume: number, purity: number, durationSeconds: number) =>
    summarizeSmokeRun(
      def,
      runSimulation(patient, [makeDose(def.id, volume, purity)], {
        durationSeconds,
        rngMode: 'expected',
        seed: 42,
      }),
    );

  const lowPurity =
    def.inverseChemVal > 0 ? Math.max(0.05, Number((def.inverseChemVal - 0.1).toFixed(2))) : 0.2;
  // Syriniver converts 80% into Musiver on injection in a healthy liver, so scale dose 5x to reach OD
  const odVol =
    def.overdoseThreshold > 0
      ? def.id === 'syriniver'
        ? def.overdoseThreshold * 5 + 10
        : def.overdoseThreshold + 10
      : 40;

  return {
    normal: run(makeBasePatient({ brute: 40, burn: 40, tox: 20, oxy: 20 }), 15, def.defaultPurity, 30),
    low_purity: run(makeBasePatient({ brute: 30, burn: 30, tox: 15, oxy: 15 }), 15, lowPurity, 30),
    od: run(makeBasePatient({ brute: 20, burn: 20, tox: 10, oxy: 10 }), odVol, def.defaultPurity, 30),
    dead: run(makeBasePatient({ brute: 120, burn: 100 }), 15, def.defaultPurity, 20),
    stasis: run(makeBasePatient({ brute: 40, burn: 40, inStasis: true }), 15, def.defaultPurity, 20),
  };
}

export function computeSmokeSnapshot(reagents: readonly ReagentDef[] = REAGENT_LIST): SmokeSnapshot {
  const out: SmokeSnapshot = {};
  for (const def of reagents) {
    out[def.id] = computeSmokeForReagent(def);
  }
  return out;
}

interface InteractionScenarioDef {
  id: string;
  patient: PatientConfig;
  doses: DoseEvent[];
  durationSeconds: number;
  rngMode: 'expected' | 'random';
  seed: number;
}

export function getInteractionScenarios(): InteractionScenarioDef[] {
  return [
    {
      id: 'combo_patch_and_iv',
      patient: makeBasePatient({ brute: 65, burn: 55, tox: 15, oxy: 20 }),
      doses: [
        makeDose('libital', 15, 1.0, { id: 'i1', method: 'PATCH', groupId: 1 }),
        makeDose('aiuri', 15, 1.0, { id: 'i2', method: 'PATCH', groupId: 1 }),
        makeDose('probital', 10, 1.0, { id: 'i3', method: 'INGEST', groupId: 2 }),
        makeDose('sal_acid', 15, 1.0, { id: 'i4', method: 'IV_DRIP', ivRate: 4, groupId: 3 }),
        makeDose('oxandrolone', 15, 1.0, { id: 'i5', method: 'IV_DRIP', ivRate: 4, groupId: 3 }),
      ],
      durationSeconds: 0,
      rngMode: 'expected',
      seed: 42,
    },
    {
      id: 'in_body_reactions',
      patient: makeBasePatient({ brute: 45, burn: 20 }),
      doses: [
        makeDose('penthrite', 10, 0.75, { id: 'r1', method: 'INJECT', groupId: 1 }),
        makeDose('epinephrine', 5, 1.0, { id: 'r2', method: 'INJECT', startTime: 4, groupId: 2 }),
        makeDose('probital', 15, 0.75, { id: 'r3', method: 'INGEST', startTime: 10, groupId: 3 }),
        makeDose('nutriment', 20, 1.0, { id: 'r4', method: 'INGEST', startTime: 10, groupId: 3 }),
      ],
      durationSeconds: 120,
      rngMode: 'expected',
      seed: 42,
    },
    {
      id: 'allergies_and_block',
      patient: makeBasePatient({
        brute: 30,
        allergies: ['sal_acid'],
        chemicalAllergy: true,
      }),
      doses: [
        makeDose('sal_acid', 20, 1.0, { id: 'a1', method: 'INJECT', groupId: 1 }),
        makeDose('epinephrine', 10, 1.0, { id: 'a2', method: 'INJECT', startTime: 10, groupId: 2 }),
      ],
      durationSeconds: 90,
      rngMode: 'expected',
      seed: 42,
    },
    {
      id: 'cryo_emergency',
      patient: makeBasePatient({
        brute: 80,
        burn: 70,
        tox: 25,
        woundSeverity: 'severe',
        woundCount: 1,
        bleedFlow: 1.5,
        environment: 'cryo',
        bodyTemp: 220,
        ambientTemp: 170,
        unconscious: true,
      }),
      doses: [
        makeDose('cryoxadone', 30, 1.0, { id: 'c1', method: 'VAPOR', groupId: 1 }),
      ],
      durationSeconds: 120,
      rngMode: 'expected',
      seed: 42,
    },
    {
      id: 'liver_failure_higadrite',
      patient: makeBasePatient({
        brute: 30,
        tox: 40,
        organs: { liver: 100, heart: 0, lungs: 0, stomach: 0, brain: 0, eyes: 0, ears: 0 },
      }),
      doses: [
        makeDose('higadrite', 4, 1.0, { id: 'l1', method: 'INJECT', groupId: 1 }),
        makeDose('libital', 10, 0.75, { id: 'l2', method: 'INJECT', groupId: 2 }),
      ],
      durationSeconds: 180,
      rngMode: 'expected',
      seed: 42,
    },
    {
      id: 'dead_revive_and_unhusk',
      patient: makeBasePatient({
        brute: 110,
        burn: 100,
        husked: true,
      }),
      doses: [
        makeDose('synthflesh', 60, 1.0, { id: 'd1', method: 'TOUCH', groupId: 1 }),
        makeDose('strange_reagent', 5, 1.0, { id: 'd2', method: 'INGEST', startTime: 4, groupId: 2 }),
        makeDose('multiver', 15, 1.0, { id: 'd3', method: 'INJECT', startTime: 16, groupId: 3 }),
      ],
      durationSeconds: 90,
      rngMode: 'expected',
      seed: 42,
    },
  ];
}

export function computeInteractionSnapshot(): InteractionSnapshot {
  const out: InteractionSnapshot = {};
  for (const sc of getInteractionScenarios()) {
    const res = runSimulation(sc.patient, sc.doses, {
      durationSeconds: sc.durationSeconds,
      rngMode: sc.rngMode,
      seed: sc.seed,
    });
    const last = res.snapshots[res.snapshots.length - 1];
    out[sc.id] = {
      stopReason: res.summary.stopReason,
      endTime: res.summary.actualDurationSeconds,
      finalHealth: r2(res.summary.finalHealth),
      finalStat: res.summary.finalStat,
      husked: last.husked,
      woundsRemaining: last.woundsRemaining,
      netBrute: r2(res.summary.healedBrute),
      netBurn: r2(res.summary.healedBurn),
      netTox: r2(res.summary.healedTox),
      netOxy: r2(res.summary.healedOxy),
      peakLiver: peakOrgan(res, 'liver'),
      peakHeart: peakOrgan(res, 'heart'),
      peakLungs: peakOrgan(res, 'lungs'),
      peakBrain: peakOrgan(res, 'brain'),
      triggeredODs: [...res.summary.triggeredODs].sort(),
      triggeredAllergies: [...res.summary.triggeredAllergies].sort(),
      triggeredDangerReactions: [...res.summary.triggeredDangerReactions].sort(),
    };
  }
  return out;
}

function diffRecords<T extends object>(before: T, after: T): FieldDelta[] {
  const deltas: FieldDelta[] = [];
  const keys = Object.keys(after) as (keyof T)[];
  for (const key of keys) {
    const a = before[key];
    const b = after[key];
    if (Array.isArray(a) && Array.isArray(b)) {
      if (JSON.stringify(a) !== JSON.stringify(b)) {
        deltas.push({
          field: String(key),
          before: a as string[],
          after: b as string[],
        });
      }
    } else if (a !== b) {
      const entry: FieldDelta = {
        field: String(key),
        before: a as number | string | boolean,
        after: b as number | string | boolean,
      };
      if (typeof a === 'number' && typeof b === 'number') {
        entry.delta = r2(b - a);
      }
      deltas.push(entry);
    }
  }
  return deltas;
}

function formatDeltaSig(d: FieldDelta): string {
  if (typeof d.delta === 'number') {
    const sign = d.delta >= 0 ? '+' : '';
    return `${d.field}(${sign}${d.delta})`;
  }
  return `${d.field}(${JSON.stringify(d.before)}->${JSON.stringify(d.after)})`;
}

export function diffSmokeBaselines(
  saved: SmokeSnapshot,
  current: SmokeSnapshot,
  clusterMinSize = 3,
): SmokeDiffReport {
  const allIds = Array.from(new Set([...Object.keys(saved), ...Object.keys(current)])).sort();
  const drifts: ReagentSmokeDrift[] = [];
  const addedReagentIds: string[] = [];
  const removedReagentIds: string[] = [];
  const changedReagentIds: string[] = [];

  for (const id of allIds) {
    const prev = saved[id];
    const next = current[id];
    if (!prev && next) {
      addedReagentIds.push(id);
      drifts.push({ reagentId: id, status: 'added', conditions: {}, signature: 'ADDED' });
      continue;
    }
    if (prev && !next) {
      removedReagentIds.push(id);
      drifts.push({ reagentId: id, status: 'removed', conditions: {}, signature: 'REMOVED' });
      continue;
    }
    const condDiffs: Partial<Record<SmokeConditionName, FieldDelta[]>> = {};
    const sigParts: string[] = [];
    for (const cond of SMOKE_CONDITIONS) {
      const ds = diffRecords(prev[cond], next[cond]);
      if (ds.length > 0) {
        condDiffs[cond] = ds;
        sigParts.push(`${cond}:${ds.map(formatDeltaSig).join(',')}`);
      }
    }
    if (sigParts.length > 0) {
      changedReagentIds.push(id);
      drifts.push({
        reagentId: id,
        status: 'changed',
        conditions: condDiffs,
        signature: sigParts.join(' | '),
      });
    }
  }

  const bySig = new Map<string, ReagentSmokeDrift[]>();
  for (const drift of drifts) {
    const arr = bySig.get(drift.signature) ?? [];
    arr.push(drift);
    bySig.set(drift.signature, arr);
  }

  const clusters: DriftCluster[] = [];
  const outliers: ReagentSmokeDrift[] = [];
  for (const [signature, group] of bySig.entries()) {
    if (group.length >= clusterMinSize && group[0].status === 'changed') {
      clusters.push({
        signature,
        count: group.length,
        reagentIds: group.map((g) => g.reagentId),
      });
    } else {
      outliers.push(...group);
    }
  }

  clusters.sort((a, b) => b.count - a.count);

  return {
    changedReagentIds,
    addedReagentIds,
    removedReagentIds,
    clusters,
    outliers,
    totalDrifted: drifts.length,
  };
}

export function diffInteractionBaselines(
  saved: InteractionSnapshot,
  current: InteractionSnapshot,
): InteractionDrift[] {
  const allIds = Array.from(new Set([...Object.keys(saved), ...Object.keys(current)])).sort();
  const out: InteractionDrift[] = [];
  for (const id of allIds) {
    const prev = saved[id];
    const next = current[id];
    if (!prev && next) {
      out.push({ scenarioId: id, status: 'added', deltas: [] });
      continue;
    }
    if (prev && !next) {
      out.push({ scenarioId: id, status: 'removed', deltas: [] });
      continue;
    }
    const deltas = diffRecords(prev, next);
    if (deltas.length > 0) {
      out.push({ scenarioId: id, status: 'changed', deltas });
    }
  }
  return out;
}

export function crossCheckExpectedVsActual(
  expectedIds: readonly string[],
  actualIds: readonly string[],
): ExpectedVsActualReport {
  const expected = Array.from(new Set(expectedIds)).sort();
  const actual = Array.from(new Set(actualIds)).sort();
  const expectedSet = new Set(expected);
  const actualSet = new Set(actual);

  return {
    expected,
    actual,
    inBoth: actual.filter((id) => expectedSet.has(id)),
    unexpectedDrift: actual.filter((id) => !expectedSet.has(id)),
    expectedUnchanged: expected.filter((id) => !actualSet.has(id)),
  };
}

export function formatBaselineDiffText(
  smokeDiff: SmokeDiffReport,
  interactionDiff: InteractionDrift[],
  crossCheck?: ExpectedVsActualReport,
): string {
  const lines: string[] = [];

  if (smokeDiff.totalDrifted === 0 && interactionDiff.length === 0) {
    lines.push('Baseline diff: 0 changes (all smoke & interaction baselines match).');
    if (crossCheck && crossCheck.expectedUnchanged.length > 0) {
      lines.push(`E - A (expected changed but 0 drift): ${crossCheck.expectedUnchanged.join(', ')}`);
    }
    return lines.join('\n');
  }

  lines.push(
    `Smoke baseline drift: ${smokeDiff.totalDrifted} reagents (${smokeDiff.changedReagentIds.length} changed, ${smokeDiff.addedReagentIds.length} added, ${smokeDiff.removedReagentIds.length} removed)`,
  );

  if (smokeDiff.clusters.length > 0) {
    lines.push('\n[Clusters]');
    for (const c of smokeDiff.clusters) {
      const sample = c.reagentIds.slice(0, 6).join(', ');
      const suffix = c.reagentIds.length > 6 ? `, ... (+${c.reagentIds.length - 6})` : '';
      lines.push(`- (${c.count} reagents) ${c.signature}`);
      lines.push(`  ids: ${sample}${suffix}`);
    }
  }

  const formatFieldDeltas = (deltas: readonly FieldDelta[]): string =>
    deltas
      .map((d) =>
        typeof d.delta === 'number'
          ? `${d.field}: ${d.before}->${d.after} (${d.delta >= 0 ? '+' : ''}${d.delta})`
          : `${d.field}: ${JSON.stringify(d.before)}->${JSON.stringify(d.after)}`,
      )
      .join('; ');

  if (smokeDiff.outliers.length > 0) {
    lines.push('\n[Outliers / Individual Drifts]');
    for (const o of smokeDiff.outliers) {
      if (o.status !== 'changed') {
        lines.push(`- ${o.reagentId}: ${o.status.toUpperCase()}`);
        continue;
      }
      lines.push(`- ${o.reagentId}:`);
      for (const [cond, deltas] of Object.entries(o.conditions)) {
        if (!deltas) continue;
        lines.push(`    ${cond}: ${formatFieldDeltas(deltas)}`);
      }
    }
  }

  if (interactionDiff.length > 0) {
    lines.push(`\n[Interaction Scenarios] (${interactionDiff.length} drifted)`);
    for (const sc of interactionDiff) {
      if (sc.status !== 'changed') {
        lines.push(`- ${sc.scenarioId}: ${sc.status.toUpperCase()}`);
        continue;
      }
      lines.push(`- ${sc.scenarioId}: ${formatFieldDeltas(sc.deltas)}`);
    }
  }

  if (crossCheck) {
    lines.push('\n[Expected (E) vs Actual (A) Cross-Check]');
    lines.push(`- A ∩ E (expected & changed): ${crossCheck.inBoth.length > 0 ? crossCheck.inBoth.join(', ') : '(none)'}`);
    lines.push(
      `- A - E (UNEXPECTED drift):   ${crossCheck.unexpectedDrift.length > 0 ? crossCheck.unexpectedDrift.join(', ') : '(none)'}`,
    );
    lines.push(
      `- E - A (expected, 0 drift):  ${crossCheck.expectedUnchanged.length > 0 ? crossCheck.expectedUnchanged.join(', ') : '(none)'}`,
    );
  }

  return lines.join('\n');
}

export function loadAndDiffBaselines(rootDir = ROOT_DIR) {
  const fixturesDir = resolve(rootDir, 'src/engine/__tests__/fixtures');
  const savedSmoke = readJsonOrEmpty<SmokeSnapshot>(resolve(fixturesDir, 'reagent-smoke.snapshot.json'));
  const savedInteractions = readJsonOrEmpty<InteractionSnapshot>(
    resolve(fixturesDir, 'golden-interactions.snapshot.json'),
  );
  const currentSmoke = computeSmokeSnapshot();
  const currentInteractions = computeInteractionSnapshot();
  const smokeDiff = diffSmokeBaselines(savedSmoke, currentSmoke);
  const interactionDiff = diffInteractionBaselines(savedInteractions, currentInteractions);
  const actualIds = Array.from(
    new Set([...smokeDiff.changedReagentIds, ...smokeDiff.addedReagentIds, ...smokeDiff.removedReagentIds]),
  );
  return {
    savedSmoke,
    savedInteractions,
    currentSmoke,
    currentInteractions,
    smokeDiff,
    interactionDiff,
    actualIds,
  };
}
