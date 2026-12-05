import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  computeInteractionSnapshot,
  computeSmokeSnapshot,
  diffInteractionBaselines,
  diffSmokeBaselines,
  formatBaselineDiffText,
  type InteractionSnapshot,
  type SmokeSnapshot,
} from '../../../scripts/baseline-lib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = resolve(__dirname, 'fixtures');

function readFixture<T>(name: string): T {
  return JSON.parse(readFileSync(resolve(FIXTURES_DIR, name), 'utf8')) as T;
}

describe('pharmacology baseline diff guard', () => {
  it('matches full 5-condition single-reagent smoke baseline with zero unintended drift', () => {
    const saved = readFixture<SmokeSnapshot>('reagent-smoke.snapshot.json');
    const current = computeSmokeSnapshot();
    const diff = diffSmokeBaselines(saved, current);

    if (diff.totalDrifted > 0) {
      const report = formatBaselineDiffText(diff, []);
      expect.fail(
        `${report}\n\nIf this pharmacology change is intentional and reviewed, update via \`bun run baseline:update -- --ids <ids>\`.`,
      );
    }
  });

  it('matches 6 cross-system interaction golden scenarios with zero unintended drift', () => {
    const saved = readFixture<InteractionSnapshot>('golden-interactions.snapshot.json');
    const current = computeInteractionSnapshot();
    const diff = diffInteractionBaselines(saved, current);

    if (diff.length > 0) {
      const report = formatBaselineDiffText(
        {
          changedReagentIds: [],
          addedReagentIds: [],
          removedReagentIds: [],
          clusters: [],
          outliers: [],
          totalDrifted: 0,
        },
        diff,
      );
      expect.fail(
        `${report}\n\nIf this interaction change is intentional and reviewed, update via \`bun run baseline:update -- --interactions\`.`,
      );
    }
  });
});
