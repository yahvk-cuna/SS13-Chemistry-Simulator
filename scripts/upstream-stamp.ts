import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { advanceManifestBase, stampManifestReagents } from './upstream-audit-lib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '..');
const UPSTREAM_DIR = resolve(ROOT_DIR, '../Tianguan13');
const MANIFEST_PATH = resolve(__dirname, 'upstream-manifest.json');

function parseListFlag(args: string[], flag: string): string[] {
  const idx = args.indexOf(flag);
  if (idx === -1) return [];
  const val = args[idx + 1];
  if (!val || val.startsWith('--')) return [];
  return val
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

if (!existsSync(UPSTREAM_DIR)) {
  console.error(`Upstream repository not found at ${UPSTREAM_DIR}.`);
  process.exit(2);
}

const args = process.argv.slice(2);
const reagentIds = parseListFlag(args, '--reagent');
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
