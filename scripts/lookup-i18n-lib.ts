export type GlossaryValue =
  | string
  | {
      zh?: string;
      note?: string;
    };

export interface HashPairCatalog {
  en: Record<string, string>;
  zh: Record<string, string>;
}

export interface TypeVarsCatalog {
  name?: Record<string, string>;
  desc?: Record<string, string>;
}

export interface I18nCatalog {
  glossary: Record<string, GlossaryValue>;
  tgui: Record<string, string>;
  datum: HashPairCatalog;
  healthScan: Record<string, string>;
  obj?: HashPairCatalog;
  mob?: HashPairCatalog;
  typeVars?: TypeVarsCatalog;
}

export interface LookupHit {
  en: string;
  zh: string;
  note?: string;
  key?: string;
}

export interface SourceLookupResult {
  priority: 1 | 2 | 3;
  source: string;
  hits: LookupHit[];
  totalMatched: number;
}

export interface QueryLookupResult {
  query: string;
  usedFuzzyFallback: boolean;
  groups: SourceLookupResult[];
}

export interface LookupOptions {
  fuzzy?: boolean;
  limit?: number;
}

function normalizeText(value: string): string {
  return value.trim().toLowerCase();
}

function matchesText(candidate: string, queryNorm: string, fuzzy: boolean): boolean {
  const norm = normalizeText(candidate);
  if (!norm) return false;
  return fuzzy ? norm.includes(queryNorm) : norm === queryNorm;
}

function collectGlossaryHits(
  glossary: Record<string, GlossaryValue>,
  queryNorm: string,
  fuzzy: boolean,
  limit: number,
): SourceLookupResult {
  const hits: LookupHit[] = [];
  let totalMatched = 0;

  for (const [en, raw] of Object.entries(glossary)) {
    const zh = typeof raw === 'string' ? raw : raw?.zh ?? '';
    const note = typeof raw === 'object' && raw !== null ? raw.note : undefined;
    if (matchesText(en, queryNorm, fuzzy) || matchesText(zh, queryNorm, fuzzy)) {
      totalMatched++;
      if (hits.length < limit) {
        hits.push({ en, zh, note });
      }
    }
  }

  return {
    priority: 1,
    source: 'glossary.zh-Hans.json',
    hits,
    totalMatched,
  };
}

function collectFlatHits(
  map: Record<string, string>,
  priority: 1 | 2 | 3,
  source: string,
  queryNorm: string,
  fuzzy: boolean,
  limit: number,
): SourceLookupResult {
  const hits: LookupHit[] = [];
  let totalMatched = 0;

  for (const [en, zh] of Object.entries(map)) {
    if (matchesText(en, queryNorm, fuzzy) || matchesText(zh, queryNorm, fuzzy)) {
      totalMatched++;
      if (hits.length < limit) {
        hits.push({ en, zh });
      }
    }
  }

  return { priority, source, hits, totalMatched };
}

function collectHashPairHits(
  pair: HashPairCatalog,
  priority: 1 | 2 | 3,
  source: string,
  queryNorm: string,
  fuzzy: boolean,
  limit: number,
): SourceLookupResult {
  const hits: LookupHit[] = [];
  const seenPairs = new Set<string>();
  let totalMatched = 0;

  for (const [hashKey, en] of Object.entries(pair.en)) {
    const zh = pair.zh[hashKey] ?? '';
    if (
      matchesText(en, queryNorm, fuzzy) ||
      (zh && matchesText(zh, queryNorm, fuzzy)) ||
      (!fuzzy && normalizeText(hashKey) === queryNorm)
    ) {
      const dedupeKey = `${en}\0${zh}`;
      if (seenPairs.has(dedupeKey)) continue;
      seenPairs.add(dedupeKey);
      totalMatched++;
      if (hits.length < limit) {
        hits.push({ en, zh: zh || '(无中文译文)', key: hashKey });
      }
    }
  }

  return { priority, source, hits, totalMatched };
}

function collectTypeVarHits(
  typeVars: TypeVarsCatalog,
  catalog: I18nCatalog,
  queryNorm: string,
  fuzzy: boolean,
  limit: number,
): SourceLookupResult {
  const hits: LookupHit[] = [];
  let totalMatched = 0;

  const lookupHash = (hashKey: string): { en: string; zh: string } | null => {
    const prefix = hashKey.split('.')[0];
    const pair =
      prefix === 'datum'
        ? catalog.datum
        : prefix === 'obj'
          ? catalog.obj
          : prefix === 'mob'
            ? catalog.mob
            : undefined;
    if (!pair) return null;
    const en = pair.en[hashKey];
    if (en === undefined) return null;
    return { en, zh: pair.zh[hashKey] ?? '(无中文译文)' };
  };

  const buckets: Array<{ kind: 'name' | 'desc'; map: Record<string, string> }> = [];
  if (typeVars.name) buckets.push({ kind: 'name', map: typeVars.name });
  if (typeVars.desc) buckets.push({ kind: 'desc', map: typeVars.desc });

  for (const { kind, map } of buckets) {
    for (const [typePath, hashKey] of Object.entries(map)) {
      const resolved = lookupHash(hashKey);
      const pathMatch = matchesText(typePath, queryNorm, fuzzy);
      const textMatch =
        resolved !== null &&
        (matchesText(resolved.en, queryNorm, fuzzy) || matchesText(resolved.zh, queryNorm, fuzzy));

      if (!pathMatch && !textMatch) continue;
      totalMatched++;
      if (hits.length < limit) {
        hits.push({
          en: resolved ? resolved.en : hashKey,
          zh: resolved ? resolved.zh : '(未加载对应域)',
          key: `${typePath}#${kind}`,
        });
      }
    }
  }

  return {
    priority: 3,
    source: 'type_vars.json',
    hits,
    totalMatched,
  };
}

function runPass(
  catalog: I18nCatalog,
  queryNorm: string,
  fuzzy: boolean,
  limit: number,
): SourceLookupResult[] {
  const results: SourceLookupResult[] = [
    collectGlossaryHits(catalog.glossary, queryNorm, fuzzy, limit),
    collectFlatHits(catalog.tgui, 2, 'zh-Hans/tgui.json', queryNorm, fuzzy, limit),
    collectHashPairHits(catalog.datum, 2, 'en+zh-Hans/datum.json', queryNorm, fuzzy, limit),
    collectFlatHits(catalog.healthScan, 2, 'health_scan_labels.json', queryNorm, fuzzy, limit),
  ];

  if (catalog.obj) {
    results.push(collectHashPairHits(catalog.obj, 3, 'en+zh-Hans/obj.json', queryNorm, fuzzy, limit));
  }
  if (catalog.mob) {
    results.push(collectHashPairHits(catalog.mob, 3, 'en+zh-Hans/mob.json', queryNorm, fuzzy, limit));
  }
  if (catalog.typeVars) {
    results.push(collectTypeVarHits(catalog.typeVars, catalog, queryNorm, fuzzy, limit));
  }

  return results.filter((g) => g.totalMatched > 0);
}

export function lookupTerm(
  catalog: I18nCatalog,
  query: string,
  options: LookupOptions = {},
): QueryLookupResult {
  const limit = options.limit ?? 15;
  const queryNorm = normalizeText(query);
  if (!queryNorm) {
    return { query, usedFuzzyFallback: false, groups: [] };
  }

  if (options.fuzzy) {
    return {
      query,
      usedFuzzyFallback: false,
      groups: runPass(catalog, queryNorm, true, limit),
    };
  }

  const exactGroups = runPass(catalog, queryNorm, false, limit);
  if (exactGroups.length > 0) {
    return { query, usedFuzzyFallback: false, groups: exactGroups };
  }

  const fuzzyGroups = runPass(catalog, queryNorm, true, limit);
  return {
    query,
    usedFuzzyFallback: fuzzyGroups.length > 0,
    groups: fuzzyGroups,
  };
}

function truncateText(text: string, maxLen = 140): string {
  const singleLine = text.replace(/\s+/g, ' ').trim();
  if (singleLine.length <= maxLen) return singleLine;
  return `${singleLine.slice(0, maxLen - 1)}…`;
}

export function formatLookupOutput(results: readonly QueryLookupResult[]): string {
  const sections: string[] = [];

  for (const res of results) {
    const header = res.usedFuzzyFallback
      ? `=== ${res.query}（未精确命中，已回退子串匹配）===`
      : `=== ${res.query} ===`;
    const lines: string[] = [header];

    if (res.groups.length === 0) {
      lines.push('  （无命中；可尝试 --fuzzy 或 --all 扩展到 obj / mob / type_vars）');
    } else {
      for (const group of res.groups) {
        const overflow =
          group.totalMatched > group.hits.length
            ? `（展示前 ${group.hits.length} / 共 ${group.totalMatched} 条）`
            : '';
        lines.push(`  [P${group.priority}] ${group.source}${overflow}`);
        for (const hit of group.hits) {
          const keyPart = hit.key ? ` [${hit.key}]` : '';
          const notePart = hit.note ? `  // note: ${truncateText(hit.note, 120)}` : '';
          lines.push(
            `    - ${truncateText(hit.en)} => ${truncateText(hit.zh)}${keyPart}${notePart}`,
          );
        }
      }
    }

    sections.push(lines.join('\n'));
  }

  return sections.join('\n\n');
}
