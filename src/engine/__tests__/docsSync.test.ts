import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  parseReagentLineRanges,
  renderReagentIndexMarkdown,
} from '../../../scripts/reagent-index-lib';
import { UPSTREAM_BASELINE } from '../constants';
import { REAGENT_LIST } from '../reagents';
import { REAGENT_SHARE_ORDER } from '../scenarioShare';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '../../..');

function readRepoFile(relPath: string): string {
  return readFileSync(resolve(ROOT_DIR, relPath), 'utf8');
}

function extractRelativeMarkdownLinks(markdown: string): string[] {
  const links: string[] = [];
  const regex = /\[[^\]]+\]\(([^)]+)\)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(markdown)) !== null) {
    const raw = match[1].trim();
    if (
      !raw ||
      raw.startsWith('#') ||
      /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw)
    ) {
      continue;
    }
    const cleanPath = raw.split('#')[0].split('?')[0];
    if (cleanPath) {
      links.push(cleanPath);
    }
  }
  return links;
}

function resolveUpstreamDir(): string | null {
  const sibling = resolve(ROOT_DIR, '../Tianguan13');
  return existsSync(sibling) ? sibling : null;
}

describe('agent docs & reagent index sync', () => {
  it('keeps REAGENT_LIST and REAGENT_SHARE_ORDER in exact 1:1 sync without duplicates', () => {
    const listIds = REAGENT_LIST.map((r) => r.id);
    const shareIds = [...REAGENT_SHARE_ORDER];

    expect(new Set(listIds).size).toBe(listIds.length);
    expect(new Set(shareIds).size).toBe(shareIds.length);
    expect(new Set(listIds)).toEqual(new Set(shareIds));
  });

  it('freezes REAGENT_SHARE_ORDER slots in exact lock sync (append-only)', () => {
    const locked = JSON.parse(
      readRepoFile('src/engine/__tests__/fixtures/reagent-share-order.lock.json'),
    ) as string[];
    const current = [...REAGENT_SHARE_ORDER];

    expect(current.length).toBe(locked.length);
    for (let i = 0; i < locked.length; i++) {
      expect(current[i], `slot #${i} must remain '${locked[i]}'`).toBe(locked[i]);
    }
  });

  it('keeps UPSTREAM_BASELINE commit in sync with docs/UPSTREAM_CACHE.md and scripts/upstream-manifest.json', () => {
    const cacheDoc = readRepoFile('docs/UPSTREAM_CACHE.md');
    const match = /当前基准提交[^`]*`([0-9a-f]{40})`/.exec(cacheDoc);
    expect(match).not.toBeNull();
    expect(UPSTREAM_BASELINE.commit).toBe(match![1]);
    expect(UPSTREAM_BASELINE.shortCommit).toBe(UPSTREAM_BASELINE.commit.slice(0, 8));

    const manifest = JSON.parse(readRepoFile('scripts/upstream-manifest.json')) as {
      baseCommit: string;
      baseCommitDate: string;
      reagents: Record<string, { typePath: string }>;
    };
    expect(manifest.baseCommit).toBe(UPSTREAM_BASELINE.commit);
    expect(manifest.baseCommitDate).toBe(UPSTREAM_BASELINE.commitDate);

    const listIds = new Set(REAGENT_LIST.map((r) => r.id));
    const manifestIds = new Set(Object.keys(manifest.reagents));
    expect(manifestIds).toEqual(listIds);
  });

  it('parses line ranges in src/engine/reagents.ts for every reagent', () => {
    const source = readRepoFile('src/engine/reagents.ts');
    const ranges = parseReagentLineRanges(source);

    const missing = REAGENT_LIST.filter((r) => !ranges.has(r.id)).map((r) => r.id);
    expect(missing).toEqual([]);

    for (const r of REAGENT_LIST) {
      const range = ranges.get(r.id);
      expect(range).toBeDefined();
      expect(range!.start).toBeGreaterThan(0);
      expect(range!.end).toBeGreaterThan(range!.start);
    }
  });

  it('keeps docs/REAGENT_INDEX.md in sync with src/engine/reagents.ts (run `bun run docs:gen`)', () => {
    const actual = readRepoFile('docs/REAGENT_INDEX.md');
    const expected = renderReagentIndexMarkdown();
    expect(actual).toBe(expected);
  });

  it('has only existing relative file links in committed project docs', () => {
    const docFiles = [
      'AGENTS.md',
      'README.md',
      'CHANGELOG.md',
      '.agents/skills/upstream-sync/SKILL.md',
      'docs/ARCHITECTURE.md',
      'docs/REAGENT_INDEX.md',
      'docs/UPSTREAM_CACHE.md',
    ];
    const broken: string[] = [];

    for (const relDoc of docFiles) {
      const docDir = dirname(resolve(ROOT_DIR, relDoc));
      const links = extractRelativeMarkdownLinks(readRepoFile(relDoc));
      for (const link of links) {
        const target = resolve(docDir, link);
        if (!existsSync(target)) {
          broken.push(`${relDoc} -> ${link}`);
        }
      }
    }

    expect(broken).toEqual([]);
  });

  it('forbids local absolute paths, file:// links, and #L line-number anchors in committed project docs', () => {
    const docFiles = [
      'AGENTS.md',
      'README.md',
      'CHANGELOG.md',
      '.agents/skills/upstream-sync/SKILL.md',
      'docs/ARCHITECTURE.md',
      'docs/REAGENT_INDEX.md',
      'docs/UPSTREAM_CACHE.md',
    ];
    const forbidden = /(?:\/home\/|\/Users\/|(?<![a-zA-Z0-9_])[A-Za-z]:[\\/]|file:\/\/|~\/|#L\d+)/;
    const violations: string[] = [];

    for (const relDoc of docFiles) {
      const content = readRepoFile(relDoc);
      if (forbidden.test(content)) {
        violations.push(relDoc);
      }
    }

    expect(violations).toEqual([]);
  });

  it.skipIf(!resolveUpstreamDir())(
    'validates upstream paths in docs/UPSTREAM_CACHE.md when Tianguan13 repo is accessible',
    () => {
      const upstreamDir = resolveUpstreamDir()!;
      const content = readRepoFile('docs/UPSTREAM_CACHE.md');
      const pathRegex = /`((?:code|modular_[a-z0-9_]+|strings|tools)\/[^`\s]+\.(?:dm|json))`/g;
      const checked = new Set<string>();
      const missing: string[] = [];

      let match: RegExpExecArray | null;
      while ((match = pathRegex.exec(content)) !== null) {
        const rel = match[1];
        if (checked.has(rel)) continue;
        checked.add(rel);
        if (!existsSync(resolve(upstreamDir, rel))) {
          missing.push(rel);
        }
      }

      expect(checked.size).toBeGreaterThan(20);
      expect(missing).toEqual([]);
    },
  );
});
