import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  ALLERGY_BLACKLIST_IDS,
  PURITY_DEPENDENT_EFFECT_IDS,
  REAGENT_LIST,
  STOMACH_FOOD_IDS,
} from '../src/engine/reagents';
import { REAGENT_SHARE_ORDER } from '../src/engine/scenarioShare';
import type { ReagentDef } from '../src/engine/types';
import {
  computeInteractionSnapshot,
  computeSmokeSnapshot,
  crossCheckExpectedVsActual,
  diffInteractionBaselines,
  diffSmokeBaselines,
  type ExpectedVsActualReport,
  type InteractionDrift,
  type InteractionSnapshot,
  type SmokeDiffReport,
  type SmokeSnapshot,
} from './baseline-lib';
import { lookupTerm, type GlossaryValue, type I18nCatalog } from './lookup-i18n-lib';
import { parseReagentLineRanges, type LineRange } from './reagent-index-lib';
import {
  TRACKED_LIFECYCLE_PROCS,
  isPathInTypecache,
  parseAllergyBlacklist,
  parseDmMacros,
  parseDmReagentFiles,
  resolveDmReagent,
  type ResolvedDmReagent,
  type TrackedProcName,
} from './upstream-dm-parser';

export interface ManifestReagentEntry {
  typePath: string;
  file: string;
  overrideFiles: string[];
  procHashes: Partial<Record<TrackedProcName, string>>;
  intentionalDiffs?: Record<string, string>;
}

export interface UpstreamManifest {
  baseCommit: string;
  baseCommitDate: string;
  watchedCoreFiles: string[];
  watchedReagentFiles: string[];
  discoveryPrefixes: string[];
  ignoredUpstreamPaths: string[];
  reagents: Record<string, ManifestReagentEntry>;
}

export interface FieldMismatch {
  field: string;
  local: unknown;
  upstream: unknown;
}

export interface ProcChange {
  proc: TrackedProcName;
  status: 'added' | 'removed' | 'changed';
  previousHash: string | null;
  currentHash: string | null;
  files: string[];
  snippet: string;
}

export interface ReagentAuditTask {
  reagentId: string;
  zhName: string;
  enName: string;
  typePath: string;
  upstreamFiles: string[];
  localLineRange: LineRange | null;
  shareSlotIndex: number;
  coupledSets: {
    inverseChemId: string | null;
    inAllergyBlacklist: boolean;
    inPurityDependent: boolean;
    inStomachFood: boolean;
  };
  procChanges: ProcChange[];
  fieldMismatches: FieldMismatch[];
  needsAiRead: { field: string; raw: string }[];
  i18nSuggestion: {
    currentZhName: string;
    upstreamTopZh: string | null;
    upstreamSource: string | null;
    drifted: boolean;
  };
  missingInUpstream: boolean;
}

export interface CoreFileChange {
  file: string;
  status: string;
  statSummary: string;
}

export interface UpstreamAuditReport {
  manifestBaseCommit: string;
  upstreamHeadCommit: string;
  upstreamHeadDate: string;
  p0CoreChanges: CoreFileChange[];
  p3AddedUpstreamPaths: { typePath: string; file: string; name: string | null }[];
  p3RemovedReagentIds: string[];
  expectedAffectedIds: string[]; // E
  tasks: ReagentAuditTask[];
  crossCheck?: {
    expectedVsActual: ExpectedVsActualReport;
    smokeDiff: SmokeDiffReport;
    interactionDiff: InteractionDrift[];
  };
  hasIssues: boolean;
}

const EPS = 1e-5;

function gitText(upstreamDir: string, args: string[]): string {
  try {
    return execFileSync('git', ['-C', upstreamDir, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch {
    return '';
  }
}

function loadUpstreamI18nCatalog(upstreamDir: string): I18nCatalog {
  const readJ = <T>(rel: string): T => JSON.parse(readFileSync(resolve(upstreamDir, rel), 'utf8')) as T;
  const healthRaw = readJ<{ 'zh-Hans'?: Record<string, string> }>('strings/i18n/health_scan_labels.json');
  return {
    glossary: readJ<Record<string, GlossaryValue>>('tools/i18n/mt/glossary.zh-Hans.json'),
    tgui: readJ<Record<string, string>>('strings/i18n/zh-Hans/tgui.json'),
    datum: {
      en: readJ<Record<string, string>>('strings/i18n/en/datum.json'),
      zh: readJ<Record<string, string>>('strings/i18n/zh-Hans/datum.json'),
    },
    healthScan: healthRaw['zh-Hans'] ?? {},
  };
}

export function loadManifest(manifestPath: string): UpstreamManifest {
  return JSON.parse(readFileSync(manifestPath, 'utf8')) as UpstreamManifest;
}

export function saveManifest(manifestPath: string, manifest: UpstreamManifest): void {
  const sortedReagents: Record<string, ManifestReagentEntry> = {};
  for (const id of Object.keys(manifest.reagents).sort()) {
    sortedReagents[id] = manifest.reagents[id];
  }
  const normalized: UpstreamManifest = {
    ...manifest,
    ignoredUpstreamPaths: Array.from(new Set(manifest.ignoredUpstreamPaths)).sort(),
    reagents: sortedReagents,
  };
  writeFileSync(manifestPath, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8');
}

export interface UpstreamParsedContext {
  headCommit: string;
  headDate: string;
  macros: Record<string, number>;
  allergyBlacklist: string[];
  datumIndex: ReturnType<typeof parseDmReagentFiles>;
  resolvedByPath: Map<string, ResolvedDmReagent>;
}

export function loadUpstreamContext(upstreamDir: string, manifest: UpstreamManifest): UpstreamParsedContext {
  const headCommit = gitText(upstreamDir, ['rev-parse', 'HEAD']) || manifest.baseCommit;
  const headDate = gitText(upstreamDir, ['show', '-s', '--format=%cs', 'HEAD']) || manifest.baseCommitDate;

  const macroSources: string[] = [];
  for (const rel of ['code/__DEFINES/mobs.dm', 'code/__DEFINES/reagents.dm']) {
    const abs = resolve(upstreamDir, rel);
    if (existsSync(abs)) macroSources.push(readFileSync(abs, 'utf8'));
  }
  const macros = parseDmMacros(macroSources);

  const allergicPath = resolve(upstreamDir, 'code/datums/quirks/negative_quirks/allergic.dm');
  const allergyBlacklist = existsSync(allergicPath)
    ? parseAllergyBlacklist(readFileSync(allergicPath, 'utf8'))
    : [];

  const fileEntries: { relPath: string; content: string }[] = [];
  const seenFiles = new Set<string>();
  const allToRead = ['code/modules/reagents/chemistry/reagents.dm', ...manifest.watchedReagentFiles];
  for (const rel of allToRead) {
    if (seenFiles.has(rel)) continue;
    seenFiles.add(rel);
    const abs = resolve(upstreamDir, rel);
    if (existsSync(abs)) {
      fileEntries.push({ relPath: rel, content: readFileSync(abs, 'utf8') });
    }
  }

  const datumIndex = parseDmReagentFiles(fileEntries);
  const resolvedByPath = new Map<string, ResolvedDmReagent>();
  for (const path of datumIndex.keys()) {
    const resolved = resolveDmReagent(path, datumIndex, macros);
    if (resolved) resolvedByPath.set(path, resolved);
  }

  return {
    headCommit,
    headDate,
    macros,
    allergyBlacklist,
    datumIndex,
    resolvedByPath,
  };
}

function normalizePenetratesSkin(raw: string | null): ReagentDef['penetratesSkin'] | null {
  if (!raw) return null;
  const clean = raw.replace(/\s+/g, '');
  if (clean === 'NONE' || clean === '0') return 'NONE';
  if (clean === 'VAPOR') return 'VAPOR';
  if (clean === 'TOUCH|VAPOR' || clean === 'VAPOR|TOUCH' || clean === 'TOUCH') return 'TOUCH_VAPOR';
  return null;
}

function resolveUpstreamDefaultPurity(dm: ResolvedDmReagent): number | null {
  if (!dm.purity.ok && !dm.creationPurity.ok) return null;
  const p = dm.purity.ok ? dm.purity.value : 1;
  const cp = dm.creationPurity.ok ? dm.creationPurity.value : 1;
  if (Math.abs(p - 1) > EPS) return p;
  if (Math.abs(cp - 1) > EPS) return cp;
  return 1;
}

export function compareDeclarativeFields(
  def: ReagentDef,
  dm: ResolvedDmReagent,
  allergyBlacklist: readonly string[],
  pathToLocalId: ReadonlyMap<string, string>,
  intentionalDiffs: Readonly<Record<string, string>> = {},
): { mismatches: FieldMismatch[]; needsAiRead: { field: string; raw: string }[] } {
  const mismatches: FieldMismatch[] = [];
  const needsAiRead: { field: string; raw: string }[] = [];

  const record = (field: string, local: unknown, upstream: unknown) => {
    if (field in intentionalDiffs) return;
    mismatches.push({ field, local, upstream });
  };

  if (dm.metabolizationRate.ok) {
    if (Math.abs(def.metabolizationRate - dm.metabolizationRate.value) > EPS) {
      record('metabolizationRate', def.metabolizationRate, dm.metabolizationRate.value);
    }
  } else if (!('metabolizationRate' in intentionalDiffs)) {
    needsAiRead.push({ field: 'metabolizationRate', raw: dm.metabolizationRate.raw });
  }

  if (dm.overdoseThreshold.ok) {
    if (Math.abs(def.overdoseThreshold - dm.overdoseThreshold.value) > EPS) {
      record('overdoseThreshold', def.overdoseThreshold, dm.overdoseThreshold.value);
    }
  } else if (!('overdoseThreshold' in intentionalDiffs)) {
    needsAiRead.push({ field: 'overdoseThreshold', raw: dm.overdoseThreshold.raw });
  }

  if (dm.ph.ok) {
    if (Math.abs(def.ph - dm.ph.value) > EPS) {
      record('ph', def.ph, dm.ph.value);
    }
  } else if (!('ph' in intentionalDiffs)) {
    needsAiRead.push({ field: 'ph', raw: dm.ph.raw });
  }

  const upPurity = resolveUpstreamDefaultPurity(dm);
  if (upPurity !== null) {
    if (Math.abs(def.defaultPurity - upPurity) > EPS) {
      record('defaultPurity', def.defaultPurity, upPurity);
    }
  }

  const upDead = dm.chemicalFlags.includes('REAGENT_DEAD_PROCESS');
  if (Boolean(def.deadProcess) !== upDead) {
    record('deadProcess', Boolean(def.deadProcess), upDead);
  }

  const upIgnoreStasis = dm.chemicalFlags.includes('REAGENT_IGNORE_STASIS');
  if (Boolean(def.ignoreStasis) !== upIgnoreStasis) {
    record('ignoreStasis', Boolean(def.ignoreStasis), upIgnoreStasis);
  }

  const upReverse = dm.chemicalFlags.includes('REAGENT_REVERSE_METABOLISM');
  if (Boolean(def.reverseMetabolism) !== upReverse) {
    record('reverseMetabolism', Boolean(def.reverseMetabolism), upReverse);
  }

  const upSelf = Boolean(dm.selfConsuming);
  if (Boolean(def.selfConsuming) !== upSelf) {
    record('selfConsuming', Boolean(def.selfConsuming), upSelf);
  }

  const upSkin = normalizePenetratesSkin(dm.penetratesSkin);
  if (upSkin !== null && def.penetratesSkin !== upSkin) {
    record('penetratesSkin', def.penetratesSkin, upSkin);
  }

  if (def.isMedicine && allergyBlacklist.length > 0) {
    const localBl = ALLERGY_BLACKLIST_IDS.has(def.id);
    const upBl = isPathInTypecache(dm.typePath, allergyBlacklist);
    if (localBl !== upBl) {
      record('allergyBlacklist', localBl, upBl);
    }
  }

  // Inverse chem checks (only when local tracks inverse or upstream explicitly specifies a non-generic inverse)
  if (dm.inverseChemPath && dm.inverseChemPath !== '/datum/reagent/inverse') {
    const mappedInvId = pathToLocalId.get(dm.inverseChemPath) ?? dm.inverseChemPath;
    if (def.inverseChemId !== mappedInvId) {
      record('inverseChemId', def.inverseChemId ?? null, mappedInvId);
    }
    if (dm.inverseChemVal.ok && Math.abs(def.inverseChemVal - dm.inverseChemVal.value) > EPS) {
      record('inverseChemVal', def.inverseChemVal, dm.inverseChemVal.value);
    }
  } else if (def.inverseChemVal > 0 && dm.inverseChemRaw === 'null') {
    record('inverseChemVal', def.inverseChemVal, 0);
  }

  for (const u of dm.unresolvedFields) {
    if (!(u.field in intentionalDiffs) && !needsAiRead.some((x) => x.field === u.field)) {
      needsAiRead.push(u);
    }
  }

  return { mismatches, needsAiRead };
}

function getCoreFileChanges(upstreamDir: string, baseCommit: string, watchedCoreFiles: readonly string[]): CoreFileChange[] {
  if (!baseCommit || watchedCoreFiles.length === 0) return [];
  const head = gitText(upstreamDir, ['rev-parse', 'HEAD']);
  if (!head || head === baseCommit) return [];

  const nameStatus = gitText(upstreamDir, ['diff', '--name-status', `${baseCommit}..HEAD`, '--', ...watchedCoreFiles]);
  if (!nameStatus) return [];

  const changes: CoreFileChange[] = [];
  for (const line of nameStatus.split(/\r?\n/)) {
    const parts = line.split('\t');
    if (parts.length < 2) continue;
    const status = parts[0];
    const file = parts[parts.length - 1];
    const stat = gitText(upstreamDir, ['diff', '--stat', `${baseCommit}..HEAD`, '--', file])
      .split(/\r?\n/)[0]
      ?.trim() ?? '';
    changes.push({ file, status, statSummary: stat });
  }
  return changes;
}

export interface AuditOptions {
  rootDir: string;
  upstreamDir: string;
  manifestPath: string;
  filterReagentIds?: string[];
  includeCrossCheck?: boolean;
}

export function runUpstreamAudit(opts: AuditOptions): UpstreamAuditReport {
  const manifest = loadManifest(opts.manifestPath);
  const ctx = loadUpstreamContext(opts.upstreamDir, manifest);
  const reagentsTsSource = readFileSync(resolve(opts.rootDir, 'src/engine/reagents.ts'), 'utf8');
  const lineRanges = parseReagentLineRanges(reagentsTsSource);
  const shareSlotById = new Map<string, number>(REAGENT_SHARE_ORDER.map((id, idx) => [id, idx]));

  const pathToLocalId = new Map<string, string>();
  for (const [id, entry] of Object.entries(manifest.reagents)) {
    pathToLocalId.set(entry.typePath, id);
  }

  let i18nCatalog: ReturnType<typeof loadUpstreamI18nCatalog> | null = null;
  try {
    i18nCatalog = loadUpstreamI18nCatalog(opts.upstreamDir);
  } catch {
    i18nCatalog = null;
  }

  const p0CoreChanges = getCoreFileChanges(opts.upstreamDir, manifest.baseCommit, manifest.watchedCoreFiles);

  // P3: upstream added paths under discoveryPrefixes
  const ignoredSet = new Set(manifest.ignoredUpstreamPaths);
  const p3AddedUpstreamPaths: { typePath: string; file: string; name: string | null }[] = [];
  for (const [path, dm] of ctx.resolvedByPath.entries()) {
    if (dm.isAbstract) continue;
    if (pathToLocalId.has(path) || ignoredSet.has(path)) continue;
    const inScope = manifest.discoveryPrefixes.some((p) => path.startsWith(`${p}/`));
    if (!inScope) continue;
    p3AddedUpstreamPaths.push({ typePath: path, file: dm.file, name: dm.name });
  }
  p3AddedUpstreamPaths.sort((a, b) => a.typePath.localeCompare(b.typePath));

  const filterSet = opts.filterReagentIds && opts.filterReagentIds.length > 0 ? new Set(opts.filterReagentIds) : null;
  const p3RemovedReagentIds: string[] = [];
  const tasks: ReagentAuditTask[] = [];

  for (const def of REAGENT_LIST) {
    if (filterSet && !filterSet.has(def.id)) continue;
    const entry = manifest.reagents[def.id];
    if (!entry) continue;

    const dm = ctx.resolvedByPath.get(entry.typePath);
    const localLineRange = lineRanges.get(def.id) ?? null;
    const shareSlotIndex = shareSlotById.get(def.id) ?? -1;

    if (!dm) {
      if (!def.deprecated) {
        p3RemovedReagentIds.push(def.id);
        tasks.push({
          reagentId: def.id,
          zhName: def.zhName,
          enName: def.enName,
          typePath: entry.typePath,
          upstreamFiles: [entry.file, ...entry.overrideFiles],
          localLineRange,
          shareSlotIndex,
          coupledSets: {
            inverseChemId: def.inverseChemId ?? null,
            inAllergyBlacklist: ALLERGY_BLACKLIST_IDS.has(def.id),
            inPurityDependent: PURITY_DEPENDENT_EFFECT_IDS.has(def.id),
            inStomachFood: STOMACH_FOOD_IDS.has(def.id),
          },
          procChanges: [],
          fieldMismatches: [],
          needsAiRead: [],
          i18nSuggestion: {
            currentZhName: def.zhName,
            upstreamTopZh: null,
            upstreamSource: null,
            drifted: false,
          },
          missingInUpstream: true,
        });
      }
      continue;
    }

    // P1: proc fingerprint drift
    const procChanges: ProcChange[] = [];
    for (const proc of TRACKED_LIFECYCLE_PROCS) {
      const prevHash = entry.procHashes[proc] ?? null;
      const curHash = dm.procHashes[proc] ?? null;
      if (prevHash !== curHash) {
        const details = dm.procDetails[proc] ?? [];
        const snippet = details
          .map((d) => `// ${d.file}:${d.lineStart}-${d.lineEnd}\n${d.rawBody}`)
          .join('\n\n');
        procChanges.push({
          proc,
          status: !prevHash ? 'added' : !curHash ? 'removed' : 'changed',
          previousHash: prevHash,
          currentHash: curHash,
          files: details.map((d) => d.file),
          snippet,
        });
      }
    }

    // P2: declarative field + blacklist comparison
    const { mismatches, needsAiRead } = compareDeclarativeFields(
      def,
      dm,
      ctx.allergyBlacklist,
      pathToLocalId,
      entry.intentionalDiffs,
    );

    // P4: i18n zhName check (only flag if intentionalDiffs doesn't suppress zhName)
    let upstreamTopZh: string | null = null;
    let upstreamSource: string | null = null;
    let i18nDrifted = false;
    if (i18nCatalog && !('zhName' in (entry.intentionalDiffs ?? {}))) {
      const lookup = lookupTerm(i18nCatalog, dm.name ?? def.enName);
      if (!lookup.usedFuzzyFallback && lookup.groups.length > 0 && lookup.groups[0].hits.length > 0) {
        upstreamTopZh = lookup.groups[0].hits[0].zh;
        upstreamSource = lookup.groups[0].source;
        if (upstreamTopZh && upstreamTopZh !== def.zhName) {
          i18nDrifted = true;
        }
      }
    }

    const hasTaskIssue =
      procChanges.length > 0 || mismatches.length > 0 || needsAiRead.length > 0 || i18nDrifted;

    if (hasTaskIssue) {
      tasks.push({
        reagentId: def.id,
        zhName: def.zhName,
        enName: def.enName,
        typePath: dm.typePath,
        upstreamFiles: [dm.file, ...dm.overrideFiles],
        localLineRange,
        shareSlotIndex,
        coupledSets: {
          inverseChemId: def.inverseChemId ?? null,
          inAllergyBlacklist: ALLERGY_BLACKLIST_IDS.has(def.id),
          inPurityDependent: PURITY_DEPENDENT_EFFECT_IDS.has(def.id),
          inStomachFood: STOMACH_FOOD_IDS.has(def.id),
        },
        procChanges,
        fieldMismatches: mismatches,
        needsAiRead,
        i18nSuggestion: {
          currentZhName: def.zhName,
          upstreamTopZh,
          upstreamSource,
          drifted: i18nDrifted,
        },
        missingInUpstream: false,
      });
    }
  }

  const expectedAffectedIds = tasks.map((t) => t.reagentId).sort();

  let crossCheck: UpstreamAuditReport['crossCheck'];
  if (opts.includeCrossCheck) {
    const smokePath = resolve(opts.rootDir, 'src/engine/__tests__/fixtures/reagent-smoke.snapshot.json');
    const interPath = resolve(opts.rootDir, 'src/engine/__tests__/fixtures/golden-interactions.snapshot.json');
    const savedSmoke = existsSync(smokePath) ? (JSON.parse(readFileSync(smokePath, 'utf8')) as SmokeSnapshot) : {};
    const savedInter = existsSync(interPath)
      ? (JSON.parse(readFileSync(interPath, 'utf8')) as InteractionSnapshot)
      : {};
    const smokeDiff = diffSmokeBaselines(savedSmoke, computeSmokeSnapshot());
    const interactionDiff = diffInteractionBaselines(savedInter, computeInteractionSnapshot());
    const actualIds = Array.from(
      new Set([...smokeDiff.changedReagentIds, ...smokeDiff.addedReagentIds, ...smokeDiff.removedReagentIds]),
    );
    crossCheck = {
      expectedVsActual: crossCheckExpectedVsActual(expectedAffectedIds, actualIds),
      smokeDiff,
      interactionDiff,
    };
  }

  const hasIssues =
    p0CoreChanges.length > 0 ||
    p3AddedUpstreamPaths.length > 0 ||
    p3RemovedReagentIds.length > 0 ||
    tasks.length > 0;

  return {
    manifestBaseCommit: manifest.baseCommit,
    upstreamHeadCommit: ctx.headCommit,
    upstreamHeadDate: ctx.headDate,
    p0CoreChanges,
    p3AddedUpstreamPaths,
    p3RemovedReagentIds,
    expectedAffectedIds,
    tasks,
    crossCheck,
    hasIssues,
  };
}

export function formatAuditReportMarkdown(report: UpstreamAuditReport): string {
  const lines: string[] = [];
  lines.push(`# Upstream Audit (${report.manifestBaseCommit.slice(0, 8)} -> ${report.upstreamHeadCommit.slice(0, 8)} / ${report.upstreamHeadDate})`);

  if (!report.hasIssues) {
    lines.push('\nSTATUS: CLEAN (0 P0 core changes, 0 reagent mismatches, 0 unmapped upstream medicines).');
  } else {
    lines.push(
      `\nSummary: P0_core=${report.p0CoreChanges.length}, tasks=${report.tasks.length}, P3_added=${report.p3AddedUpstreamPaths.length}, P3_removed=${report.p3RemovedReagentIds.length}`,
    );
  }

  if (report.p0CoreChanges.length > 0) {
    lines.push('\n## P0 Core Engine / Global Files Changed (STOP GATE)');
    for (const c of report.p0CoreChanges) {
      lines.push(`- [${c.status}] \`${c.file}\`${c.statSummary ? ` (${c.statSummary})` : ''}`);
    }
  }

  if (report.p3AddedUpstreamPaths.length > 0) {
    lines.push('\n## P3 Unmapped Upstream Medicine / Inverse Paths');
    for (const a of report.p3AddedUpstreamPaths) {
      lines.push(`- \`${a.typePath}\`${a.name ? ` ("${a.name}")` : ''} in \`${a.file}\``);
    }
  }

  if (report.p3RemovedReagentIds.length > 0) {
    lines.push('\n## P3 Built-in Reagents Missing in Upstream (STOP GATE)');
    for (const id of report.p3RemovedReagentIds) {
      lines.push(`- \`${id}\` (mark \`deprecated\` per Option A; do not delete REAGENT_SHARE_ORDER slot)`);
    }
  }

  if (report.tasks.length > 0) {
    lines.push(`\n## Per-Reagent AI Task Packs (E = [${report.expectedAffectedIds.join(', ')}])`);
    for (const t of report.tasks) {
      const rangeStr = t.localLineRange
        ? `src/engine/reagents.ts:${t.localLineRange.start}-${t.localLineRange.end}`
        : 'src/engine/reagents.ts:(unlocated)';
      lines.push(`\n### ${t.reagentId} (${t.zhName} / ${t.enName})`);
      lines.push(`- Local: \`${rangeStr}\` | slot=#${t.shareSlotIndex} | sets: inv=${t.coupledSets.inverseChemId ?? 'none'}, allergyBL=${t.coupledSets.inAllergyBlacklist}, purityDep=${t.coupledSets.inPurityDependent}, food=${t.coupledSets.inStomachFood}`);
      lines.push(`- Upstream: \`${t.typePath}\` in ${t.upstreamFiles.map((f) => `\`${f}\``).join(', ')}`);

      if (t.missingInUpstream) {
        lines.push('- MISSING IN UPSTREAM (STOP GATE)');
        continue;
      }
      if (t.fieldMismatches.length > 0) {
        lines.push('- Field mismatches:');
        for (const m of t.fieldMismatches) {
          lines.push(`  - \`${m.field}\`: local=${JSON.stringify(m.local)} vs upstream=${JSON.stringify(m.upstream)}`);
        }
      }
      if (t.needsAiRead.length > 0) {
        lines.push('- NEEDS_AI_READ (complex DM expressions):');
        for (const u of t.needsAiRead) {
          lines.push(`  - \`${u.field}\`: \`${u.raw}\``);
        }
      }
      if (t.i18nSuggestion.drifted) {
        lines.push(
          `- i18n zhName drift: local="${t.i18nSuggestion.currentZhName}" vs upstream="${t.i18nSuggestion.upstreamTopZh}" (${t.i18nSuggestion.upstreamSource})`,
        );
      }
      if (t.procChanges.length > 0) {
        lines.push('- Proc hash changes:');
        for (const p of t.procChanges) {
          lines.push(`  - \`${p.proc}\` [${p.status}] ${p.previousHash ?? 'none'} -> ${p.currentHash ?? 'none'}`);
          if (p.snippet) {
            lines.push('```dm');
            lines.push(p.snippet);
            lines.push('```');
          }
        }
      }
    }
  }

  if (report.crossCheck) {
    const cc = report.crossCheck.expectedVsActual;
    lines.push('\n## Expected (E) vs Actual Smoke Drift (A)');
    lines.push(`- A ∩ E: ${cc.inBoth.length > 0 ? cc.inBoth.join(', ') : '(none)'}`);
    lines.push(`- A - E (UNEXPECTED DRIFT): ${cc.unexpectedDrift.length > 0 ? cc.unexpectedDrift.join(', ') : '(none)'}`);
    lines.push(`- E - A (expected, 0 drift): ${cc.expectedUnchanged.length > 0 ? cc.expectedUnchanged.join(', ') : '(none)'}`);
  }

  return lines.join('\n');
}

export function stampManifestReagents(
  upstreamDir: string,
  manifestPath: string,
  reagentIds: readonly string[],
): { stamped: string[]; missing: string[] } {
  const manifest = loadManifest(manifestPath);
  const ctx = loadUpstreamContext(upstreamDir, manifest);
  const stamped: string[] = [];
  const missing: string[] = [];

  for (const id of reagentIds) {
    const entry = manifest.reagents[id];
    if (!entry) {
      missing.push(id);
      continue;
    }
    const dm = ctx.resolvedByPath.get(entry.typePath);
    if (!dm) {
      missing.push(id);
      continue;
    }
    entry.file = dm.file;
    entry.overrideFiles = [...dm.overrideFiles];
    entry.procHashes = { ...dm.procHashes };
    stamped.push(id);
  }

  saveManifest(manifestPath, manifest);
  return { stamped, missing };
}

export function advanceManifestBase(
  rootDir: string,
  upstreamDir: string,
  manifestPath: string,
): { commit: string; date: string } {
  const audit = runUpstreamAudit({ rootDir, upstreamDir, manifestPath });
  const nonCoreIssues =
    audit.p3AddedUpstreamPaths.length > 0 ||
    audit.p3RemovedReagentIds.length > 0 ||
    audit.tasks.length > 0;
  if (nonCoreIssues) {
    throw new Error(
      `Cannot advance baseCommit while ${audit.tasks.length} reagent task(s) / ${audit.p3AddedUpstreamPaths.length} added / ${audit.p3RemovedReagentIds.length} removed remain unresolved.`,
    );
  }

  const manifest = loadManifest(manifestPath);
  manifest.baseCommit = audit.upstreamHeadCommit;
  manifest.baseCommitDate = audit.upstreamHeadDate;
  saveManifest(manifestPath, manifest);

  // Also sync UPSTREAM_BASELINE in src/engine/constants.ts? Keep explicit reminder so human sees diff.
  return { commit: manifest.baseCommit, date: manifest.baseCommitDate };
}

export function buildInitialManifest(
  upstreamDir: string,
  intentionalDiffsByReagent: Readonly<Record<string, Record<string, string>>> = {},
): UpstreamManifest {
  const watchedCoreFiles = [
    'code/__DEFINES/mobs.dm',
    'code/__DEFINES/reagents.dm',
    'code/__DEFINES/blood.dm',
    'code/modules/reagents/chemistry/reagents.dm',
    'code/modules/reagents/chemistry/holder/mob_life.dm',
    'code/modules/reagents/chemistry/holder/holder.dm',
    'code/modules/reagents/chemistry/recipes/pyrotechnics.dm',
    'code/modules/food_and_drinks/recipes/food_mixtures.dm',
    'code/datums/quirks/negative_quirks/allergic.dm',
    'code/datums/mutations/body.dm',
  ];
  const watchedReagentFiles = [
    'code/modules/reagents/chemistry/reagents/cat2_medicine_reagents.dm',
    'code/modules/reagents/chemistry/reagents/medicine_reagents.dm',
    'code/modules/reagents/chemistry/reagents/impure_reagents.dm',
    'code/modules/reagents/chemistry/reagents/impure_reagents/impure_medicine_reagents.dm',
    'code/modules/reagents/chemistry/reagents/toxin_reagents.dm',
    'code/modules/reagents/chemistry/reagents/food_reagents.dm',
    'code/modules/reagents/chemistry/reagents/other_reagents.dm',
    'code/modules/reagents/chemistry/reagents/drinks/alcohol_reagents.dm',
    'modular_skyrat/modules/modular_reagents/code/reagents/medicine.dm',
    'modular_skyrat/master_files/code/modules/reagents/medicine_reagents/medicine_reagents.dm',
  ];
  const discoveryPrefixes = ['/datum/reagent/medicine', '/datum/reagent/inverse'];

  const seedManifest: UpstreamManifest = {
    baseCommit: '',
    baseCommitDate: '',
    watchedCoreFiles,
    watchedReagentFiles,
    discoveryPrefixes,
    ignoredUpstreamPaths: [],
    reagents: {},
  };

  const ctx = loadUpstreamContext(upstreamDir, seedManifest);
  const allPaths = Array.from(ctx.resolvedByPath.keys());
  const mappedPaths = new Set<string>();
  const reagents: Record<string, ManifestReagentEntry> = {};

  for (const def of REAGENT_LIST) {
    const byName = allPaths.filter((p) => {
      const dm = ctx.resolvedByPath.get(p);
      return dm && !dm.isAbstract && dm.name && dm.name.toLowerCase() === def.enName.toLowerCase();
    });
    const byLeaf = allPaths.filter((p) => p.endsWith(`/${def.id}`));
    const chosen = byName.length === 1 ? byName[0] : byLeaf.length === 1 ? byLeaf[0] : null;
    if (!chosen) {
      throw new Error(`Could not uniquely match reagent '${def.id}' (${def.enName}) in upstream DM files.`);
    }
    const dm = ctx.resolvedByPath.get(chosen)!;
    mappedPaths.add(chosen);

    const entry: ManifestReagentEntry = {
      typePath: chosen,
      file: dm.file,
      overrideFiles: [...dm.overrideFiles],
      procHashes: { ...dm.procHashes },
    };
    const intDiff = intentionalDiffsByReagent[def.id];
    if (intDiff && Object.keys(intDiff).length > 0) {
      entry.intentionalDiffs = { ...intDiff };
    }
    reagents[def.id] = entry;
  }

  const ignoredUpstreamPaths = allPaths
    .filter((p) => {
      if (mappedPaths.has(p)) return false;
      const dm = ctx.resolvedByPath.get(p);
      if (!dm || dm.isAbstract) return false;
      return discoveryPrefixes.some((prefix) => p.startsWith(`${prefix}/`));
    })
    .sort();

  return {
    baseCommit: ctx.headCommit,
    baseCommitDate: ctx.headDate,
    watchedCoreFiles,
    watchedReagentFiles,
    discoveryPrefixes,
    ignoredUpstreamPaths,
    reagents,
  };
}
