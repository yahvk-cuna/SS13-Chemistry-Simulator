import { existsSync } from 'node:fs';
import { MANIFEST_PATH, ROOT_DIR, UPSTREAM_DIR, parseListFlag } from './cli-utils';
import { formatAuditReportMarkdown, runUpstreamAudit } from './upstream-audit-lib';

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
const filterReagentIds = parseListFlag(args, '--reagent') ?? undefined;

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
