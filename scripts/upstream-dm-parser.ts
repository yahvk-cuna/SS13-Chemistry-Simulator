import { createHash } from 'node:crypto';

export const TRACKED_LIFECYCLE_PROCS = [
  'on_mob_life',
  'on_mob_dead',
  'overdose_start',
  'overdose_process',
  'expose_mob',
  'on_mob_add',
  'on_mob_delete',
  'on_mob_metabolize',
  'on_mob_end_metabolize',
  'metabolize_reagent',
] as const;

export type TrackedProcName = (typeof TRACKED_LIFECYCLE_PROCS)[number];
const TRACKED_PROC_SET = new Set<string>(TRACKED_LIFECYCLE_PROCS);

export interface DmProcInfo {
  name: TrackedProcName;
  file: string;
  lineStart: number;
  lineEnd: number;
  rawBody: string;
  normalizedHash: string;
}

export interface RawDmDatum {
  typePath: string;
  file: string;
  overrideFiles: string[];
  vars: Record<string, string>;
  newFlagAdds: string[];
  procs: Partial<Record<TrackedProcName, DmProcInfo[]>>;
}

export type EvalNumResult =
  | { ok: true; value: number; raw: string }
  | { ok: false; raw: string };

export interface ResolvedDmReagent {
  typePath: string;
  file: string;
  overrideFiles: string[];
  isAbstract: boolean;
  name: string | null;
  color: string | null;
  ph: EvalNumResult;
  metabolizationRate: EvalNumResult;
  overdoseThreshold: EvalNumResult;
  purity: EvalNumResult;
  creationPurity: EvalNumResult;
  inverseChemVal: EvalNumResult;
  inverseChemPath: string | null; // null when explicitly null
  inverseChemRaw: string | null;
  toxpwr: EvalNumResult | null;
  liverDamageMultiplier: EvalNumResult | null;
  selfConsuming: boolean | null;
  penetratesSkin: string | null;
  chemicalFlags: string[];
  procHashes: Partial<Record<TrackedProcName, string>>;
  procDetails: Partial<Record<TrackedProcName, DmProcInfo[]>>;
  unresolvedFields: { field: string; raw: string }[];
}

/**
 * Strip DM single-line (//) and block comments while keeping quoted strings intact.
 */
export function stripDmComments(text: string): string {
  let out = '';
  let i = 0;
  let inStr: '"' | "'" | null = null;
  let inBlock = false;
  let inLine = false;

  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];

    if (inLine) {
      if (ch === '\n') {
        inLine = false;
        out += '\n';
      }
      i++;
      continue;
    }

    if (inBlock) {
      if (ch === '*' && next === '/') {
        inBlock = false;
        i += 2;
      } else {
        if (ch === '\n') out += '\n';
        i++;
      }
      continue;
    }

    if (inStr) {
      out += ch;
      if (ch === '\\' && i + 1 < text.length) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === inStr) {
        inStr = null;
      }
      i++;
      continue;
    }

    if (ch === '"' || ch === "'") {
      inStr = ch;
      out += ch;
      i++;
      continue;
    }

    if (ch === '/' && next === '/') {
      inLine = true;
      i += 2;
      continue;
    }

    if (ch === '/' && next === '*') {
      inBlock = true;
      i += 2;
      continue;
    }

    out += ch;
    i++;
  }

  return out;
}

/**
 * Normalize a DM proc body so comment edits, whitespace formatting, and upstream
 * i18n codemod LANG("datum.<hash>", ...) key rotations do not trigger false alarms.
 */
export function normalizeDmProcBody(rawBody: string): string {
  const noComments = stripDmComments(rawBody);
  const foldedLang = noComments.replace(/\bLANG\(\s*"[^"]+"/g, 'LANG("<KEY>"');
  return foldedLang
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/[ \t]+/g, ' '))
    .filter((line) => line.length > 0)
    .join('\n');
}

export function hashDmProcBody(rawBody: string): string {
  const norm = normalizeDmProcBody(rawBody);
  const hex = createHash('sha256').update(norm).digest('hex').slice(0, 12);
  return `sha256:${hex}`;
}

export function parseDmMacros(filesContent: readonly string[]): Record<string, number> {
  const macros: Record<string, number> = {
    REAGENTS_METABOLISM: 0.2,
    REAGENT_STANDARD_PURITY: 0.75,
    CONSUMABLE_STANDARD_PURITY: 0.5,
    CHEMICAL_NORMAL_PH: 7.0,
    REM: 2.5,
  };
  for (const content of filesContent) {
    const clean = stripDmComments(content);
    for (const line of clean.split(/\r?\n/)) {
      const m = /^\s*#define\s+([A-Z0-9_]+)\s+([-+]?\d+(?:\.\d+)?)\s*$/.exec(line);
      if (m) {
        macros[m[1]] = Number(m[2]);
      }
    }
  }
  return macros;
}

export function parseAllergyBlacklist(allergicDmSource: string): string[] {
  const clean = stripDmComments(allergicDmSource);
  const match = /GLOBAL_LIST_INIT\(\s*allergy_reagent_blacklist\s*,([\s\S]*?)\)\s*\)\s*\)/.exec(clean);
  if (!match) return [];
  const paths: string[] = [];
  const pathRegex = /\/datum\/reagent(?:\/[a-zA-Z0-9_]+)+/g;
  let m: RegExpExecArray | null;
  while ((m = pathRegex.exec(match[1])) !== null) {
    paths.push(m[0]);
  }
  return Array.from(new Set(paths)).sort();
}

export function isPathInTypecache(typePath: string, prefixes: readonly string[]): boolean {
  return prefixes.some((p) => typePath === p || typePath.startsWith(`${p}/`));
}

/**
 * Evaluate simple numeric literals & basic arithmetic over known macros.
 * Anything complex returns { ok: false, raw } so it can be flagged as NEEDS_AI_READ.
 */
export function evalSimpleNumericExpr(rawExpr: string, macros: Readonly<Record<string, number>>): EvalNumResult {
  const trimmed = stripDmComments(rawExpr).trim();
  if (!trimmed) return { ok: false, raw: rawExpr };

  // Replace known macros with numeric values
  const substituted = trimmed.replace(/\b[A-Z][A-Z0-9_]*\b/g, (ident) => {
    if (ident in macros) return String(macros[ident]);
    return ident;
  });

  // Only allow safe arithmetic characters: digits, dot, whitespace, +, -, *, /, (, )
  if (!/^[\d.+\-*/()\s]+$/.test(substituted)) {
    return { ok: false, raw: trimmed };
  }

  try {
    const val = parseArithmetic(substituted);
    if (!Number.isFinite(val)) return { ok: false, raw: trimmed };
    return { ok: true, value: Number(val.toFixed(6)), raw: trimmed };
  } catch {
    return { ok: false, raw: trimmed };
  }
}

function parseArithmetic(expr: string): number {
  let pos = 0;
  const skipWs = () => {
    while (pos < expr.length && /\s/.test(expr[pos])) pos++;
  };

  const parseExpr = (): number => {
    let left = parseTerm();
    while (true) {
      skipWs();
      if (expr[pos] === '+') {
        pos++;
        left += parseTerm();
      } else if (expr[pos] === '-') {
        pos++;
        left -= parseTerm();
      } else {
        break;
      }
    }
    return left;
  };

  const parseTerm = (): number => {
    let left = parseFactor();
    while (true) {
      skipWs();
      if (expr[pos] === '*') {
        pos++;
        left *= parseFactor();
      } else if (expr[pos] === '/') {
        pos++;
        left /= parseFactor();
      } else {
        break;
      }
    }
    return left;
  };

  const parseFactor = (): number => {
    skipWs();
    if (expr[pos] === '+') {
      pos++;
      return parseFactor();
    }
    if (expr[pos] === '-') {
      pos++;
      return -parseFactor();
    }
    if (expr[pos] === '(') {
      pos++;
      const val = parseExpr();
      skipWs();
      if (expr[pos] !== ')') throw new Error('Unmatched parenthesis');
      pos++;
      return val;
    }
    const start = pos;
    while (pos < expr.length && /[\d.]/.test(expr[pos])) pos++;
    if (start === pos) throw new Error('Expected number');
    const num = Number(expr.slice(start, pos));
    if (!Number.isFinite(num)) throw new Error('Invalid number');
    return num;
  };

  const result = parseExpr();
  skipWs();
  if (pos !== expr.length) throw new Error('Trailing tokens');
  return result;
}

function getOrCreateDatum(index: Map<string, RawDmDatum>, typePath: string, relPath: string): RawDmDatum {
  let datum = index.get(typePath);
  if (!datum) {
    datum = {
      typePath,
      file: relPath,
      overrideFiles: [],
      vars: {},
      newFlagAdds: [],
      procs: {},
    };
    index.set(typePath, datum);
  } else if (datum.file !== relPath && !datum.overrideFiles.includes(relPath)) {
    datum.overrideFiles.push(relPath);
  }
  return datum;
}

function collectIndentedBlock(lines: string[], startIdx: number, headerIndent: number): { endIdx: number; body: string } {
  const bodyLines: string[] = [];
  let j = startIdx + 1;
  while (j < lines.length) {
    const l = lines[j];
    if (/^\s*$/.test(l)) {
      bodyLines.push(l);
      j++;
      continue;
    }
    const indentMatch = /^(\t*)/.exec(l);
    const indent = indentMatch ? indentMatch[1].length : 0;
    if (indent <= headerIndent) {
      break;
    }
    bodyLines.push(l);
    j++;
  }
  // Trim trailing empty lines
  while (bodyLines.length > 0 && /^\s*$/.test(bodyLines[bodyLines.length - 1])) {
    bodyLines.pop();
    j--;
  }
  return { endIdx: j - 1, body: bodyLines.join('\n') };
}

function extractFlagsFromExpr(expr: string): string[] {
  const clean = stripDmComments(expr);
  const matches = clean.match(/\bREAGENT_[A-Z0-9_]+\b/g);
  return matches ? Array.from(new Set(matches)) : [];
}

/**
 * Parse a list of DM reagent files (ordered base -> modular overrides) into a unified datum index.
 */
export function parseDmReagentFiles(files: readonly { relPath: string; content: string }[]): Map<string, RawDmDatum> {
  const index = new Map<string, RawDmDatum>();

  for (const { relPath, content } of files) {
    const lines = content.split(/\r?\n/);
    let currentDatumPath: string | null = null;
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];

      // Top-level path declaration (no leading tab/space)
      if (/^\/datum\/reagent\b/.test(line)) {
        const cleanLine = stripDmComments(line).trim();

        // Case 1: Top-level proc header `/datum/reagent/.../procName(...)` or `/datum/reagent/.../proc/procName(...)`
        const procMatch = /^(\/datum\/reagent(?:\/[a-zA-Z0-9_]+)*)\/(?:proc\/)?([a-zA-Z0-9_]+)\s*\(/.exec(cleanLine);
        if (procMatch) {
          const ownerPath = procMatch[1];
          const procName = procMatch[2];
          const { endIdx, body } = collectIndentedBlock(lines, i, 0);
          currentDatumPath = null;

          if (procName === 'New') {
            const datum = getOrCreateDatum(index, ownerPath, relPath);
            for (const bLine of stripDmComments(body).split(/\r?\n/)) {
              const flagAdd = /chemical_flags\s*\|=\s*(.+)$/.exec(bLine);
              if (flagAdd) {
                datum.newFlagAdds.push(...extractFlagsFromExpr(flagAdd[1]));
              }
            }
          } else if (TRACKED_PROC_SET.has(procName)) {
            const datum = getOrCreateDatum(index, ownerPath, relPath);
            const tName = procName as TrackedProcName;
            const list = datum.procs[tName] ?? [];
            list.push({
              name: tName,
              file: relPath,
              lineStart: i + 1,
              lineEnd: endIdx + 1,
              rawBody: `${line}\n${body}`,
              normalizedHash: hashDmProcBody(`${line}\n${body}`),
            });
            datum.procs[tName] = list;
          }

          i = endIdx + 1;
          continue;
        }

        // Case 2: Top-level datum header `/datum/reagent/...`
        const datumMatch = /^(\/datum\/reagent(?:\/[a-zA-Z0-9_]+)*)\s*$/.exec(cleanLine);
        if (datumMatch) {
          currentDatumPath = datumMatch[1];
          getOrCreateDatum(index, currentDatumPath, relPath);
          i++;
          continue;
        }

        currentDatumPath = null;
        i++;
        continue;
      }

      // Non-reagent top-level declaration resets current datum context
      if (line.length > 0 && !/^\s/.test(line) && !/^\/\//.test(line) && !/^\/\*/.test(line)) {
        currentDatumPath = null;
        i++;
        continue;
      }

      // Inside a datum block: inspect 1-tab declarations
      if (currentDatumPath && /^\t[^\t]/.test(line)) {
        const cleanInner = stripDmComments(line).trim();

        // Indented proc definition inside datum block
        const innerProcMatch = /^(?:proc\/)?([a-zA-Z0-9_]+)\s*\(/.exec(cleanInner);
        if (innerProcMatch && !cleanInner.includes('=')) {
          const procName = innerProcMatch[1];
          const { endIdx, body } = collectIndentedBlock(lines, i, 1);
          if (procName === 'New') {
            const datum = getOrCreateDatum(index, currentDatumPath, relPath);
            for (const bLine of stripDmComments(body).split(/\r?\n/)) {
              const flagAdd = /chemical_flags\s*\|=\s*(.+)$/.exec(bLine);
              if (flagAdd) {
                datum.newFlagAdds.push(...extractFlagsFromExpr(flagAdd[1]));
              }
            }
          } else if (TRACKED_PROC_SET.has(procName)) {
            const datum = getOrCreateDatum(index, currentDatumPath, relPath);
            const tName = procName as TrackedProcName;
            const list = datum.procs[tName] ?? [];
            list.push({
              name: tName,
              file: relPath,
              lineStart: i + 1,
              lineEnd: endIdx + 1,
              rawBody: `${line}\n${body}`,
              normalizedHash: hashDmProcBody(`${line}\n${body}`),
            });
            datum.procs[tName] = list;
          }
          i = endIdx + 1;
          continue;
        }

        // Simple 1-tab property assignment: `var/foo = bar` or `foo = bar`
        const varMatch = /^(?:var\/(?:[a-zA-Z0-9_/]+\/)?)?([a-zA-Z0-9_]+)\s*=\s*(.+)$/.exec(cleanInner);
        if (varMatch) {
          const key = varMatch[1];
          const val = varMatch[2].trim();
          const datum = getOrCreateDatum(index, currentDatumPath, relPath);
          datum.vars[key] = val;
        }
      }

      i++;
    }
  }

  return index;
}

function getAncestryChain(typePath: string): string[] {
  const parts = typePath.split('/').filter(Boolean);
  const chain: string[] = [];
  // Start from /datum/reagent (depth 2) up to full typePath
  for (let len = 2; len <= parts.length; len++) {
    chain.push(`/${parts.slice(0, len).join('/')}`);
  }
  return chain;
}

function parseQuotedString(raw: string | undefined): string | null {
  if (!raw) return null;
  const m = /^"((?:[^"\\]|\\.)*)"$/.exec(stripDmComments(raw).trim());
  return m ? m[1] : null;
}

function parseDmBool(raw: string | undefined): boolean | null {
  if (!raw) return null;
  const t = stripDmComments(raw).trim();
  if (t === 'TRUE' || t === '1') return true;
  if (t === 'FALSE' || t === '0') return false;
  return null;
}

export function resolveDmReagent(
  typePath: string,
  index: Map<string, RawDmDatum>,
  macros: Readonly<Record<string, number>>,
): ResolvedDmReagent | null {
  const leaf = index.get(typePath);
  if (!leaf) return null;

  const chain = getAncestryChain(typePath);
  const mergedVars: Record<string, string> = {};
  const flagAdds = new Set<string>();
  const procDetails: Partial<Record<TrackedProcName, DmProcInfo[]>> = {};

  for (const ancestorPath of chain) {
    const node = index.get(ancestorPath);
    if (!node) continue;
    for (const [k, v] of Object.entries(node.vars)) {
      mergedVars[k] = v;
    }
    for (const f of node.newFlagAdds) {
      flagAdds.add(f);
    }
  }

  // Track procs declared directly on leaf (including modular overrides)
  const procHashes: Partial<Record<TrackedProcName, string>> = {};
  for (const procName of TRACKED_LIFECYCLE_PROCS) {
    const entries = leaf.procs[procName];
    if (entries && entries.length > 0) {
      procDetails[procName] = entries;
      const combined = entries.map((e) => e.rawBody).join('\n---\n');
      procHashes[procName] = hashDmProcBody(combined);
    }
  }

  const unresolvedFields: { field: string; raw: string }[] = [];
  const evalTracked = (field: string, fallback: string): EvalNumResult => {
    const raw = mergedVars[field] ?? fallback;
    const res = evalSimpleNumericExpr(raw, macros);
    if (!res.ok) unresolvedFields.push({ field, raw: res.raw });
    return res;
  };

  const ph = evalTracked('ph', '7');
  const metabolizationRate = evalTracked('metabolization_rate', 'REAGENTS_METABOLISM');
  const overdoseThreshold = evalTracked('overdose_threshold', '0');
  const purity = evalTracked('purity', '1');
  const creationPurity = evalTracked('creation_purity', mergedVars.purity ?? '1');
  const inverseChemVal = evalTracked('inverse_chem_val', '0.25');

  const toxpwr = mergedVars.toxpwr !== undefined ? evalTracked('toxpwr', '0') : null;
  const liverDamageMultiplier =
    mergedVars.liver_damage_multiplier !== undefined
      ? evalTracked('liver_damage_multiplier', '1')
      : null;

  const inverseChemRaw = mergedVars.inverse_chem ?? null;
  let inverseChemPath: string | null = null;
  if (inverseChemRaw) {
    const cleanInv = stripDmComments(inverseChemRaw).trim();
    if (cleanInv === 'null') {
      inverseChemPath = null;
    } else if (/^\/datum\/reagent(?:\/[a-zA-Z0-9_]+)+$/.test(cleanInv)) {
      inverseChemPath = cleanInv;
    } else {
      unresolvedFields.push({ field: 'inverse_chem', raw: cleanInv });
    }
  }

  const staticFlags = mergedVars.chemical_flags ? extractFlagsFromExpr(mergedVars.chemical_flags) : [];
  const chemicalFlags = Array.from(new Set([...staticFlags, ...flagAdds])).sort();

  const abstractRaw = leaf.vars.abstract_type ? stripDmComments(leaf.vars.abstract_type).trim() : null;
  const isAbstract = abstractRaw === typePath;

  return {
    typePath,
    file: leaf.file,
    overrideFiles: [...leaf.overrideFiles],
    isAbstract,
    name: parseQuotedString(leaf.vars.name ?? mergedVars.name),
    color: parseQuotedString(mergedVars.color),
    ph,
    metabolizationRate,
    overdoseThreshold,
    purity,
    creationPurity,
    inverseChemVal,
    inverseChemPath,
    inverseChemRaw,
    toxpwr,
    liverDamageMultiplier,
    selfConsuming: parseDmBool(mergedVars.self_consuming),
    penetratesSkin: mergedVars.penetrates_skin ? stripDmComments(mergedVars.penetrates_skin).trim() : null,
    chemicalFlags,
    procHashes,
    procDetails,
    unresolvedFields,
  };
}
