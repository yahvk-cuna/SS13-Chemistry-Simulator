import {
  crossCheckExpectedVsActual,
  formatBaselineDiffText,
  loadAndDiffBaselines,
  type SmokeSnapshot,
} from './baseline-lib';
import {
  INTERACTION_SNAPSHOT_PATH,
  SMOKE_SNAPSHOT_PATH,
  parseListFlag,
  writeJsonFile,
} from './cli-utils';

const args = process.argv.slice(2);
const modeUpdate = args.includes('--update');
const asJson = args.includes('--json');
const updateAll = args.includes('--all');
const updateInteractions = args.includes('--interactions');
const updateIds = parseListFlag(args, '--ids');
const expectedIds = parseListFlag(args, '--expected');

const {
  savedSmoke,
  currentSmoke,
  currentInteractions,
  smokeDiff,
  interactionDiff,
  actualIds,
} = loadAndDiffBaselines();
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
  writeJsonFile(SMOKE_SNAPSHOT_PATH, currentSmoke);
  writeJsonFile(INTERACTION_SNAPSHOT_PATH, currentInteractions);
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
    writeJsonFile(SMOKE_SNAPSHOT_PATH, nextSmoke);
    console.log(`Updated smoke baseline for ${updatedSmokeCount} reagent(s): ${updateIds.join(', ')}`);
  }
  if (updateInteractions) {
    writeJsonFile(INTERACTION_SNAPSHOT_PATH, currentInteractions);
    console.log(`Updated interaction baseline (${Object.keys(currentInteractions).length} scenarios).`);
  }
}
