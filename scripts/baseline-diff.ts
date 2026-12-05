import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  computeInteractionSnapshot,
  computeSmokeSnapshot,
  crossCheckExpectedVsActual,
  diffInteractionBaselines,
  diffSmokeBaselines,
  formatBaselineDiffText,
  type InteractionSnapshot,
  type SmokeSnapshot,
} from './baseline-lib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '..');
const FIXTURES_DIR = resolve(ROOT_DIR, 'src/engine/__tests__/fixtures');
const SMOKE_PATH = resolve(FIXTURES_DIR, 'reagent-smoke.snapshot.json');
const INTERACTION_PATH = resolve(FIXTURES_DIR, 'golden-interactions.snapshot.json');

function readJsonOrEmpty<T>(filePath: string): T {
  if (!existsSync(filePath)) return {} as T;
  return JSON.parse(readFileSync(filePath, 'utf8')) as T;
}

function writeJson(filePath: string, data: unknown): void {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
}

function parseListFlag(args: string[], flag: string): string[] | null {
  const idx = args.indexOf(flag);
  if (idx === -1) return null;
  const val = args[idx + 1];
  if (!val || val.startsWith('--')) return [];
  return val
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

const args = process.argv.slice(2);
const modeUpdate = args.includes('--update');
const asJson = args.includes('--json');
const updateAll = args.includes('--all');
const updateInteractions = args.includes('--interactions');
const updateIds = parseListFlag(args, '--ids');
const expectedIds = parseListFlag(args, '--expected');

const savedSmoke = readJsonOrEmpty<SmokeSnapshot>(SMOKE_PATH);
const savedInteractions = readJsonOrEmpty<InteractionSnapshot>(INTERACTION_PATH);

const currentSmoke = computeSmokeSnapshot();
const currentInteractions = computeInteractionSnapshot();

const smokeDiff = diffSmokeBaselines(savedSmoke, currentSmoke);
const interactionDiff = diffInteractionBaselines(savedInteractions, currentInteractions);
const actualIds = Array.from(
  new Set([...smokeDiff.changedReagentIds, ...smokeDiff.addedReagentIds, ...smokeDiff.removedReagentIds]),
);
const crossCheck = expectedIds ? crossCheckExpectedVsActual(expectedIds, actualIds) : undefined;

if (!modeUpdate) {
  if (asJson) {
    console.log(JSON.stringify({ smokeDiff, interactionDiff, crossCheck }, null, 2));
  } else {
    console.log(formatBaselineDiffText(smokeDiff, interactionDiff, crossCheck));
  }
  const hasDrift = smokeDiff.totalDrifted > 0 || interactionDiff.length > 0;
  process.exit(hasDrift ? 1 : 0);
}

// Explicit scope required for updates (anti-whitewash guard)
if (!updateAll && !updateInteractions && (!updateIds || updateIds.length === 0)) {
  console.error(
    'Refusing blind baseline overwrite. Specify explicit scope: --ids <id1,id2> | --interactions | --all',
  );
  process.exit(2);
}

console.log(formatBaselineDiffText(smokeDiff, interactionDiff, crossCheck));
console.log('');

let updatedSmokeCount = 0;
if (updateAll) {
  writeJson(SMOKE_PATH, currentSmoke);
  writeJson(INTERACTION_PATH, currentInteractions);
  updatedSmokeCount = Object.keys(currentSmoke).length;
  console.log(`Updated full smoke baseline (${updatedSmokeCount} reagents) and ${Object.keys(currentInteractions).length} interaction scenarios.`);
} else {
  if (updateIds && updateIds.length > 0) {
    const nextSmoke: SmokeSnapshot = { ...savedSmoke };
    for (const id of updateIds) {
      if (currentSmoke[id]) {
        nextSmoke[id] = currentSmoke[id];
        updatedSmokeCount++;
      } else if (nextSmoke[id]) {
        delete nextSmoke[id];
        updatedSmokeCount++;
      } else {
        console.error(`Warning: reagent id '${id}' not found in current or saved baseline.`);
      }
    }
    writeJson(SMOKE_PATH, nextSmoke);
    console.log(`Updated smoke baseline for ${updatedSmokeCount} reagent(s): ${updateIds.join(', ')}`);
  }
  if (updateInteractions) {
    writeJson(INTERACTION_PATH, currentInteractions);
    console.log(`Updated interaction baseline (${Object.keys(currentInteractions).length} scenarios).`);
  }
}
