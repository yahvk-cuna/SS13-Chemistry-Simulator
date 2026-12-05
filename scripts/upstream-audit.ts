import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatAuditReportMarkdown, runUpstreamAudit } from './upstream-audit-lib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '..');
const UPSTREAM_DIR = resolve(ROOT_DIR, '../Tianguan13');
const MANIFEST_PATH = resolve(__dirname, 'upstream-manifest.json');

function parseListFlag(args: string[], flag: string): string[] | undefined {
  const idx = args.indexOf(flag);
  if (idx === -1) return undefined;
  const val = args[idx + 1];
  if (!val || val.startsWith('--')) return [];
  return val
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

if (!existsSync(UPSTREAM_DIR)) {
  console.error(`Upstream repository not found at ${UPSTREAM_DIR}. Please ensure ../Tianguan13 exists.`);
  process.exit(2);
}

if (!existsSync(MANIFEST_PATH)) {
  console.error(`Upstream manifest not found at ${MANIFEST_PATH}.`);
  process.exit(2);
}

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const includeCrossCheck = args.includes('--cross-check');
const filterReagentIds = parseListFlag(args, '--reagent');

const report = runUpstreamAudit({
  rootDir: ROOT_DIR,
  upstreamDir: UPSTREAM_DIR,
  manifestPath: MANIFEST_PATH,
  filterReagentIds,
  includeCrossCheck,
});

if (asJson) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(formatAuditReportMarkdown(report));
}

const hasUnexpectedCrossDrift = Boolean(
  report.crossCheck && report.crossCheck.expectedVsActual.unexpectedDrift.length > 0,
);
process.exit(report.hasIssues || hasUnexpectedCrossDrift ? 1 : 0);
