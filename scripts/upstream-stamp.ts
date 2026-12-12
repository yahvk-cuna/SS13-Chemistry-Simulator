import { existsSync } from 'node:fs';
import { MANIFEST_PATH, ROOT_DIR, UPSTREAM_DIR, parseListFlag } from './cli-utils';
import { advanceManifestBase, stampManifestReagents } from './upstream-audit-lib';

if (!existsSync(UPSTREAM_DIR)) {
  console.error(`Upstream repository not found at ${UPSTREAM_DIR}.`);
  process.exit(2);
}

const args = process.argv.slice(2);
const reagentIds = parseListFlag(args, '--reagent') ?? [];
const advanceBase = args.includes('--advance-base');

if (reagentIds.length === 0 && !advanceBase) {
  console.error(
    'Usage:\n' +
      '  bun run upstream:stamp -- --reagent <id1,id2>   # Update per-reagent procHashes after reviewing\n' +
      '  bun run upstream:stamp -- --advance-base        # Advance global baseCommit only after full sign-off',
  );
  process.exit(2);
}

if (reagentIds.length > 0) {
  const res = stampManifestReagents(UPSTREAM_DIR, MANIFEST_PATH, reagentIds);
  console.log(`Stamped procHashes for ${res.stamped.length} reagent(s): ${res.stamped.join(', ')}`);
  if (res.missing.length > 0) {
    console.error(`Failed to stamp missing reagent(s): ${res.missing.join(', ')}`);
    process.exit(1);
  }
}

if (advanceBase) {
  try {
    const next = advanceManifestBase(ROOT_DIR, UPSTREAM_DIR, MANIFEST_PATH);
    console.log(`Advanced manifest baseCommit to ${next.commit} (${next.date}).`);
    console.log('Remember to sync UPSTREAM_BASELINE in src/engine/constants.ts and docs/UPSTREAM_CACHE.md.');
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
