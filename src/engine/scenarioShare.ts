import {
  BLOOD_VOLUME_NORMAL,
  BRAIN_DAMAGE_DEATH,
  DEFAULT_FIXED_DURATION_SECONDS,
  DOSE_BOUNDS,
  EYES_MAX_HEALTH,
  GROUP_ID_MAX,
  GROUP_ID_MIN,
  HEART_MAX_HEALTH,
  LIVER_PRESETS,
  MAX_DURATION_SECONDS,
  MAX_STAMINA,
  MIN_FIXED_DURATION_SECONDS,
  STANDARD_ORGAN_THRESHOLD,
  clamp,
} from './constants';
import {
  DEFAULT_DURATION_SECONDS,
  DEFAULT_RNG_MODE,
  DEFAULT_SEED,
  createBlankScenario,
  makeBasePatient,
  makeDefaultClothingProtection,
} from './patientDefaults';
import { REAGENTS, resolveReagentId } from './reagents';
import { REAGENT_INDEX_BY_ID, REAGENT_SHARE_ORDER } from './reagentShareOrder';
import { sanitizeDoseEvent } from './regimenStorage';
import type {
  ClothingZone,
  ClothingZoneCoverage,
  DeliveryMethod,
  DoseEvent,
  EnvironmentPreset,
  LiverTypeId,
  OrganSlot,
  PatientConfig,
  RngMode,
  SimScenario,
  WoundSeverity,
} from './types';

export {
  DEFAULT_DURATION_SECONDS,
  DEFAULT_RNG_MODE,
  DEFAULT_SEED,
  REAGENT_SHARE_ORDER,
  createBlankScenario,
  makeBasePatient,
  makeDefaultClothingProtection,
};

export const SCENARIO_HASH_KEY = 's';

const BINARY_FORMAT_VERSION = 3;
const LEGACY_V2_FORMAT_VERSION = 2;
const LEGACY_BINARY_FORMAT_VERSION = 1;
const LEGACY_DEFAULT_DURATION_SECONDS = DEFAULT_FIXED_DURATION_SECONDS;

const METHOD_ORDER: readonly DeliveryMethod[] = ['PATCH', 'INJECT', 'INGEST', 'IV_DRIP', 'TOUCH', 'VAPOR'];
const LIVER_TYPE_ORDER: readonly LiverTypeId[] = ['organic', 'evolved', 'cyber_t1', 'cyber_t2', 'cyber_t3', 'none'];
const ENV_ORDER: readonly EnvironmentPreset[] = ['normal', 'cryo', 'hot', 'vacuum'];
const WOUND_ORDER: readonly WoundSeverity[] = ['none', 'moderate', 'severe', 'critical'];
const ORGAN_ORDER: readonly OrganSlot[] = ['liver', 'heart', 'lungs', 'stomach', 'brain', 'eyes', 'ears'];
const CLOTHING_ZONE_ORDER: readonly ClothingZone[] = ['head', 'chest', 'arms', 'legs'];
const CLOTHING_COV_ORDER: readonly ClothingZoneCoverage[] = ['none', 'normal', 'acidproof'];

const PATIENT_BIT = {
  ORGANS: 1 << 5,
  ALLERGIES: 1 << 6,
  LIVER_TYPE: 1 << 7,
  WOUNDS: 1 << 11,
  ENVIRONMENT: 1 << 14,
  STATUS_FLAGS: 1 << 15,
  TOUCH_PROTECTION: 1 << 16,
  CLOTHING_DETAILED: 1 << 17,
} as const;

type NumericPatientKey =
  | 'brute'
  | 'burn'
  | 'tox'
  | 'oxy'
  | 'stamina'
  | 'metabolismEfficiency'
  | 'bloodVolume'
  | 'bleedFlow'
  | 'bodyTemp'
  | 'ambientTemp';

interface ScalarFieldSpec {
  key: NumericPatientKey;
  bit: number;
  min: number;
  max: number;
}

const DAMAGE_SCALAR_FIELDS: readonly ScalarFieldSpec[] = [
  { key: 'brute', bit: 1 << 0, min: 0, max: 400 },
  { key: 'burn', bit: 1 << 1, min: 0, max: 400 },
  { key: 'tox', bit: 1 << 2, min: 0, max: 400 },
  { key: 'oxy', bit: 1 << 3, min: 0, max: 400 },
  { key: 'stamina', bit: 1 << 4, min: 0, max: MAX_STAMINA },
];

const BLOOD_SCALAR_FIELDS: readonly ScalarFieldSpec[] = [
  { key: 'metabolismEfficiency', bit: 1 << 8, min: 0.25, max: 3 },
  { key: 'bloodVolume', bit: 1 << 9, min: 0, max: BLOOD_VOLUME_NORMAL },
  { key: 'bleedFlow', bit: 1 << 10, min: 0, max: 30 },
];

const TEMP_SCALAR_FIELDS: readonly ScalarFieldSpec[] = [
  { key: 'bodyTemp', bit: 1 << 12, min: 50, max: 1000 },
  { key: 'ambientTemp', bit: 1 << 13, min: 2.7, max: 1200 },
];

const ALL_SCALAR_FIELDS: readonly ScalarFieldSpec[] = [
  ...DAMAGE_SCALAR_FIELDS,
  ...BLOOD_SCALAR_FIELDS,
  ...TEMP_SCALAR_FIELDS,
];

class ByteWriter {
  private readonly buf: number[] = [];

  writeU8(byte: number): void {
    this.buf.push(Math.max(0, Math.min(255, Math.round(byte))) & 0xff);
  }

  writeVarUint(n: number): void {
    let v = Math.max(0, Math.floor(n));
    while (v >= 0x80) {
      this.buf.push((v % 0x80) | 0x80);
      v = Math.floor(v / 0x80);
    }
    this.buf.push(v);
  }

  writeCompactNum(val: number): void {
    const scaled = Math.max(0, Math.round(val * 100));
    if (scaled % 100 === 0) {
      this.writeVarUint((scaled / 100) * 2);
    } else {
      this.writeVarUint(scaled * 2 + 1);
    }
  }

  toUint8Array(): Uint8Array {
    return new Uint8Array(this.buf);
  }
}

class ByteReader {
  offset = 0;

  constructor(private readonly bytes: Uint8Array) {}

  get length(): number {
    return this.bytes.length;
  }

  readU8(): number {
    if (this.offset >= this.bytes.length) {
      throw new Error('分享链接编码无效或已被截断，无法解析场景数据。');
    }
    return this.bytes[this.offset++];
  }

  readVarUint(): number {
    let result = 0;
    let multiplier = 1;
    for (let i = 0; i < 8; i++) {
      const b = this.readU8();
      result += (b & 0x7f) * multiplier;
      if ((b & 0x80) === 0) return result;
      multiplier *= 128;
    }
    throw new Error('分享链接数值溢出，无法解析场景数据。');
  }

  readCompactNum(): number {
    const raw = this.readVarUint();
    if (raw % 2 === 0) return raw / 2;
    return ((raw - 1) / 2) / 100;
  }
}

function readEnumU8<T>(reader: ByteReader, order: readonly T[], errMsg: string): T {
  const idx = reader.readU8();
  if (idx >= order.length) throw new Error(errMsg);
  return order[idx];
}

function writeScalarFields(
  writer: ByteWriter,
  pMask: number,
  patient: PatientConfig,
  fields: readonly ScalarFieldSpec[],
): void {
  for (const f of fields) {
    if (pMask & f.bit) {
      writer.writeCompactNum(clamp(patient[f.key], f.min, f.max));
    }
  }
}

function readScalarFields(
  reader: ByteReader,
  pMask: number,
  base: PatientConfig,
  fields: readonly ScalarFieldSpec[],
  out: Partial<Record<NumericPatientKey, number>>,
): void {
  for (const f of fields) {
    out[f.key] = pMask & f.bit ? clamp(reader.readCompactNum(), f.min, f.max) : base[f.key];
  }
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(input: string): Uint8Array {
  if (!/^[A-Za-z0-9\-_]+$/.test(input)) {
    throw new Error('分享链接编码无效或已被截断，无法解析场景数据。');
  }
  const clean = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (clean.length % 4)) % 4;
  const padded = clean + '='.repeat(padLen);
  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    throw new Error('分享链接编码无效或已被截断，无法解析场景数据。');
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function computePatientMask(patient: PatientConfig): {
  pMask: number;
  orgMask: number;
  validAllergyIndices: number[];
  statusFlags: number;
} {
  const base = makeBasePatient();
  let pMask = 0;

  for (const f of ALL_SCALAR_FIELDS) {
    if (patient[f.key] !== base[f.key]) pMask |= f.bit;
  }

  let orgMask = 0;
  ORGAN_ORDER.forEach((slot, idx) => {
    if (patient.organs[slot] > 0) orgMask |= 1 << idx;
  });
  if (orgMask !== 0) pMask |= PATIENT_BIT.ORGANS;

  const validAllergyIndices: number[] = [];
  const seenAllergies = new Set<string>();
  for (const rawId of patient.allergies) {
    const id = resolveReagentId(rawId);
    if (seenAllergies.has(id)) continue;
    const idx = REAGENT_INDEX_BY_ID.get(id);
    if (idx !== undefined && REAGENTS[id]) {
      seenAllergies.add(id);
      validAllergyIndices.push(idx);
    }
  }
  if (validAllergyIndices.length > 0) pMask |= PATIENT_BIT.ALLERGIES;

  if (patient.liverType !== base.liverType) pMask |= PATIENT_BIT.LIVER_TYPE;

  const hasCustomWounds =
    patient.woundSeverity !== base.woundSeverity ||
    (patient.woundSeverity !== 'none' && patient.woundCount !== base.woundCount);
  if (hasCustomWounds) pMask |= PATIENT_BIT.WOUNDS;

  if (patient.environment !== base.environment) pMask |= PATIENT_BIT.ENVIRONMENT;

  let statusFlags = 0;
  if (patient.onFire) statusFlags |= 1 << 0;
  if (patient.irradiated) statusFlags |= 1 << 1;
  if (patient.unconscious) statusFlags |= 1 << 2;
  if (patient.inStasis) statusFlags |= 1 << 3;
  if (patient.husked) statusFlags |= 1 << 4;
  if (patient.chemicalAllergy) statusFlags |= 1 << 5;
  if (patient.onFire && Math.round(clamp(patient.fireStacks, 1, 100) * 100) !== 1000) {
    statusFlags |= 1 << 6;
  }
  if (statusFlags !== 0) pMask |= PATIENT_BIT.STATUS_FLAGS;

  if (patient.touchProtection !== base.touchProtection) pMask |= PATIENT_BIT.TOUCH_PROTECTION;
  if (patient.clothingProtection?.mode === 'detailed') pMask |= PATIENT_BIT.CLOTHING_DETAILED;

  return { pMask, orgMask, validAllergyIndices, statusFlags };
}

function writePatient(
  writer: ByteWriter,
  patient: PatientConfig,
  meta: ReturnType<typeof computePatientMask>,
): void {
  const { pMask, orgMask, validAllergyIndices, statusFlags } = meta;
  writer.writeVarUint(pMask);

  writeScalarFields(writer, pMask, patient, DAMAGE_SCALAR_FIELDS);

  if (pMask & PATIENT_BIT.ORGANS) {
    writer.writeU8(orgMask);
    ORGAN_ORDER.forEach((slot, idx) => {
      if (orgMask & (1 << idx)) {
        writer.writeCompactNum(Math.max(0, patient.organs[slot]));
      }
    });
  }

  if (pMask & PATIENT_BIT.ALLERGIES) {
    writer.writeVarUint(validAllergyIndices.length);
    for (const idx of validAllergyIndices) writer.writeVarUint(idx);
  }

  if (pMask & PATIENT_BIT.LIVER_TYPE) {
    writer.writeU8(Math.max(0, LIVER_TYPE_ORDER.indexOf(patient.liverType)));
  }

  writeScalarFields(writer, pMask, patient, BLOOD_SCALAR_FIELDS);

  if (pMask & PATIENT_BIT.WOUNDS) {
    const wsIdx = Math.max(0, WOUND_ORDER.indexOf(patient.woundSeverity));
    const wc = patient.woundSeverity === 'none' ? 0 : Math.round(clamp(patient.woundCount, 0, 20));
    writer.writeU8((wsIdx << 5) | (wc & 0x1f));
  }

  writeScalarFields(writer, pMask, patient, TEMP_SCALAR_FIELDS);

  if (pMask & PATIENT_BIT.ENVIRONMENT) {
    writer.writeU8(Math.max(0, ENV_ORDER.indexOf(patient.environment)));
  }

  if (pMask & PATIENT_BIT.STATUS_FLAGS) {
    writer.writeU8(statusFlags);
    if (statusFlags & (1 << 6)) {
      writer.writeCompactNum(clamp(patient.fireStacks, 1, 100));
    }
  }

  if (pMask & PATIENT_BIT.TOUCH_PROTECTION) {
    writer.writeU8(Math.round(clamp(patient.touchProtection, 0, 1) * 100));
  }

  if (pMask & PATIENT_BIT.CLOTHING_DETAILED) {
    const cp = patient.clothingProtection;
    let zoneByte = 0;
    CLOTHING_ZONE_ORDER.forEach((z, idx) => {
      const cIdx = Math.max(0, CLOTHING_COV_ORDER.indexOf(cp.zones[z]));
      zoneByte |= (cIdx & 0b11) << (idx * 2);
    });
    writer.writeU8(zoneByte);
    writer.writeVarUint(clamp(Math.round(cp.integrity), 10, 1000));
  }
}

function readPatient(reader: ByteReader): PatientConfig {
  const pMask = reader.readVarUint();
  if (pMask >= 1 << 18) {
    throw new Error('不支持的患者参数字段或分享链接已损坏。');
  }

  const base = makeBasePatient();
  const scalars: Partial<Record<NumericPatientKey, number>> = {};

  readScalarFields(reader, pMask, base, DAMAGE_SCALAR_FIELDS, scalars);

  const rawOrgans: Record<OrganSlot, number> = { ...base.organs };
  if (pMask & PATIENT_BIT.ORGANS) {
    const orgMask = reader.readU8();
    if (orgMask & 0x80) {
      throw new Error('分享链接器官掩码无效，无法解析场景。');
    }
    ORGAN_ORDER.forEach((slot, idx) => {
      if (orgMask & (1 << idx)) {
        rawOrgans[slot] = reader.readCompactNum();
      }
    });
  }

  const allergies: string[] = [];
  if (pMask & PATIENT_BIT.ALLERGIES) {
    const count = reader.readVarUint();
    if (count > REAGENT_SHARE_ORDER.length) {
      throw new Error('分享链接过敏原数量异常，无法解析场景。');
    }
    for (let i = 0; i < count; i++) {
      const idx = reader.readVarUint();
      const rawId = REAGENT_SHARE_ORDER[idx];
      const id = rawId ? resolveReagentId(rawId) : '';
      if (!id || !REAGENTS[id]) {
        throw new Error('分享链接包含未知的过敏原索引，无法解析场景。');
      }
      if (!allergies.includes(id)) allergies.push(id);
    }
  }

  const liverType =
    pMask & PATIENT_BIT.LIVER_TYPE
      ? readEnumU8(reader, LIVER_TYPE_ORDER, '分享链接包含未知的肝脏型号，无法解析场景。')
      : base.liverType;

  readScalarFields(reader, pMask, base, BLOOD_SCALAR_FIELDS, scalars);

  let woundSeverity = base.woundSeverity;
  let woundCount = base.woundCount;
  if (pMask & PATIENT_BIT.WOUNDS) {
    const wb = reader.readU8();
    const wsIdx = wb >> 5;
    if (wsIdx >= WOUND_ORDER.length) {
      throw new Error('分享链接包含未知的伤口等级，无法解析场景。');
    }
    woundSeverity = WOUND_ORDER[wsIdx];
    woundCount = woundSeverity === 'none' ? 0 : Math.round(clamp(wb & 0x1f, 0, 20));
  }

  readScalarFields(reader, pMask, base, TEMP_SCALAR_FIELDS, scalars);

  const environment =
    pMask & PATIENT_BIT.ENVIRONMENT
      ? readEnumU8(reader, ENV_ORDER, '分享链接包含未知的环境预设，无法解析场景。')
      : base.environment;

  let onFire = base.onFire;
  let fireStacks = base.fireStacks;
  let irradiated = base.irradiated;
  let unconscious = base.unconscious;
  let inStasis = base.inStasis;
  let husked = base.husked;
  let chemicalAllergy = base.chemicalAllergy;
  if (pMask & PATIENT_BIT.STATUS_FLAGS) {
    const sf = reader.readU8();
    if (sf & 0x80) {
      throw new Error('分享链接状态标志位无效，无法解析场景。');
    }
    onFire = Boolean(sf & (1 << 0));
    irradiated = Boolean(sf & (1 << 1));
    unconscious = Boolean(sf & (1 << 2));
    inStasis = Boolean(sf & (1 << 3));
    husked = Boolean(sf & (1 << 4));
    chemicalAllergy = Boolean(sf & (1 << 5));
    const parsedStacks = sf & (1 << 6) ? clamp(reader.readCompactNum(), 1, 100) : 10;
    fireStacks = onFire ? parsedStacks : 0;
  }

  const touchProtection =
    pMask & PATIENT_BIT.TOUCH_PROTECTION ? clamp(reader.readU8() / 100, 0, 1) : base.touchProtection;

  let clothingProtection = makeDefaultClothingProtection();
  if (pMask & PATIENT_BIT.CLOTHING_DETAILED) {
    const zoneByte = reader.readU8();
    const zones = { ...clothingProtection.zones };
    for (let idx = 0; idx < CLOTHING_ZONE_ORDER.length; idx++) {
      const cIdx = (zoneByte >> (idx * 2)) & 0b11;
      if (cIdx >= CLOTHING_COV_ORDER.length) {
        throw new Error('分享链接穿衣防护编码无效，无法解析场景。');
      }
      zones[CLOTHING_ZONE_ORDER[idx]] = CLOTHING_COV_ORDER[cIdx];
    }
    const integrity = clamp(reader.readVarUint(), 10, 1000);
    clothingProtection = { mode: 'detailed', zones, integrity };
  }

  const liverMax = LIVER_PRESETS[liverType].liverless ? 0 : LIVER_PRESETS[liverType].maxHealth;

  return makeBasePatient({
    ...scalars,
    liverType,
    woundSeverity,
    woundCount,
    environment,
    onFire,
    fireStacks,
    irradiated,
    unconscious,
    inStasis,
    touchProtection,
    clothingProtection,
    husked,
    allergies,
    chemicalAllergy,
    organs: {
      liver: clamp(rawOrgans.liver, 0, liverMax),
      heart: clamp(rawOrgans.heart, 0, HEART_MAX_HEALTH),
      lungs: clamp(rawOrgans.lungs, 0, STANDARD_ORGAN_THRESHOLD),
      stomach: clamp(rawOrgans.stomach, 0, STANDARD_ORGAN_THRESHOLD),
      brain: clamp(rawOrgans.brain, 0, BRAIN_DAMAGE_DEATH),
      eyes: clamp(rawOrgans.eyes, 0, EYES_MAX_HEALTH),
      ears: clamp(rawOrgans.ears, 0, STANDARD_ORGAN_THRESHOLD),
    },
  });
}

function writeDoses(writer: ByteWriter, validDoses: { dose: DoseEvent; reagentIdx: number }[]): void {
  writer.writeVarUint(validDoses.length);
  for (const { dose: d, reagentIdx } of validDoses) {
    const methodIdx = Math.max(0, METHOD_ORDER.indexOf(d.method));
    const st = Math.round(clamp(d.startTime, 0, MAX_DURATION_SECONDS));
    const purPct = Math.round(clamp(d.purity, DOSE_BOUNDS.purity.min, DOSE_BOUNDS.purity.max) * 100);
    const tm = Math.round(clamp(d.temp, DOSE_BOUNDS.temp.min, DOSE_BOUNDS.temp.max));
    const iv = Number(clamp(d.ivRate, DOSE_BOUNDS.ivRate.min, DOSE_BOUNDS.ivRate.max).toFixed(2));
    const gid = d.groupId !== undefined ? Math.round(clamp(d.groupId, GROUP_ID_MIN, GROUP_ID_MAX)) : 0;

    const hasStart = st !== 0;
    const hasCustomPurity = purPct !== 100;
    const hasCustomIv = d.method === 'IV_DRIP' && Math.abs(iv - 5) > 1e-4;
    const hasExtra = gid > 0 || hasCustomIv;
    const hasCustomTemp = tm !== 300;
    const isDisabled = !d.enabled;

    let dFlags = methodIdx & 0b111;
    if (hasStart) dFlags |= 1 << 3;
    if (hasCustomPurity) dFlags |= 1 << 4;
    if (hasExtra) dFlags |= 1 << 5;
    if (hasCustomTemp) dFlags |= 1 << 6;
    if (isDisabled) dFlags |= 1 << 7;

    writer.writeU8(dFlags);
    writer.writeVarUint(reagentIdx);
    writer.writeCompactNum(clamp(d.volume, DOSE_BOUNDS.volume.min, DOSE_BOUNDS.volume.max));

    if (hasStart) writer.writeVarUint(st);
    if (hasCustomPurity) writer.writeU8(purPct);
    if (hasExtra) {
      if (d.method === 'IV_DRIP') {
        const ivSub = (gid & 0x7f) | (hasCustomIv ? 0x80 : 0);
        writer.writeU8(ivSub);
        if (hasCustomIv) writer.writeCompactNum(iv);
      } else {
        writer.writeU8(gid);
      }
    }
    if (hasCustomTemp) writer.writeVarUint(tm);
  }
}

function readDoses(reader: ByteReader, version: number): DoseEvent[] {
  const count = reader.readVarUint();
  if (count > 200) {
    throw new Error('分享链接包含过多给药条目，无法解析场景。');
  }
  const result: DoseEvent[] = [];
  for (let i = 0; i < count; i++) {
    const dFlags = reader.readU8();
    const methodIdx = dFlags & 0b111;
    if (methodIdx >= METHOD_ORDER.length) {
      throw new Error('分享链接包含未知的给药方式，无法解析场景。');
    }
    const method = METHOD_ORDER[methodIdx];
    const hasStart = Boolean(dFlags & (1 << 3));
    const hasCustomPurity = Boolean(dFlags & (1 << 4));
    const hasExtra = Boolean(dFlags & (1 << 5));
    const hasCustomTemp = Boolean(dFlags & (1 << 6));
    const isDisabled = Boolean(dFlags & (1 << 7));

    if (version <= LEGACY_V2_FORMAT_VERSION && hasExtra && method !== 'PATCH' && method !== 'IV_DRIP') {
      throw new Error('分享链接给药标志位无效，无法解析场景。');
    }

    const reagentIdx = reader.readVarUint();
    const rawReagentId = REAGENT_SHARE_ORDER[reagentIdx];
    const reagentId = rawReagentId ? resolveReagentId(rawReagentId) : '';
    if (!reagentId || !REAGENTS[reagentId]) {
      throw new Error('分享链接包含未知的药品索引，无法解析场景。');
    }

    const volume = reader.readCompactNum();
    const startTime = hasStart ? reader.readVarUint() : 0;
    const purity = hasCustomPurity ? reader.readU8() / 100 : 1;

    let groupId: number | undefined;
    let ivRate = 5;
    if (hasExtra) {
      if (version <= LEGACY_V2_FORMAT_VERSION) {
        if (method === 'PATCH') {
          groupId = reader.readU8();
        } else {
          ivRate = reader.readCompactNum();
        }
      } else if (method === 'IV_DRIP') {
        const ivSub = reader.readU8();
        const gid = ivSub & 0x7f;
        if (gid > GROUP_ID_MAX) {
          throw new Error('分享链接容器分组编号无效，无法解析场景。');
        }
        groupId = gid > 0 ? gid : undefined;
        if (ivSub & 0x80) {
          ivRate = reader.readCompactNum();
        }
      } else {
        const gid = reader.readU8();
        if (gid < GROUP_ID_MIN || gid > GROUP_ID_MAX) {
          throw new Error('分享链接容器分组编号无效，无法解析场景。');
        }
        groupId = gid;
      }
    }

    const temp = hasCustomTemp ? reader.readVarUint() : 300;
    const normalized = sanitizeDoseEvent(
      {
        reagentId,
        volume,
        method,
        startTime,
        purity,
        temp,
        ivRate,
        enabled: !isDisabled,
        groupId,
      },
      i,
    );
    if (normalized) result.push(normalized);
  }
  return result;
}

export function encodeScenarioPayload(scenario: SimScenario): string {
  const writer = new ByteWriter();
  const patientMeta = computePatientMask(scenario.patient);

  const validDoses: { dose: DoseEvent; reagentIdx: number }[] = [];
  for (const d of scenario.doses) {
    const resolvedId = resolveReagentId(d.reagentId);
    const reagentIdx = REAGENT_INDEX_BY_ID.get(resolvedId);
    if (reagentIdx !== undefined && REAGENTS[resolvedId]) {
      validDoses.push({ dose: resolvedId === d.reagentId ? d : { ...d, reagentId: resolvedId }, reagentIdx });
    }
  }

  const dur =
    scenario.durationSeconds <= 0
      ? 0
      : Math.round(clamp(scenario.durationSeconds, MIN_FIXED_DURATION_SECONDS, MAX_DURATION_SECONDS));
  const hasCustomDuration = dur !== DEFAULT_DURATION_SECONDS;
  const isRandomMode = scenario.rngMode === 'random';
  const seed = Math.max(1, Math.round(scenario.seed || DEFAULT_SEED));
  const hasCustomSeed = isRandomMode && seed !== DEFAULT_SEED;

  const hasPatient = patientMeta.pMask !== 0;
  const hasDoses = validDoses.length > 0;

  let header = BINARY_FORMAT_VERSION & 0b111;
  if (hasPatient) header |= 1 << 3;
  if (hasDoses) header |= 1 << 4;
  if (hasCustomDuration) header |= 1 << 5;
  if (isRandomMode) header |= 1 << 6;
  if (hasCustomSeed) header |= 1 << 7;

  writer.writeU8(header);
  if (hasCustomDuration) writer.writeVarUint(dur);
  if (hasCustomSeed) writer.writeVarUint(seed);
  if (hasPatient) writePatient(writer, scenario.patient, patientMeta);
  if (hasDoses) writeDoses(writer, validDoses);

  return bytesToBase64Url(writer.toUint8Array());
}

export function decodeScenarioPayload(payload: string): SimScenario {
  const clean = payload.trim();
  if (!clean) {
    throw new Error('URL 分享编码为空，无法解析场景。');
  }

  const bytes = base64UrlToBytes(clean);
  const reader = new ByteReader(bytes);
  const header = reader.readU8();

  const version = header & 0b111;
  if (
    version !== BINARY_FORMAT_VERSION &&
    version !== LEGACY_V2_FORMAT_VERSION &&
    version !== LEGACY_BINARY_FORMAT_VERSION
  ) {
    throw new Error('不支持的场景链接版本或格式。');
  }

  const hasPatient = Boolean(header & (1 << 3));
  const hasDoses = Boolean(header & (1 << 4));
  const hasCustomDuration = Boolean(header & (1 << 5));
  const isRandomMode = Boolean(header & (1 << 6));
  const hasCustomSeed = Boolean(header & (1 << 7));

  if (hasCustomSeed && !isRandomMode) {
    throw new Error('分享链接随机种子标志位无效，无法解析场景。');
  }

  let durationSeconds: number;
  if (hasCustomDuration) {
    const rawDuration = reader.readVarUint();
    durationSeconds =
      rawDuration === 0
        ? 0
        : Math.round(clamp(rawDuration, MIN_FIXED_DURATION_SECONDS, MAX_DURATION_SECONDS));
  } else {
    durationSeconds =
      version === LEGACY_BINARY_FORMAT_VERSION
        ? LEGACY_DEFAULT_DURATION_SECONDS
        : DEFAULT_DURATION_SECONDS;
  }
  const rngMode: RngMode = isRandomMode ? 'random' : DEFAULT_RNG_MODE;
  const seed = hasCustomSeed ? Math.max(1, reader.readVarUint()) : DEFAULT_SEED;
  const patient = hasPatient ? readPatient(reader) : makeBasePatient();
  const doses = hasDoses ? readDoses(reader, version) : [];

  if (reader.offset !== reader.length) {
    throw new Error('分享链接包含多余数据或已损坏，无法解析场景。');
  }

  return { patient, doses, durationSeconds, rngMode, seed };
}

export function buildScenarioShareUrl(scenario: SimScenario, baseHref?: string): string {
  const payload = encodeScenarioPayload(scenario);
  const fallback = typeof window !== 'undefined' ? window.location.href : 'https://ss13-chem-sim.local/';
  const url = new URL(baseHref ?? fallback, 'https://ss13-chem-sim.local/');
  url.hash = `${SCENARIO_HASH_KEY}=${payload}`;
  return url.toString();
}

function getScenarioParam(paramStr: string): string | null {
  return new URLSearchParams(paramStr).get(SCENARIO_HASH_KEY);
}

export function extractScenarioPayloadFromInput(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith('file://')) {
    try {
      const url = new URL(trimmed);
      if (url.hash.length > 1) {
        const fromHash = getScenarioParam(url.hash.slice(1));
        if (fromHash !== null) return fromHash;
      }
      return url.searchParams.get(SCENARIO_HASH_KEY);
    } catch {
      return null;
    }
  }

  const hashIdx = trimmed.indexOf('#');
  if (hashIdx !== -1) {
    const fromHash = getScenarioParam(trimmed.slice(hashIdx + 1));
    if (fromHash !== null) return fromHash;
  }

  const queryIdx = trimmed.indexOf('?');
  if (queryIdx !== -1) {
    const fromQuery = getScenarioParam(trimmed.slice(queryIdx + 1).split('#')[0]);
    if (fromQuery !== null) return fromQuery;
  }

  if (trimmed.startsWith(`${SCENARIO_HASH_KEY}=`)) {
    return getScenarioParam(trimmed);
  }

  if (/^[A-Za-z0-9\-_]+$/.test(trimmed)) {
    return trimmed;
  }

  return null;
}

export function parseScenarioFromUrlOrText(rawInput: string): SimScenario {
  const payload = extractScenarioPayloadFromInput(rawInput);
  if (payload === null) {
    throw new Error('未识别到有效的场景链接或分享编码（需包含 #s=... 参数或编码串）。');
  }
  return decodeScenarioPayload(payload);
}

export function tryReadScenarioFromHash(hash: string): { scenario: SimScenario | null; error: string | null } {
  const clean = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!clean) return { scenario: null, error: null };
  const params = new URLSearchParams(clean);
  if (!params.has(SCENARIO_HASH_KEY)) return { scenario: null, error: null };
  const payload = params.get(SCENARIO_HASH_KEY) ?? '';
  try {
    return { scenario: decodeScenarioPayload(payload), error: null };
  } catch (err) {
    return {
      scenario: null,
      error: err instanceof Error ? err.message : 'URL 分享场景解析失败，已加载空白场景。',
    };
  }
}

export const BLANK_SCENARIO_PAYLOAD = encodeScenarioPayload(createBlankScenario());

export function getScenarioHistoryUrl(
  scenario: SimScenario,
  locationLike: { pathname: string; search: string },
): string {
  const base = `${locationLike.pathname}${locationLike.search}`;
  const payload = encodeScenarioPayload(scenario);
  return payload === BLANK_SCENARIO_PAYLOAD ? base : `${base}#${SCENARIO_HASH_KEY}=${payload}`;
}
