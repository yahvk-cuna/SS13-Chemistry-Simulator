import {
  BODYTEMP_HEAT_DAMAGE_LIMIT,
  BODYTEMP_NORMAL,
  MAX_STAMINA,
  REAGENTS_METABOLISM,
  REAGENT_STANDARD_PURITY,
  REM,
  SYNTHFLESH_UNHUSK_AMOUNT,
  SYNTHFLESH_UNHUSK_MAX,
  T0C,
  TEMPERATURE_DAMAGE_COEFFICIENT,
  UNHUSK_DAMAGE_THRESHOLD,
  metabolizeFreeConstant,
  roundStep,
} from './constants';
import type { OrganSlot, ReagentDef, ReagentInstance, SimContext } from './types';

function normP(inst: ReagentInstance, def: ReagentDef): number {
  const base = def.defaultPurity || 1;
  return inst.creationPurity / base;
}

function makeOmnizineLike(opts: {
  id: string;
  enName: string;
  zhName: string;
  aliases?: string[];
  category: ReagentDef['category'];
  healing: number;
  overdoseThreshold: number;
  color?: string;
  ph?: number;
  summaryZh: string;
  mechanicsNoteZh: string;
}): ReagentDef {
  return {
    id: opts.id,
    enName: opts.enName,
    zhName: opts.zhName,
    aliases: opts.aliases,
    category: opts.category,
    targets: ['全伤', '钝伤', '烧伤', '毒素', '窒息'],
    color: opts.color ?? '#DCDCDC',
    ph: opts.ph ?? 2,
    metabolizationRate: 0.25 * REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: opts.overdoseThreshold,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: opts.summaryZh,
    mechanicsNoteZh: opts.mechanicsNoteZh,
    onMobLife: (ctx, _inst, ratio, dt) => {
      const heal = 2 * opts.healing * ratio * dt;
      ctx.state.tox = Math.max(0, ctx.state.tox - heal);
      ctx.state.oxy = Math.max(0, ctx.state.oxy - heal);
      ctx.state.brute = Math.max(0, ctx.state.brute - heal);
      ctx.state.burn = Math.max(0, ctx.state.burn - heal);
    },
    overdoseProcess: (ctx, _inst, ratio, dt) => {
      const hurt = 3 * ratio * dt;
      ctx.state.tox += hurt;
      ctx.state.oxy += hurt;
      ctx.state.brute += hurt;
      ctx.state.burn += hurt;
    },
  };
}

function makeCoagulant(opts: {
  id: string;
  enName: string;
  zhName: string;
  aliases?: string[];
  color: string;
  rateMult: number;
  od: number;
  clotRate: number;
  passiveBleedMod: number;
  summaryZh: string;
}): ReagentDef {
  const rate = opts.rateMult * REAGENTS_METABOLISM;
  return {
    id: opts.id,
    enName: opts.enName,
    zhName: opts.zhName,
    aliases: opts.aliases,
    category: 'unique',
    targets: ['止血'],
    color: opts.color,
    ph: 7,
    metabolizationRate: rate,
    defaultPurity: 1,
    overdoseThreshold: opts.od,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_COAGULATING'],
    summaryZh: opts.summaryZh,
    mechanicsNoteZh: `被动使出血流速 ×${opts.passiveBleedMod}；每 tick 降低出血流量 ${(opts.clotRate * 0.5).toFixed(2)}u/s。过量(${opts.od}u)时每秒 7.5% 概率造成血管栓塞（窒息+心肺伤）。`,
    onMobMetabolize: (ctx) => {
      ctx.state.bleedMod *= opts.passiveBleedMod;
    },
    onMobEndMetabolize: (ctx) => {
      ctx.state.bleedMod /= opts.passiveBleedMod;
    },
    onMobLife: (ctx, _inst, ratio, dt) => {
      const reduce = metabolizeFreeConstant(0.5, rate) * opts.clotRate * ratio * dt;
      ctx.state.bleedFlow = Math.max(0, ctx.state.bleedFlow - reduce);
    },
    overdoseProcess: (ctx, _inst, ratio, _dt) => {
      const p = ctx.chance(7.5);
      if (p > 0) {
        ctx.state.losebreath += 3 * p;
        const oxyAmt =
          metabolizeFreeConstant(1, rate) * ctx.randRange(1, 3) * ratio * p +
          0.1 * metabolizeFreeConstant(0.5, rate) * ctx.randRange(3, 4) * ratio * p;
        ctx.state.oxy += oxyAmt;
        const organDmg = metabolizeFreeConstant(0.5, rate) * ratio * p;
        if (ctx.rngMode === 'expected') {
          ctx.adjustOrganDamage('lungs', organDmg * 0.5);
          ctx.adjustOrganDamage('heart', organDmg * 0.5);
        } else {
          ctx.adjustOrganDamage(ctx.rng() < 0.5 ? 'lungs' : 'heart', organDmg);
        }
      }
    },
  };
}

function applyBaseToxinLife(
  ctx: SimContext,
  inst: ReagentInstance,
  def: ReagentDef,
  ratio: number,
  dt: number,
  toxpwrOverride?: number,
): void {
  const tp = toxpwrOverride ?? def.toxpwr ?? 0;
  const reqHealth = def.healthRequired ?? -100;
  if (tp > 0 && ctx.state.health > reqHealth) {
    const dmg =
      metabolizeFreeConstant(0.5, inst.metabolizationRate) *
      tp *
      normP(inst, def) *
      ratio *
      dt;
    ctx.state.tox += dmg;
  }
}

function makeSimpleToxin(opts: {
  id: string;
  enName: string;
  zhName: string;
  aliases?: string[];
  color: string;
  ph: number;
  toxpwr: number;
  rateMult?: number;
  defaultPurity?: number;
  silentToxin?: boolean;
  liverDamageMultiplier?: number;
  healthRequired?: number;
  metabolizedTraits?: string[];
  targets?: string[];
  summaryZh: string;
  mechanicsNoteZh: string;
}): ReagentDef {
  const rate = (opts.rateMult ?? 1) * REAGENTS_METABOLISM;
  return {
    id: opts.id,
    enName: opts.enName,
    zhName: opts.zhName,
    aliases: opts.aliases,
    category: 'toxin',
    targets: opts.targets ?? ['毒素'],
    color: opts.color,
    ph: opts.ph,
    metabolizationRate: rate,
    defaultPurity: opts.defaultPurity ?? 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: opts.toxpwr,
    silentToxin: opts.silentToxin,
    liverDamageMultiplier: opts.liverDamageMultiplier ?? 1,
    liverToleranceMultiplier: 1,
    healthRequired: opts.healthRequired,
    metabolizedTraits: opts.metabolizedTraits,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: opts.summaryZh,
    mechanicsNoteZh: `${opts.mechanicsNoteZh}${!opts.mechanicsNoteZh || /[。！？!?]$/.test(opts.mechanicsNoteZh.trim()) ? '' : '；'}纯度影响：毒素伤害按纯度线性缩放。`,
    onMobLife(ctx, inst, ratio, dt) {
      applyBaseToxinLife(ctx, inst, this, ratio, dt);
    },
  };
}

function makeAcidToxin(opts: {
  id: string;
  enName: string;
  zhName: string;
  aliases?: string[];
  color: string;
  ph: number;
  toxpwr: number;
  acidpwr: number;
  defaultPurity?: number;
  penetratesSkin?: ReagentDef['penetratesSkin'];
  targets?: string[];
  summaryZh: string;
  mechanicsNoteZh: string;
  extraExposeMob?: (
    this: ReagentDef,
    ctx: SimContext,
    method: Parameters<NonNullable<ReagentDef['exposeMob']>>[1],
    volume: number,
    purity: number,
    temp: number,
    touchProtection: number,
  ) => void;
  extraOnMobLife?: (
    this: ReagentDef,
    ctx: SimContext,
    inst: ReagentInstance,
    ratio: number,
    dt: number,
  ) => void;
}): ReagentDef {
  return {
    id: opts.id,
    enName: opts.enName,
    zhName: opts.zhName,
    aliases: opts.aliases,
    category: 'toxin',
    targets: opts.targets ?? ['钝伤', '烧伤', '毒素'],
    color: opts.color,
    ph: opts.ph,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: opts.defaultPurity ?? 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: opts.toxpwr,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    selfConsuming: true,
    reverseMetabolism: false,
    penetratesSkin: opts.penetratesSkin ?? 'VAPOR',
    summaryZh: opts.summaryZh,
    mechanicsNoteZh: opts.mechanicsNoteZh,
    exposeMob(ctx, method, volume, purity, temp, touchProtection) {
      opts.extraExposeMob?.call(this, ctx, method, volume, purity, temp, touchProtection);
      const rv = roundStep(volume, 0.1);
      if (method === 'INGEST') {
        ctx.state.brute += Math.min(6 * opts.toxpwr, rv * opts.toxpwr);
        return;
      }
      if (method === 'INJECT' || method === 'IV_DRIP') {
        ctx.state.brute += 1.5 * Math.min(6 * opts.toxpwr, rv * opts.toxpwr);
        return;
      }
      ctx.applyAcidAct(opts.acidpwr, rv, opts.zhName);
    },
    onMobLife(ctx, inst, ratio, dt) {
      applyBaseToxinLife(ctx, inst, this, ratio, dt);
      opts.extraOnMobLife?.call(this, ctx, inst, ratio, dt);
    },
  };
}

const ALL_REAGENTS: ReagentDef[] = [
  // ==================== CORE C2 MEDICINES ====================
  {
    id: 'libital',
    enName: 'Libital',
    zhName: '利比特',
    category: 'c2',
    targets: ['钝伤'],
    color: '#ECEC8D',
    ph: 8.2,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM,
    defaultPurity: REAGENT_STANDARD_PURITY,
    overdoseThreshold: 0,
    inverseChemVal: 0.3,
    inverseChemId: 'libitoil',
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '核心钝伤治疗剂。每 tick 治疗 3 点钝伤（满纯度 4 点），造成 0.3 点肝脏损伤。',
    mechanicsNoteZh: '默认纯度75%，无过量阈值；纯度影响：钝伤治疗按 纯度/75% 缩放（满纯×1.33），伤肝固定不变。',
    onMobLife(ctx, inst, ratio, dt) {
      ctx.adjustOrganDamage('liver', 0.3 * ratio * dt, undefined, true);
      ctx.state.brute = Math.max(0, ctx.state.brute - 3 * normP(inst, this) * ratio * dt);
    },
  },
  {
    id: 'helbital',
    enName: 'Helbital',
    zhName: '赫比妥',
    category: 'c2',
    targets: ['钝伤'],
    color: '#9400D3',
    ph: 8,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM,
    defaultPurity: REAGENT_STANDARD_PURITY,
    overdoseThreshold: 35,
    inverseChemVal: 0.3,
    inverseChemId: 'helgrasp',
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '伤害越高治疗钝伤越快（总伤/20~总伤/10）。非重危状态会造成窒息副作用；过量 35u 施加死灵灼烧诅咒。',
    mechanicsNoteZh:
      '纯度影响：钝伤治疗按 纯度/75% 缩放，过量阈值随纯度缩放（默认35u/满纯43.75u），窒息副伤固定；连续代谢>=50周期结束时获得厄运预兆。',
    onMobLife(ctx, inst, ratio, dt) {
      const deathIsComing =
        (ctx.state.tox + ctx.state.oxy + ctx.state.burn + ctx.state.brute) * normP(inst, this);
      let heal = 0;
      if (ctx.state.stat === 'STABLE') {
        heal = Math.max(deathIsComing / 20, 3);
        ctx.state.oxy += 2 * ratio * dt;
      } else if (ctx.state.stat === 'SOFT_CRIT') {
        heal = roundStep(deathIsComing / 13, 0.1);
        ctx.state.oxy += 1 * ratio * dt;
      } else {
        heal = roundStep(deathIsComing / 10, 0.1);
      }
      ctx.state.brute = Math.max(0, ctx.state.brute - heal * ratio * dt);
    },
    overdoseProcess(ctx, inst, _ratio, dt) {
      if (!inst.data.helbent) {
        inst.data.helbent = true;
        ctx.addEvent('danger', 'overdose', '赫比妥诅咒生效', '受到亡灵巫师死灵诅咒（半致盲 + 持续灼烧）。');
      }
      // CURSE_WASTING deals ~0.375 burn/s (0.75 per 2s tick)
      ctx.state.burn += 0.375 * dt;
    },
    onMobEndMetabolize(ctx, inst) {
      if (inst.currentCycle >= 50) {
        const omens = Math.min(Math.round(inst.currentCycle / 51), 3);
        if (omens > 0) {
          ctx.addEvent('warn', 'status', '赫比妥厄运预兆', `代谢超过50周期，消退时施加 ${omens} 层厄运预兆。`);
        }
      }
    },
  },
  {
    id: 'probital',
    enName: 'Probital',
    zhName: '益生泰尔',
    category: 'c2',
    targets: ['钝伤'],
    color: '#FFFF6B',
    ph: 5.5,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM,
    defaultPurity: REAGENT_STANDARD_PURITY,
    overdoseThreshold: 20,
    inverseChemVal: 0.5,
    inverseChemId: 'metafactor',
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '每 tick 治疗 3 点钝伤（满纯度 4 点）但消耗耐力。口服时还会产生有丝分裂素代谢因子，将食物转为治疗肽。',
    mechanicsNoteZh: '纯度影响：钝伤治疗按 纯度/75% 缩放（满纯×1.33），过量阈值随纯度缩放（默认20u/满纯25u），耐力消耗固定。',
    exposeMob(ctx, method, volume, purity, temp) {
      if (method !== 'INGEST') return;
      // Removes 5% probital and adds 25% metafactor directly to bloodstream
      const stom = ctx.state.stomach.find((r) => r.id === 'probital');
      if (stom) {
        stom.volume = Math.max(0, stom.volume - volume * 0.05);
      }
      ctx.addBloodReagent('metafactor', volume * 0.25, purity, temp, true);
      ctx.addEvent(
        'good',
        'reaction',
        '益生泰尔口服酶转化',
        `口服 ${(volume * 0.05).toFixed(2)}u 益生泰尔转化为 ${(volume * 0.25).toFixed(2)}u 有丝分裂素代谢因子入血。`,
      );
    },
    onMobLife(ctx, inst, ratio, dt) {
      ctx.state.brute = Math.max(0, ctx.state.brute - 3 * ratio * normP(inst, this) * dt);
      const stam = Math.round(ctx.state.stamina);
      let sleepy = 3.5;
      if (stam >= 10 && stam <= 40) sleepy = 3;
      else if (stam >= 41 && stam <= 60) sleepy = 2.5;
      else if (stam >= 61) sleepy = 2;
      ctx.state.stamina = Math.min(120, ctx.state.stamina + sleepy * ratio * dt);
      ctx.markStaminaHit();
    },
    overdoseProcess(ctx, _inst, ratio, dt) {
      ctx.state.stamina = Math.min(120, ctx.state.stamina + 3 * ratio * dt);
      ctx.markStaminaHit();
      if (ctx.state.stamina >= 80) {
        ctx.state.drowsiness += 2 * ratio * dt;
      }
      if (ctx.state.stamina >= 100) {
        ctx.state.stamina = Math.max(0, ctx.state.stamina - 100);
        ctx.state.sleeping = Math.max(ctx.state.sleeping, 10);
        ctx.addEvent('warn', 'status', '益生泰尔过量昏睡', '耐力损耗达100，清除100耐力损耗并入睡10秒！');
      }
    },
  },
  {
    id: 'aiuri',
    enName: 'Aiuri',
    zhName: '艾尤里',
    category: 'c2',
    targets: ['烧伤'],
    color: '#8C93FF',
    ph: 4,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM,
    defaultPurity: REAGENT_STANDARD_PURITY,
    overdoseThreshold: 0,
    inverseChemVal: 0.35,
    inverseChemId: 'aivime',
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '核心烧伤药。每 tick 治疗 2 点烧伤（满纯度 2.67 点），造成 0.25 点眼部损伤。',
    mechanicsNoteZh: '无过量阈值；纯度影响：烧伤治疗按 纯度/75% 缩放（满纯×1.33），伤眼固定不变。',
    onMobLife(ctx, inst, ratio, dt) {
      ctx.state.burn = Math.max(0, ctx.state.burn - 2 * normP(inst, this) * ratio * dt);
      ctx.adjustOrganDamage('eyes', 0.25 * ratio * dt, undefined, true);
    },
  },
  {
    id: 'lenturi',
    enName: 'Lenturi',
    zhName: '伦图里',
    category: 'c2',
    targets: ['烧伤'],
    color: '#6171FF',
    ph: 4.7,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM,
    defaultPurity: REAGENT_STANDARD_PURITY,
    overdoseThreshold: 0,
    inverseChemVal: 0.4,
    inverseChemId: 'lentslurri',
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '高效烧伤药。每 tick 治疗 3.75 点烧伤（满纯度 5 点），造成 0.4 点胃部损伤。',
    mechanicsNoteZh: '纯度影响：烧伤治疗按 纯度/75% 缩放（满纯×1.33），伤胃固定不变。',
    onMobLife(ctx, inst, ratio, dt) {
      ctx.state.burn = Math.max(0, ctx.state.burn - 3.75 * ratio * normP(inst, this) * dt);
      ctx.adjustOrganDamage('stomach', 0.4 * ratio * dt, undefined, true);
    },
  },
  {
    id: 'hercuri',
    enName: 'Hercuri',
    zhName: '赫丘利',
    category: 'c2',
    targets: ['烧伤', '温控灭火'],
    color: '#F7FFA5',
    ph: 8.9,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM,
    defaultPurity: REAGENT_STANDARD_PURITY,
    overdoseThreshold: 25,
    inverseChemVal: 0.3,
    inverseChemId: 'herignis',
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '强力退烧灭火烧伤药。烧伤>50时每 tick 治 3 点，否则治 2.25 点；并强力降低体温与火层。',
    mechanicsNoteZh: '蒸气(VAPOR)喷洒可瞬间扑灭火焰；纯度影响：烧伤治疗按 纯度/75% 缩放（满纯×1.33），过量阈值随纯度缩放（默认25u/满纯31.25u），降温固定。',
    exposeMob(ctx, method, volume) {
      if (method !== 'VAPOR') return;
      ctx.state.bodyTemp = Math.max(50, ctx.state.bodyTemp - volume * TEMPERATURE_DAMAGE_COEFFICIENT);
      ctx.state.fireStacks = Math.max(0, ctx.state.fireStacks - volume / 2);
      if (volume >= 0.5 * REAGENTS_METABOLISM) {
        ctx.state.onFire = false;
        ctx.state.fireStacks = 0;
        ctx.addEvent('good', 'status', '赫丘利蒸气灭火', `蒸气施用 ${volume.toFixed(1)}u 扑灭了体表火焰并降温。`);
      }
    },
    onMobLife(ctx, inst, ratio, dt) {
      const healRate = ctx.state.burn > 50 ? 3 : 2.25;
      ctx.state.burn = Math.max(0, ctx.state.burn - healRate * ratio * dt * normP(inst, this));
      const coolRand = ctx.randRange(-25, -5);
      const dTemp = coolRand * TEMPERATURE_DAMAGE_COEFFICIENT * ratio * dt;
      ctx.state.bodyTemp = Math.max(50, ctx.state.bodyTemp + dTemp);
      ctx.state.coreTemp = Math.max(50, ctx.state.coreTemp + dTemp);
      ctx.state.chemTemp = Math.max(2.7, ctx.state.chemTemp - 10 * ratio * dt);
      ctx.state.fireStacks = Math.max(0, ctx.state.fireStacks - 1 * ratio * dt);
      if (ctx.state.fireStacks <= 0) ctx.state.onFire = false;
    },
    overdoseProcess(ctx, _inst, ratio, dt) {
      const dTemp = -10 * TEMPERATURE_DAMAGE_COEFFICIENT * ratio * dt;
      ctx.state.bodyTemp = Math.max(50, ctx.state.bodyTemp + dTemp);
      ctx.state.coreTemp = Math.max(50, ctx.state.coreTemp + dTemp);
    },
  },
  {
    id: 'granibitaluri',
    enName: 'Granibitaluri',
    zhName: '格兰尼比塔卢里',
    aliases: ['格拉尼比塔卢里'],
    category: 'c2',
    targets: ['钝伤', '烧伤', '止痛'],
    color: '#E0E0E0',
    ph: 7,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 50,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_ANALGESIA'],
    summaryZh: '钝伤+烧伤双效止痛剂。轻伤时每 tick 各治 1.5 点，随总外伤递减至 0.5 点。',
    mechanicsNoteZh: '过量 50u 每 tick 造成 0.2 肝脏损伤与 0.2 毒素（适合配合水杨酸/奥沙雄龙收尾）。',
    onMobLife(ctx, _inst, ratio, dt) {
      const healAmount = Math.max(
        1.5 - roundStep(0.01 * (ctx.state.brute + ctx.state.burn), 0.2),
        0.5,
      );
      ctx.state.brute = Math.max(0, ctx.state.brute - healAmount * ratio * dt);
      ctx.state.burn = Math.max(0, ctx.state.burn - healAmount * ratio * dt);
    },
    overdoseProcess(ctx, _inst, ratio, dt) {
      ctx.adjustOrganDamage('liver', 0.2 * ratio * dt, undefined, true);
      ctx.state.tox += 0.2 * ratio * dt;
    },
  },
  {
    id: 'synthflesh',
    enName: 'Synthflesh',
    zhName: '合成肉',
    category: 'c2',
    targets: ['钝伤', '烧伤'],
    color: '#FFEBEB',
    ph: 7.2,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: REAGENT_STANDARD_PURITY,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '仅靠贴片/接触/蒸气瞬间生效！每 1u 立即治疗 1.25 钝伤与 1.25 烧伤，但产生治疗总量 50%~75% 的毒素。',
    mechanicsNoteZh: '注射或口服无效；入血后无持续治疗效果。纯度影响：以伤换毒系数为 50%~75%（0.5+0.25×(1-纯度)），满纯度产毒最低(50%)，治疗量不随纯度缩放；60~100u（且烧伤<=50）可使焦尸恢复正常形态。',
    exposeMob(ctx, method, volume, purity, _temp, touchProtection) {
      if (method !== 'PATCH' && method !== 'TOUCH' && method !== 'VAPOR') return;
      const eff = 1 - touchProtection;
      if (eff <= 0) return;
      const maxHeal = 1.25 * volume * eff;
      const healedBrute = Math.min(ctx.state.brute, maxHeal);
      const healedBurn = Math.min(ctx.state.burn, maxHeal);
      ctx.state.brute -= healedBrute;
      ctx.state.burn -= healedBurn;
      const toxFactor = 0.5 + 0.25 * (1 - purity);
      const addedTox = (healedBrute + healedBurn) * toxFactor;
      ctx.state.tox += addedTox;

      if (ctx.state.husked && ctx.state.burn <= UNHUSK_DAMAGE_THRESHOLD) {
        const bloodSynth = ctx.getBloodReagent('synthflesh');
        const totalVol = (bloodSynth?.volume ?? 0) + (method === 'TOUCH' ? volume : 0);
        const effPurity = bloodSynth?.purity ?? purity;
        if (totalVol >= SYNTHFLESH_UNHUSK_MAX || totalVol * effPurity >= SYNTHFLESH_UNHUSK_AMOUNT) {
          ctx.state.husked = false;
          ctx.removeBloodReagent('synthflesh', bloodSynth?.volume ?? 0);
          ctx.addEvent('good', 'status', '合成肉解除焦尸化', '合成肉剂量充足，患者焦尸状态已恢复！');
        }
      }
    },
  },
  {
    id: 'multiver',
    enName: 'Multiver',
    zhName: '多功能解毒剂',
    category: 'c2',
    targets: ['毒素', '清毒清除'],
    color: '#000000',
    ph: 9.2,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM,
    defaultPurity: REAGENT_STANDARD_PURITY,
    overdoseThreshold: 0,
    inverseChemVal: 0.35,
    inverseChemId: 'monover',
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '体内药物种类越多解毒越快（最多+3/tick），每 tick 造成 0.5 肺伤并清除 3u 非药试剂；若>=3种药物则保留其他药物。',
    mechanicsNoteZh: '纯度影响：解毒上限按 纯度/75% 缩放，满纯度(100%)时豁免清药所需其他药数额外减1（仅需+1种，默认75%需+2种）；体内含安纳西时清除功能失效。',
    onMobLife(ctx, inst, ratio, dt) {
      let medibonus = 0;
      for (const r of ctx.state.blood) {
        if (REAGENTS[r.id]?.isMedicine) medibonus += 1;
      }
      if (inst.creationPurity >= 1) medibonus += 1;
      const toxHeal = 0.5 * Math.min(medibonus, 6 * normP(inst, this)) * ratio * dt;
      ctx.state.tox = Math.max(0, ctx.state.tox - toxHeal);
      ctx.adjustOrganDamage('lungs', 0.5 * ratio * dt, undefined, true);
      const hasAnacea = ctx.state.blood.some((r) => r.id === 'anacea' && r.volume > 0);
      if (!hasAnacea) {
        for (const r of [...ctx.state.blood]) {
          if (r.id === 'multiver') continue;
          const rDef = REAGENTS[r.id];
          if (medibonus >= 3 && rDef?.isMedicine) continue;
          ctx.removeBloodReagent(r.id, 3 * (rDef?.purgeMultiplier ?? 1) * ratio * dt);
        }
      }
    },
  },
  {
    id: 'seiver',
    enName: 'Seiver',
    zhName: '赛维尔',
    aliases: ['塞维尔'],
    category: 'c2',
    targets: ['毒素', '辐射'],
    color: '#000000',
    ph: 3.7,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM,
    defaultPurity: REAGENT_STANDARD_PURITY,
    overdoseThreshold: 0,
    inverseChemVal: 0.45,
    inverseChemId: 'technetium',
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '温度依赖型解毒剂：高温治普通毒素（上限1000K治5点/tick），超低温对受辐射者最高治 34 点/tick；每治5毒伤造成1心伤。',
    mechanicsNoteZh: '低温辐射特效需药液温度<150K（50K必触发，50~150K概率判定一次）；纯度影响：高温解毒与低温辐射解毒量均按 纯度/75% 缩放（满纯×1.33）。',
    onMobMetabolize(ctx, inst) {
      inst.data.radsHealThreshold = ctx.randRange(50, 150);
    },
    onMobLife(ctx, inst, ratio, dt) {
      const chemtemp = Math.min(ctx.state.chemTemp || T0C, 1000);
      const nP = normP(inst, this);
      let healypoints = 0;
      const toxcalc = Math.min(roundStep(5 + (chemtemp - 1000) / 175, 0.1), 5) * ratio * dt * nP;
      if (toxcalc > 0) {
        ctx.state.tox = Math.max(0, ctx.state.tox - toxcalc);
        healypoints += toxcalc;
      }
      const radcalc = roundStep((T0C - chemtemp) / 6, 0.1) * ratio * dt;
      if (radcalc > 0 && ctx.state.irradiated) {
        const thresh = Number(inst.data.radsHealThreshold ?? 100);
        const scaledRad = radcalc * nP;
        if (chemtemp < thresh * 0.1) {
          ctx.state.tox = Math.max(0, ctx.state.tox - scaledRad * 0.9);
        } else if (chemtemp < thresh) {
          ctx.state.tox = Math.max(0, ctx.state.tox - scaledRad * 0.75);
        }
        healypoints += radcalc / 5;
      }
      healypoints = roundStep(healypoints, 0.1);
      ctx.adjustOrganDamage('heart', healypoints / 5, undefined, true);
    },
  },
  {
    id: 'syriniver',
    enName: 'Syriniver',
    zhName: '木泰尔',
    aliases: ['赛瑞尼维尔', '温辐疗'],
    category: 'c2',
    targets: ['毒素', '清毒清除'],
    color: '#8CDF24',
    ph: 8.6,
    metabolizationRate: 0.75 * REAGENTS_METABOLISM, // 0.3u/tick
    defaultPurity: REAGENT_STANDARD_PURITY,
    overdoseThreshold: 6,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '注射时立刻治 1.5x 毒素并按肝脏健康度转化为安全的穆西弗（最高80%~100%）。极易过量（阈值6u）。',
    mechanicsNoteZh: '推荐20%稀释静脉滴注。代谢时每 tick 治 1 毒素、伤肝 0.8（0.54*ratio*dt）、清除 0.4u 试剂。纯度影响：注射瞬时解毒量、穆西弗转化率（满纯最高100%）与过量阈值（默认6u/满纯7.5u）均随纯度缩放。',
    exposeMob(ctx, method, volume, purity, temp) {
      if (method !== 'INJECT') return;
      const nP = purity / REAGENT_STANDARD_PURITY;
      if (volume >= 0.4) {
        ctx.state.tox = Math.max(0, ctx.state.tox - 1.5 * Math.min(2, volume) * nP);
      }
      const liver = ctx.state.organs.liver;
      if (ctx.state.liverType === 'none' || liver.failing) return;
      const conv = volume * (Math.min(100 - liver.damage, 80) / 100) * nP;
      if (conv > 0) {
        ctx.removeBloodReagent('syriniver', conv);
        ctx.addBloodReagent('musiver', conv, purity, temp, true);
      }
    },
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.adjustOrganDamage('liver', 0.54 * ratio * dt, undefined, true);
      ctx.state.tox = Math.max(0, ctx.state.tox - 1.34 * ratio * dt);
      for (const r of [...ctx.state.blood]) {
        if (r.id === 'syriniver' || r.id === 'musiver') continue;
        ctx.removeBloodReagent(r.id, 0.27 * ratio * dt);
      }
    },
    overdoseProcess(ctx, _inst, ratio, dt) {
      ctx.adjustOrganDamage('liver', 1 * ratio * dt, undefined, true);
      ctx.state.disgust += 2 * ratio * dt;
      ctx.addBloodReagent('musiver', 0.15 * ratio * dt, REAGENT_STANDARD_PURITY, ctx.state.chemTemp, true);
    },
  },
  {
    id: 'musiver',
    enName: 'Musiver',
    zhName: '穆西弗',
    aliases: ['穆西维尔'],
    category: 'c2',
    targets: ['毒素', '清毒清除'],
    color: '#DFD54E',
    ph: 9.1,
    metabolizationRate: 0.25 * REAGENTS_METABOLISM, // 0.1u/tick
    defaultPurity: REAGENT_STANDARD_PURITY,
    overdoseThreshold: 25,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '木泰尔注射后的代谢产物，肝毒仅为其1/8！每 tick 治 1.5 毒素并清除 0.2u 其他试剂。',
    mechanicsNoteZh: '过量导致严重肝损、恶心与肌无力创伤；纯度影响：解毒量按 纯度/75% 缩放（满纯×1.33），过量阈值随纯度缩放（默认25u/满纯31.25u），伤肝固定。',
    onMobLife(ctx, inst, ratio, dt) {
      ctx.adjustOrganDamage('liver', 0.2 * ratio * dt, undefined, true);
      ctx.state.tox = Math.max(0, ctx.state.tox - 3 * normP(inst, this) * ratio * dt);
      for (const r of [...ctx.state.blood]) {
        if (r.id === 'syriniver' || r.id === 'musiver') continue;
        const mult = REAGENTS[r.id]?.purgeMultiplier ?? 1;
        ctx.removeBloodReagent(r.id, 0.4 * mult * ratio * dt);
      }
    },
    overdoseStart(ctx) {
      ctx.addEvent('danger', 'overdose', '穆西弗过量：肌无力创伤', '触发绝对韧性肌无力创伤、重度肝损伤与厌恶呕吐！');
    },
    overdoseProcess(ctx, _inst, ratio, dt) {
      ctx.adjustOrganDamage('liver', 3 * ratio * dt, undefined, true);
      ctx.state.disgust += 6 * ratio * dt;
    },
  },
  {
    id: 'tirimol',
    enName: 'Tirimol',
    zhName: '特里莫尔',
    category: 'c2',
    targets: ['窒息'],
    color: '#FF6464',
    ph: 5.6,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM,
    defaultPurity: REAGENT_STANDARD_PURITY,
    overdoseThreshold: 0,
    inverseChemVal: 0.25,
    inverseChemId: 'super_melatonin',
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '应急窒息药，每 tick 治 4.5 窒息（满纯度6点）但造成 2 点耐力损耗，耗尽时若停留>21周期会强制入睡10秒。',
    mechanicsNoteZh: '纯度影响：窒息治疗按 纯度/75% 缩放（满纯6点/t），耐力消耗固定。',
    onMobLife(ctx, inst, ratio, dt) {
      ctx.state.oxy = Math.max(0, ctx.state.oxy - 4.5 * ratio * dt * normP(inst, this));
      ctx.state.stamina = Math.min(120, ctx.state.stamina + 2 * ratio * dt);
      ctx.markStaminaHit();
      if (inst.data.drowsyNext === undefined) {
        inst.data.drowsyNext = ctx.time + 15;
      } else if (ctx.time >= Number(inst.data.drowsyNext)) {
        ctx.state.drowsiness += 20;
        inst.data.drowsyNext = ctx.time + 45;
      }
    },
    onMobEndMetabolize(ctx, inst) {
      if (inst.currentCycle > 21) {
        ctx.state.sleeping = Math.max(ctx.state.sleeping, 10);
        ctx.addEvent('warn', 'status', '特里莫尔耗尽昏睡', `在体内停留 ${inst.currentCycle} 周期，耗尽时入睡 10 秒。`);
      }
    },
  },
  {
    id: 'convermol',
    enName: 'Convermol',
    zhName: '肯尔莫',
    category: 'c2',
    targets: ['窒息'],
    color: '#FF6464',
    ph: 5.6,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM,
    defaultPurity: REAGENT_STANDARD_PURITY,
    overdoseThreshold: 35,
    inverseChemVal: 0.5,
    inverseChemId: 'coveroli',
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '以 5:1 比率将窒息伤转化为毒素伤，治疗速度随体内停留周期数线性递增。',
    mechanicsNoteZh: '过量时按理论上限产毒并加速自身代谢至 1u/tick；纯度影响：窒息治疗按 纯度/75% 缩放，过量阈值随纯度缩放（默认35u/满纯43.75u）。',
    onMobLife(ctx, inst, ratio, dt) {
      let oxycalc = 2.5 * ratio * (inst.currentCycle - 1);
      if (!inst.overdosed) {
        oxycalc = Math.min(oxycalc, ctx.state.oxy + 0.5);
      }
      ctx.state.oxy = Math.max(0, ctx.state.oxy - 2 * oxycalc * normP(inst, this) * ratio * dt);
      ctx.state.tox += (2 * oxycalc * ratio * dt) / 5;
      if (ctx.chance((inst.currentCycle - 1) / 2) > 0 && ctx.state.losebreath > 0) {
        ctx.state.losebreath = Math.max(0, ctx.state.losebreath - 1);
      }
    },
    overdoseProcess(_ctx, inst) {
      inst.metabolizationRate += 2.5 * REAGENTS_METABOLISM;
    },
  },
  {
    id: 'penthrite',
    enName: 'Penthrite',
    zhName: '彭斯莱特',
    category: 'c2',
    targets: ['危急抢救', '心脏', '全伤'],
    color: '#F5F5F5',
    ph: 12.7,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM,
    defaultPurity: REAGENT_STANDARD_PURITY,
    overdoseThreshold: 50,
    inverseChemVal: 0.25,
    inverseChemId: 'nooartrium',
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_STABLEHEART', 'TRAIT_NOHARDCRIT', 'TRAIT_NOSOFTCRIT', 'TRAIT_NOCRITDAMAGE'],
    summaryZh: '维持心跳阻止进入轻/重危（下限 -60HP，满纯度 -80HP），低于0HP时急速回血但损伤心脏；禁止与肾上腺素/阿托品混用！',
    mechanicsNoteZh: '低于阈值(-60/-80)立刻清空自身并引发心脏骤停；与肾上腺素或阿托品1:1相遇瞬间体内爆炸！纯度影响：保命下限随纯度加深（满纯-80HP），过量阈值随纯度缩放（默认50u/满纯62.5u）。',
    onMobLife(ctx, inst, ratio, dt) {
      ctx.adjustOrganDamage('stomach', 0.25 * ratio * dt, undefined, true);
      const floorThresh = -30 * (2 * normP(inst, this));
      if (ctx.state.health <= 0 && ctx.state.health > floorThresh) {
        ctx.state.tox = Math.max(0, ctx.state.tox - 2 * ratio * dt);
        ctx.state.brute = Math.max(0, ctx.state.brute - 2 * ratio * dt);
        ctx.state.burn = Math.max(0, ctx.state.burn - 2 * ratio * dt);
        ctx.state.oxy = Math.max(0, ctx.state.oxy - 6 * ratio * dt);
        ctx.state.losebreath = 0;
        ctx.adjustOrganDamage('heart', 1 * Math.max(inst.volume / 10, 1) * ratio * dt, undefined, true);
        ctx.state.jitter = Math.max(ctx.state.jitter, 2 * ratio * dt);
        ctx.state.dizzy = Math.max(ctx.state.dizzy, 2 * ratio * dt);
      }
      if (ctx.state.health <= floorThresh) {
        ctx.state.traits.delete('TRAIT_STABLEHEART');
        ctx.state.heartAttack = true;
        inst.volume = 0;
        ctx.addEvent(
          'danger',
          'vital',
          '彭斯莱特崩溃：心脏骤停',
          `生命值跌破维持阈值 (${floorThresh.toFixed(0)})，彭斯莱特耗竭清空并诱发心肌梗塞！`,
        );
      }
    },
    overdoseProcess(ctx, _inst, ratio, dt) {
      ctx.state.traits.delete('TRAIT_STABLEHEART');
      ctx.state.stamina = Math.min(120, ctx.state.stamina + 10 * ratio * dt);
      ctx.markStaminaHit();
      ctx.adjustOrganDamage('heart', 10 * ratio * dt, undefined, true);
      if (!ctx.state.heartAttack) {
        ctx.state.heartAttack = true;
        ctx.addEvent('danger', 'overdose', '彭斯莱特过量：心脏骤停', '过量 50u 导致心搏骤停与剧烈心损！');
      }
    },
  },

  // ==================== SUPERIOR MEDICINES ====================
  {
    id: 'sal_acid',
    enName: 'Salicylic Acid',
    zhName: '水杨酸',
    category: 'superior',
    targets: ['钝伤'],
    color: '#D2D2D2',
    ph: 2.1,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 25,
    inverseChemVal: 0.3,
    inverseChemId: 'benzoic_acid',
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '高阶重度钝伤药：钝伤>25时每 tick 治 4 点，<=25时每 tick 仅治 0.5 点，无器官副伤。',
    mechanicsNoteZh: '过量且仍有钝伤时每 tick 反向造成 4.5 点钝伤；纯度影响：钝伤治疗与过量阈值（默认25u）均随纯度线性缩放（100%即为满效）。',
    onMobLife(ctx, inst, ratio, dt) {
      const rate = ctx.state.brute > 25 ? 4 : 0.5;
      ctx.state.brute = Math.max(0, ctx.state.brute - rate * ratio * dt * normP(inst, this));
    },
    overdoseProcess(ctx, _inst, ratio, dt) {
      if (ctx.state.brute > 0) {
        ctx.state.brute += 4.5 * ratio * dt;
      }
    },
  },
  {
    id: 'oxandrolone',
    enName: 'Oxandrolone',
    zhName: '奥沙雄龙',
    aliases: ['氧雄龙'],
    category: 'superior',
    targets: ['烧伤'],
    color: '#1E8BFF',
    ph: 10.7,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 25,
    inverseChemVal: 0.3,
    inverseChemId: 'oxymetholone',
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '高阶重度烧伤药：烧伤>25时每 tick 治 4 点，<=25时每 tick 治 0.5 点，无器官副伤。',
    mechanicsNoteZh: '过量且仍有烧伤时每 tick 反向造成 4.5 点烧伤；纯度影响：烧伤治疗与过量阈值（默认25u）均随纯度线性缩放（100%即为满效）。',
    onMobLife(ctx, inst, ratio, dt) {
      const rate = ctx.state.burn > 25 ? 4 : 0.5;
      ctx.state.burn = Math.max(0, ctx.state.burn - rate * ratio * dt * normP(inst, this));
    },
    overdoseProcess(ctx, _inst, ratio, dt) {
      if (ctx.state.burn > 0) {
        ctx.state.burn += 4.5 * ratio * dt;
      }
    },
  },
  {
    id: 'salbutamol',
    enName: 'Salbutamol',
    zhName: '沙丁胺醇',
    category: 'superior',
    targets: ['窒息'],
    color: '#00FFFF',
    ph: 2,
    metabolizationRate: 0.25 * REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0.25,
    inverseChemId: 'bamethan',
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '最强窒息急救药！代谢极慢，每 tick 治 3 点窒息并减少失去呼吸层数。',
    mechanicsNoteZh: '无过量阈值，无任何器官/毒素副作用。',
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.state.oxy = Math.max(0, ctx.state.oxy - 6 * ratio * dt);
      ctx.state.losebreath = Math.max(0, ctx.state.losebreath - 4 * ratio * dt);
    },
  },
  {
    id: 'albuterol',
    enName: 'Albuterol',
    zhName: '沙丁胺醇（吸入型）',
    aliases: ['沙丁胺醇', '支气管扩张剂'],
    category: 'superior',
    targets: ['肺部', '窒息'],
    color: '#8df5f0',
    ph: 4,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 30,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '支气管扩张剂，提升肺部受压倍率 +0.4（改善低压缺氧与哮喘）；过量 30u 反而导致肺功能下降。',
    mechanicsNoteZh: '过量 40 周期后引起视线模糊与耐力损耗（上限80）。',
    onMobMetabolize: (ctx) => {
      ctx.state.lungPressureMod += 0.4;
    },
    onMobEndMetabolize: (ctx) => {
      ctx.state.lungPressureMod = Math.max(0.2, ctx.state.lungPressureMod - 0.4);
    },
    overdoseProcess(ctx, inst, _ratio, dt) {
      if (ctx.chance(35) > 0) {
        if (ctx.rngMode === 'expected' || ctx.rng() < 0.6) {
          ctx.state.losebreath += ctx.chance(35) * 0.6;
        }
      }
      if (inst.currentCycle > 40) {
        if (ctx.state.stamina < 80) {
          ctx.state.stamina = Math.min(80, ctx.state.stamina + dt);
          ctx.markStaminaHit();
        }
      }
    },
  },
  {
    id: 'regen_jelly',
    enName: 'Regenerative Jelly',
    zhName: '再生果冻',
    category: 'superior',
    targets: ['全伤', '钝伤', '烧伤', '毒素', '窒息'],
    color: '#CC23FF',
    ph: 7,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '每 tick 平衡治疗四项基础伤害各 1.5 点，无过量阈值与副作用。',
    mechanicsNoteZh: '四项各 -0.75 * ratio * dt = -1.5/tick（1.0x代谢）。',
    onMobLife(ctx, _inst, ratio, dt) {
      const heal = 0.75 * ratio * dt;
      ctx.state.brute = Math.max(0, ctx.state.brute - heal);
      ctx.state.burn = Math.max(0, ctx.state.burn - heal);
      ctx.state.oxy = Math.max(0, ctx.state.oxy - heal);
      ctx.state.tox = Math.max(0, ctx.state.tox - heal);
    },
  },
  {
    id: 'diluted_regen_jelly',
    enName: 'Diluted Regenerative Jelly',
    zhName: '稀释再生凝胶',
    aliases: ['稀释再生果冻'],
    category: 'superior',
    targets: ['全伤', '钝伤', '烧伤', '毒素', '窒息'],
    color: '#CC23FF',
    ph: 7,
    metabolizationRate: 0.125 * REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '稀释版再生果冻：极慢代谢（0.05u/tick），每 tick 平衡治疗四项基础伤害各 0.1125 点，无过量阈值与副作用。',
    mechanicsNoteZh: '四项各 -0.45 * ratio * dt = -0.1125/tick（0.125x 代谢率，每 1u 持续 40 秒共治各 2.25 点）；见于紫色豪华生存笔。',
    onMobLife(ctx, _inst, ratio, dt) {
      const heal = 0.45 * ratio * dt;
      ctx.state.brute = Math.max(0, ctx.state.brute - heal);
      ctx.state.burn = Math.max(0, ctx.state.burn - heal);
      ctx.state.oxy = Math.max(0, ctx.state.oxy - heal);
      ctx.state.tox = Math.max(0, ctx.state.tox - heal);
    },
  },
  {
    id: 'pen_acid',
    enName: 'Pentetic Acid',
    zhName: '喷替酸',
    category: 'superior',
    targets: ['毒素', '清毒清除', '辐射'],
    color: '#E6FFF0',
    ph: 1,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0.4,
    inverseChemId: 'pendetide',
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_HALT_RADIATION_EFFECTS'],
    summaryZh: '每 tick 治疗 2 点毒素并清除 2u 所有其他试剂（含药物与毒素），同时免疫辐射伤害。',
    mechanicsNoteZh: '能压制安纳西对药物的清除速率。',
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.state.tox = Math.max(0, ctx.state.tox - 2 * ratio * dt);
      for (const r of [...ctx.state.blood]) {
        if (r.id === 'pen_acid') continue;
        const mult = REAGENTS[r.id]?.purgeMultiplier ?? 1;
        ctx.removeBloodReagent(r.id, 2 * mult * ratio * dt);
      }
    },
  },
  {
    id: 'atropine',
    enName: 'Atropine',
    zhName: '阿托品',
    category: 'superior',
    targets: ['危急抢救', '全伤'],
    color: '#1D3535',
    ph: 12,
    metabolizationRate: 0.25 * REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 35,
    inverseChemVal: 0.35,
    inverseChemId: 'hyoscyamine',
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    addedTraits: ['TRAIT_NOCRITDAMAGE', 'TRAIT_PREVENT_IMPLANT_AUTO_EXPLOSION'],
    summaryZh: '危急状态(HP<=0)每 tick 治 2 钝/烧/毒 + 5 窒息，并清除失呼吸防止濒死窒息。与彭斯莱特混用会爆炸！',
    mechanicsNoteZh: '过量35u造成 0.5 毒素/tick 并持续眩晕颤抖。',
    onMobLife(ctx, _inst, ratio, dt) {
      if (ctx.state.health <= 0) {
        ctx.state.tox = Math.max(0, ctx.state.tox - 4 * ratio * dt);
        ctx.state.brute = Math.max(0, ctx.state.brute - 4 * ratio * dt);
        ctx.state.burn = Math.max(0, ctx.state.burn - 4 * ratio * dt);
        ctx.state.oxy = Math.max(0, ctx.state.oxy - 10 * ratio * dt);
      }
      ctx.state.losebreath = 0;
      const p = ctx.chance(10);
      if (p > 0) {
        ctx.state.dizzy = Math.max(ctx.state.dizzy, 10 * p);
        ctx.state.jitter = Math.max(ctx.state.jitter, 10 * p);
      }
    },
    overdoseProcess(ctx, _inst, ratio, dt) {
      ctx.state.tox += 1 * ratio * dt;
      ctx.state.dizzy = Math.max(ctx.state.dizzy, 4 * ratio * dt);
      ctx.state.jitter = Math.max(ctx.state.jitter, 4 * ratio * dt);
    },
  },
  {
    id: 'calomel',
    enName: 'Calomel',
    zhName: '甘汞',
    category: 'superior',
    targets: ['清毒清除'],
    color: '#c85319',
    ph: 1.5,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 20,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '快速血液清除剂：每 tick 清除 3u 所有其他试剂，但生命>0时造成 (HP/40) 毒素；生命<0时反而治疗毒素。',
    mechanicsNoteZh: '过量 20u 每 tick 额外造成 2.5 毒素并加快自身清除 2u/tick。',
    onMobLife(ctx, _inst, ratio, dt) {
      for (const r of [...ctx.state.blood]) {
        if (r.id === 'calomel') continue;
        const mult = REAGENTS[r.id]?.purgeMultiplier ?? 1;
        ctx.removeBloodReagent(r.id, 1.5 * mult * ratio * dt);
      }
      const toxAmt = roundStep(ctx.state.health / 40, 0.1);
      ctx.state.tox = Math.max(0, ctx.state.tox + 0.5 * toxAmt * ratio * dt);
    },
    overdoseProcess(ctx, _inst, ratio, dt) {
      ctx.removeBloodReagent('calomel', 1 * ratio * dt);
      ctx.state.tox += 1.25 * ratio * dt;
    },
  },
  {
    id: 'ammoniated_mercury',
    enName: 'Ammoniated Mercury',
    zhName: '氨化汞',
    category: 'superior',
    targets: ['毒素', '清毒清除'],
    color: '#f3f1f0',
    ph: 7,
    metabolizationRate: 0.1 * REAGENTS_METABOLISM, // 0.04u/tick
    defaultPurity: 1,
    overdoseThreshold: 10,
    inverseChemVal: 0.5,
    inverseChemId: 'ammoniated_sludge',
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '极速清除毒素类试剂(5u/tick)，外伤低时每 tick 治 3 毒素；若外伤较高会严重反伤毒素！无毒素时加速自净。',
    mechanicsNoteZh: '毒素调整=(round(钝伤/15,0.1)+round(烧伤/30,0.1)-3)×1u/tick；过量10u造成 3 毒素/tick。',
    onMobLife(ctx, _inst, ratio, dt) {
      let toxinCount = 0;
      for (const r of [...ctx.state.blood]) {
        const def = REAGENTS[r.id];
        if (!def?.isToxin) continue;
        toxinCount += 1;
        ctx.removeBloodReagent(r.id, 25 * (def.purgeMultiplier ?? 1) * ratio * dt);
      }
      const toxFactor =
        roundStep(ctx.state.brute / 15, 0.1) + roundStep(ctx.state.burn / 30, 0.1) - 3;
      ctx.state.tox = Math.max(0, ctx.state.tox + 5 * toxFactor * ratio * dt);
      if (toxinCount === 0) {
        ctx.removeBloodReagent('ammoniated_mercury', 5 * ratio * dt);
      }
    },
    overdoseProcess(ctx, _inst, ratio, dt) {
      ctx.state.tox += 15 * ratio * dt;
    },
  },
  {
    id: 'cryoxadone',
    enName: 'Cryoxadone',
    zhName: '冰晶沙酮',
    category: 'superior',
    targets: ['全伤', '伤口愈合', '温控灭火'],
    color: '#0000C8',
    ph: 11,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '低温仓专用药：体温<273.15K生效（昏迷/睡眠时效力翻倍），治疗四项伤势并推进严重伤口愈合计数器 (33/66/99)。',
    mechanicsNoteZh: '功率 = -0.00003 * T² + 3；代谢速率随体温降低而减慢 (0.4*(0.00001*T²+0.5))。',
    onMobLife(ctx, inst, ratio, dt) {
      inst.metabolizationRate = REAGENTS_METABOLISM * (0.00001 * ctx.state.bodyTemp ** 2 + 0.5);
      if (ctx.state.bodyTemp >= T0C) return;
      let power = -0.00003 * ctx.state.bodyTemp ** 2 + 3;
      if (ctx.state.unconscious || ctx.state.sleeping > 0 || ctx.state.stat !== 'STABLE') {
        power *= 2;
      }
      if (power <= 0) return;
      ctx.state.oxy = Math.max(0, ctx.state.oxy - 1.5 * power * ratio * dt);
      ctx.state.brute = Math.max(0, ctx.state.brute - 0.5 * power * ratio * dt);
      ctx.state.burn = Math.max(0, ctx.state.burn - 0.5 * power * ratio * dt);
      ctx.state.tox = Math.max(0, ctx.state.tox - 0.5 * power * ratio * dt);
      if (ctx.state.woundCount > 0) {
        ctx.state.woundCounter += 0.5 * power * ratio * dt;
      }
    },
  },
  {
    id: 'pyroxadone',
    enName: 'Pyroxadone',
    zhName: '吡洛沙酮',
    category: 'superior',
    targets: ['全伤', '伤口愈合', '温控灭火'],
    color: '#f7832a',
    ph: 12,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '高温急救药：体温>340.15K生效，温度越高(340/400/460K -> 2/3/5功率)或着火(×2)时急速全伤治疗与伤口愈合。',
    mechanicsNoteZh: '与冰晶沙酮共享伤口愈合计数器 (33/66/99)，可逆转毁容。',
    onMobLife(ctx, _inst, ratio, dt) {
      if (ctx.state.bodyTemp <= BODYTEMP_HEAT_DAMAGE_LIMIT) return;
      let power = 5;
      if (ctx.state.bodyTemp <= 400) power = 2;
      else if (ctx.state.bodyTemp <= 460) power = 3;
      if (ctx.state.onFire) power *= 2;
      ctx.state.oxy = Math.max(0, ctx.state.oxy - 1 * power * ratio * dt);
      ctx.state.brute = Math.max(0, ctx.state.brute - 0.5 * power * ratio * dt);
      ctx.state.burn = Math.max(0, ctx.state.burn - 0.75 * power * ratio * dt);
      ctx.state.tox = Math.max(0, ctx.state.tox - 0.5 * power * ratio * dt);
      if (ctx.state.woundCount > 0) {
        ctx.state.woundCounter += 0.5 * power * ratio * dt;
      }
    },
  },
  {
    id: 'rezadone',
    enName: 'Rezadone',
    zhName: '瑞扎酮',
    category: 'superior',
    targets: ['钝伤', '烧伤', '尸体复活'],
    color: '#669900',
    ph: 12.2,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 30,
    inverseChemVal: 0.25,
    inverseChemId: 'inreziniver',
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '每 tick 治 1 钝伤与 1 烧伤，5u 以上接触即可解除烧伤焦尸状态(烧伤<50)。',
    mechanicsNoteZh: '过量 30u 每 tick 造成 1 毒素、眩晕与颤抖。',
    exposeMob(ctx, _method, volume, _purity, _temp, touchProtection) {
      const effVol = volume * (1 - touchProtection);
      if (effVol >= 5 && ctx.state.husked && ctx.state.burn < UNHUSK_DAMAGE_THRESHOLD) {
        ctx.state.husked = false;
        ctx.addEvent('good', 'status', '瑞扎酮解除焦尸', '瑞扎酮使患者摆脱焦尸状态。');
      }
    },
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.state.brute = Math.max(0, ctx.state.brute - 0.5 * ratio * dt);
      ctx.state.burn = Math.max(0, ctx.state.burn - 0.5 * ratio * dt);
    },
    overdoseProcess(ctx, _inst, ratio, dt) {
      ctx.state.tox += 0.5 * ratio * dt;
      ctx.state.dizzy = Math.max(ctx.state.dizzy, 5 * ratio * dt);
      ctx.state.jitter = Math.max(ctx.state.jitter, 5 * ratio * dt);
    },
  },

  // ==================== UNIQUE MEDICINES ====================
  {
    id: 'mannitol',
    enName: 'Mannitol',
    zhName: '甘露醇',
    category: 'unique',
    targets: ['大脑'],
    color: '#A0A0A0',
    ph: 10.4,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: REAGENT_STANDARD_PURITY,
    overdoseThreshold: 15,
    inverseChemVal: 0.45,
    inverseChemId: 'toxic_monomers',
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_TUMOR_SUPPRESSED'],
    summaryZh: '脑损伤特效药，每 tick 治疗 2 点大脑损伤（满纯度 2.67 点）；过量仅刷提示文本。',
    mechanicsNoteZh: '纯度影响：脑伤治疗按 纯度/75% 缩放（满纯2.67点/t），过量阈值随纯度缩放（默认15u/满纯18.75u）。',
    onMobLife(ctx, inst, ratio, dt) {
      ctx.adjustOrganDamage('brain', -1 * ratio * dt * normP(inst, this), undefined, true);
    },
  },
  {
    id: 'neurine',
    enName: 'Neurine',
    zhName: '神经碱',
    aliases: ['神经素'],
    category: 'unique',
    targets: ['大脑', '尸体复活'],
    color: '#C0C0C0',
    ph: 7,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: REAGENT_STANDARD_PURITY,
    overdoseThreshold: 0,
    inverseChemVal: 0.5,
    inverseChemId: 'neruwhine',
    isMedicine: true,
    reverseMetabolism: true,
    selfConsuming: true,
    deadProcess: true,
    penetratesSkin: 'VAPOR',
    addedTraits: ['TRAIT_ANTICONVULSANT'],
    summaryZh: '修复轻度脑创伤、清除神经毒素；100% 纯度时会记住初始脑伤并在消退时回溯；死亡状态每 tick 治 1 脑伤。',
    mechanicsNoteZh: '自耗药（无肝亦可代谢）且对死者生效。纯度影响：清神经毒、治脑创伤与死后治脑伤按 纯度/75% 缩放，100%满纯解锁退药脑伤回溯。',
    onMobAdd(ctx, inst) {
      if (inst.creationPurity >= 1) {
        inst.data.initialBdamage = ctx.state.organs.brain.damage;
      }
    },
    onMobLife(ctx, inst, ratio, dt) {
      if (ctx.getBloodReagent('neurotoxin')) {
        ctx.removeBloodReagent('neurotoxin', 2.5 * ratio * dt * normP(inst, this));
      }
    },
    onMobDead(ctx, inst, ratio, dt) {
      ctx.adjustOrganDamage('brain', -0.5 * ratio * dt * normP(inst, this), undefined, true);
    },
    onMobDelete(ctx, inst) {
      if (inst.data.initialBdamage !== undefined) {
        const init = Number(inst.data.initialBdamage);
        if (init < ctx.state.organs.brain.damage) {
          ctx.state.organs.brain.damage = init;
          ctx.addEvent('good', 'organ', '100%纯度神经碱脑伤回溯', `脑伤恢复至入血前记录的 ${init.toFixed(1)}。`);
        }
      }
    },
  },
  {
    id: 'mutadone',
    enName: 'Mutadone',
    zhName: '突变酮',
    category: 'unique',
    targets: ['专效解毒', '抗晕止吐'],
    color: '#5096C8',
    ph: 2,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '立即移除基因突变与颤抖状态。',
    mechanicsNoteZh: '',
    onMobLife(ctx) {
      ctx.state.jitter = 0;
    },
  },
  {
    id: 'potass_iodide',
    enName: 'Potassium Iodide',
    zhName: '碘化钾',
    category: 'unique',
    targets: ['辐射', '毒素'],
    color: '#BAA15D',
    ph: 12,
    metabolizationRate: 2 * REAGENTS_METABOLISM, // 0.8u/tick
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_HALT_RADIATION_EFFECTS'],
    summaryZh: '免疫辐射引起的灼烧与毒素伤害；若患者受辐射，每 tick 额外治 1 点毒素。',
    mechanicsNoteZh: '代谢极快。',
    onMobLife(ctx, _inst, ratio, dt) {
      if (ctx.state.irradiated) {
        ctx.state.tox = Math.max(0, ctx.state.tox - 0.25 * ratio * dt);
      }
    },
  },
  {
    id: 'salglu_solution',
    enName: 'Saline-Glucose Solution',
    zhName: '盐水葡萄糖溶液',
    aliases: ['生理盐水葡萄糖溶液', '生理盐水-葡萄糖溶液'],
    category: 'unique',
    targets: ['补血', '钝伤', '烧伤'],
    color: '#DCDCDC',
    ph: 5.5,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 60,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '每 1u 临时等效稀释最多 ~5u 血量（持续在血中约 200 秒线性衰减至 1x，防大失血缺氧），每 tick 恢复 0.5u 血液，约 33% 概率治 0.5 钝/烧伤。',
    mechanicsNoteZh: '入血施加稀释衰减状态（初始 4.98x，持续存在每秒降 0.02x 至最低 1x，停药后按 1 层/秒恢复）；过量阈值高达 60u，过量时 33% 概率反向造成 0.5 钝/烧伤。',
    onMobAdd(ctx) {
      if (ctx.state.salineDilutionStacks <= 0) {
        ctx.state.salineDilutionStacks = 1;
      }
    },
    onMobLife(ctx, _inst, ratio, dt) {
      const p = ctx.chance(18);
      if (p > 0) {
        ctx.state.brute = Math.max(0, ctx.state.brute - 0.5 * ratio * p);
        ctx.state.burn = Math.max(0, ctx.state.burn - 0.5 * ratio * p);
      }
      ctx.state.bloodVolume = Math.min(560, ctx.state.bloodVolume + 0.25 * ratio * dt);
    },
    overdoseProcess(ctx, _inst, ratio) {
      const p = ctx.chance(18);
      if (p > 0) {
        ctx.state.brute += 0.5 * ratio * p;
        ctx.state.burn += 0.5 * ratio * p;
      }
    },
  },
  {
    id: 'ephedrine',
    enName: 'Ephedrine',
    zhName: '麻黄碱',
    category: 'unique',
    targets: ['耐力', '抗晕止吐'],
    color: '#D2FFFA',
    ph: 12,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM,
    defaultPurity: REAGENT_STANDARD_PURITY,
    overdoseThreshold: 30,
    inverseChemVal: 0.4,
    inverseChemId: 'corazargh',
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_BATON_RESISTANCE', 'TRAIT_STIMULATED'],
    summaryZh: '提升移动速度、免疫电棍击倒、缩短行动受限，每 tick 恢复 4 点耐力（满纯度5.33）。',
    mechanicsNoteZh: '过量每秒高概率(18%)产毒与失呼吸，且有低概率诱发心搏骤停！纯度影响：移速与耐力恢复按 纯度/75% 缩放，高纯度降低手抽筋与过量心梗概率并提高过量阈值（默认30u/满纯37.5u）。',
    onMobLife(ctx, inst, ratio, dt) {
      ctx.state.stamina = Math.max(0, ctx.state.stamina - 4 * ratio * dt * normP(inst, this));
    },
    overdoseProcess(ctx, inst, ratio) {
      const scale = 1 + (1 - normP(inst, this));
      if (ctx.discreteChance(1 * scale)) {
        if (!ctx.state.heartAttack) {
          ctx.state.heartAttack = true;
          ctx.addEvent('danger', 'overdose', '麻黄碱过量：心搏骤停！', '随机触发麻黄碱过量致死性心力衰竭。');
        }
      }
      const p = ctx.chance(18 * scale);
      if (p > 0) {
        ctx.state.tox += 1 * ratio * p;
        ctx.state.losebreath += p;
      }
    },
  },
  {
    id: 'diphenhydramine',
    enName: 'Diphenhydramine',
    zhName: '苯海拉明',
    category: 'unique',
    targets: ['专效解毒', '抗晕止吐'],
    color: '#64FFE6',
    ph: 11.5,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '快速清除血液中的致命组胺（4u/tick），减少颤抖，略微导致困倦。',
    mechanicsNoteZh: '过敏休克（组胺过量）的特效解药。',
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.state.drowsiness += 2 * ctx.chance(5);
      ctx.state.jitter = Math.max(0, ctx.state.jitter - 2 * ratio * dt);
      ctx.removeBloodReagent('histamine', 2 * ratio * dt);
    },
  },
  {
    id: 'oculine',
    enName: 'Oculine',
    zhName: '明目素',
    category: 'unique',
    targets: ['眼睛'],
    color: '#404040',
    ph: 10,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: REAGENT_STANDARD_PURITY,
    overdoseThreshold: 30,
    inverseChemVal: 0.45,
    inverseChemId: 'oculater',
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '修复眼部损伤（每 tick 治 2 点，满纯度 2.67），清除暂时失明与视力模糊。',
    mechanicsNoteZh: '过量反向每 tick 造成 1.5 点眼伤；纯度影响：眼伤治疗按 纯度/75% 缩放（满纯2.67点/t），过量阈值随纯度缩放（默认30u/满纯37.5u）。',
    onMobLife(ctx, inst, ratio, dt) {
      const nP = normP(inst, this);
      ctx.state.eyeBlur = Math.max(0, ctx.state.eyeBlur - 2 * ratio * dt * nP);
      ctx.adjustOrganDamage('eyes', -1 * ratio * dt * nP, undefined, true);
    },
    overdoseProcess(ctx, _inst, ratio, dt) {
      ctx.adjustOrganDamage('eyes', 0.75 * ratio * dt, undefined, true);
    },
  },
  {
    id: 'inacusiate',
    enName: 'Inacusiate',
    zhName: '复聪剂',
    aliases: ['因纳库西埃特'],
    category: 'unique',
    targets: ['耳朵'],
    color: '#606060',
    ph: 2,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: REAGENT_STANDARD_PURITY,
    overdoseThreshold: 0,
    inverseChemVal: 0.3,
    inverseChemId: 'tinacusiate',
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '快速修复耳部损伤（每 tick 治 4 点，满纯度 5.33）并治疗损伤性耳聋。',
    mechanicsNoteZh: '纯度影响：耳伤与耳聋恢复按 纯度/75% 缩放（满纯5.33点/t），100%满纯附带敏锐听觉。',
    onMobLife(ctx, inst, ratio, dt) {
      ctx.adjustOrganDamage('ears', -2 * normP(inst, this) * ratio * dt);
    },
  },
  {
    id: 'epinephrine',
    enName: 'Epinephrine',
    zhName: '肾上腺素',
    category: 'unique',
    targets: ['危急抢救', '耐力'],
    color: '#D2FFFA',
    ph: 10.2,
    metabolizationRate: 0.25 * REAGENTS_METABOLISM, // 0.1u/tick
    defaultPurity: 1,
    overdoseThreshold: 30,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_NOCRITDAMAGE'],
    summaryZh: '阻止危急状态缺氧恶化！危急时每 tick 全伤各治 0.5 点，恢复耐力 2 点；与莱克索林冲突，禁止与彭斯莱特混用！',
    mechanicsNoteZh: '过量30u引起耐力损耗/毒素/失呼吸；体内有莱克索林时会停止治疗并生成组胺。',
    onMobLife(ctx, _inst, ratio, dt) {
      if (ctx.getBloodReagent('lexorin')) {
        const p = ctx.chance(10);
        if (p > 0) ctx.addBloodReagent('histamine', 4 * p, 1, ctx.state.chemTemp, true);
        return;
      }
      if (ctx.state.health <= 0) {
        const heal = 1 * ratio * dt;
        ctx.state.tox = Math.max(0, ctx.state.tox - heal);
        ctx.state.brute = Math.max(0, ctx.state.brute - heal);
        ctx.state.burn = Math.max(0, ctx.state.burn - heal);
        ctx.state.oxy = Math.max(0, ctx.state.oxy - heal);
      }
      ctx.state.losebreath = Math.max(0, ctx.state.losebreath - 4 * ratio * dt);
      ctx.state.stamina = Math.max(0, ctx.state.stamina - 4 * ratio * dt);
    },
    metabolizeReagent(ctx, inst, metabolizedVol, dt) {
      if (ctx.getBloodReagent('lexorin')) {
        ctx.removeBloodReagent('lexorin', 1 * REM * metabolizedVol * dt);
        inst.volume -= 0.5 * REM * metabolizedVol * dt;
      }
      inst.volume -= metabolizedVol;
    },
    overdoseProcess(ctx, _inst, ratio) {
      const p = ctx.chance(18);
      if (p > 0) {
        ctx.state.stamina = Math.min(120, ctx.state.stamina + 5 * ratio * p);
        ctx.markStaminaHit();
        ctx.state.tox += 2 * ratio * p;
        ctx.state.losebreath += p;
      }
    },
  },
  {
    id: 'antihol',
    enName: 'Antihol',
    zhName: '安替霍尔',
    category: 'unique',
    targets: ['专效解毒', '毒素'],
    color: '#00B4C8',
    ph: 4,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: REAGENT_STANDARD_PURITY,
    overdoseThreshold: 0,
    inverseChemVal: 0.35,
    inverseChemId: 'prohol',
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '极速清除体内乙醇（8u/tick，满纯度10.67u），消除混乱/眩晕/困倦，并微幅治毒 0.2/tick。',
    mechanicsNoteZh: '纯度影响：清乙醇与醒酒速度按 纯度/75% 缩放（满纯10.67u/t）。',
    onMobLife(ctx, inst, ratio, dt) {
      ctx.state.confusion = 0;
      ctx.state.dizzy = 0;
      ctx.state.drowsiness = 0;
      for (const r of [...ctx.state.blood]) {
        if (REAGENTS[r.id]?.isAlcohol) {
          ctx.removeBloodReagent(r.id, 4 * ratio * dt * normP(inst, this));
        }
      }
      ctx.state.tox = Math.max(0, ctx.state.tox - 0.1 * ratio * dt);
    },
  },
  {
    id: 'insulin',
    enName: 'Insulin',
    zhName: '胰岛素',
    category: 'unique',
    targets: ['专效解毒'],
    color: '#FFFFF0',
    ph: 6.7,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '快速清除体内糖分（6u/tick）并缩短睡眠时间。',
    mechanicsNoteZh: '对抗高血糖休克或蜂蜜代谢产糖。',
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.state.sleeping = Math.max(0, ctx.state.sleeping - 2 * ratio * dt);
      ctx.removeBloodReagent('sugar', 3 * ratio * dt);
    },
  },
  {
    id: 'strange_reagent',
    enName: 'Strange Reagent',
    zhName: '奇异试剂',
    category: 'unique',
    targets: ['尸体复活'],
    color: '#A0E85E',
    ph: 0.5,
    metabolizationRate: 1.25 * REAGENTS_METABOLISM, // 0.5u/tick
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '仅对尸体口服有效：使未焦尸且钝+烧<=200的尸体7秒后复活（活人误服每 tick 随机烧钝伤各0~2.5）。',
    mechanicsNoteZh: '复活最低需求量 = max(1, (钝伤+烧伤-100)/5) u；对活人有害！',
    exposeMob(ctx, method, volume) {
      if (ctx.state.stat !== 'DEAD' || (method !== 'INGEST' && method !== 'TOUCH')) return;
      if (method === 'TOUCH') return; // carbon requires INGEST
      if (ctx.state.husked) {
        ctx.addEvent('warn', 'status', '奇异试剂复活失败', '目标处于焦尸状态，无法复活。');
        return;
      }
      const totalDmg = ctx.state.brute + ctx.state.burn;
      if (totalDmg > 200) {
        ctx.addEvent('warn', 'status', '奇异试剂复活失败', `外伤总量 ${totalDmg.toFixed(1)} 超过 200 上限。`);
        return;
      }
      const needed = Math.max(1, roundStep(-(100 - totalDmg) / 5, 0.01));
      if (volume < needed) {
        ctx.addEvent(
          'warn',
          'status',
          '奇异试剂剂量不足',
          `需要至少 ${needed.toFixed(2)}u 才能复活，当前施用 ${volume.toFixed(2)}u。`,
        );
        return;
      }
      const healing = needed * 5 + (volume - needed) * 5 * 0.8;
      ctx.state.delayedReviveTicks = 4; // ~7 seconds
      ctx.state.delayedReviveHealing = healing;
      ctx.addEvent('good', 'vital', '奇异试剂启动复活程序', `将在约 7 秒后复活并回复 ${healing.toFixed(1)} 点外伤。`);
    },
    onMobLife(ctx, _inst, ratio, dt) {
      const rnd = ctx.randRange(0, 2.5);
      ctx.state.brute += 0.4 * rnd * ratio * dt;
      ctx.state.burn += 0.4 * rnd * ratio * dt;
    },
  },
  {
    id: 'synaptizine',
    enName: 'Synaptizine',
    zhName: '突触嗪',
    category: 'unique',
    targets: ['抗晕止吐'],
    color: '#FF00FF',
    ph: 4,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '减轻困倦与幻觉、缩短击晕时间，并清除碎心者毒素；每 tick 有 30% 概率造成 1 毒素。',
    mechanicsNoteZh: '实际造成毒素为 0.5 * ratio（16%/s SPT_PROB）。',
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.state.drowsiness = Math.max(0, ctx.state.drowsiness - 5 * ratio * dt);
      if (ctx.getBloodReagent('mindbreaker')) {
        ctx.removeBloodReagent('mindbreaker', 2.5 * ratio * dt);
      }
      ctx.state.tox += 0.5 * ratio * ctx.chance(16);
    },
  },
  {
    id: 'synaphydramine',
    enName: 'Diphen-Synaptizine',
    zhName: '双苯突触嗪',
    aliases: ['Synaphydramine'],
    category: 'unique',
    targets: ['专效解毒', '抗晕止吐'],
    color: '#EC536D',
    ph: 5.2,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '同时清除碎心者毒素与组胺（各 5u/tick），减少困倦与幻觉，微概率致少量毒素。',
    mechanicsNoteZh: '',
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.state.drowsiness = Math.max(0, ctx.state.drowsiness - 5 * ratio * dt);
      ctx.removeBloodReagent('mindbreaker', 2.5 * ratio * dt);
      ctx.removeBloodReagent('histamine', 2.5 * ratio * dt);
      ctx.state.tox += 0.5 * ratio * ctx.chance(16);
    },
  },
  {
    id: 'spaceacillin',
    enName: 'Spaceacillin',
    zhName: '太空西林',
    category: 'unique',
    targets: ['专效解毒'],
    color: '#E1F2E6',
    ph: 8.1,
    metabolizationRate: 0.1 * REAGENTS_METABOLISM, // 0.04u/tick
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0.3,
    inverseChemId: 'sepsisillin',
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    addedTraits: ['TRAIT_VIRUS_RESISTANCE'],
    summaryZh: '广谱抗病毒/抗感染药，代谢极慢，抑制疾病传播与严重烧伤感染。',
    mechanicsNoteZh: '',
  },
  {
    id: 'mine_salve',
    enName: "Miner's Salve",
    zhName: '矿工药膏',
    category: 'unique',
    targets: ['止痛', '钝伤', '烧伤'],
    color: '#6D6374',
    ph: 2.6,
    metabolizationRate: 0.4 * REAGENTS_METABOLISM, // 0.16u/tick
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_ANALGESIA'],
    summaryZh: '强力止痛并缓慢治疗钝伤与烧伤（每 tick 各 0.25 点，即 1u 约治 1.5 点总伤）。',
    mechanicsNoteZh: '代谢缓慢，自带止痛效果并辅助严重烧伤伤口愈合。',
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.state.brute = Math.max(0, ctx.state.brute - 0.3125 * ratio * dt);
      ctx.state.burn = Math.max(0, ctx.state.burn - 0.3125 * ratio * dt);
    },
  },
  {
    id: 'modafinil',
    enName: 'Modafinil',
    zhName: '莫达非尼',
    category: 'unique',
    targets: ['促醒清醒', '耐力'],
    color: '#BEF7D8',
    ph: 7.89,
    metabolizationRate: 0.1 * REAGENTS_METABOLISM, // 0.04u/tick
    defaultPurity: 1,
    overdoseThreshold: 20,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_SLEEPIMMUNE'],
    summaryZh: '超慢代谢提神药，免疫睡眠并每 tick 恢复 6 点耐力；但过量阈值随机波动，过量极其致命！',
    mechanicsNoteZh: '过量时速率骤降至 0.01u/tick，第1~40周期失呼吸，41~80周期致死缺氧，第82+周期永久睡眠并每 tick 造成 30 点窒息与耐力损伤！',
    onMobLife(ctx, inst, ratio, dt) {
      if (inst.overdosed) return;
      inst.overdoseThreshold += 5 * (ctx.randRange(-1, 1) * ratio * dt);
      ctx.state.stamina = Math.max(0, ctx.state.stamina - 15 * ratio * dt);
      ctx.state.jitter = Math.max(ctx.state.jitter, 5 * ratio * dt);
      inst.metabolizationRate = 0.005 * REAGENTS_METABOLISM * ctx.randRange(5, 20);
    },
    overdoseStart(ctx, inst) {
      inst.metabolizationRate = 0.025 * REAGENTS_METABOLISM;
      inst.data.odProgress = 0;
      ctx.addEvent('danger', 'overdose', '莫达非尼过量触发！', '代谢速率骤降至 0.01u/tick，进入三阶段致命过量进程。');
    },
    overdoseProcess(ctx, inst, ratio, dt) {
      const prog = Number(inst.data.odProgress ?? 0) + 1;
      inst.data.odProgress = prog;
      if (prog <= 40) {
        ctx.state.jitter = Math.max(ctx.state.jitter, 20);
        ctx.state.dizzy = Math.max(ctx.state.dizzy, 20);
        ctx.state.losebreath += ctx.chance(30);
      } else if (prog <= 80) {
        ctx.state.oxy += 2 * ratio * dt;
        ctx.state.stamina = Math.min(120, ctx.state.stamina + 2 * ratio * dt);
        ctx.markStaminaHit();
        ctx.state.losebreath += ctx.chance(30);
      } else {
        ctx.state.traits.delete('TRAIT_SLEEPIMMUNE');
        if (prog === 81) {
          ctx.state.oxy += 2 * ratio * dt;
          ctx.state.stamina = Math.min(120, ctx.state.stamina + 2 * ratio * dt);
          ctx.markStaminaHit();
        } else {
          ctx.state.sleeping = Math.max(ctx.state.sleeping, 20);
          ctx.state.oxy += 30 * ratio * dt;
          ctx.state.stamina = Math.min(120, ctx.state.stamina + 30 * ratio * dt);
          ctx.markStaminaHit();
        }
      }
    },
  },
  {
    id: 'morphine',
    enName: 'Morphine',
    zhName: '吗啡',
    category: 'unique',
    targets: ['止痛', '耐力', '镇静催眠'],
    color: '#A9FBFB',
    ph: 8.96,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 30,
    inverseChemVal: 0,
    isMedicine: true,
    isOpioid: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_ANALGESIA'],
    summaryZh: '强效阿片类止痛药，无视受伤减速；停留过久会引起恶心、视物模糊、困倦甚至昏睡（>48周期）。',
    mechanicsNoteZh: '过量 30u 每秒 18% 概率丢弃物品、眩晕颤抖；可用纳洛酮快速清除。纯度影响：高纯度降低恶心与嗜睡概率（按 2-纯度 缩放）并维持过量阈值，止痛主效不随纯度缩放。',
    onMobLife(ctx, inst, ratio, dt) {
      if (ctx.state.disgust < 100) {
        ctx.state.disgust += 1.5 * ratio * ctx.chance(50 * (2 - inst.creationPurity));
      }
      if (inst.currentCycle === 16) {
        ctx.state.eyeBlur += 2 * ratio * dt;
      } else if (inst.currentCycle >= 24 && inst.currentCycle < 36) {
        ctx.state.drowsiness = Math.min(12, ctx.state.drowsiness + 2 * ratio * ctx.chance(66 * (2 - inst.creationPurity)));
      } else if (inst.currentCycle >= 36 && inst.currentCycle < 48) {
        ctx.state.drowsiness = Math.min(12, ctx.state.drowsiness + 2 * ratio * dt);
      } else if (inst.currentCycle >= 48) {
        ctx.state.drowsiness = Math.min(20, ctx.state.drowsiness + 3 * ratio * dt);
        if (ctx.chance(Math.min(100, 30 * (inst.currentCycle - 47))) > 0) {
          ctx.state.sleeping = Math.max(ctx.state.sleeping, 4 * ratio);
        }
      }
    },
    overdoseProcess(ctx) {
      if (ctx.chance(18) > 0) {
        ctx.state.dizzy = Math.max(ctx.state.dizzy, 4);
        ctx.state.jitter = Math.max(ctx.state.jitter, 4);
      }
    },
  },
  {
    id: 'haloperidol',
    enName: 'Haloperidol',
    zhName: '氟哌啶醇',
    category: 'unique',
    targets: ['清毒清除', '镇静催眠'],
    color: '#27870a',
    ph: 4.3,
    metabolizationRate: 0.4 * REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '快速清除体内致幻/兴奋毒品(5u/tick)，减轻颤抖幻觉；但每 tick 耗费 2.5 耐力并造成困倦与脑伤风险。',
    mechanicsNoteZh: '若耐力损耗>=100会自动加速清除自身。',
    onMobLife(ctx, inst, ratio, dt) {
      for (const r of [...ctx.state.blood]) {
        const def = REAGENTS[r.id];
        if (!def?.isDrug) continue;
        ctx.removeBloodReagent(r.id, 2.5 * (def.purgeMultiplier ?? 1) * ratio * dt);
      }
      ctx.state.drowsiness += 5 * ratio * dt;
      ctx.state.jitter = Math.max(0, ctx.state.jitter - 7.5 * ratio * dt);
      if (ctx.state.stamina >= 100) {
        ctx.removeBloodReagent('haloperidol', 1.25 * inst.metabolizationRate * ratio * dt);
      }
      const p = ctx.chance(10);
      if (p > 0) {
        ctx.adjustOrganDamage('brain', p, 50, true);
      }
      ctx.state.stamina = Math.min(120, ctx.state.stamina + 3.125 * ratio * dt);
      ctx.markStaminaHit();
    },
  },
  {
    id: 'leporazine',
    enName: 'Leporazine',
    zhName: '莱波拉嗪',
    aliases: ['勒波拉嗪'],
    category: 'unique',
    targets: ['温控灭火'],
    color: '#DB90C6',
    ph: 8.4,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '双向稳温剂：使体表温度与核心体温向正常体温(310.15K)迅速回归（每 tick ±30K）。',
    mechanicsNoteZh: '防止失温与高温烫伤的万能恒温药。',
    onMobLife(ctx, _inst, ratio, dt) {
      const target = BODYTEMP_NORMAL;
      const step = 20 * TEMPERATURE_DAMAGE_COEFFICIENT * ratio * dt;
      if (ctx.state.bodyTemp > target) ctx.state.bodyTemp = Math.max(target, ctx.state.bodyTemp - step);
      else if (ctx.state.bodyTemp < target + 1) ctx.state.bodyTemp = Math.min(target, ctx.state.bodyTemp + step);

      if (ctx.state.coreTemp > target) ctx.state.coreTemp = Math.max(target, ctx.state.coreTemp - step);
      else if (ctx.state.coreTemp < target + 1) ctx.state.coreTemp = Math.min(target, ctx.state.coreTemp + step);
    },
  },
  {
    id: 'higadrite',
    enName: 'Higadrite',
    zhName: '海加德',
    aliases: ['海加德石'],
    category: 'unique',
    targets: ['肝脏'],
    color: '#FF3542',
    ph: 7,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    selfConsuming: true,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_STABLELIVER'],
    summaryZh: '稳定肝脏功能，在体内期间完全阻止肝衰竭带来的持续毒素与多器官损伤。',
    mechanicsNoteZh: '自耗药（无肝脏/肝衰竭时仍可正常代谢生效）。',
  },
  {
    id: 'psicodine',
    enName: 'Psicodine',
    zhName: '赛可定',
    category: 'unique',
    targets: ['大脑', '抗晕止吐'],
    color: '#07E79E',
    ph: 9.12,
    metabolizationRate: 0.25 * REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 30,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_FEARLESS'],
    summaryZh: '抑制恐惧、恢复理智，并大幅消除颤抖、眩晕、混乱与厌恶。',
    mechanicsNoteZh: '过量 30u 引起幻觉与 1 毒素/tick。',
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.state.jitter = Math.max(0, ctx.state.jitter - 24 * ratio * dt);
      ctx.state.dizzy = Math.max(0, ctx.state.dizzy - 24 * ratio * dt);
      ctx.state.confusion = Math.max(0, ctx.state.confusion - 12 * ratio * dt);
      ctx.state.disgust = Math.max(0, ctx.state.disgust - 12 * ratio * dt);
    },
    overdoseProcess(ctx, _inst, ratio, dt) {
      ctx.state.tox += 2 * ratio * dt;
    },
  },
  makeCoagulant({
    id: 'coagulant',
    enName: 'Sanguirite',
    zhName: '血石',
    aliases: ['凝血剂', 'Coagulant'],
    color: '#bb2424',
    rateMult: 0.25,
    od: 20,
    clotRate: 0.3,
    passiveBleedMod: 0.7,
    summaryZh: '标准止血凝固剂：减少 30% 失血量，每 tick 降低最重伤口流速 0.3。过量阈值 20u。',
  }),
  makeCoagulant({
    id: 'seraka_extract',
    enName: 'Seraka Extract',
    zhName: '塞拉卡提取物',
    color: '#00767C',
    rateMult: 0.2,
    od: 10,
    clotRate: 0.4,
    passiveBleedMod: 0.5,
    summaryZh: '强效蘑菇凝血剂：减少 50% 失血量，每 tick 降流速 0.4；极易过量（阈值 10u）。',
  }),
  makeCoagulant({
    id: 'banana_peel',
    enName: 'Pulped Banana Peel',
    zhName: '捣烂的香蕉皮',
    aliases: ['香蕉皮浆'],
    color: '#50531a',
    rateMult: 0.5,
    od: 20,
    clotRate: 0.2,
    passiveBleedMod: 0.8,
    summaryZh: '弱效凝血剂：减少 20% 失血量，每 tick 降流速 0.2；代谢较快。',
  }),
  {
    id: 'determination',
    enName: 'Determination',
    zhName: '决心',
    category: 'unique',
    targets: ['伤口愈合', '止痛'],
    color: '#D2FFFA',
    ph: 7,
    metabolizationRate: 0.75 * REAGENTS_METABOLISM, // 0.3u/tick
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false, // /datum/reagent/determination (not subtype of /medicine!)
    reverseMetabolism: false,
    selfConsuming: true,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_ANALGESIA'],
    summaryZh: '受伤激发肾上腺决意（上限10u）：止痛并按伤口数轻微回血与回耐力；药效消退时爆发耐力跌落！',
    mechanicsNoteZh: '自耗药（无肝可代谢）；曾达到>=2.5u时，消退会按每处伤口(6/9/12)施加耐力惩罚。',
    onMobLife(ctx, inst, ratio, dt) {
      if (inst.volume >= 2.5) inst.data.significant = true;
      inst.volume = Math.min(inst.volume, 10);
      const wounds = ctx.state.woundCount;
      if (wounds > 0) {
        ctx.state.brute = Math.max(0, ctx.state.brute - 0.167 * ratio * dt * wounds);
        ctx.state.burn = Math.max(0, ctx.state.burn - 0.25 * ratio * dt * wounds);
        ctx.state.stamina = Math.max(0, ctx.state.stamina - 0.67 * ratio * dt);
      }
    },
    onMobEndMetabolize(ctx, inst) {
      if (inst.data.significant && ctx.state.woundCount > 0) {
        const sevIndex =
          ctx.state.woundSeverity === 'critical' ? 3 : ctx.state.woundSeverity === 'severe' ? 2 : 1;
        const crash = (sevIndex + 1) * 3 * ctx.state.woundCount;
        ctx.state.stamina = Math.min(120, ctx.state.stamina + crash);
        ctx.markStaminaHit();
        ctx.addEvent('warn', 'status', '决心退潮疲惫爆发', `决心消退，受到 ${crash} 点耐力冲击！`);
      }
    },
  },
  {
    id: 'ondansetron',
    enName: 'Ondansetron',
    zhName: '昂丹司琼',
    category: 'unique',
    targets: ['抗晕止吐'],
    color: '#74d3ff',
    ph: 10.6,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '强力止吐抗恶心，快速消除厌恶值，偶发困倦或轻度耐力损耗。',
    mechanicsNoteZh: '',
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.state.drowsiness += 2 * ratio * ctx.chance(8);
      if (ctx.state.stamina <= 0) {
        ctx.state.stamina = Math.min(120, ctx.state.stamina + 10 * ratio * ctx.chance(15));
        ctx.markStaminaHit();
      }
      ctx.state.disgust = Math.max(0, ctx.state.disgust - 10 * ratio * dt);
    },
  },
  {
    id: 'naloxone',
    enName: 'Naloxone',
    zhName: '纳洛酮',
    category: 'unique',
    targets: ['专效解毒', '促醒清醒'],
    color: '#f5f5dc',
    ph: 4,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'TOUCH_VAPOR',
    metabolizedTraits: ['TRAIT_ADDICTIONRESILIENT'],
    summaryZh: '阿片受体拮抗剂：接触或蒸气均可入血，每 tick 清除 6u 吗啡等阿片药，减少困倦与失呼吸。',
    mechanicsNoteZh: 'TOUCH 可穿透皮肤入血！',
    onMobLife(ctx, _inst, ratio, dt) {
      for (const r of [...ctx.state.blood]) {
        if (REAGENTS[r.id]?.isOpioid) {
          ctx.removeBloodReagent(r.id, 3 * ratio * dt);
        }
      }
      ctx.state.drowsiness = Math.max(0, ctx.state.drowsiness - 5 * ratio * dt);
      if (ctx.state.losebreath >= 1) {
        ctx.state.losebreath = Math.max(0, ctx.state.losebreath - 1 * ratio * dt);
      }
    },
  },
  {
    id: 'lidocaine',
    enName: 'Lidocaine',
    zhName: '利多卡因',
    category: 'unique',
    targets: ['止痛'],
    color: '#6dbdbd',
    ph: 6.09,
    metabolizationRate: 0.2 * REAGENTS_METABOLISM, // 0.08u/tick
    defaultPurity: 1,
    overdoseThreshold: 20,
    inverseChemVal: 0.55,
    inverseChemId: 'lidopaine',
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_ANALGESIA'],
    summaryZh: '天关13模块化手术止痛药：代谢极慢，提供完全无痛状态；过量 20u 严重损伤心脏！',
    mechanicsNoteZh: '出自 modular_skyrat/modular_reagents：过量时每 tick +15 心脏损伤（上限80）。',
    overdoseProcess(ctx, _inst, _ratio, dt) {
      ctx.adjustOrganDamage('heart', 3 * REM * dt, 80, false);
    },
  },
  {
    id: 'sansufentanyl',
    enName: 'Sansufentanyl',
    zhName: '三氟芬太尼',
    category: 'unique',
    targets: ['止痛', '镇静催眠'],
    color: '#07e4d1',
    ph: 6.2,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '导致暂时的混乱、眩晕与轻微耐力消耗。',
    mechanicsNoteZh: '',
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.state.confusion = Math.min(5, ctx.state.confusion + 1.5 * ratio * dt);
      ctx.state.dizzy = Math.min(12, ctx.state.dizzy + 3 * ratio * dt);
      ctx.state.stamina = Math.min(120, ctx.state.stamina + 0.5 * ratio * dt);
      ctx.markStaminaHit();
    },
  },
  {
    id: 'inaprovaline',
    enName: 'Inaprovaline',
    zhName: '伊纳普罗瓦林',
    category: 'unique',
    targets: ['窒息', '肺部'],
    color: '#A4D8D8',
    ph: 8.5,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '经典呼吸稳定剂：当失去呼吸层数>=5时每 tick 减少 5 层。',
    mechanicsNoteZh: '',
    onMobLife(ctx, _inst, ratio, dt) {
      if (ctx.state.losebreath >= 5) {
        ctx.state.losebreath = Math.max(0, ctx.state.losebreath - 2.5 * ratio * dt);
      }
    },
  },

  // ==================== SPECIAL / NON-CRAFTABLE MEDICINES ====================
  makeOmnizineLike({
    id: 'omnizine',
    enName: 'Omnizine',
    zhName: '万灵素',
    category: 'special',
    healing: 0.5,
    overdoseThreshold: 30,
    summaryZh: '万能慢性回复剂：每 tick 治疗四项基础伤害各 0.5 点，过量 30u 时净造成各 1 点全伤。',
    mechanicsNoteZh: '过量阈值 30u（先+1.5后-0.5=净+1/tick）。',
  }),
  makeOmnizineLike({
    id: 'protozine',
    enName: 'Protozine',
    zhName: '原质素',
    category: 'special',
    healing: 0.2,
    overdoseThreshold: 30,
    color: '#d8c7b7',
    summaryZh: '弱化版万灵素：每 tick 治疗四项基础伤害各 0.2 点，过量 30u 时净造成各 1.3 点全伤。',
    mechanicsNoteZh: '',
  }),
  makeOmnizineLike({
    id: 'godblood',
    enName: 'Godblood',
    zhName: '神血',
    category: 'special',
    healing: 0.5,
    overdoseThreshold: 150,
    summaryZh: '高阈值版万灵素：每 tick 治疗四项基础伤害各 0.5 点，过量阈值高达 150u！',
    mechanicsNoteZh: '',
  }),
  {
    id: 'honey',
    enName: 'Honey',
    zhName: '蜂蜜',
    category: 'special',
    targets: ['全伤', '催化/底物'],
    color: '#d3a308',
    ph: 7,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 0.5,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    unaffectedByMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '天然食物型治疗物：代谢极快，每 tick 55% 概率全伤各治 1 点，并向血液生成 3u 糖。',
    mechanicsNoteZh: '不受代谢效率影响（食物基类）；生成糖可能触发高血糖(120u)。',
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.addBloodReagent('sugar', 1.5 * ratio * dt, 1, ctx.state.chemTemp, true);
      const p = ctx.chance(33);
      if (p > 0) {
        const heal = 0.5 * ratio * p;
        ctx.state.brute = Math.max(0, ctx.state.brute - heal);
        ctx.state.burn = Math.max(0, ctx.state.burn - heal);
        ctx.state.oxy = Math.max(0, ctx.state.oxy - heal);
        ctx.state.tox = Math.max(0, ctx.state.tox - heal);
      }
    },
  },
  {
    id: 'earthsblood',
    enName: 'Earthsblood',
    zhName: '大地之血',
    category: 'special',
    targets: ['全伤', '耐力'],
    color: '#FFAF00',
    ph: 11,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 25,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_PACIFISM'],
    summaryZh: '前25周期温和回复并+1脑伤/tick；第26周期起狂暴全伤治疗（5钝/烧 + 3窒/毒/耐力）但持续+2脑伤并强制和平主义。',
    mechanicsNoteZh: '过量 25u 在第26周期后净造成 1 毒素/tick，第101周期后净造成 3 毒素/tick，并引发严重脑创伤。',
    onMobLife(ctx, inst, ratio, dt) {
      if (inst.currentCycle < 25) {
        ctx.state.brute = Math.max(0, ctx.state.brute - 0.5 * ratio * dt);
        ctx.state.burn = Math.max(0, ctx.state.burn - 0.5 * ratio * dt);
        ctx.state.oxy = Math.max(0, ctx.state.oxy - 0.25 * ratio * dt);
        ctx.state.tox = Math.max(0, ctx.state.tox - 0.25 * ratio * dt);
        ctx.state.stamina = Math.max(0, ctx.state.stamina - 1 * ratio * dt);
        ctx.adjustOrganDamage('brain', 0.5 * ratio * dt, 150, true);
      } else {
        ctx.state.brute = Math.max(0, ctx.state.brute - 2.5 * ratio * dt);
        ctx.state.burn = Math.max(0, ctx.state.burn - 2.5 * ratio * dt);
        ctx.state.oxy = Math.max(0, ctx.state.oxy - 1.5 * ratio * dt);
        ctx.state.tox = Math.max(0, ctx.state.tox - 1.5 * ratio * dt);
        ctx.state.stamina = Math.max(0, ctx.state.stamina - 4 * ratio * dt);
        ctx.adjustOrganDamage('brain', 1 * ratio * dt, 150, true);
        ctx.state.jitter = Math.max(ctx.state.jitter, 3 * ratio * dt);
      }
    },
    overdoseProcess(ctx, inst, ratio, dt) {
      if (inst.currentCycle > 26) {
        ctx.state.tox += 2 * ratio * dt;
        if (inst.currentCycle > 101) ctx.state.tox += 3 * ratio * dt;
      }
    },
  },
  {
    id: 'silibinin',
    enName: 'Silibinin',
    zhName: '水飞蓟宾',
    category: 'special',
    targets: ['肝脏'],
    color: '#FFFFD0',
    ph: 7,
    metabolizationRate: 1.5 * REAGENTS_METABOLISM, // 0.6u/tick
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '强力护肝与肝脏修复药：代谢极快，每 tick 修复 ~2.0 点有机肝脏损伤。',
    mechanicsNoteZh: '代码系数 -0.67 * ratio * dt，配合 1.5x REM = -2.01/tick（1.0x代谢）。',
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.adjustOrganDamage('liver', -0.67 * ratio * dt, undefined, true);
    },
  },
  {
    id: 'polypyr',
    enName: 'Polypyrylium Oligomers',
    zhName: '聚吡喃鎓低聚物',
    category: 'special',
    targets: ['肺部', '钝伤'],
    color: '#9423FF',
    ph: 7,
    metabolizationRate: 0.25 * REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 50,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '罕见肺部修复剂：每 tick 治疗 0.5 肺伤与 0.7 钝伤。',
    mechanicsNoteZh: '过量 50u 反向损伤肺部。',
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.adjustOrganDamage('lungs', -0.5 * ratio * dt, undefined, true);
      ctx.state.brute = Math.max(0, ctx.state.brute - 0.7 * ratio * dt);
    },
    overdoseProcess(ctx, _inst, ratio, dt) {
      ctx.adjustOrganDamage('lungs', 1 * ratio * dt, undefined, true);
    },
  },
  {
    id: 'metafactor',
    enName: 'Mitogen Metabolism Factor',
    zhName: '有丝分裂素代谢因子',
    category: 'special',
    targets: ['催化/底物'],
    color: '#FFBE00',
    ph: 7,
    metabolizationRate: 0.0625 * REAGENTS_METABOLISM, // 0.025u/tick
    defaultPurity: 1,
    overdoseThreshold: 10,
    inverseChemVal: 0.1,
    inverseChemId: 'probital_failed',
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '体内催化酶(>=0.5u生效)：将摄入血液中的营养物即时转化为治疗肽！代谢极慢。',
    mechanicsNoteZh: '过量 10u 时代谢速率暴增32倍至 0.8u/tick 并频繁呕吐。',
    overdoseStart(ctx, inst) {
      inst.metabolizationRate = 2 * REAGENTS_METABOLISM;
      ctx.addEvent('warn', 'overdose', '代谢因子过量', '速率飙升至 0.8u/tick 并诱发呕吐。');
    },
  },
  {
    id: 'muscle_stimulant',
    enName: 'Muscle Stimulant',
    zhName: '肌肉兴奋剂',
    category: 'special',
    targets: ['耐力', '止痛'],
    color: '#C8A5DC',
    ph: 7,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_ANALGESIA'],
    summaryZh: '使患者无视受伤造成的移动减速与疼痛。',
    mechanicsNoteZh: '',
  },
  {
    id: 'cordiolis_hepatico',
    enName: 'Cordiolis Hepatico',
    zhName: '科迪奥利斯肝心素',
    category: 'special',
    targets: ['心脏', '肝脏'],
    color: '#000000',
    ph: 7,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    selfConsuming: true,
    penetratesSkin: 'VAPOR',
    addedTraits: ['TRAIT_STABLELIVER', 'TRAIT_STABLEHEART'],
    summaryZh: '在体内时免除对心脏与肝脏的生理需求，完全屏蔽心停与肝衰竭惩罚。',
    mechanicsNoteZh: '自耗药（无肝亦可代谢）。',
  },
  {
    id: 'stimulants',
    enName: 'Stimulants',
    zhName: '兴奋剂',
    category: 'special',
    targets: ['耐力', '危急抢救'],
    color: '#78008C',
    ph: 8.7,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 60,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_BATON_RESISTANCE', 'TRAIT_ANALGESIA', 'TRAIT_STIMULATED'],
    summaryZh: '辛迪加战斗兴奋剂：极速提升移速与抗晕，每 tick 回 5 耐力；HP 处于 0~50 时全伤各治 1 点！',
    mechanicsNoteZh: '过量阈值高达 60u。',
    onMobLife(ctx, _inst, ratio, dt) {
      if (ctx.state.health < 50 && ctx.state.health > 0) {
        const heal = 1 * ratio * dt;
        ctx.state.oxy = Math.max(0, ctx.state.oxy - heal);
        ctx.state.tox = Math.max(0, ctx.state.tox - heal);
        ctx.state.brute = Math.max(0, ctx.state.brute - heal);
        ctx.state.burn = Math.max(0, ctx.state.burn - heal);
      }
      ctx.state.stamina = Math.max(0, ctx.state.stamina - 12 * ratio * dt);
    },
    overdoseProcess(ctx, _inst, ratio) {
      const p = ctx.chance(18);
      if (p > 0) {
        ctx.state.stamina = Math.min(120, ctx.state.stamina + 2.5 * ratio * p);
        ctx.markStaminaHit();
        ctx.state.tox += 1 * ratio * p;
        ctx.state.losebreath += p;
      }
    },
  },
  {
    id: 'syndicate_nanites',
    enName: 'Restorative Nanites',
    zhName: '修复纳米机器人',
    category: 'special',
    targets: ['全伤', '大脑'],
    color: '#555555',
    ph: 11,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 30,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '辛迪加医疗机械专属：每 tick 治 5 钝/烧/毒 + 15 窒息 + 15 脑伤！',
    mechanicsNoteZh: '过量 30u 每秒 13% 概率排出 2u 自身以防损坏。',
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.state.brute = Math.max(0, ctx.state.brute - 2.5 * ratio * dt);
      ctx.state.burn = Math.max(0, ctx.state.burn - 2.5 * ratio * dt);
      ctx.state.tox = Math.max(0, ctx.state.tox - 2.5 * ratio * dt);
      ctx.state.oxy = Math.max(0, ctx.state.oxy - 7.5 * ratio * dt);
      ctx.adjustOrganDamage('brain', -7.5 * ratio * dt);
    },
    overdoseProcess(ctx, inst) {
      const p = ctx.chance(13);
      if (p > 0) {
        ctx.removeBloodReagent('syndicate_nanites', 5 * inst.metabolizationRate * p);
      }
    },
  },
  {
    id: 'changelingadrenaline',
    enName: 'Changeling Adrenaline',
    zhName: '变形怪肾上腺素',
    aliases: ['化形肾上腺素'],
    category: 'special',
    targets: ['耐力', '抗晕止吐'],
    color: '#C1151D',
    ph: 7,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 30,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_SLEEPIMMUNE', 'TRAIT_BATON_RESISTANCE'],
    summaryZh: '免疫睡眠与电棍，每 tick 极速恢复 10 点耐力，且在即将耐力倒地(stamcrit)时消耗 1u 强行拉回！',
    mechanicsNoteZh: '过量 30u 每 tick 造成 1 点毒素。',
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.state.stamina = Math.max(0, ctx.state.stamina - 15 * ratio * dt);
      ctx.state.jitter = Math.max(ctx.state.jitter, 10 * ratio * dt);
      ctx.state.dizzy = Math.max(ctx.state.dizzy, 10 * ratio * dt);
    },
    overdoseProcess(ctx, _inst, ratio, dt) {
      ctx.state.tox += 0.5 * ratio * dt;
    },
  },
  {
    id: 'changelinghaste',
    enName: 'Changeling Haste',
    zhName: '变形怪加速',
    aliases: ['化形加速'],
    category: 'special',
    targets: ['耐力'],
    color: '#AE151D',
    ph: 7,
    metabolizationRate: 2.5 * REAGENTS_METABOLISM, // 1u/tick
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '将移动速度拉满但每 tick 造成 2 点毒素，代谢极快。',
    mechanicsNoteZh: 'Tianguan13源码按 4 * ratio * dt 计算，在高消耗倍率（ratio=2.5）下实测每 tick 造成约 20 毒素（非 wiki 所写 2 点）。',
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.state.tox += 4 * ratio * dt;
    },
  },
  {
    id: 'adminordrazine',
    enName: 'Adminordrazine',
    zhName: '阿德米诺德嗪',
    category: 'special',
    targets: ['全伤', '钝伤', '烧伤', '毒素', '窒息'],
    color: '#E0BB00',
    ph: 7,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: true,
    reverseMetabolism: true,
    deadProcess: true,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_ANALGESIA'],
    summaryZh: '管理员神药：几乎瞬间治愈全部伤害、器官损伤、缺血与异常状态。',
    mechanicsNoteZh: '',
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.state.brute = Math.max(0, ctx.state.brute - 2.5 * ratio * dt);
      ctx.state.burn = Math.max(0, ctx.state.burn - 2.5 * ratio * dt);
      ctx.state.tox = Math.max(0, ctx.state.tox - 2.5 * ratio * dt);
      ctx.state.oxy = 0;
      ctx.state.stamina = 0;
      ctx.state.stamcrit = false;
      ctx.state.bloodVolume = 560;
      ctx.state.bleedFlow = 0;
      ctx.state.heartAttack = false;
      ctx.state.losebreath = 0;
      for (const slot of Object.keys(ctx.state.organs) as OrganSlot[]) {
        ctx.state.organs[slot].damage = 0;
        ctx.state.organs[slot].failing = false;
      }
    },
  },

  // ==================== INVERSE / IMPURE REAGENTS ====================
  {
    id: 'libitoil',
    enName: 'Libitoil',
    zhName: '力比多油',
    category: 'inverse',
    targets: ['逆产物'],
    color: '#3e2d1a',
    ph: 13.5,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '利比特低纯度(<30%)逆产物：使酒精耐受恶化并轻微损伤肝脏(0.1/tick)。',
    mechanicsNoteZh: '',
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.adjustOrganDamage('liver', 0.05 * ratio * dt);
    },
  },
  {
    id: 'helgrasp',
    enName: 'Helgrasp',
    zhName: '赫尔之握',
    category: 'inverse',
    targets: ['逆产物'],
    color: '#300040',
    ph: 14,
    metabolizationRate: 2.5 * REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '赫比妥低纯度(<30%)逆产物：召唤死灵之手抓取患者并造成毒素损伤。',
    mechanicsNoteZh: '',
    onMobLife(ctx, inst, ratio, dt) {
      ctx.state.tox += metabolizeFreeConstant(0.5, inst.metabolizationRate) * 0.25 * ratio * dt;
    },
  },
  {
    id: 'aivime',
    enName: 'Aivime',
    zhName: '艾维姆',
    category: 'inverse',
    targets: ['逆产物'],
    color: '#5544aa',
    ph: 3.1,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '艾尤里低纯度(<35%)逆产物：干扰视觉，每 tick 造成 0.1 眼伤与持续视物模糊。',
    mechanicsNoteZh: '',
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.adjustOrganDamage('eyes', 0.05 * ratio * dt);
      ctx.state.eyeBlur += 1.25 * dt;
    },
  },
  {
    id: 'lentslurri',
    enName: 'Lentslurri',
    zhName: '伦茨卢里',
    category: 'inverse',
    targets: ['逆产物'],
    color: '#3b4a9e',
    ph: 2,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '伦图里低纯度(<40%)逆产物：肌肉松弛剂，大幅降低移动速度。',
    mechanicsNoteZh: '致成瘾且无治疗作用。',
  },
  {
    id: 'herignis',
    enName: 'Herignis',
    zhName: '赫里格尼斯',
    category: 'inverse',
    targets: ['逆产物', '温控灭火'],
    color: '#ff1818',
    ph: 0.8,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 25,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '赫丘利低纯度(<30%)逆产物：与赫丘利相反，急剧升高体温并容易引燃热伤！过量25u伤肝。',
    mechanicsNoteZh: '过量 25u 每 tick 造成 2 肝脏损伤并加速升温；纯度影响：升温幅度与过量阈值随纯度缩放。',
    onMobLife(ctx, inst, ratio, dt) {
      const heating = 0.5 * ctx.randRange(5, 25) * inst.creationPurity * ratio * dt;
      ctx.state.chemTemp += heating;
      ctx.state.bodyTemp += heating * TEMPERATURE_DAMAGE_COEFFICIENT;
      ctx.state.coreTemp += heating * TEMPERATURE_DAMAGE_COEFFICIENT;
    },
    overdoseProcess(ctx, inst, ratio, dt) {
      ctx.adjustOrganDamage('liver', 1 * ratio * dt, undefined, true);
      const heating = 5 * inst.creationPurity * ratio * dt * TEMPERATURE_DAMAGE_COEFFICIENT;
      ctx.state.bodyTemp += heating;
      ctx.state.coreTemp += heating;
    },
  },
  {
    id: 'monover',
    enName: 'Monover',
    zhName: '莫诺维尔',
    aliases: ['单功能解毒剂'],
    category: 'inverse',
    targets: ['逆产物', '毒素'],
    color: '#1b1b1b',
    ph: 0.5,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '多功能解毒剂逆产物(<35%)：仅当体内只有它一种试剂时才治疗毒素，否则每秒损伤肺部！',
    mechanicsNoteZh: '与多功能解毒剂恰好相反的机制；纯度影响：单药解毒量随纯度线性缩放。',
    onMobLife(ctx, inst, ratio, dt) {
      if (ctx.state.blood.length > 1) {
        ctx.adjustOrganDamage('lungs', 0.5 * dt, undefined, true);
      } else {
        ctx.state.tox = Math.max(0, ctx.state.tox - 1 * ratio * inst.creationPurity * dt);
      }
    },
  },
  {
    id: 'technetium',
    enName: 'Technetium 99',
    zhName: '锝99',
    aliases: ['锝-99'],
    category: 'inverse',
    targets: ['逆产物'],
    color: '#445533',
    ph: 2,
    metabolizationRate: 0.75 * REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '赛维尔逆产物(<45%)：医疗扫描示踪剂，每隔 9 秒施加一次中等毒素伤害。',
    mechanicsNoteZh: '纯度影响：周期毒伤随纯度线性缩放。',
    onMobLife(ctx, inst, ratio, dt) {
      const rem = Number(inst.data.poisonTimer ?? 0) - dt;
      if (rem <= 0) {
        inst.data.poisonTimer = 9;
        ctx.state.tox += 1.34 * inst.creationPurity * ratio * dt;
      } else {
        inst.data.poisonTimer = rem;
      }
    },
  },
  {
    id: 'super_melatonin',
    enName: 'Super Melatonin',
    zhName: '超级褪黑素',
    category: 'inverse',
    targets: ['逆产物', '镇静催眠'],
    color: '#2c1f63',
    ph: 12.5,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    selfConsuming: true,
    deadProcess: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '特里莫尔逆产物(<25%)：第 11 周期起强制患者沉睡，睡着后使体内所有药物纯度提升 1.25 倍！',
    mechanicsNoteZh: '自耗药（无肝可代谢），醒来或药尽时撤销纯度加成。',
    onMobLife(ctx, inst) {
      const boosted = (inst.data.boostedIds as string[] | undefined) ?? [];
      if (inst.currentCycle >= 11) {
        ctx.state.sleeping = Math.max(ctx.state.sleeping, 4);
        if (ctx.state.sleeping > 0) {
          for (const r of ctx.state.blood) {
            if (boosted.includes(r.id) || !REAGENTS[r.id]?.isMedicine) continue;
            r.creationPurity *= 1.25;
            boosted.push(r.id);
          }
          inst.data.boostedIds = boosted;
        }
      }
    },
    onMobDelete(ctx, inst) {
      const boosted = (inst.data.boostedIds as string[] | undefined) ?? [];
      for (const id of boosted) {
        const r = ctx.getBloodReagent(id);
        if (r) r.creationPurity *= 0.8;
      }
      inst.data.boostedIds = [];
    },
  },
  {
    id: 'coveroli',
    enName: 'Coveroli',
    zhName: '可维罗利',
    aliases: ['科维罗利'],
    category: 'inverse',
    targets: ['逆产物', '肺部'],
    color: '#88aaaa',
    ph: 3.82,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '肯尔莫逆产物(<50%)：肺部保护膜，扩大肺部耐受极端高低温空气的范围。',
    mechanicsNoteZh: '',
  },
  {
    id: 'nooartrium',
    enName: 'Nooartrium',
    zhName: '努阿特姆',
    aliases: ['努阿特里姆'],
    category: 'inverse',
    targets: ['逆产物', '尸体复活'],
    color: '#3c0b0b',
    ph: 14,
    metabolizationRate: 0.125 * REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 20,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    selfConsuming: true,
    deadProcess: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '彭斯莱特逆产物(<25%)：若心脏完好可短暂唤醒刚死去的尸体！期间免疫死亡但持续撕裂钝伤与心脏，药尽/过量会炸毁心脏。',
    mechanicsNoteZh: '自耗药 + 死者生效；过量 20u 直接引爆心脏。纯度影响：纯度越高起尸期间的出血、钝伤与伤心副伤越轻，过量阈值随纯度缩放。',
    onMobDead(ctx, inst) {
      const heart = ctx.state.organs.heart;
      if (heart.failing || heart.damage >= heart.maxHealth) return;
      inst.metabolizationRate = 0.5 * REAGENTS_METABOLISM;
      ctx.state.stat = 'STABLE';
      ctx.state.traits.add('TRAIT_NODEATH');
      ctx.state.traits.add('TRAIT_STABLEHEART');
      ctx.state.traits.add('TRAIT_NOCRITDAMAGE');
      ctx.state.traits.add('TRAIT_NOHARDCRIT');
      ctx.state.traits.add('TRAIT_NOSOFTCRIT');
      ctx.state.brute = Math.max(0, ctx.state.brute - 25);
      ctx.state.burn = Math.max(0, ctx.state.burn - 25);
      ctx.state.oxy = Math.max(0, ctx.state.oxy - 25);
      inst.data.backFromDead = true;
      ctx.addEvent('warn', 'vital', '努阿特姆强行起尸！', '尸体被临时拉回存活状态，免疫死亡但心脏正迅速损耗！');
    },
    onMobLife(ctx, inst, ratio, dt) {
      if (!inst.data.backFromDead) return;
      const imp = 1 - inst.creationPurity;
      ctx.state.bleedFlow += 4 * imp * ratio * dt;
      ctx.state.brute += 20 * imp * ratio * dt;
      ctx.adjustOrganDamage('heart', 4 * (1 + imp) * ratio * dt);
    },
    overdoseStart(ctx, inst) {
      if (!inst.data.backFromDead) return;
      ctx.state.traits.delete('TRAIT_NODEATH');
      ctx.state.heartAttack = true;
      ctx.state.organs.heart.damage = ctx.state.organs.heart.maxHealth;
      ctx.state.organs.heart.failing = true;
      ctx.addEvent('danger', 'overdose', '努阿特姆过量：心脏爆裂！', '过量引爆了心脏，临时生还效果破灭！');
    },
    onMobDelete(ctx, inst) {
      if (inst.data.backFromDead) {
        ctx.state.traits.delete('TRAIT_NODEATH');
        ctx.state.traits.delete('TRAIT_STABLEHEART');
        ctx.state.traits.delete('TRAIT_NOCRITDAMAGE');
        ctx.state.traits.delete('TRAIT_NOHARDCRIT');
        ctx.state.traits.delete('TRAIT_NOSOFTCRIT');
      }
    },
  },
  {
    id: 'benzoic_acid',
    enName: 'Benzoic Acid',
    zhName: '苯甲酸',
    category: 'inverse',
    targets: ['逆产物'],
    color: '#e6c843',
    ph: 3.4,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '水杨酸逆产物(<30%)：优质植物肥料，对人体无治疗效果。',
    mechanicsNoteZh: '无毒素惩罚（tox_damage = 0）。',
  },
  {
    id: 'oxymetholone',
    enName: 'Oxymetholone',
    zhName: '羟甲烯龙',
    category: 'inverse',
    targets: ['逆产物'],
    color: '#520c23',
    ph: 12.2,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 25,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '奥沙雄龙逆产物(<30%)：合成代谢类固醇，过量25u导致体温飙升、耐力损耗、吐血与瘫痪。',
    mechanicsNoteZh: '',
    overdoseProcess(ctx, _inst, ratio) {
      const p = ctx.chance(25);
      if (p > 0) {
        ctx.state.bodyTemp += 15 * TEMPERATURE_DAMAGE_COEFFICIENT * ratio * p;
        ctx.state.jitter = Math.max(ctx.state.jitter, 3);
        ctx.state.stamina = Math.min(120, ctx.state.stamina + 2.5 * ratio * p);
        ctx.markStaminaHit();
      }
    },
  },
  {
    id: 'bamethan',
    enName: 'Bamethan',
    zhName: '巴美坦',
    category: 'inverse',
    targets: ['逆产物'],
    color: '#ecd4d6',
    ph: 4.5,
    metabolizationRate: 0.2 * REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_EASYBLEED'],
    summaryZh: '沙丁胺醇逆产物(<25%)：血液稀释剂，代谢期间极易出现大量流血伤口。',
    mechanicsNoteZh: '代谢极慢。',
  },
  {
    id: 'pendetide',
    enName: 'Pendetide',
    zhName: '彭德泰德',
    category: 'inverse',
    targets: ['逆产物', '清毒清除'],
    color: '#09ff00',
    ph: 3.7,
    metabolizationRate: 0.0625 * REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '喷替酸逆产物(<40%)：代谢极慢，瞬间清光体内赛维尔、碘化钾、多功能解毒剂并加重辐射痛苦。',
    mechanicsNoteZh: '每 tick 按 40*ratio*dt 速率清除上述解毒剂。',
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.removeBloodReagent('seiver', 40 * ratio * dt);
      ctx.removeBloodReagent('potass_iodide', 40 * ratio * dt);
      ctx.removeBloodReagent('multiver', 40 * ratio * dt);
      if (ctx.state.irradiated) {
        ctx.state.jitter = Math.max(ctx.state.jitter, 10);
        ctx.state.disgust += 2.4 * ratio * dt;
      }
    },
  },
  {
    id: 'hyoscyamine',
    enName: 'Hyoscyamine',
    zhName: '莨菪碱',
    category: 'inverse',
    targets: ['逆产物', '心脏', '胃部'],
    color: '#273333',
    ph: 13.6,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 40,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '阿托品逆产物(<35%)：少有的有益逆试剂！每 tick 恢复 1 点胃损伤与 1 点心脏损伤（毒素<=25时还微弱治毒）。',
    mechanicsNoteZh: '过量 40u 随机对内脏造成高额损伤。',
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.adjustOrganDamage('stomach', -1 * ratio * dt);
      ctx.adjustOrganDamage('heart', -1 * ratio * dt);
      if (ctx.state.tox <= 25) {
        ctx.state.tox = Math.max(0, ctx.state.tox - 0.5);
      }
    },
    overdoseProcess(ctx, _inst, ratio, dt) {
      const slots: OrganSlot[] = ['heart', 'liver', 'lungs', 'stomach', 'eyes', 'ears', 'brain'];
      if (ctx.rngMode === 'expected') {
        for (const s of slots) ctx.adjustOrganDamage(s, (2 * dt) / slots.length);
      } else {
        ctx.adjustOrganDamage(slots[Math.floor(ctx.rng() * slots.length)], 2 * dt);
      }
      ctx.removeBloodReagent('hyoscyamine', 1 * ratio * dt);
    },
  },
  {
    id: 'ammoniated_sludge',
    enName: 'Ammoniated Sludge',
    zhName: '氨化污泥',
    category: 'inverse',
    targets: ['逆产物'],
    color: '#353535',
    ph: 10.2,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '氨化汞逆产物(<50%)：引起间歇性歇斯底里尖叫，无毒素/治疗效果。',
    mechanicsNoteZh: '',
  },
  {
    id: 'inreziniver',
    enName: 'Inreziniver',
    zhName: '因雷齐尼韦',
    category: 'inverse',
    targets: ['逆产物'],
    color: '#c92eb4',
    ph: 13.9,
    metabolizationRate: 0.125 * REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '瑞扎酮逆产物(<25%)：诱导重度鱼类恐惧症创伤，直到代谢完毕才消失。',
    mechanicsNoteZh: '',
  },
  {
    id: 'neruwhine',
    enName: 'Neruwhine',
    zhName: '内鲁瓦因',
    aliases: ['神经酒'],
    category: 'inverse',
    targets: ['逆产物'],
    color: '#DCDCAA',
    ph: 13.4,
    metabolizationRate: 0.0625 * REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '神经碱逆产物(<50%)：在体内期间诱导随机临时脑创伤，代谢极慢。',
    mechanicsNoteZh: '无毒素加成。',
  },
  {
    id: 'corazargh',
    enName: 'Corazargh',
    zhName: '科拉扎尔格',
    aliases: ['科拉扎格'],
    category: 'inverse',
    targets: ['逆产物', '心脏'],
    color: '#5F5F5F',
    ph: 13.5,
    metabolizationRate: 2.5 * REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    selfConsuming: true,
    deadProcess: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '麻黄碱逆产物(<40%)：干扰天然起搏器，迫使患者必须手动泵动心脏。',
    mechanicsNoteZh: '自耗药。',
  },
  {
    id: 'oculater',
    enName: 'Oculater',
    zhName: '奥库莱特',
    aliases: ['奥库拉特'],
    category: 'inverse',
    targets: ['逆产物'],
    color: '#DDDDDD',
    ph: 13,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '明目素逆产物(<45%)：暂时致盲，代谢结束后恢复视力。',
    mechanicsNoteZh: '',
  },
  {
    id: 'tinacusiate',
    enName: 'Tinacusiate',
    zhName: '蒂纳库西亚特',
    aliases: ['蒂纳库西埃特'],
    category: 'inverse',
    targets: ['逆产物'],
    color: '#DDDDFF',
    ph: 1,
    metabolizationRate: 0.1 * REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '复聪剂杂质：扰乱听觉字体样式，造成 0.1 点轻微肝损/tick。',
    mechanicsNoteZh: '',
    onMobLife(ctx, inst, ratio, dt) {
      ctx.adjustOrganDamage('liver', metabolizeFreeConstant(0.5, inst.metabolizationRate) * 0.1 * ratio * dt, undefined, true);
    },
  },
  {
    id: 'prohol',
    enName: 'Prohol',
    zhName: '普罗霍尔',
    category: 'inverse',
    targets: ['逆产物'],
    color: '#4C8000',
    ph: 7,
    metabolizationRate: 0.125 * REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '安替霍尔逆产物(<35%)：潜伏在血液中大幅增强酒精的醉酒威力。',
    mechanicsNoteZh: '',
  },
  {
    id: 'lidopaine',
    enName: 'Lidopaine',
    zhName: '利多巴因',
    category: 'inverse',
    targets: ['逆产物', '心脏', '耐力'],
    color: '#85111f',
    ph: 6.09,
    metabolizationRate: 0.4 * REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '利多卡因逆产物(<55%)：极其痛苦的致痛剂！每 tick 造成 15 心脏损伤(上限85)与 25 耐力损耗。',
    mechanicsNoteZh: '出自 Tianguan13 modular_reagents/medicine.dm（3 * REM * dt 心伤，5 * REM * dt 耐力伤）。',
    onMobLife(ctx, _inst, _ratio, dt) {
      ctx.adjustOrganDamage('heart', 3 * REM * dt, 85);
      ctx.state.stamina = Math.min(120, ctx.state.stamina + 5 * REM * dt);
      ctx.markStaminaHit();
    },
  },
  {
    id: 'sepsisillin',
    enName: 'Sepsisillin',
    zhName: '败血西林',
    category: 'inverse',
    targets: ['逆产物'],
    color: '#002f06',
    ph: 8.1,
    metabolizationRate: 0.25 * REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_IMMUNODEFICIENCY'],
    summaryZh: '太空西林逆产物(<30%)：削弱免疫系统并加速病毒感染恶化。',
    mechanicsNoteZh: '',
  },
  {
    id: 'probital_failed',
    enName: 'Metabolic Inhibition Factor',
    zhName: '代谢抑制因子',
    category: 'inverse',
    targets: ['逆产物'],
    color: '#b3ff00',
    ph: 1,
    metabolizationRate: 0.0625 * REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 10,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '益生泰尔失败产物：会将食物中的营养物催化为损伤大脑的朊病毒肽！',
    mechanicsNoteZh: '过量10u提速至 1.6u/tick。',
    overdoseStart(_ctx, inst) {
      inst.metabolizationRate = 4 * REAGENTS_METABOLISM;
    },
  },
  {
    id: 'peptides_failed',
    enName: 'Prion Peptides',
    zhName: '朊病毒肽',
    category: 'inverse',
    targets: ['逆产物', '大脑'],
    color: '#808820',
    ph: 2.1,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '错误催化产物：消耗饱食度并每 tick 造成 0.25 点大脑损伤（上限170）。',
    mechanicsNoteZh: '',
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.adjustOrganDamage('brain', 0.125 * ratio * dt, 170);
    },
  },
  {
    id: 'toxic_monomers',
    enName: 'Toxic Monomers',
    zhName: '有毒单体',
    category: 'inverse',
    targets: ['逆产物', '毒素'],
    color: '#992200',
    ph: 2,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '通用未指定逆试剂（如低纯度甘露醇产物）：每 tick 造成 1 点毒素伤害。',
    mechanicsNoteZh: '',
    onMobLife(ctx, inst, ratio, dt) {
      ctx.state.tox += metabolizeFreeConstant(0.5, inst.metabolizationRate) * 1 * ratio * dt;
    },
  },
  {
    id: 'permonid',
    enName: 'Permonid',
    zhName: '珀莫尼德',
    aliases: ['克罗科地尔逆产物'],
    category: 'inverse',
    targets: ['止痛', '镇静催眠'],
    color: '#15b5dd',
    ph: 2.5,
    metabolizationRate: 0.25 * REAGENTS_METABOLISM, // 0.05u/s
    defaultPurity: 1,
    overdoseThreshold: 20,
    inverseChemVal: 0,
    isMedicine: false,
    isOpioid: true,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_ANALGESIA'],
    summaryZh: '克罗科地尔低纯度(<30%)逆产物：代谢缓慢的强效无痛镇静剂，外涂加速手术，受纳洛酮清除；过量 20u 致眩晕与偶发倒地。',
    mechanicsNoteZh: 'Tianguan13 impure_medicine_reagents.dm：外涂/喷雾提供 0.7× 手术耗时加成（最长 5 分钟）；过量无直接数值伤害，仅眩晕/流涎与 5%/s 倒地。',
    exposeMob(ctx, method, volume) {
      if (method === 'TOUCH' || method === 'VAPOR' || method === 'PATCH') {
        const mins = Math.min(volume, 5);
        ctx.addEvent(
          'good',
          'status',
          '珀莫尼德外科加速生效',
          `体表接触 ${volume.toFixed(1)}u，提供手术耗时 0.7× 加速（持续 ${mins.toFixed(1)} 分钟）。`,
        );
      }
    },
    overdoseProcess(ctx) {
      ctx.state.dizzy = Math.max(ctx.state.dizzy, 5);
      if (ctx.discreteChance(5)) {
        ctx.addEvent('warn', 'overdose', '珀莫尼德过量软倒', '强烈阿片镇静导致短暂失衡倒地并脱手。');
      }
    },
  },
  {
    id: 'monkey_dust',
    enName: 'Monkey Dust',
    zhName: '猴尘',
    aliases: ['浴盐逆产物'],
    category: 'inverse',
    targets: ['镇静催眠', '致幻/神经'],
    color: '#7e3900',
    ph: 14,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM, // 0.1u/s
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '浴盐低纯度(<30%)逆产物：遇浴盐立即自清；代谢结束后强制陷入 30 秒深睡（仅猿类会触发狂暴与脑伤）。',
    mechanicsNoteZh: 'Tianguan13 impure_medicine_reagents.dm：对人类无直接数值伤害，但代谢结束时固定施加 30s 睡眠。',
    onMobLife(ctx, inst) {
      if (ctx.getBloodReagent('bath_salts')) {
        ctx.removeBloodReagent(inst.id, inst.volume);
      }
    },
    onMobEndMetabolize(ctx) {
      ctx.state.sleeping = Math.max(ctx.state.sleeping, 30);
      ctx.addEvent('warn', 'status', '猴尘代谢结束致睡', '体能骤降，陷入 30 秒深度睡眠。');
    },
  },
  {
    id: 'epoetin_alfa',
    enName: 'Epoetin Alfa',
    zhName: '依泊汀阿尔法',
    aliases: ['促红细胞生成素', '阿兰奈斯逆产物'],
    category: 'inverse',
    targets: ['止血', '补血', '心脏'],
    color: '#dee4ff',
    ph: 6.1,
    metabolizationRate: 0.625 * REAGENTS_METABOLISM, // 0.125u/s
    defaultPurity: 1,
    overdoseThreshold: 20,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '阿兰奈斯低纯度(<50%)逆产物：促凝血与造血（+1.6u/ratio·s），但轻微伤心且长周期(≥31t)或过量(20u)会诱发组胺过敏与缺氧！',
    mechanicsNoteZh: 'Tianguan13 impure_medicine_reagents.dm：未过量时每 tick 凝血 -0.08×ratio×dt、补血 +1.6×ratio×dt、心脏 +0.16×ratio×dt；第 31t 起 5%/s 释放组胺，过量 20u 停止补血凝血并 10%/s 注入 4.8×ratio 组胺与失呼吸 +3。',
    onMobLife(ctx, inst, ratio, dt) {
      if (inst.overdosed) return;
      ctx.state.bleedFlow = Math.max(0, ctx.state.bleedFlow - 0.08 * ratio * dt);
      ctx.state.bloodVolume = Math.min(560, ctx.state.bloodVolume + 1.6 * ratio * dt);
      ctx.adjustOrganDamage('heart', 0.16 * ratio * dt);
      if (inst.currentCycle >= 31 && inst.currentCycle <= 45) {
        const p = ctx.chance(5);
        if (p > 0) {
          ctx.addBloodReagent('histamine', 3.2 * ratio * p, 1, ctx.state.chemTemp, true);
        }
      } else if (inst.currentCycle >= 46) {
        const p = ctx.chance(5);
        if (p > 0) {
          ctx.addBloodReagent('histamine', 4.8 * ratio * p, 1, ctx.state.chemTemp, true);
          ctx.state.losebreath += 3 * p;
        }
      }
    },
    overdoseProcess(ctx, _inst, ratio) {
      const p = ctx.chance(10);
      if (p > 0) {
        ctx.addBloodReagent('histamine', 4.8 * ratio * p, 1, ctx.state.chemTemp, true);
        ctx.state.losebreath += 3 * p;
      }
    },
  },
  {
    id: 'sadness',
    enName: 'Sadness',
    zhName: '悲伤',
    aliases: ['幸福逆产物'],
    category: 'inverse',
    targets: ['镇静催眠', '清毒清除', '致幻/神经'],
    color: '#0004ff',
    ph: 12,
    metabolizationRate: 0.25 * REAGENTS_METABOLISM, // 0.05u/s
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    penetratesSkin: 'TOUCH_VAPOR',
    summaryZh: '幸福低纯度(<40%)逆产物：高速清除体内「幸福」与「赛可定」(10×ratio×dt)，持续压低理智并诱导困倦（上限 30s）。',
    mechanicsNoteZh: 'Tianguan13 impure_medicine_reagents.dm：无直接 HP 伤害；可经皮肤/蒸气吸收并快速中和抗抑郁药。',
    onMobLife(ctx, inst, ratio, dt) {
      ctx.removeBloodReagent('happiness', 10 * ratio * dt);
      ctx.removeBloodReagent('psicodine', 10 * ratio * dt);
      const sanityDrop = ((inst.data.sanityDrop as number) ?? 0) + 13 * ratio * dt;
      inst.data.sanityDrop = sanityDrop;
      if (sanityDrop >= 50) {
        ctx.state.drowsiness = Math.min(30, ctx.state.drowsiness + 5);
      }
    },
  },
  {
    id: 'chloralax',
    enName: 'Chloralax',
    zhName: '氯拉莱克斯',
    aliases: ['水合氯醛逆产物'],
    category: 'inverse',
    targets: ['毒素'],
    color: '#387774',
    ph: 7,
    metabolizationRate: 0.25 * REAGENTS_METABOLISM, // 0.05u/s (inherited from /datum/reagent/impurity)
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '水合氯醛低纯度(<25%)逆产物：失去催眠能力，改为每 tick 造成 0.5×ratio×dt 毒素伤害（不额外伤肝）。',
    mechanicsNoteZh: 'Tianguan13 impure_toxin_reagents.dm：liver_damage = 0，直接造成持续毒素伤害。',
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.state.tox += 0.5 * ratio * dt;
    },
  },

  // ==================== HELPERS / TOXINS / FOOD ====================
  {
    id: 'nutriment',
    enName: 'Nutriment',
    zhName: '营养物',
    category: 'helper',
    targets: ['催化/底物'],
    color: '#664330',
    ph: 7,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 0.5,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    unaffectedByMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '基础食物营养物：每 tick 30%/s 概率治 0.5 钝+烧伤；遇到益生泰尔产生的代谢因子会立刻转为治疗肽！',
    mechanicsNoteZh: '食物类不受代谢效率修正；与有丝分裂素代谢因子(>=0.5u) 1:1 催化转化治疗肽。',
    onMobLife(ctx, _inst, ratio) {
      const p = ctx.chance(30);
      if (p > 0) {
        const heal = 0.5 * 1 * ratio * p;
        ctx.state.brute = Math.max(0, ctx.state.brute - heal);
        ctx.state.burn = Math.max(0, ctx.state.burn - heal);
      }
    },
  },
  {
    id: 'peptides',
    enName: 'Peptides',
    zhName: '肽',
    aliases: ['治疗肽'],
    category: 'helper',
    targets: ['钝伤', '烧伤'],
    color: '#BBD4D9',
    ph: 7,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 0.5,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    inverseChemId: 'peptides_failed',
    isMedicine: false,
    reverseMetabolism: false,
    unaffectedByMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '由益生泰尔+营养物催化生成：每 tick 有较高概率(30%/s ≈ 51%/tick)治疗 1.5 钝伤与 1.5 烧伤！',
    mechanicsNoteZh: 'Tianguan13 food_reagents.dm 中 peptides 继承 nutriment/on_mob_life，heal = 0.5 * brute_heal(3) * ratio。',
    onMobLife(ctx, _inst, ratio) {
      const p = ctx.chance(30);
      if (p > 0) {
        const heal = 0.5 * 3 * ratio * p;
        ctx.state.brute = Math.max(0, ctx.state.brute - heal);
        ctx.state.burn = Math.max(0, ctx.state.burn - heal);
      }
    },
  },
  makeSimpleToxin({
    id: 'toxin',
    enName: 'Toxin',
    zhName: '毒素',
    color: '#CF3600',
    ph: 7,
    toxpwr: 1.5,
    summaryZh: '标准基础毒物：每 tick 造成 1.5 点毒素并按 (总量/15)×1.5 损伤肝脏（低于肝耐受3u时被过滤）。',
    mechanicsNoteZh: '适合用于测试解毒剂与肝脏耐受机制。',
  }),
  makeSimpleToxin({
    id: 'amatoxin',
    enName: 'Amatoxin',
    zhName: '鹅膏毒肽',
    aliases: ['鹅膏毒素'],
    color: '#792300',
    ph: 13,
    toxpwr: 2.5,
    summaryZh: '强力毒物：每 tick 造成 2.5 点毒素并造成高额肝脏毒素损伤。',
    mechanicsNoteZh: 'toxpwr = 2.5，用于压力测试多功能解毒剂、木泰尔、甘汞、氨化汞等清除能力。',
  }),
  {
    id: 'anacea',
    enName: 'Anacea',
    zhName: '安纳西',
    aliases: ['阿纳西娅'],
    category: 'toxin',
    targets: ['清毒清除'],
    color: '#3C5133',
    ph: 8,
    metabolizationRate: 0.08 * REAGENTS_METABOLISM, // 0.032u/tick
    defaultPurity: REAGENT_STANDARD_PURITY,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 0.15,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '反医疗毒药：代谢极慢，以极快速度清光体内所有医疗药物(最高62.5u/tick)并瘫痪多功能解毒剂的清除！',
    mechanicsNoteZh: '若体内有甘汞或喷替酸，清药速率降低为1/10；清除安纳西需依赖木泰尔、甘汞、喷替酸或氨化汞。纯度影响：清药速率按 纯度/75% 缩放（满纯×1.33）。',
    onMobLife(ctx, inst, ratio, dt) {
      const hasSuppressor = ctx.state.blood.some(
        (r) => (r.id === 'calomel' || r.id === 'pen_acid') && r.volume > 0,
      );
      const removeAmt = hasSuppressor ? 0.5 : 5;
      ctx.state.tox +=
        metabolizeFreeConstant(0.5, inst.metabolizationRate) *
        0.15 *
        normP(inst, this) *
        ratio *
        dt;
      for (const r of [...ctx.state.blood]) {
        const def = REAGENTS[r.id];
        if (!def?.isMedicine) continue;
        ctx.removeBloodReagent(
          r.id,
          6.25 * removeAmt * (def.purgeMultiplier ?? 1) * normP(inst, this) * ratio * dt,
        );
      }
    },
  },
  {
    id: 'lexorin',
    enName: 'Lexorin',
    zhName: '莱克索林',
    category: 'toxin',
    targets: ['窒息'],
    color: '#7DC3A0',
    ph: 1.2,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: REAGENT_STANDARD_PURITY,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 0,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '强力阻断呼吸毒药：阻止肺部正常呼吸并每 tick 造成 5 点窒息（满纯度6.67），与肾上腺素相遇会剧烈反应生成组胺。',
    mechanicsNoteZh: '肾上腺素与其同时存在时会停止加血并彼此抵消清除，10%/s 生成 4u 组胺。纯度影响：窒息与失呼吸按 纯度/75% 缩放（满纯6.67点/t）。',
    onMobLife(ctx, inst, ratio, dt) {
      ctx.state.oxy += 2.5 * normP(inst, this) * ratio * dt;
      ctx.state.losebreath += 1 * normP(inst, this) * ratio * dt;
    },
  },
  {
    id: 'histamine',
    enName: 'Histamine',
    zhName: '组胺',
    category: 'toxin',
    targets: ['毒素'],
    color: '#FA6464',
    ph: 7,
    metabolizationRate: 0.25 * REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 30,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 0,
    silentToxin: true,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '过敏休克介质：随机造成钝伤；过量 30u 时每 tick 造成 4 点钝伤、毒素与窒息！可用苯海拉明/双苯突触嗪解毒。',
    mechanicsNoteZh: '',
    onMobLife(ctx, _inst, ratio) {
      const p = ctx.chance(30) * 0.25 * 0.75;
      if (p > 0) {
        ctx.state.brute += 4 * ratio * p;
      }
    },
    overdoseProcess(ctx, _inst, ratio, dt) {
      const hurt = 4 * ratio * dt;
      ctx.state.oxy += hurt;
      ctx.state.brute += hurt;
      ctx.state.tox += hurt;
    },
  },
  {
    id: 'mindbreaker',
    enName: 'Mindbreaker Toxin',
    zhName: '碎心者毒素',
    category: 'toxin',
    targets: ['致幻/神经'],
    color: '#B31008',
    ph: 11,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: REAGENT_STANDARD_PURITY,
    overdoseThreshold: 0,
    inverseChemVal: 0.25,
    inverseChemId: 'rosenol',
    isMedicine: false,
    isToxin: true,
    toxpwr: 0,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_RDS_SUPPRESSED'],
    summaryZh: '致幻毒素，可用突触嗪或双苯突触嗪加速清除（受肝脏毒素耐受过滤与氨化汞清除）；低纯度(<25%)转为罗森诺尔。',
    mechanicsNoteZh: '纯度 <25% 时入体转化为罗森诺尔（rosenol）。',
  },
  {
    id: 'ethanol',
    enName: 'Ethanol',
    zhName: '乙醇',
    aliases: ['酒精'],
    category: 'helper',
    targets: ['催化/底物'],
    color: '#404030',
    ph: 7.33,
    metabolizationRate: 0.3 * REAGENTS_METABOLISM, // Tianguan13 bubber edit: 0.12u/tick
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isAlcohol: true,
    reverseMetabolism: false,
    unaffectedByMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '纯酒精：在体内造成醉酒与轻微有机肝损伤，可用安替霍尔迅速清除。',
    mechanicsNoteZh: '',
    onMobLife(ctx, inst, _ratio, dt) {
      const bp = ctx.getBloodReagent('prohol') ? 85 : 65;
      const dmg = (Math.sqrt(inst.volume) * Math.pow(bp, 1.6) * 0.015 * dt) / 300;
      ctx.adjustOrganDamage('liver', Math.max(0, dmg));
    },
  },
  {
    id: 'sugar',
    enName: 'Sugar',
    zhName: '糖',
    category: 'helper',
    targets: ['催化/底物'],
    color: '#FFFFFF',
    ph: 7,
    metabolizationRate: 5 * REAGENTS_METABOLISM, // 2u/tick
    defaultPurity: 1,
    overdoseThreshold: 120,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    unaffectedByMetabolism: true,
    penetratesSkin: 'VAPOR',
    summaryZh: '代谢极快；过量 120u 引发高血糖休克昏睡 20 秒，可用胰岛素清除。',
    mechanicsNoteZh: '蜂蜜或生理盐水过量会产生糖。',
    overdoseStart(ctx) {
      ctx.state.sleeping = Math.max(ctx.state.sleeping, 20);
      ctx.addEvent('warn', 'overdose', '高血糖休克', '血糖超过 120u，引发昏睡 20 秒！');
    },
    overdoseProcess(ctx, _inst, ratio, dt) {
      ctx.state.drowsiness = Math.min(60, ctx.state.drowsiness + 0.5 * ratio * dt);
    },
  },
  {
    id: 'water',
    enName: 'Water',
    zhName: '水',
    category: 'helper',
    targets: ['催化/底物', '补血', '温控灭火'],
    color: '#AAAAAA',
    ph: 7,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    penetratesSkin: 'NONE',
    summaryZh: '万能稀释溶剂（如稀释木泰尔静脉滴注）：入血每 tick 恢复 0.1u 血量并辅助有机肝恢复；泼洒可灭火。',
    mechanicsNoteZh: '',
    exposeMob(ctx, method) {
      if (method === 'TOUCH') {
        ctx.state.onFire = false;
        ctx.state.fireStacks = 0;
      }
    },
    onMobLife(ctx, _inst, ratio, dt) {
      const liver = ctx.state.organs.liver;
      if (ctx.state.liverType !== 'none' && !liver.robotic && !liver.failing && liver.damage > 0) {
        ctx.adjustOrganDamage('liver', -0.5 * 0.0005 * liver.maxHealth * ratio * dt);
      }
      ctx.state.bloodVolume = Math.min(560, ctx.state.bloodVolume + 0.05 * ratio * dt);
    },
  },
  {
    id: 'nitrous_oxide',
    enName: 'Nitrous Oxide',
    zhName: '一氧化二氮',
    aliases: ['笑气', '麻醉气体', 'N2O'],
    category: 'helper',
    targets: ['镇静催眠', '致幻/神经'],
    color: '#808080',
    ph: 5.8,
    metabolizationRate: 1.5 * REAGENTS_METABOLISM, // 0.3u/s
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '手术室主力麻醉剂（笑气）：蒸气/入血迅速诱导困倦与偶发失呼吸；具抗凝血特性，未联用凝血剂时会阻止凝血并加速出血！',
    mechanicsNoteZh: 'Tianguan13 other_reagents.dm：VAPOR 途径立即施加 max(round(vol)×2×(1-防护), 4)s 困倦；在血中无 TRAIT_COAGULATING 时自动挂载 TRAIT_BLOOD_FOUNTAIN（抗凝出血加速），联用血石/塞拉卡/香蕉皮即可解除。',
    exposeMob(ctx, method, volume, _purity, _temp, touchProtection) {
      if (method === 'VAPOR') {
        const drowsy = Math.max(Math.round(volume) * 2 * (1 - touchProtection), 4);
        ctx.state.drowsiness += drowsy;
      }
    },
    onMobMetabolize(ctx) {
      if (!ctx.state.traits.has('TRAIT_COAGULATING')) {
        ctx.state.traits.add('TRAIT_BLOOD_FOUNTAIN');
      }
    },
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.state.drowsiness += 1.34 * ratio * dt;
      if (ctx.state.traits.has('TRAIT_COAGULATING')) {
        ctx.state.traits.delete('TRAIT_BLOOD_FOUNTAIN');
      } else {
        ctx.state.traits.add('TRAIT_BLOOD_FOUNTAIN');
      }
      const p = ctx.chance(10);
      if (p > 0) {
        ctx.state.losebreath += 2 * p;
        ctx.state.confusion = Math.min(5, ctx.state.confusion + 2 * p);
      }
    },
    onMobEndMetabolize(ctx) {
      ctx.state.traits.delete('TRAIT_BLOOD_FOUNTAIN');
    },
  },

  // ==================== SEDATIVE / ANESTHETIC TOXINS ====================
  {
    id: 'chloralhydrate',
    enName: 'Chloral Hydrate',
    zhName: '水合氯醛',
    aliases: ['氯醛', '安眠毒药'],
    category: 'toxin',
    targets: ['镇静催眠', '毒素'],
    color: '#000067',
    ph: 11,
    metabolizationRate: 1.5 * REAGENTS_METABOLISM, // 0.3u/s
    defaultPurity: REAGENT_STANDARD_PURITY,
    overdoseThreshold: 0,
    inverseChemVal: 0.25,
    inverseChemId: 'chloralax',
    isMedicine: false,
    isToxin: true,
    toxpwr: 0,
    silentToxin: true,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '经典强效催眠镇静毒剂：2–11t 混乱困倦，11t 起强力入睡，持续 ≥52t 后累加递增毒素伤害！低纯度(<25%)转为氯拉莱克斯。',
    mechanicsNoteZh: 'Tianguan13 toxin_reagents.dm：toxpwr = 0；纯度影响：困倦、睡眠与 52t 后的递增毒素均按 纯度/75% 缩放（满纯 ×1.33）。',
    onMobLife(ctx, inst, ratio, dt) {
      const pMult = normP(inst, this);
      if (inst.currentCycle >= 2 && inst.currentCycle <= 11) {
        ctx.state.confusion += 0.67 * pMult * ratio * dt;
        ctx.state.drowsiness += 1.34 * pMult * ratio * dt;
      } else if (inst.currentCycle >= 12 && inst.currentCycle <= 51) {
        ctx.state.sleeping = Math.max(ctx.state.sleeping, 1.334 * pMult * ratio * dt);
      } else if (inst.currentCycle >= 52) {
        ctx.state.sleeping = Math.max(ctx.state.sleeping, 1.334 * pMult * ratio * dt);
        ctx.state.tox += 0.34 * (inst.currentCycle - 51) * pMult * ratio * dt;
      }
    },
  },
  {
    id: 'fentanyl',
    enName: 'Fentanyl',
    zhName: '芬太尼',
    aliases: ['剧毒阿片'],
    category: 'toxin',
    targets: ['大脑', '毒素', '镇静催眠'],
    color: '#64916E',
    ph: 9,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM, // 0.1u/s
    defaultPurity: REAGENT_STANDARD_PURITY,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 0,
    isOpioid: true,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '剧毒阿片类麻醉剂：持续造成高额脑伤（上限 150）与毒素（上限 60），>18t 后击倒沉睡；可用纳洛酮强效拮抗清除！',
    mechanicsNoteZh: 'Tianguan13 toxin_reagents.dm：每 tick 脑伤 +3×ratio×normP×dt（上限 150）、毒素 ≤60 时 +1×ratio×normP×dt；纯度按 纯度/75% 缩放；属纳洛酮清除清单。',
    onMobLife(ctx, inst, ratio, dt) {
      const pMult = normP(inst, this);
      ctx.adjustOrganDamage('brain', 3 * ratio * pMult * dt, 150, false);
      if (ctx.state.tox <= 60) {
        ctx.state.tox += 1 * ratio * pMult * dt;
      }
      if (inst.currentCycle > 18) {
        ctx.state.sleeping = Math.max(ctx.state.sleeping, 4 * ratio * pMult * dt);
      }
    },
  },
  {
    id: 'zombiepowder',
    enName: 'Zombie Powder',
    zhName: '僵尸粉',
    aliases: ['假死粉', '河豚毒素'],
    category: 'toxin',
    targets: ['镇静催眠', '毒素', '耐力'],
    color: '#669900',
    ph: 13,
    metabolizationRate: REAGENTS_METABOLISM, // 0.2u/s
    defaultPurity: REAGENT_STANDARD_PURITY,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 0.5,
    silentToxin: true,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'NONE',
    summaryZh: '神经假死毒剂：口服/蒸气入血立即诱发假死昏迷与轻微窒息；注射则在 6–9t 造成剧烈耐力崩溃并于第 10t 进入假死，伴随基础毒伤。',
    mechanicsNoteZh: 'Tianguan13 toxin_reagents.dm：继承基础毒素伤害 toxpwr = 0.5（按 纯度/75% 缩放）；口服(INGEST)/蒸气(VAPOR)在代谢开始即挂载 TRAIT_FAKEDEATH，其余途径第 10t 触发。',
    exposeMob(ctx, method) {
      if (method === 'INGEST') {
        const stomachInst = ctx.state.stomach.find((r) => r.id === 'zombiepowder');
        if (stomachInst) stomachInst.data.fastFakeDeath = true;
      } else if (method === 'VAPOR') {
        ctx.state.oxy += 0.25;
        if (ctx.state.stat !== 'DEAD') {
          ctx.state.traits.add('TRAIT_FAKEDEATH');
          ctx.state.unconscious = true;
          ctx.addEvent('warn', 'status', '僵尸粉蒸气诱发假死', '蒸气吸入立即进入假死昏迷（TRAIT_FAKEDEATH）。');
        }
      }
    },
    onMobMetabolize(ctx, inst) {
      ctx.state.oxy += 0.25;
      if (inst.data.fastFakeDeath && ctx.state.stat !== 'DEAD') {
        inst.data.fakeDeathActive = true;
        ctx.state.traits.add('TRAIT_FAKEDEATH');
        ctx.state.unconscious = true;
        ctx.addEvent('warn', 'status', '僵尸粉诱发假死状态', '进入假死昏迷（TRAIT_FAKEDEATH），生命体征表面停滞。');
      }
    },
    onMobLife(ctx, inst, ratio, dt) {
      ctx.state.tox +=
        metabolizeFreeConstant(0.5, inst.metabolizationRate) *
        0.5 *
        normP(inst, this) *
        ratio *
        dt;
      if (inst.data.fakeDeathActive) {
        ctx.state.unconscious = true;
        return;
      }
      if (inst.currentCycle >= 2 && inst.currentCycle <= 6) {
        ctx.state.confusion += 0.5 * ratio * dt;
        ctx.state.drowsiness += 1 * ratio * dt;
      } else if (inst.currentCycle >= 7 && inst.currentCycle <= 9) {
        ctx.state.stamina = Math.min(120, ctx.state.stamina + 20 * ratio * dt);
        ctx.markStaminaHit();
      } else if (inst.currentCycle >= 10 && ctx.state.stat !== 'DEAD') {
        inst.data.fakeDeathActive = true;
        ctx.state.traits.add('TRAIT_FAKEDEATH');
        ctx.state.unconscious = true;
        ctx.addEvent('warn', 'status', '僵尸粉诱发假死状态', '代谢满 10 周期，进入假死昏迷（TRAIT_FAKEDEATH）。');
      }
    },
    onMobEndMetabolize(ctx, inst) {
      inst.data.fakeDeathActive = false;
      ctx.state.traits.delete('TRAIT_FAKEDEATH');
    },
  },

  // ==================== DRUGS (UPSTREAM MAINLINE) ====================
  {
    id: 'space_drugs',
    enName: 'Space Drugs',
    zhName: '太空毒品',
    aliases: ['迷幻药', '致幻剂'],
    category: 'drug',
    targets: ['致幻/神经'],
    color: '#60A584',
    ph: 9,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM, // 0.1u/s
    defaultPurity: 1,
    overdoseThreshold: 30,
    inverseChemVal: 0,
    isMedicine: false,
    isDrug: true,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '经典迷幻违禁品：持续迷幻与偶发随机踉跄；过量 30u 叠加幻觉，无直接 HP/器官伤害；可用氟哌啶醇快速清除。',
    mechanicsNoteZh: 'Tianguan13 drug_reagents.dm：无数值伤害；属于化学过敏突变触发源。',
    overdoseStart(ctx) {
      ctx.addEvent('warn', 'overdose', '太空毒品过量致幻', '进入强致幻状态，持续产生幻视幻听。');
    },
  },
  {
    id: 'cannabis',
    enName: 'Cannabis',
    zhName: '大麻',
    aliases: ['草药', '烟草大麻'],
    category: 'drug',
    targets: ['致幻/神经', '镇静催眠'],
    color: '#059033',
    ph: 6,
    metabolizationRate: 0.125 * REAGENTS_METABOLISM, // 0.025u/s
    defaultPurity: 1,
    overdoseThreshold: 0, // upstream INFINITY
    inverseChemVal: 0,
    isMedicine: false,
    isDrug: true,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '极慢代谢的放松致幻植物毒品：无过量阈值，无直接伤害；卧姿下有概率(4%/s)进入 10s 小睡并增加饥饿。',
    mechanicsNoteZh: 'Tianguan13 drug_reagents.dm：overdose_threshold = INFINITY；代谢速率 0.025u/s（0.05u/t），可用氟哌啶醇清除。',
  },
  {
    id: 'nicotine',
    enName: 'Nicotine',
    zhName: '尼古丁',
    aliases: ['香烟', '烟碱'],
    category: 'drug',
    targets: ['抗晕止吐', '窒息'],
    color: '#60A584',
    ph: 8,
    metabolizationRate: 0.125 * REAGENTS_METABOLISM, // 0.025u/s
    defaultPurity: 1,
    overdoseThreshold: 15,
    inverseChemVal: 0,
    isMedicine: false,
    isDrug: true,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '缓慢代谢的减晕兴奋剂：轻微缩短受控时间并清除抖动；过量 15u 造成显著窒息（4.4×ratio×dt）与毒素（0.4×ratio×dt）！',
    mechanicsNoteZh: 'Tianguan13 drug_reagents.dm：代谢速率 0.025u/s；注意过量后窒息增速极高且代谢慢，易拖垮呼吸。',
    overdoseProcess(ctx, _inst, ratio, dt) {
      ctx.state.tox += 0.4 * ratio * dt;
      ctx.state.oxy += 4.4 * ratio * dt;
    },
  },
  {
    id: 'krokodil',
    enName: 'Krokodil',
    zhName: '克罗科地尔',
    aliases: ['鳄鱼毒品'],
    category: 'drug',
    targets: ['大脑', '毒素', '钝伤'],
    color: '#0064B4',
    ph: 9,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM, // 0.1u/s
    defaultPurity: 1,
    overdoseThreshold: 20,
    inverseChemVal: 0.3,
    inverseChemId: 'permonid',
    isMedicine: false,
    isDrug: true,
    isOpioid: true,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '阿片类高危毒品：低纯度(≤60%)持续至第 36 周期会瞬间脱皮干尸化并造成 25 钝伤！过量 20u 造成脑伤与毒素；低纯(<30%)反相为珀莫尼德。',
    mechanicsNoteZh: 'Tianguan13 drug_reagents.dm：纯度影响（≤60% 在第 36t 触发干尸化 +25 钝伤）；同时受纳洛酮（阿片类）与氟哌啶醇清除。',
    onMobLife(ctx, inst) {
      if (inst.currentCycle === 36 && inst.creationPurity <= 0.6 && !inst.data.husked) {
        inst.data.husked = true;
        ctx.state.brute += 25;
        ctx.addEvent(
          'danger',
          'status',
          '克罗科地尔低纯度坏死（脱皮干尸化）',
          `纯度 ${(inst.creationPurity * 100).toFixed(0)}% ≤ 60% 且代谢达第 36 周期，皮肤脱落造成 +25 钝伤并干尸化！`,
        );
      }
    },
    overdoseProcess(ctx, _inst, ratio, dt) {
      ctx.adjustOrganDamage('brain', 0.25 * ratio * dt);
      ctx.state.tox += 0.25 * ratio * dt;
    },
  },
  {
    id: 'methamphetamine',
    enName: 'Methamphetamine',
    zhName: '甲基苯丙胺',
    aliases: ['冰毒', 'Meth'],
    category: 'drug',
    targets: ['耐力', '抗晕止吐', '大脑'],
    color: '#78C8FA',
    ph: 5,
    metabolizationRate: 0.75 * REAGENTS_METABOLISM, // 0.15u/s
    defaultPurity: 1,
    overdoseThreshold: 20,
    inverseChemVal: 0,
    isMedicine: false,
    isDrug: true,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_STIMULATED'],
    summaryZh: '强力战斗兴奋剂：大幅加速移动、缩减受控并快速回耐力（-3.34×ratio×dt），但持续造成脑损伤；过量 20u 叠加毒素、脑伤与乱走脱手！',
    mechanicsNoteZh: 'Tianguan13 drug_reagents.dm：每 tick 脑伤 +0.67×rand(1,4)×ratio×dt（期望 1.675×ratio×dt）；OD 额外 +0.67 毒素与 +0.67×rand(0.5,1.0) 脑伤。',
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.state.stamina = Math.max(0, ctx.state.stamina - 3.34 * ratio * dt);
      const brainRoll = ctx.randRange(1, 4);
      ctx.adjustOrganDamage('brain', 0.67 * brainRoll * ratio * dt);
    },
    overdoseProcess(ctx, _inst, ratio, dt) {
      ctx.state.tox += 0.67 * ratio * dt;
      const brainRoll = ctx.randRange(5, 10) / 10;
      ctx.adjustOrganDamage('brain', 0.67 * brainRoll * ratio * dt);
    },
  },
  {
    id: 'bath_salts',
    enName: 'Bath Salts',
    zhName: '浴盐',
    aliases: ['狂暴浴盐'],
    category: 'drug',
    targets: ['耐力', '止痛', '抗晕止吐', '大脑', '致幻/神经'],
    color: '#FAFAFA',
    ph: 8.2,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM, // 0.1u/s
    defaultPurity: 1,
    overdoseThreshold: 20,
    inverseChemVal: 0.3,
    inverseChemId: 'monkey_dust',
    isMedicine: false,
    isDrug: true,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_STUNIMMUNE', 'TRAIT_SLEEPIMMUNE', 'TRAIT_ANALGESIA', 'TRAIT_STIMULATED'],
    summaryZh: '极烈狂暴兴奋剂：免疫眩晕/睡眠且无痛，高速回耐力（-6×ratio×dt），但每秒重创大脑（+4×ratio×dt）并强致幻乱走！低纯(<30%)转为猴尘。',
    mechanicsNoteZh: 'Tianguan13 drug_reagents.dm：过量 20u 引发失控奔跑、强致幻与 28%/s 脱手，不额外追加 HP 伤害但脑伤会迅速致命。',
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.state.stamina = Math.max(0, ctx.state.stamina - 6 * ratio * dt);
      ctx.adjustOrganDamage('brain', 4 * ratio * dt);
    },
    overdoseStart(ctx) {
      ctx.addEvent('danger', 'overdose', '浴盐过量狂乱', '强烈幻觉、失控移动并高频脱手！');
    },
  },
  {
    id: 'aranesp',
    enName: 'Aranesp',
    zhName: '阿兰奈斯',
    aliases: ['兴奋耐力剂'],
    category: 'drug',
    targets: ['耐力', '毒素', '窒息'],
    color: '#78FFF0',
    ph: 7,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM, // 0.1u/s
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0.5,
    inverseChemId: 'epoetin_alfa',
    isMedicine: false,
    isDrug: true,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_STIMULATED'],
    summaryZh: '超强回耐力兴奋剂（-18×ratio×dt）且无过量阈值，但伴随毒素（+0.5×ratio×dt）与高频喘息缺氧；低纯(<50%)反相为依泊汀阿尔法！',
    mechanicsNoteZh: 'Tianguan13 drug_reagents.dm：每 tick 30%/s 概率失呼吸 +1 且窒息 +1；纯度低于 50% 可用于制备依泊汀阿尔法（促凝血补血）。',
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.state.stamina = Math.max(0, ctx.state.stamina - 18 * ratio * dt);
      ctx.state.tox += 0.5 * ratio * dt;
      const p = ctx.chance(30);
      if (p > 0) {
        ctx.state.losebreath += 1 * p;
        ctx.state.oxy += 1 * p;
      }
    },
  },
  {
    id: 'happiness',
    enName: 'Happiness',
    zhName: '幸福',
    aliases: ['快乐药', '愉悦剂'],
    category: 'drug',
    targets: ['止痛', '抗晕止吐', '大脑', '致幻/神经'],
    color: '#EE35FF',
    ph: 7,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM, // 0.1u/s
    defaultPurity: 1,
    overdoseThreshold: 20,
    inverseChemVal: 0.4,
    inverseChemId: 'sadness',
    isMedicine: false,
    isDrug: true,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_FEARLESS', 'TRAIT_ANALGESIA'],
    summaryZh: '狂喜麻木毒品：赋予无畏与无痛、清混乱与反胃，伴随轻度脑伤（+0.2×ratio×dt）；过量 20u 额外伤脑（+0.5）并剧烈眩晕；低纯(<40%)转为悲伤。',
    mechanicsNoteZh: 'Tianguan13 drug_reagents.dm：每 tick 清零 confusion，脑伤温和但过量累计较快（合计 +0.7×ratio×dt）。',
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.state.confusion = 0;
      ctx.adjustOrganDamage('brain', 0.2 * ratio * dt);
    },
    overdoseProcess(ctx, _inst, ratio, dt) {
      ctx.adjustOrganDamage('brain', 0.5 * ratio * dt);
      if (ctx.discreteChance(16 / 3)) {
        ctx.state.dizzy = Math.max(ctx.state.dizzy, 50);
      }
    },
  },
  {
    id: 'pumpup',
    enName: 'Pump-Up',
    zhName: '打气',
    aliases: ['泵起', '抗棍药'],
    category: 'drug',
    targets: ['止痛', '耐力', '毒素'],
    color: '#e38e44',
    ph: 7,
    metabolizationRate: 2 * REAGENTS_METABOLISM, // 0.4u/s
    defaultPurity: 1,
    overdoseThreshold: 30,
    inverseChemVal: 0,
    isMedicine: false,
    isDrug: true,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_BATON_RESISTANCE', 'TRAIT_ANALGESIA', 'TRAIT_STIMULATED'],
    summaryZh: '快代谢战斗药（0.4u/s）：提供抗电棍击倒与无痛，偶发喘息与毒素（7.5%/s +2 tox）；过量 30u 额外造成耐力反噬与脱手。',
    mechanicsNoteZh: 'Tianguan13 drug_reagents.dm：过量时 10%/s 失呼吸 +1 与耐力 +4，7.5%/s 毒素 +2。',
    onMobLife(ctx) {
      const p = ctx.chance(7.5);
      if (p > 0) {
        ctx.state.losebreath += 1 * p;
        ctx.state.tox += 2 * p;
      }
    },
    overdoseProcess(ctx) {
      const pStam = ctx.chance(10);
      if (pStam > 0) {
        ctx.state.losebreath += 1 * pStam;
        ctx.state.stamina = Math.min(120, ctx.state.stamina + 4 * pStam);
        ctx.markStaminaHit();
      }
      const pTox = ctx.chance(7.5);
      if (pTox > 0) {
        ctx.state.tox += 2 * pTox;
      }
    },
  },
  {
    id: 'maint_powder',
    enName: 'Maintenance Powder',
    zhName: '维护区粉末',
    aliases: ['维护管道粉末', '白粉'],
    category: 'drug',
    targets: ['大脑', '致幻/神经'],
    color: '#ffffff',
    ph: 7,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM, // 0.1u/s
    defaultPurity: 1,
    overdoseThreshold: 15,
    inverseChemVal: 0,
    isMedicine: false,
    isDrug: true,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '精炼维护区毒品：大幅提高技能学习经验倍率，日常仅极轻微伤脑（+0.1×ratio×dt）；过量 15u 引发剧烈脑损伤（+6×ratio×dt）！',
    mechanicsNoteZh: 'Tianguan13 drug_reagents.dm：安全剂量下极低脑伤，但一旦达到 15u 过量，脑伤会瞬间放大 60 倍。',
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.adjustOrganDamage('brain', 0.1 * ratio * dt);
    },
    overdoseProcess(ctx, _inst, ratio, dt) {
      ctx.adjustOrganDamage('brain', 6 * ratio * dt);
    },
  },
  {
    id: 'maint_sludge',
    enName: 'Maintenance Sludge',
    zhName: '维护区污泥',
    aliases: ['维护管道污泥'],
    category: 'drug',
    targets: ['止痛', '毒素'],
    color: '#203d2c',
    ph: 7,
    metabolizationRate: 2 * REAGENTS_METABOLISM, // 0.4u/s
    defaultPurity: 1,
    overdoseThreshold: 25,
    inverseChemVal: 0,
    isMedicine: false,
    isDrug: true,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_HARDLY_WOUNDED', 'TRAIT_ANALGESIA'],
    summaryZh: '半精炼维护区毒品（0.4u/s）：赋予抗创伤与无痛，轻微积累毒素（+0.125×ratio×dt）；过量 25u 加速中毒并概率剧烈呕吐。',
    mechanicsNoteZh: 'Tianguan13 drug_reagents.dm：过量每 tick 额外 +0.25×ratio×dt 毒素，且 5%/s 触发呕吐与 +2.5×ratio 毒素。',
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.state.tox += 0.125 * ratio * dt;
    },
    overdoseProcess(ctx, _inst, ratio, dt) {
      ctx.state.tox += 0.25 * ratio * dt;
      const p = ctx.chance(5);
      if (p > 0) {
        ctx.state.tox += 2.5 * ratio * p;
      }
    },
  },
  {
    id: 'maint_tar',
    enName: 'Maintenance Tar',
    zhName: '维护区焦油',
    aliases: ['维护管道焦油'],
    category: 'drug',
    targets: ['抗晕止吐', '肝脏', '毒素'],
    color: '#1b1b1b',
    ph: 7,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM, // 0.1u/s
    defaultPurity: 1,
    overdoseThreshold: 30,
    inverseChemVal: 0,
    isMedicine: false,
    isDrug: true,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '粗制维护区焦油：缩减受控逃脱时间，但持续重伤肝脏（+1.5×ratio×dt）；过量 30u 引发重度毒素（+5）与额外伤肝（+3）！',
    mechanicsNoteZh: 'Tianguan13 drug_reagents.dm：正常代谢即造成明显有机肝损伤，过量后毒素与肝损伤双爆发。',
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.adjustOrganDamage('liver', 1.5 * ratio * dt);
    },
    overdoseProcess(ctx, _inst, ratio, dt) {
      ctx.state.tox += 5 * ratio * dt;
      ctx.adjustOrganDamage('liver', 3 * ratio * dt);
    },
  },
  {
    id: 'mushroomhallucinogen',
    enName: 'Mushroom Hallucinogen',
    zhName: '蘑菇致幻剂',
    aliases: ['致幻蘑菇', '裸盖菇素'],
    category: 'drug',
    targets: ['致幻/神经'],
    color: '#E700E7',
    ph: 11,
    metabolizationRate: 0.2 * REAGENTS_METABOLISM, // 0.04u/s
    defaultPurity: 1,
    overdoseThreshold: 30,
    inverseChemVal: 0,
    isMedicine: false,
    isDrug: true,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '极慢代谢的强致幻蘑菇提取物（0.04u/s）：产生彩虹滤镜、口齿不清与渐进抽搐，无直接数值伤害；过量 30u 概率语言错乱。',
    mechanicsNoteZh: 'Tianguan13 drug_reagents.dm：视觉与语言干扰型致幻剂，可用氟哌啶醇加速清除。',
    overdoseStart(ctx) {
      ctx.addEvent('warn', 'overdose', '蘑菇致幻剂过量', '严重致幻并可能触发巴别塔语言紊乱。');
    },
  },
  {
    id: 'blastoff',
    enName: 'bLaSToFF',
    zhName: '发射惹',
    aliases: ['狂舞药', 'Blastoff'],
    category: 'drug',
    targets: ['肺部', '致幻/神经'],
    color: '#9015a9',
    ph: 5,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM, // 0.1u/s
    defaultPurity: 1,
    overdoseThreshold: 30,
    inverseChemVal: 0,
    isMedicine: false,
    isDrug: true,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_STIMULATED'],
    summaryZh: '派对致幻兴奋剂：抗击倒并触发空翻/旋转冲刺，持续损伤肺部（+0.3×ratio×dt）；过量 30u 肺伤翻倍（合计 +0.6×ratio×dt）。',
    mechanicsNoteZh: 'Tianguan13 drug_reagents.dm：正常与过量各造成 0.3×ratio×dt 肺部损伤。',
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.adjustOrganDamage('lungs', 0.3 * ratio * dt);
    },
    overdoseProcess(ctx, _inst, ratio, dt) {
      ctx.adjustOrganDamage('lungs', 0.3 * ratio * dt);
    },
  },
  {
    id: 'saturnx',
    enName: 'Saturn-X',
    zhName: '土星-X',
    aliases: ['隐身药', 'SaturnX'],
    category: 'drug',
    targets: ['肝脏', '致幻/神经'],
    color: '#638b9b',
    ph: 10,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM, // 0.1u/s
    defaultPurity: 1,
    overdoseThreshold: 25,
    inverseChemVal: 0,
    isMedicine: false,
    isDrug: true,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_INVISIBLE_MAN'],
    summaryZh: '化学隐身违禁品：代谢期间使有机体隐身（需正常肝脏），持续损伤肝脏（+0.3×ratio×dt）；过量 25u 额外加速伤肝。',
    mechanicsNoteZh: 'Tianguan13 drug_reagents.dm：无肝或肝衰无法隐身；过量时按 METABOLIZE_FREE_CONSTANT(0.2) 追加肝损伤。',
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.adjustOrganDamage('liver', 0.3 * ratio * dt);
    },
    overdoseProcess(ctx, inst, ratio, dt) {
      ctx.adjustOrganDamage(
        'liver',
        metabolizeFreeConstant(0.2, inst.metabolizationRate) * ratio * dt,
      );
    },
  },
  {
    id: 'saturnx_stable',
    enName: 'Stabilized Saturn-X',
    zhName: '稳定化土星-X',
    aliases: ['稳定隐身药'],
    category: 'drug',
    targets: ['肝脏', '致幻/神经'],
    color: '#638b9b',
    ph: 10,
    metabolizationRate: 0.15 * REAGENTS_METABOLISM, // 0.03u/s
    defaultPurity: 1,
    overdoseThreshold: 50,
    inverseChemVal: 0,
    isMedicine: false,
    isDrug: true,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_INVISIBLE_MAN'],
    summaryZh: '战术稳定版土星-X：代谢极慢（0.03u/s）且过量阈值提至 50u，隐身更持久且常规肝损伤显著降低。',
    mechanicsNoteZh: 'Tianguan13 drug_reagents.dm：继承土星-X 机制，因 ratio 降至 30% 常规肝损更温和；过量时仍按恒定速率伤肝。',
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.adjustOrganDamage('liver', 0.3 * ratio * dt);
    },
    overdoseProcess(ctx, inst, ratio, dt) {
      ctx.adjustOrganDamage(
        'liver',
        metabolizeFreeConstant(0.2, inst.metabolizationRate) * ratio * dt,
      );
    },
  },
  {
    id: 'kronkaine',
    enName: 'Kronkaine',
    zhName: '克朗凯因',
    aliases: ['克朗卡因'],
    category: 'drug',
    targets: ['耐力', '促醒清醒', '心脏'],
    color: '#FAFAFA',
    ph: 8,
    metabolizationRate: 0.75 * REAGENTS_METABOLISM, // 0.15u/s
    defaultPurity: 1,
    overdoseThreshold: 20,
    inverseChemVal: 0,
    isMedicine: false,
    isDrug: true,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_STIMULATED'],
    summaryZh: '高危剂量依赖兴奋剂：注射瞬间每 1u 回 12 耐力（口服回 6），在血按存量持续回耐力与促醒，但按存量高速伤心！混用清毒药会触发肾上腺危象。',
    mechanicsNoteZh: 'Tianguan13 drug_reagents.dm：每 tick 心脏 +0.67×(0.1+0.04×vol)×ratio×dt、耐力 -0.54×vol×ratio×dt、清睡眠/困倦；OD 额外伤心 +0.34；耐力>30 且同存多功能解毒剂/氟哌啶醇时触发肾上腺危象警告。',
    exposeMob(ctx, method, volume) {
      const perUnit = method === 'INJECT' || method === 'IV_DRIP' ? 12 : 6;
      ctx.state.stamina = Math.max(0, ctx.state.stamina - perUnit * volume);
    },
    onMobLife(ctx, inst, ratio, dt) {
      ctx.adjustOrganDamage('heart', 0.67 * (0.1 + 0.04 * inst.volume) * ratio * dt);
      ctx.state.sleeping = Math.max(0, ctx.state.sleeping - 1.34 * ratio * dt);
      ctx.state.drowsiness = Math.max(0, ctx.state.drowsiness - 6.67 * ratio * dt);
      if (
        ctx.state.stamina > 30 &&
        !inst.data.adrenalCrisisWarned &&
        (ctx.getBloodReagent('multiver') || ctx.getBloodReagent('haloperidol'))
      ) {
        inst.data.adrenalCrisisWarned = true;
        ctx.addEvent(
          'danger',
          'reaction',
          '克朗凯因反清毒惩罚：肾上腺危象',
          '耐力损耗 >30 且体内混用多功能解毒剂或氟哌啶醇，强制诱发肾上腺危象疾病！',
        );
      }
      ctx.state.stamina = Math.max(0, ctx.state.stamina - 0.54 * inst.volume * ratio * dt);
    },
    overdoseProcess(ctx, _inst, ratio, dt) {
      ctx.adjustOrganDamage('heart', 0.34 * ratio * dt);
    },
  },
  {
    id: 'gore',
    enName: 'Gore',
    zhName: '血腥',
    aliases: ['脏克朗凯因', '血块'],
    category: 'drug',
    targets: ['耐力', '促醒清醒', '心脏'],
    color: '#ffbebe',
    ph: 4,
    metabolizationRate: 0.75 * REAGENTS_METABOLISM, // 0.15u/s
    defaultPurity: 1,
    overdoseThreshold: 20,
    inverseChemVal: 0,
    isMedicine: false,
    isDrug: true,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_STIMULATED'],
    summaryZh: '劣质脏克朗凯因：基础效果同克朗凯因，但一旦达到 20u 过量阈值会当场爆体（gib）瞬间死亡！',
    mechanicsNoteZh: 'Tianguan13 drug_reagents.dm：overdose_start 直接调用 gored.gib()，绝不可过量！',
    exposeMob(ctx, method, volume) {
      const perUnit = method === 'INJECT' || method === 'IV_DRIP' ? 12 : 6;
      ctx.state.stamina = Math.max(0, ctx.state.stamina - perUnit * volume);
    },
    onMobLife(ctx, inst, ratio, dt) {
      ctx.adjustOrganDamage('heart', 0.67 * (0.1 + 0.04 * inst.volume) * ratio * dt);
      ctx.state.sleeping = Math.max(0, ctx.state.sleeping - 1.34 * ratio * dt);
      ctx.state.drowsiness = Math.max(0, ctx.state.drowsiness - 6.67 * ratio * dt);
      ctx.state.stamina = Math.max(0, ctx.state.stamina - 0.54 * inst.volume * ratio * dt);
    },
    overdoseStart(ctx) {
      ctx.state.brute += 300;
      ctx.state.stat = 'DEAD';
      ctx.addEvent(
        'danger',
        'overdose',
        '血腥过量：瞬间爆体死亡 (GIB)',
        '脏克朗凯因达到 20u 过量阈值，患者当场爆裂死亡！',
      );
    },
    overdoseProcess(ctx, _inst, ratio, dt) {
      ctx.adjustOrganDamage('heart', 0.34 * ratio * dt);
    },
  },
  {
    id: 'syndol',
    enName: 'Syndol',
    zhName: '辛迪尔',
    aliases: ['辛迪加致幻剂'],
    category: 'drug',
    targets: ['肝脏', '致幻/神经'],
    color: '#c90000',
    ph: 7,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM, // 0.1u/s
    defaultPurity: 1,
    overdoseThreshold: 10,
    inverseChemVal: 0,
    isMedicine: false,
    isDrug: true,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '辛迪加定向致幻毒品：持续损伤有机肝（+0.5×ratio×dt）并触发定向妄想幻觉；过量阈值低（10u），体内 ≥3u 氟哌啶醇可压制幻觉。',
    mechanicsNoteZh: 'Tianguan13 drug_reagents.dm：仅在拥有正常有机肝时造成 +0.5×ratio×dt 肝损伤；可用氟哌啶醇清除与抗幻觉。',
    onMobLife(ctx, _inst, ratio, dt) {
      if (ctx.state.liverType !== 'none' && !ctx.state.organs.liver.robotic) {
        ctx.adjustOrganDamage('liver', 0.5 * ratio * dt, undefined, true);
      }
    },
  },
  {
    id: 'impedrezene',
    enName: 'Impedrezene',
    zhName: '因佩德雷泽',
    aliases: ['抑智嗪', '麻痹剂'],
    category: 'helper',
    targets: ['大脑', '镇静催眠'],
    color: '#E07DDD',
    ph: 9.1,
    metabolizationRate: REAGENTS_METABOLISM, // 0.2u/s
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isDrug: false, // upstream /datum/reagent/impedrezene (not under /drug)
    isOpioid: true, // cleared by naloxone
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '阿片类神经抑制麻醉剂：高频造成大脑损伤（55%/s +2 脑伤）与困倦（30%/s +6s），无过量上限；可用纳洛酮清除！',
    mechanicsNoteZh: 'Tianguan13 other_reagents.dm：上游不在 /drug 子树下故不受氟哌啶醇清除，但位于纳洛酮阿片清除清单中。',
    onMobLife(ctx) {
      const pBrain = ctx.chance(55);
      if (pBrain > 0) {
        ctx.adjustOrganDamage('brain', 2 * pBrain, undefined, false);
      }
      const pDrowsy = ctx.chance(30);
      if (pDrowsy > 0) {
        ctx.state.drowsiness += 6 * pDrowsy;
      }
    },
  },

  // ==================== DRUGS (MODULAR EXTENSIONS) ====================
  {
    id: 'twitch',
    enName: 'TWitch',
    zhName: '抽搐',
    aliases: ['Twitch', '闪避兴奋剂', '冥王星药'],
    category: 'drug',
    targets: ['心脏', '耐力', '毒素', '致幻/神经'],
    color: '#c22a44',
    ph: 3,
    metabolizationRate: 0.65 * REAGENTS_METABOLISM, // 0.13u/s
    defaultPurity: 1,
    overdoseThreshold: 15,
    inverseChemVal: 0,
    isMedicine: false,
    isDrug: true,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: 'DeForest 战斗加速药：移速与攻速大幅提升（过量 15u 可自动闪避子弹），每 tick 伤心（0.5/t），停药反噬耐力；连用 ≥60s 结束时重创心脏（0.3×时长）并咳血！',
    mechanicsNoteZh: '出自 modular_skyrat/deforest_medical_items：与克朗凯因同服诱发肾上腺危象；与 DemonEye 同服诱发急性心梗；过量 15u 每 tick 追加 +5 心脏与 +5 毒素。',
    onMobLife(ctx, inst, _ratio, dt) {
      inst.data.doseTime = ((inst.data.doseTime as number) ?? 0) + dt;
      ctx.adjustOrganDamage('heart', 0.1 * REM * dt);
      if (ctx.getBloodReagent('kronkaine') && !inst.data.kronkaineWarned) {
        inst.data.kronkaineWarned = true;
        ctx.addEvent(
          'danger',
          'reaction',
          '禁忌配伍：抽搐 + 克朗凯因',
          '两种高负荷心脏兴奋剂同存体内，诱发肾上腺危象！',
        );
      }
    },
    overdoseProcess(ctx, _inst, _ratio, dt) {
      ctx.adjustOrganDamage('heart', 1 * REM * dt);
      ctx.state.tox += 1 * REM * dt;
    },
    onMobEndMetabolize(ctx, inst) {
      const doseTime = (inst.data.doseTime as number) ?? 0;
      if (doseTime <= 0) return;
      ctx.state.stamina = Math.min(120, ctx.state.stamina + doseTime);
      ctx.markStaminaHit();
      if (doseTime >= 60) {
        const heartDmg = 0.3 * doseTime;
        ctx.adjustOrganDamage('heart', heartDmg);
        ctx.addEvent(
          'danger',
          'organ',
          '抽搐长程停药反噬（心脏重创）',
          `持续代谢 ${doseTime.toFixed(0)}s ≥ 60s：耐力损耗 +${doseTime.toFixed(0)}，心脏损伤 +${heartDmg.toFixed(1)} 并咳血！`,
        );
      } else {
        ctx.addEvent(
          'warn',
          'status',
          '抽搐停药反噬',
          `持续代谢 ${doseTime.toFixed(0)}s：停药瞬间耐力损耗 +${doseTime.toFixed(0)}。`,
        );
      }
    },
  },
  {
    id: 'demoneye',
    enName: 'DemonEye',
    zhName: 'DemonEye',
    aliases: ['恶魔之眼', '红眼药'],
    category: 'drug',
    targets: ['危急抢救', '耐力', '止痛', '促醒清醒', '心脏'],
    color: '#af00be',
    ph: 7,
    metabolizationRate: 0.65 * REAGENTS_METABOLISM, // 0.13u/s
    defaultPurity: 1,
    overdoseThreshold: 15,
    inverseChemVal: 0,
    isMedicine: false,
    isDrug: true,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_NOSOFTCRIT', 'TRAIT_NOHARDCRIT', 'TRAIT_FEARLESS', 'TRAIT_ANALGESIA'],
    summaryZh: 'DeForest 免危狂暴药：代谢期免轻危/重危、无痛、无畏且极速回耐力（-50/t）与促醒，但随机损毁内脏；连用 ≥60s 停药时血管爆裂造成 20 钝伤与危重出血伤口！',
    mechanicsNoteZh: '出自 modular_skyrat/deforest_medical_items：5%/s（OD 10%/s）随机对六内脏池造成 3（OD 5）点损伤；与「抽搐」混用直接触发急性心梗（心脏骤停）！',
    onMobLife(ctx, inst, _ratio, dt) {
      inst.data.doseTime = ((inst.data.doseTime as number) ?? 0) + dt;
      ctx.state.stamina = Math.max(0, ctx.state.stamina - 10 * REM * dt);
      ctx.state.sleeping = Math.max(0, ctx.state.sleeping - 20 * REM * dt);
      ctx.state.drowsiness = Math.max(0, ctx.state.drowsiness - 5 * REM * dt);

      const organPool: Array<'brain' | 'lungs' | 'heart' | 'liver' | 'stomach' | 'appendix'> = [
        'brain',
        'appendix',
        'lungs',
        'heart',
        'liver',
        'stomach',
      ];
      const p = ctx.chance(5);
      if (p > 0) {
        if (ctx.rngMode === 'expected') {
          const share = (3 * p) / organPool.length;
          ctx.adjustOrganDamage('brain', share, undefined, false);
          ctx.adjustOrganDamage('lungs', share, undefined, false);
          ctx.adjustOrganDamage('heart', share, undefined, false);
          ctx.adjustOrganDamage('liver', share, undefined, false);
          ctx.adjustOrganDamage('stomach', share, undefined, false);
        } else {
          const picked = organPool[Math.floor(ctx.rng() * organPool.length)];
          if (picked !== 'appendix') {
            ctx.adjustOrganDamage(picked, 3, undefined, false);
          }
        }
      }

      if (ctx.getBloodReagent('twitch') && !inst.data.heartAttackTriggered) {
        inst.data.heartAttackTriggered = true;
        ctx.state.heartAttack = true;
        ctx.addEvent(
          'danger',
          'reaction',
          '致命禁忌：DemonEye + 抽搐 → 急性心梗',
          '两者同时在血液中代谢，直接触发心脏病发作（心脏骤停）！',
        );
      }
    },
    overdoseProcess(ctx) {
      const organPool: Array<'brain' | 'lungs' | 'heart' | 'liver' | 'stomach' | 'appendix'> = [
        'brain',
        'appendix',
        'lungs',
        'heart',
        'liver',
        'stomach',
      ];
      const p = ctx.chance(10);
      if (p > 0) {
        if (ctx.rngMode === 'expected') {
          const share = (5 * p) / organPool.length;
          ctx.adjustOrganDamage('brain', share, undefined, false);
          ctx.adjustOrganDamage('lungs', share, undefined, false);
          ctx.adjustOrganDamage('heart', share, undefined, false);
          ctx.adjustOrganDamage('liver', share, undefined, false);
          ctx.adjustOrganDamage('stomach', share, undefined, false);
        } else {
          const picked = organPool[Math.floor(ctx.rng() * organPool.length)];
          if (picked !== 'appendix') {
            ctx.adjustOrganDamage(picked, 5, undefined, false);
          }
        }
      }
    },
    onMobEndMetabolize(ctx, inst) {
      const doseTime = (inst.data.doseTime as number) ?? 0;
      if (doseTime >= 60 && ctx.state.bloodVolume > 0) {
        ctx.state.brute += 20;
        ctx.state.woundCount += 1;
        ctx.state.bleedFlow = Math.min(10, ctx.state.bleedFlow + 1.5);
        ctx.addEvent(
          'danger',
          'vital',
          'DemonEye 停药血管爆裂',
          `持续代谢 ${doseTime.toFixed(0)}s ≥ 60s：停药瞬间血管破裂，造成 +20 钝伤、新增 1 处危重割伤并剧烈出血！`,
        );
      }
    },
  },
  {
    id: 'cocaine',
    enName: 'Cocaine',
    zhName: '可卡因',
    aliases: ['古柯碱'],
    category: 'drug',
    targets: ['耐力', '止痛', '抗晕止吐', '心脏'],
    color: '#ffffff',
    ph: 9,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM, // 0.1u/s
    defaultPurity: 1,
    overdoseThreshold: 20,
    inverseChemVal: 0,
    isMedicine: false,
    isDrug: true,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_ANALGESIA', 'TRAIT_BATON_RESISTANCE'],
    summaryZh: '强力提速抗控兴奋剂：无痛、抗电棍击倒并快速回耐力（-10/t）；过量 20u 造成高额毒素（+25/t）与剧烈心脏损伤（+5–10/t）！',
    mechanicsNoteZh: '出自 modular_skyrat/morenarcotics：与游离碱可卡因同服会在体内合并转化为游离碱可卡因；过量时 1.5%/s 抽搐麻痹脱手。',
    onMobLife(ctx, _inst, _ratio, dt) {
      ctx.state.stamina = Math.max(0, ctx.state.stamina - 2 * REM * dt);
    },
    overdoseProcess(ctx, _inst, _ratio, dt) {
      ctx.state.tox += 5 * REM * dt;
      const heartRoll = ctx.randRange(10, 20) / 10;
      ctx.adjustOrganDamage('heart', heartRoll * REM * dt);
    },
  },
  {
    id: 'freebase_cocaine',
    enName: 'Freebase Cocaine',
    zhName: '游离碱可卡因',
    aliases: ['快克可卡因', '快克', 'Crack'],
    category: 'drug',
    targets: ['耐力', '止痛', '抗晕止吐', '心脏'],
    color: '#f0e6bb',
    ph: 9,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM, // 0.1u/s
    defaultPurity: 1,
    overdoseThreshold: 15,
    inverseChemVal: 0,
    isMedicine: false,
    isDrug: true,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_ANALGESIA', 'TRAIT_BATON_RESISTANCE'],
    summaryZh: '强化可吸食可卡因：移速与耐力回复更强（-12.5/t），但过量阈值更低（15u）且停药后立即产生 5s 困倦；过量剧烈伤心与中毒！',
    mechanicsNoteZh: '出自 modular_skyrat/morenarcotics：过量 15u 每 tick +25 毒素与 +5–10 心脏损伤。',
    onMobLife(ctx, _inst, _ratio, dt) {
      ctx.state.stamina = Math.max(0, ctx.state.stamina - 2.5 * REM * dt);
    },
    onMobEndMetabolize(ctx) {
      ctx.state.drowsiness += 5;
    },
    overdoseProcess(ctx, _inst, _ratio, dt) {
      ctx.state.tox += 5 * REM * dt;
      const heartRoll = ctx.randRange(10, 20) / 10;
      ctx.adjustOrganDamage('heart', heartRoll * REM * dt);
    },
  },
  {
    id: 'opium',
    enName: 'opium',
    zhName: '鸦片',
    aliases: ['阿片'],
    category: 'drug',
    targets: ['钝伤', '烧伤', '镇静催眠'],
    color: '#ffe669',
    ph: 8,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM, // 0.1u/s
    defaultPurity: 1,
    overdoseThreshold: 30,
    inverseChemVal: 0,
    isMedicine: false,
    isDrug: true,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '罂粟提取麻醉品：代谢期微弱治疗钝/烧伤（各 -0.5/t）并致伪健康幻觉；过量 30u 引发脑伤（+2.5/t）、毒素（+5/t）与按纯度缩放的困倦！',
    mechanicsNoteZh: '出自 modular_skyrat/morenarcotics：纯度影响（过量困倦按纯度缩放）；可用氟哌啶醇清除。',
    onMobLife(ctx, _inst, _ratio, dt) {
      ctx.state.brute = Math.max(0, ctx.state.brute - 0.1 * REM * dt);
      ctx.state.burn = Math.max(0, ctx.state.burn - 0.1 * REM * dt);
    },
    overdoseProcess(ctx, inst, _ratio, dt) {
      ctx.adjustOrganDamage('brain', 0.5 * REM * dt);
      ctx.state.tox += 1 * REM * dt;
      ctx.state.drowsiness += 1 * REM * normP(inst, this) * dt;
    },
  },
  {
    id: 'heroin',
    enName: 'heroin',
    zhName: '海洛因',
    aliases: ['二乙酰吗啡', '白粉'],
    category: 'drug',
    targets: ['钝伤', '烧伤', '镇静催眠'],
    color: '#ffe669',
    ph: 6,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM, // 0.1u/s
    defaultPurity: 1,
    overdoseThreshold: 20,
    inverseChemVal: 0.25,
    inverseChemId: 'blacktar_liquid',
    isMedicine: false,
    isDrug: true,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '精炼强效阿片类毒品：继承鸦片并叠加额外止痛回血（每 tick 钝/烧各 -2.5）；过量 20u 伤脑中毒致困倦；低纯度(<25%)反相为液态黑焦油海洛因！',
    mechanicsNoteZh: '出自 modular_skyrat/morenarcotics：自身 -0.4×REM×dt + 继承父类鸦片 -0.1×REM×dt = 每 tick 治疗 2.5 钝伤与 2.5 烧伤；过量困倦随纯度缩放。',
    onMobLife(ctx, _inst, _ratio, dt) {
      ctx.state.brute = Math.max(0, ctx.state.brute - 0.5 * REM * dt);
      ctx.state.burn = Math.max(0, ctx.state.burn - 0.5 * REM * dt);
    },
    overdoseProcess(ctx, inst, _ratio, dt) {
      ctx.adjustOrganDamage('brain', 0.5 * REM * dt);
      ctx.state.tox += 1 * REM * dt;
      ctx.state.drowsiness += 1 * REM * normP(inst, this) * dt;
    },
  },
  {
    id: 'blacktar',
    enName: 'black tar heroin',
    zhName: '黑焦油海洛因',
    aliases: ['黑焦油'],
    category: 'drug',
    targets: ['毒素', '钝伤', '烧伤', '致幻/神经'],
    color: '#242423',
    ph: 8,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM, // 0.1u/s
    defaultPurity: 1,
    overdoseThreshold: 10,
    inverseChemVal: 0,
    isMedicine: false,
    isDrug: true,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '劣质黑焦油海洛因：每 tick 造成 +2.5 毒素（仅继承鸦片 -0.5 钝/烧），且过量阈值极低（10u），过量时伤脑、重中毒并致困倦！',
    mechanicsNoteZh: '出自 modular_skyrat/morenarcotics：继承鸦片基类，过量 10u 后每 tick 合计 +7.5 毒素与 +2.5 脑伤。',
    onMobLife(ctx, _inst, _ratio, dt) {
      ctx.state.tox += 0.5 * REM * dt;
      ctx.state.brute = Math.max(0, ctx.state.brute - 0.1 * REM * dt);
      ctx.state.burn = Math.max(0, ctx.state.burn - 0.1 * REM * dt);
    },
    overdoseProcess(ctx, inst, _ratio, dt) {
      ctx.adjustOrganDamage('brain', 0.5 * REM * dt);
      ctx.state.tox += 1 * REM * dt;
      ctx.state.drowsiness += 1 * REM * normP(inst, this) * dt;
    },
  },
  {
    id: 'blacktar_liquid',
    enName: 'liquid black tar heroin',
    zhName: '液态黑焦油海洛因',
    aliases: ['海洛因逆产物'],
    category: 'drug',
    targets: ['毒素', '钝伤', '烧伤', '致幻/神经'],
    color: '#242423',
    ph: 8,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM, // 0.1u/s
    defaultPurity: 1,
    overdoseThreshold: 10,
    inverseChemVal: 0,
    isMedicine: false,
    isDrug: true,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '海洛因低纯度(<25%)逆产物：药理完全继承黑焦油海洛因（每 tick +2.5 毒素、10u 极低过量阈值）。',
    mechanicsNoteZh: '出自 modular_skyrat/morenarcotics：海洛因纯度低于 25% 入体时自动反相为此液态黑焦油。',
    onMobLife(ctx, _inst, _ratio, dt) {
      ctx.state.tox += 0.5 * REM * dt;
      ctx.state.brute = Math.max(0, ctx.state.brute - 0.1 * REM * dt);
      ctx.state.burn = Math.max(0, ctx.state.burn - 0.1 * REM * dt);
    },
    overdoseProcess(ctx, inst, _ratio, dt) {
      ctx.adjustOrganDamage('brain', 0.5 * REM * dt);
      ctx.state.tox += 1 * REM * dt;
      ctx.state.drowsiness += 1 * REM * normP(inst, this) * dt;
    },
  },
  {
    id: 'pcp',
    enName: 'PCP',
    zhName: 'PCP',
    aliases: ['天使尘', '苯环利定'],
    category: 'drug',
    targets: ['耐力', '抗晕止吐', '心脏', '大脑', '致幻/神经'],
    color: '#ffea2e',
    ph: 8,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM, // 0.1u/s
    defaultPurity: 1,
    overdoseThreshold: 10,
    inverseChemVal: 0,
    isMedicine: false,
    isDrug: true,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '狂暴兴奋剂（超级浴盐）：极强免控与耐力恢复（-50/t），但过量阈值极低（10u）会反转耐力（+75/t）并猛烈伤心伤脑中毒；停药后按服用时长虚脱昏倒！',
    mechanicsNoteZh: '出自 modular_skyrat/morenarcotics：OD 10u 每 tick +10 毒素、+10 心脏、+10 大脑、+75 耐力损耗；停药瞬间按累计 15×ticks 秒数麻痹倒地。',
    onMobLife(ctx, inst, _ratio, dt) {
      ctx.state.stamina = Math.max(0, ctx.state.stamina - 10 * REM * dt);
      inst.data.pcpLifetime = ((inst.data.pcpLifetime as number) ?? 0) + 3 * REM * dt;
    },
    onMobEndMetabolize(ctx, inst) {
      const life = (inst.data.pcpLifetime as number) ?? 0;
      if (life > 0) {
        ctx.state.unconscious = true;
        ctx.addEvent(
          'danger',
          'status',
          'PCP 停药虚脱麻痹',
          `代谢结束，因累计狂暴时长陷入约 ${(life / 10).toFixed(1)} 秒麻痹倒地并脱手！`,
        );
      }
    },
    overdoseProcess(ctx, _inst, _ratio, dt) {
      ctx.state.tox += 2 * REM * dt;
      ctx.adjustOrganDamage('heart', 2 * REM * dt);
      ctx.adjustOrganDamage('brain', 2 * REM * dt);
      ctx.state.stamina = Math.min(120, ctx.state.stamina + 15 * REM * dt);
      ctx.markStaminaHit();
    },
  },
  {
    id: 'quaalude',
    enName: 'Quaalude',
    zhName: '安眠酮',
    aliases: ['甲喹酮', '忽悠药'],
    category: 'drug',
    targets: ['镇静催眠', '耐力', '致幻/神经'],
    color: '#ffe669',
    ph: 8,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM, // 0.1u/s
    defaultPurity: 1,
    overdoseThreshold: 20,
    inverseChemVal: 0,
    isMedicine: false,
    isDrug: true,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '强催眠松弛镇静剂：放松并恢复耐力（-25/t），伴随强烈眩晕、大舌头与 1%/s 软倒；过量 20u 造成脑伤（+1.25/t）、毒素（+1.25/t）与困倦！',
    mechanicsNoteZh: '出自 modular_skyrat/morenarcotics：纯度影响（过量困倦按纯度缩放）；可用氟哌啶醇清除。',
    onMobLife(ctx, _inst, _ratio, dt) {
      ctx.state.dizzy = Math.max(ctx.state.dizzy, 5 * REM * dt * 2);
      ctx.state.stamina = Math.max(0, ctx.state.stamina - 5 * REM * dt);
      if (ctx.discreteChance(1)) {
        ctx.addEvent('warn', 'status', '安眠酮松弛软倒', '强烈镇静松弛导致短暂击倒并脱手。');
      }
    },
    overdoseProcess(ctx, inst, _ratio, dt) {
      ctx.adjustOrganDamage('brain', 0.25 * REM * dt);
      ctx.state.tox += 0.25 * REM * dt;
      ctx.state.drowsiness += 0.5 * REM * normP(inst, this) * dt;
    },
  },
  {
    id: 'thc',
    enName: 'THC',
    zhName: 'THC',
    aliases: ['四氢大麻酚'],
    category: 'drug',
    targets: ['致幻/神经', '镇静催眠'],
    color: '#cfa40c',
    ph: 6,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM, // 0.1u/s
    defaultPurity: 1,
    overdoseThreshold: 30,
    inverseChemVal: 0,
    isMedicine: false,
    isDrug: true,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '大麻活性成分：引起放松、眩晕与饥饿，无直接伤害；过量 30u 仅增加轻度困倦与咳嗽（无毒伤）。',
    mechanicsNoteZh: '出自 modular_skyrat/morenarcotics：纯度影响（过量困倦按纯度缩放）；可用氟哌啶醇清除。',
    onMobLife(ctx, _inst, _ratio, dt) {
      ctx.state.dizzy = Math.max(ctx.state.dizzy, 5 * REM * dt * 2);
    },
    overdoseProcess(ctx, inst, _ratio, dt) {
      ctx.state.drowsiness += 0.2 * REM * normP(inst, this) * dt;
    },
  },
  {
    id: 'thc_concentrated',
    enName: 'Concentrated THC',
    zhName: '浓缩 THC',
    aliases: ['浓缩四氢大麻酚'],
    category: 'drug',
    targets: ['致幻/神经', '镇静催眠'],
    color: '#cfa40c',
    ph: 6,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM, // 0.1u/s
    defaultPurity: 1,
    overdoseThreshold: 30,
    inverseChemVal: 0,
    isMedicine: false,
    isDrug: true,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '浓缩形态四氢大麻酚：药理参数与 THC 一致（放松眩晕、过量 30u 仅轻度困倦无伤害）。',
    mechanicsNoteZh: '出自 modular_skyrat/morenarcotics：继承 THC 全部代谢与过量逻辑。',
    onMobLife(ctx, _inst, _ratio, dt) {
      ctx.state.dizzy = Math.max(ctx.state.dizzy, 5 * REM * dt * 2);
    },
    overdoseProcess(ctx, inst, _ratio, dt) {
      ctx.state.drowsiness += 0.2 * REM * normP(inst, this) * dt;
    },
  },
  {
    id: 'copium',
    enName: 'Copium',
    zhName: '自欺剂',
    aliases: ['精神胜利药'],
    category: 'drug',
    targets: ['抗晕止吐', '致幻/神经'],
    color: '#00ff00',
    ph: 7,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM, // 0.1u/s
    defaultPurity: 1,
    overdoseThreshold: 30,
    inverseChemVal: 0,
    isMedicine: false,
    isDrug: true,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '恶搞心理安慰剂：10%/t 概率舒缓反胃与提升情绪，无 HP 伤害；过量 30u 反而偶发反胃（5%/t）。',
    mechanicsNoteZh: '出自 modular_zzplurt/drug_reagents.dm：无数值伤害，属可被氟哌啶醇清除的违禁品。',
    overdoseStart(ctx) {
      ctx.addEvent('warn', 'overdose', '自欺剂过量', '过度自我安慰引发反胃不适。');
    },
  },

  // ==================== ACIDS (强酸家族) ====================
  makeAcidToxin({
    id: 'acid',
    enName: 'Sulfuric Acid',
    zhName: '硫酸',
    aliases: ['sacid', 'H2SO4'],
    color: '#00FF32',
    ph: 2.75,
    toxpwr: 1,
    acidpwr: 10,
    summaryZh: '基础强酸：注射瞬时最高 9 钝伤、口服最高 6 钝伤；泼洒/喷雾/贴片触发体表与衣物酸蚀（acidpwr=10），入血后造成 0.5/s 毒素伤与肝损。',
    mechanicsNoteZh: 'self_consuming=TRUE（无肝可代）；纯泼洒不入血，喷雾/贴片可入血；入血无体内持续烧伤，纯度影响毒素伤害。',
  }),
  makeAcidToxin({
    id: 'fluacid',
    enName: 'Fluorosulfuric Acid',
    zhName: '氟硫酸',
    aliases: ['氟磺酸', '超强酸'],
    color: '#5050FF',
    ph: 0,
    toxpwr: 2,
    acidpwr: 42,
    defaultPurity: REAGENT_STANDARD_PURITY,
    summaryZh: '高腐蚀超强酸：注射瞬时最高 18 钝伤、口服最高 12 钝伤；体表酸蚀极强（acidpwr=42），入血除双倍毒伤外还随周期递增持续烧伤。',
    mechanicsNoteZh: 'self_consuming=TRUE；入血额外烧伤 = 0.5×((周期-1)/15)×ratio×纯度倍率×dt，停留越久灼烧越痛。',
    extraOnMobLife(ctx, inst, ratio, dt) {
      ctx.state.burn += 0.5 * ((inst.currentCycle - 1) / 15) * ratio * normP(inst, this) * dt;
    },
  }),
  makeAcidToxin({
    id: 'nitracid',
    enName: 'Nitric Acid',
    zhName: '硝酸',
    color: '#5050FF',
    ph: 1.3,
    toxpwr: 3,
    acidpwr: 5,
    defaultPurity: REAGENT_STANDARD_PURITY,
    summaryZh: '剧毒氧化性强酸：注射瞬时最高 27 钝伤、口服最高 18 钝伤；体表酸蚀较温和（acidpwr=5），但入血后 3× 毒伤并按体内残留量持续烧伤。',
    mechanicsNoteZh: 'self_consuming=TRUE；入血额外烧伤 = 0.5×(当前残留量/10)×ratio×纯度倍率×dt，高剂量爆发烧伤极高。',
    extraOnMobLife(ctx, inst, ratio, dt) {
      ctx.state.burn += 0.5 * (inst.volume / 10) * ratio * normP(inst, this) * dt;
    },
  }),
  makeAcidToxin({
    id: 'industrial_waste',
    enName: 'Industrial Waste',
    zhName: '工业废料',
    aliases: ['矿石精炼废液'],
    color: '#1eff00',
    ph: 0,
    toxpwr: 2,
    acidpwr: 30,
    defaultPurity: REAGENT_STANDARD_PURITY,
    penetratesSkin: 'TOUCH_VAPOR',
    summaryZh: '高毒强腐蚀工业废液：泼洒与喷雾均可直接透皮入血，体表酸蚀强（acidpwr=30），入血造成 2× 毒素伤害与肝损。',
    mechanicsNoteZh: 'penetrates_skin=TOUCH|VAPOR，self_consuming=TRUE；注射最高 18 钝伤、口服最高 12 钝伤。',
  }),
  {
    id: 'bio_acid',
    enName: 'adaptive bio-acid',
    zhName: '适应性生物酸',
    aliases: ['生物酸', '变形怪酸'],
    category: 'toxin',
    targets: ['钝伤', '烧伤'],
    color: '#9455ff',
    ph: 0,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 0,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    selfConsuming: true,
    reverseMetabolism: false,
    penetratesSkin: 'TOUCH_VAPOR',
    summaryZh: '变形怪生物酸：接触即按 3×V×(1-生物防护) 造成高额烧伤并固定触发 acid_act(10, 50) 腐蚀衣物与裸露体表。',
    mechanicsNoteZh: 'toxpwr=0（入血后不造成额外毒素伤，仅偶发惨叫）；上游 penetrations_skin=TOUCH，对非变形怪目标生效。',
    exposeMob(ctx, _method, volume, _purity, _temp, touchProtection) {
      const rv = roundStep(volume, 0.1);
      ctx.state.burn += roundStep(rv * Math.max(0, 1 - touchProtection), 0.1) * 3;
      ctx.applyAcidAct(10, 50, '适应性生物酸');
    },
  },
  makeAcidToxin({
    id: 'c4_b_gone',
    enName: 'c4-b-gone',
    zhName: 'c4-b-gone',
    aliases: ['C4脱胶剂', 'C4剥离酸'],
    color: '#C6BED8',
    ph: 2.75,
    toxpwr: 1,
    acidpwr: 10,
    summaryZh: '专利酸性脱胶剂：可安全剥离附着在体表的 C4 炸药，但对人体伤害与腐蚀参数完全继承硫酸。',
    mechanicsNoteZh: '出自 modular_zubbers/plastic.dm：泼洒或喷雾时剥离体表 C4，同时照常执行硫酸酸蚀与入血毒伤。',
    extraExposeMob(ctx, method) {
      if (method === 'TOUCH' || method === 'VAPOR') {
        ctx.addEvent('info', 'status', 'C4 脱胶剂生效', '溶解体表粘合剂，若身上附着 C4 将立即脱落（同时承受硫酸腐蚀）。');
      }
    },
  }),

  // ==================== CONTACT BURN & PYROTECHNIC AGENTS ====================
  {
    id: 'hydrogen_peroxide',
    enName: 'Hydrogen Peroxide',
    zhName: '过氧化氢',
    aliases: ['双氧水', 'H2O2'],
    category: 'helper',
    targets: ['烧伤'],
    color: '#AAAAAA77',
    ph: 6.2,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '强氧化剂双氧水：泼洒或喷雾接触时造成 2×(1-生物防护) 烧伤；入血后无额外代谢伤害。',
    mechanicsNoteZh: '出自 other_reagents.dm：仅 TOUCH/VAPOR 触发接触灼伤，注射或口服无直接伤害。',
    exposeMob(ctx, method, _volume, _purity, _temp, touchProtection) {
      if (method !== 'TOUCH' && method !== 'VAPOR') return;
      const dmg = 2 * Math.max(1 - touchProtection, 0);
      if (dmg > 0) ctx.state.burn += dmg;
    },
  },
  {
    id: 'acetone_oxide',
    enName: 'Acetone Oxide',
    zhName: '过氧化丙酮',
    aliases: ['丙酮氧化物'],
    category: 'helper',
    targets: ['烧伤', '温控灭火'],
    color: '#966199',
    ph: 7,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '高活性易燃氧化物：泼洒时造成 2×(1-生物防护) 烧伤并叠加 V/10 层体表易燃火层。',
    mechanicsNoteZh: '出自 other_reagents.dm：仅 TOUCH 生效，叠加火层后若遇明火/点燃将迅速烧伤。',
    exposeMob(ctx, method, volume, _purity, _temp, touchProtection) {
      if (method !== 'TOUCH') return;
      const dmg = 2 * Math.max(1 - touchProtection, 0);
      if (dmg > 0) ctx.state.burn += dmg;
      ctx.adjustFireStacks(volume / 10);
    },
  },
  {
    id: 'fuel',
    enName: 'Welding Fuel',
    zhName: '焊接燃料',
    aliases: ['焊枪燃料', '燃料'],
    category: 'helper',
    targets: ['毒素', '温控灭火'],
    color: '#660000',
    ph: 4,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    penetratesSkin: 'NONE',
    summaryZh: '易燃工业燃料：泼洒/喷雾叠加 V/10 层火层（不自动点燃），入血后每秒造成 0.5 点毒素伤害。',
    mechanicsNoteZh: '出自 other_reagents.dm：不属 /toxin 子类（不受肝脏低剂量耐受过滤，也不伤肝）；penetrates_skin=NONE。',
    exposeMob(ctx, method, volume) {
      if (method === 'TOUCH' || method === 'VAPOR') {
        ctx.adjustFireStacks(volume / 10);
      }
    },
    onMobLife(ctx, _inst, _ratio, dt) {
      ctx.state.tox += 0.5 * dt;
    },
  },
  {
    id: 'clf3',
    enName: 'Chlorine Trifluoride',
    zhName: '三氟化氯',
    aliases: ['CLF3'],
    category: 'helper',
    targets: ['烧伤', '温控灭火'],
    color: '#FFC8C8',
    ph: 7,
    metabolizationRate: 10 * REAGENTS_METABOLISM, // 2.0u/s
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    penetratesSkin: 'NONE',
    summaryZh: '极端自燃纵火剂：任何接触/施用立即叠加 min(V/5, 10) 层火层并强制点燃；入血以 2.0u/s 极速消耗并持续叠火与灼烧。',
    mechanicsNoteZh: '出自 pyrotechnic_reagents.dm：penetrates_skin=NONE，代谢速率高达 10× 常规值。',
    exposeMob(ctx, _method, volume) {
      ctx.adjustFireStacks(Math.min(volume / 5, 10));
      ctx.igniteMob();
    },
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.adjustFireStacks(0.1 * ratio * dt);
      ctx.state.burn += 0.015 * Math.max(ctx.state.fireStacks, 1) * ratio * dt;
    },
  },
  {
    id: 'phlogiston',
    enName: 'Phlogiston',
    zhName: '燃素',
    category: 'helper',
    targets: ['烧伤', '温控灭火'],
    color: '#FA00AF',
    ph: 7,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    selfConsuming: true,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '持续纵火烧伤剂：任何接触立即叠火、灼烧并强制点燃；入血后无肝也能持续叠火(+0.5/s)并按火层造成高额体内烧伤。',
    mechanicsNoteZh: '出自 pyrotechnic_reagents.dm：self_consuming=TRUE；体内每 tick 额外烧伤 0.15×max(火层,0.15)×ratio×dt 并维持燃烧。',
    exposeMob(ctx, _method, _volume, _purity, _temp, touchProtection) {
      ctx.adjustFireStacks(1);
      ctx.state.burn += Math.max(0.3 * ctx.state.fireStacks * (1 - touchProtection), 0.3);
      ctx.igniteMob();
    },
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.adjustFireStacks(0.5 * ratio * dt);
      ctx.state.burn += 0.15 * Math.max(ctx.state.fireStacks, 0.15) * ratio * dt;
    },
  },
  {
    id: 'napalm',
    enName: 'Napalm',
    zhName: '凝固汽油',
    aliases: ['凝固汽油弹'],
    category: 'helper',
    targets: ['烧伤', '温控灭火'],
    color: '#FA00AF',
    ph: 7,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    selfConsuming: true,
    reverseMetabolism: false,
    penetratesSkin: 'NONE',
    summaryZh: '粘稠纵火燃料：泼洒/喷雾/贴片叠加 min(V/4, 20) 层火层，入血后持续叠加 +0.5/s 火层（不主动点燃，遇火即猛烈燃烧）。',
    mechanicsNoteZh: '出自 pyrotechnic_reagents.dm：self_consuming=TRUE，penetrates_skin=NONE；若患者已着火将导致火层攀升至上限。',
    exposeMob(ctx, method, volume) {
      if (method === 'TOUCH' || method === 'VAPOR' || method === 'PATCH') {
        ctx.adjustFireStacks(Math.min(volume / 4, 20));
      }
    },
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.adjustFireStacks(0.5 * ratio * dt);
    },
  },
  {
    id: 'thermite',
    enName: 'Thermite',
    zhName: '铝热剂',
    category: 'helper',
    targets: ['烧伤'],
    color: '#550000',
    ph: 7,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '工业融墙铝热剂：入血后每秒造成 0.5 点体内烧伤（每 tick 1 点烧伤），无过量阈值。',
    mechanicsNoteZh: '出自 pyrotechnic_reagents.dm：不属 /toxin 子类（不受肝脏毒素耐受过滤）。',
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.state.burn += 0.5 * ratio * dt;
    },
  },

  // ==================== TOXIN IMPURITIES (毒素逆产物) ====================
  {
    id: 'methanol',
    enName: 'Methanol',
    zhName: '甲醇',
    aliases: ['甲醛逆产物'],
    category: 'inverse',
    targets: ['眼睛'],
    color: '#aae7e4',
    ph: 7,
    metabolizationRate: 0.25 * REAGENTS_METABOLISM, // 0.05u/s
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '甲醛低纯度(<25%)逆产物：每秒造成 0.25 点有机眼部损伤，可导致失明（不额外伤肝）。',
    mechanicsNoteZh: '出自 impure_toxin_reagents.dm：liver_damage = 0，仅损伤有机眼睛。',
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.adjustOrganDamage('eyes', 0.25 * ratio * dt, undefined, true);
    },
  },
  {
    id: 'ipecacide',
    enName: 'Ipecacide',
    zhName: '吐根苷',
    aliases: ['脂解剂逆产物'],
    category: 'inverse',
    targets: ['抗晕止吐'],
    color: '#300040',
    ph: 7,
    metabolizationRate: 0.25 * REAGENTS_METABOLISM, // 0.05u/s
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '脂解剂低纯度(<25%)逆产物：入血瞬间大幅拉升厌恶值(+50)诱发强烈反胃与呕吐（不额外伤肝）。',
    mechanicsNoteZh: '出自 impure_toxin_reagents.dm：liver_damage = 0，仅在当前厌恶值 < 75 时触发 +50 厌恶。',
    onMobAdd(ctx) {
      if (ctx.state.disgust < 75) {
        ctx.state.disgust = Math.min(100, ctx.state.disgust + 50);
      }
    },
  },
  {
    id: 'rosenol',
    enName: 'Rosenol',
    zhName: '罗森诺尔',
    aliases: ['碎心者逆产物'],
    category: 'inverse',
    targets: ['致幻/神经'],
    color: '#0963ad',
    ph: 7,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM, // 0.1u/s
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '碎心者毒素低纯度(<25%)逆产物：无数值伤害，代谢期间概率强迫目标吟诗或说胡话。',
    mechanicsNoteZh: '出自 impure_toxin_reagents.dm：liver_damage = 0，纯精神娱乐性副作用。',
  },

  // ==================== REMAINING UPSTREAM TOXINS (toxin_reagents.dm) ====================
  {
    id: 'mutagen',
    enName: 'Unstable Mutagen',
    zhName: '不稳定诱变剂',
    aliases: ['诱变剂', '变异剂'],
    category: 'toxin',
    targets: ['毒素', '致幻/神经'],
    color: '#00FF00',
    ph: 2.3,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: REAGENT_STANDARD_PURITY,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 0,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '诱发随机基因突变的致畸毒剂：注射/口服/贴片必定诱变（泼洒/喷雾按剂量与防护判定），入血每秒 0.25 毒素伤。',
    mechanicsNoteZh: 'toxpwr=0（不触发毒素伤肝）；基因突变以事件日志记录，可用突变酮清除负面突变。',
    exposeMob(ctx, method, volume, _purity, _temp, touchProtection) {
      if (method === 'PATCH' || method === 'INGEST' || method === 'INJECT' || method === 'IV_DRIP') {
        ctx.addEvent('warn', 'status', '不稳定诱变剂诱发突变', '目标暴露于诱变剂，基因发生随机突变（98% 负面 / 2% 正面）。');
      } else if (method === 'VAPOR' || method === 'TOUCH') {
        const pct = Math.min(volume, 100) * Math.max(0, 1 - touchProtection);
        if (ctx.rngMode === 'expected' ? pct >= 50 : ctx.rng() * 100 < pct) {
          ctx.addEvent('warn', 'status', '不稳定诱变剂诱发突变', `体表透皮诱变触发（概率 ${pct.toFixed(0)}%），基因发生随机突变。`);
        }
      }
    },
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.state.tox += 0.25 * dt * ratio;
    },
  },
  {
    id: 'plasma',
    enName: 'Plasma',
    zhName: '等离子',
    aliases: ['等离子体', '液态等离子'],
    category: 'toxin',
    targets: ['毒素', '温控灭火'],
    color: '#8228A0',
    ph: 4,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 3,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'NONE',
    summaryZh: '剧毒易燃液态等离子：泼洒/喷雾叠加 V/5 层火层；入血每秒 1.5 毒素伤并重创肝脏，且会快速消耗体内肾上腺素（-1u/s）。',
    mechanicsNoteZh: 'penetrates_skin=NONE；toxpwr=3，按纯度缩放；与肾上腺素同时存在时加速清除肾上腺素。',
    exposeMob(ctx, method, volume) {
      if (method === 'TOUCH' || method === 'VAPOR') {
        ctx.adjustFireStacks(volume / 5);
      }
    },
    onMobLife(ctx, inst, ratio, dt) {
      applyBaseToxinLife(ctx, inst, this, ratio, dt);
      if (ctx.getBloodReagent('epinephrine')) {
        ctx.removeBloodReagent('epinephrine', 1 * ratio * dt);
      }
    },
  },
  {
    id: 'hot_ice',
    enName: 'Hot Ice Slush',
    zhName: '热冰沙冰',
    aliases: ['冻结等离子'],
    category: 'toxin',
    targets: ['毒素', '温控灭火'],
    color: '#724cb8',
    ph: 7,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 3,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '冻结态等离子毒素：入血造成 3× 毒素伤害、消耗体内肾上腺素（-1u/s），并将体表与核心温拉回正常体温（-5.25K/s，下限正常温）。',
    mechanicsNoteZh: 'toxpwr=3，纯度影响毒素伤害；降温下限为正常体温（310.15K），不会造成冻伤。',
    onMobLife(ctx, inst, ratio, dt) {
      applyBaseToxinLife(ctx, inst, this, ratio, dt);
      if (ctx.getBloodReagent('epinephrine')) {
        ctx.removeBloodReagent('epinephrine', 1 * ratio * dt);
      }
      const cool = 3.5 * TEMPERATURE_DAMAGE_COEFFICIENT * ratio * dt;
      if (ctx.state.bodyTemp > BODYTEMP_NORMAL) {
        ctx.state.bodyTemp = Math.max(BODYTEMP_NORMAL, ctx.state.bodyTemp - cool);
      }
      if (ctx.state.coreTemp > BODYTEMP_NORMAL) {
        ctx.state.coreTemp = Math.max(BODYTEMP_NORMAL, ctx.state.coreTemp - cool);
      }
    },
  },
  {
    id: 'carnivorousblood',
    enName: 'Carnivorous Blood',
    zhName: '食肉之血',
    aliases: ['噬血剂'],
    category: 'toxin',
    targets: ['补血'],
    color: '#C80000',
    ph: 7.4,
    metabolizationRate: 1.5 * REAGENTS_METABOLISM, // 0.3u/s
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 0,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    selfConsuming: true,
    deadProcess: true,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '活体/死体均可生效的噬血生物剂：每秒吞噬 2u 血液（死后翻倍至 4u/s；若匹配 DNA 则再 ×3），无肝照常消耗。',
    mechanicsNoteZh: 'self_consuming=TRUE，deadProcess=TRUE；失血耗尽时自动清除，不直接造成毒素伤。',
    onMobLife(ctx, inst, _ratio, dt) {
      if (ctx.state.bloodVolume <= 0) {
        inst.volume = 0;
        return;
      }
      const mult = ctx.state.stat === 'DEAD' ? 2 : 1;
      ctx.state.bloodVolume = Math.max(0, ctx.state.bloodVolume - 2 * mult * dt);
    },
    onMobDead(ctx, inst, _ratio, dt) {
      if (ctx.state.bloodVolume <= 0) {
        inst.volume = 0;
        return;
      }
      ctx.state.bloodVolume = Math.max(0, ctx.state.bloodVolume - 4 * dt);
    },
  },
  {
    id: 'slimejelly',
    enName: 'Slime Jelly',
    zhName: '史莱姆果冻',
    category: 'toxin',
    targets: ['毒素', '钝伤'],
    color: '#a6959d',
    ph: 10,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 0,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '高风险双刃毒素：每秒 5% 概率爆发 20–60 点剧毒伤害；未触发毒伤时每秒 23% 概率治疗 5 点钝伤。',
    mechanicsNoteZh: 'toxpwr=0（不按常规伤肝公式扣肝）；纯随机赌命式效应，期望模式按概率权重折算。',
    onMobLife(ctx, _inst, ratio) {
      const pTox = ctx.chance(5);
      if (ctx.rngMode === 'expected') {
        ctx.state.tox += 40 * ratio * pTox;
        const pHeal = (1 - pTox) * ctx.chance(23);
        ctx.state.brute = Math.max(0, ctx.state.brute - 5 * pHeal);
      } else if (pTox > 0) {
        ctx.state.tox += ctx.randRange(20, 60) * ratio;
      } else if (ctx.chance(23) > 0) {
        ctx.state.brute = Math.max(0, ctx.state.brute - 5);
      }
    },
  },
  makeSimpleToxin({
    id: 'carpotoxin',
    enName: 'Carpotoxin',
    zhName: '鲤毒素',
    aliases: ['太空鲤鱼毒'],
    color: '#003333',
    ph: 12,
    toxpwr: 1,
    silentToxin: true,
    summaryZh: '太空鲤鱼神经毒：每秒造成 0.5 点毒素伤害（每 tick 1 tox）与肝脏损伤，无肝脏痛觉提示。',
    mechanicsNoteZh: 'silent_toxin=TRUE，标准毒素代谢与肝脏耐受过滤。',
  }),
  {
    id: 'ghoulpowder',
    enName: 'Ghoul Powder',
    zhName: '食尸鬼粉末',
    category: 'toxin',
    targets: ['毒素', '窒息', '致幻/神经'],
    color: '#664700',
    ph: 14.5,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: REAGENT_STANDARD_PURITY,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 0.8,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_FAKEDEATH'],
    summaryZh: '活体假死毒素：赋予目标「假死」检测状态但保持清醒行动，同时每秒造成 0.4 毒素伤（受纯度缩放）与 0.5 窒息伤。',
    mechanicsNoteZh: '默认纯度 75%；toxpwr=0.8 按 纯度/75% 缩放，窒息伤固定 0.5×ratio×dt。',
    onMobLife(ctx, inst, ratio, dt) {
      applyBaseToxinLife(ctx, inst, this, ratio, dt);
      ctx.state.oxy += 0.5 * ratio * dt;
    },
  },
  {
    id: 'mindbreaker_fish',
    enName: 'Jellyfish Hallucinogen',
    zhName: '水母致幻剂',
    category: 'toxin',
    targets: ['致幻/神经'],
    color: '#B31008',
    ph: 11,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: REAGENT_STANDARD_PURITY,
    overdoseThreshold: 0,
    inverseChemVal: 0.25,
    inverseChemId: 'rosenol',
    isMedicine: false,
    isToxin: true,
    toxpwr: 0,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_RDS_SUPPRESSED'],
    summaryZh: '水母来源的碎心者子类：致幻效果与碎心者毒素一致，但遇煎烤烹饪会立刻分解失效。',
    mechanicsNoteZh: '继承 mindbreaker：低纯度(<25%)转为罗森诺尔，体内无数值伤害。',
  },
  {
    id: 'plantbgone',
    enName: 'Plant-B-Gone',
    zhName: 'Plant-B-Gone',
    aliases: ['除植物剂', '植物杀手'],
    category: 'toxin',
    targets: ['毒素'],
    color: '#49002E',
    ph: 2.7,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 1,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'NONE',
    summaryZh: '农用除植物毒剂：喷雾（VAPOR）命中未戴面罩目标时立即造成 min(0.4×V, 10) 毒素伤；入血后每秒 0.5 毒素伤。',
    mechanicsNoteZh: 'penetrates_skin=NONE；详细穿衣模式下头部无遮挡时触发喷雾吸入毒伤（简化模式生物防护<50%触发）。',
    exposeMob(ctx, method, volume) {
      if (method === 'VAPOR' && !ctx.hasHeadCover()) {
        ctx.state.tox += Math.min(roundStep(0.4 * volume, 0.1), 10);
      }
    },
    onMobLife(ctx, inst, ratio, dt) {
      applyBaseToxinLife(ctx, inst, this, ratio, dt);
    },
  },
  {
    id: 'weedkiller',
    enName: 'Weed Killer',
    zhName: '除草剂',
    category: 'toxin',
    targets: ['毒素'],
    color: '#4B004B',
    ph: 3,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 1,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'NONE',
    summaryZh: '除植物剂子类：对人体机制与 Plant-B-Gone 相同（无面罩喷雾瞬时最高 10 毒伤 + 入血 0.5/s 毒伤）。',
    mechanicsNoteZh: 'penetrates_skin=NONE；对杂草与植物生物倍率翻倍，对有机人类同 Plant-B-Gone。',
    exposeMob(ctx, method, volume) {
      if (method === 'VAPOR' && !ctx.hasHeadCover()) {
        ctx.state.tox += Math.min(roundStep(0.4 * volume, 0.1), 10);
      }
    },
    onMobLife(ctx, inst, ratio, dt) {
      applyBaseToxinLife(ctx, inst, this, ratio, dt);
    },
  },
  makeSimpleToxin({
    id: 'pestkiller',
    enName: 'Pest Killer',
    zhName: '杀虫剂',
    color: '#4B004B',
    ph: 3.2,
    toxpwr: 1,
    summaryZh: '农用杀虫剂：对有机人类造成标准 1× 毒素伤害（0.5/s）与肝损，对虫类生物额外造成双倍毒伤。',
    mechanicsNoteZh: '本模拟器默认目标为有机人类，不触发仅限 MOB_BUG 的额外虫毒段。',
  }),
  makeSimpleToxin({
    id: 'pestkiller_organic',
    enName: 'Natural Pest Killer',
    zhName: '天然害虫杀手',
    aliases: ['天然杀虫剂'],
    color: '#4b2400',
    ph: 3.2,
    toxpwr: 1,
    summaryZh: '有机杀虫剂：对植物毒副作用更低，但对有机人类入血伤害与常规杀虫剂一致（toxpwr=1）。',
    mechanicsNoteZh: '继承 pestkiller，人类入血后 0.5/s 毒素伤与肝损。',
  }),
  {
    id: 'spore',
    enName: 'Spore Toxin',
    zhName: '孢子毒素',
    category: 'toxin',
    targets: ['毒素', '眼睛'],
    color: '#9ACD32',
    ph: 11,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 1,
    liverDamageMultiplier: 0.7,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '畸变体孢子毒：入血每秒 0.5 毒素伤（肝损倍率 0.7×）并持续诱发视线模糊（3s/t）。',
    mechanicsNoteZh: '吸入路径在游戏内还会概率引发剧烈咳嗽与 1s 眩晕；纯度影响毒素伤害。',
    onMobLife(ctx, inst, ratio, dt) {
      applyBaseToxinLife(ctx, inst, this, ratio, dt);
      ctx.state.eyeBlur = Math.max(ctx.state.eyeBlur, 3 * ratio * dt);
    },
  },
  {
    id: 'spore_burning',
    enName: 'Burning Spore Toxin',
    zhName: '燃烧孢子毒素',
    category: 'toxin',
    targets: ['毒素', '烧伤', '温控灭火'],
    color: '#9ACD32',
    ph: 13,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 0.5,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '自燃孢子毒素：入血每秒造成 0.25 毒素伤，同时每秒叠加 +1 层火层并强制点燃目标体表！',
    mechanicsNoteZh: 'toxpwr=0.5；体内存在期间反复点燃，需及时灭火并清毒。',
    onMobLife(ctx, inst, ratio, dt) {
      applyBaseToxinLife(ctx, inst, this, ratio, dt);
      ctx.adjustFireStacks(1 * ratio * dt);
      ctx.igniteMob();
    },
  },
  {
    id: 'fakebeer',
    enName: 'B33r',
    zhName: 'B33r',
    aliases: ['假啤酒'],
    category: 'toxin',
    targets: ['镇静催眠', '毒素'],
    color: '#664300',
    ph: 2,
    metabolizationRate: 1.5 * REAGENTS_METABOLISM, // 0.3u/s
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 1.5,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '伪装成啤酒的速效安眠毒剂：第 2 周期起即强力催眠，同时附带基础毒素伤（toxpwr=1.5）；≥52t 起叠加递增剧毒！',
    mechanicsNoteZh: '代谢速率 0.3u/s（1.5×）；继承 toxin 基类 toxpwr=1.5，纯度影响基础毒伤；≥52t 额外 +0.34×(周期-50)×ratio×dt。',
    onMobLife(ctx, inst, ratio, dt) {
      applyBaseToxinLife(ctx, inst, this, ratio, dt);
      if (inst.currentCycle >= 2) {
        ctx.state.sleeping = Math.max(ctx.state.sleeping, 1.334 * ratio * dt);
      }
      if (inst.currentCycle >= 52) {
        ctx.state.tox += 0.34 * (inst.currentCycle - 50) * ratio * dt;
      }
    },
  },
  makeSimpleToxin({
    id: 'coffeepowder',
    enName: 'Coffee Grounds',
    zhName: '咖啡渣',
    aliases: ['咖啡粉'],
    color: '#5B2E0D',
    ph: 4.2,
    toxpwr: 0.5,
    metabolizedTraits: ['TRAIT_STIMULATED'],
    targets: ['毒素', '促醒清醒'],
    summaryZh: '未冲泡的干咖啡渣：入血赋予兴奋激活特性，同时造成轻微毒素伤害（0.25/s）。',
    mechanicsNoteZh: 'toxpwr=0.5，超过肝脏 3u 耐受后开始缓慢造成毒素伤与肝损。',
  }),
  makeSimpleToxin({
    id: 'teapowder',
    enName: 'Ground Tea Leaves',
    zhName: '研磨茶叶',
    aliases: ['茶叶粉'],
    color: '#7F8400',
    ph: 4.9,
    toxpwr: 0.1,
    metabolizedTraits: ['TRAIT_STIMULATED'],
    targets: ['毒素', '促醒清醒'],
    summaryZh: '干茶叶末：入血赋予兴奋激活特性，附带极轻微毒素伤害（0.05/s）。',
    mechanicsNoteZh: 'toxpwr=0.1，小剂量可被健康有机肝直接过滤。',
  }),
  makeSimpleToxin({
    id: 'mushroom_powder',
    enName: 'Mushroom Powder',
    zhName: '蘑菇粉',
    color: '#67423A',
    ph: 8.0,
    toxpwr: 0.1,
    summaryZh: '干蘑菇粉末：泡茶原料，直接入血造成极轻微毒素伤害（0.05/s）。',
    mechanicsNoteZh: 'toxpwr=0.1，小剂量会被有机肝无伤滤除。',
  }),
  {
    id: 'mutetoxin',
    enName: 'Mute Toxin',
    zhName: '沉默毒素',
    aliases: ['禁言毒药'],
    category: 'toxin',
    targets: ['致幻/神经'],
    color: '#F0F8FF',
    ph: 12.2,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: REAGENT_STANDARD_PURITY,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 0,
    silentToxin: true,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '非致命失声神经毒：代谢期间持续封锁目标发声能力（约 6s×纯度/tick），不造成 HP 伤害。',
    mechanicsNoteZh: 'toxpwr=0，silent_toxin=TRUE；默认纯度 75%，沉默时长按 纯度/75% 缩放。',
    onMobMetabolize(ctx) {
      ctx.addEvent('warn', 'status', '沉默毒素生效', '目标声带受抑制，进入持续失声沉默状态。');
    },
  },
  {
    id: 'staminatoxin',
    enName: 'Tirizene',
    zhName: '蒂利嗪',
    aliases: ['耐力毒素', '疲劳毒'],
    category: 'toxin',
    targets: ['耐力'],
    color: '#6E2828',
    ph: 7,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 0,
    silentToxin: true,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '非致命强力耐力击倒毒：初段每 tick 造成 15 点耐力损耗并逐周期递减至 3 点，同时锁死耐力自然恢复计时器！',
    mechanicsNoteZh: 'toxpwr=0；每周期 data 从 15 递减 1 至下限 3，耐力损 = 0.5×data×ratio×dt 并持续刷新耐力重置计时。',
    onMobLife(ctx, inst, ratio, dt) {
      const power = typeof inst.data.power === 'number' ? inst.data.power : 15;
      ctx.state.stamina = Math.min(MAX_STAMINA, ctx.state.stamina + 0.5 * power * ratio * dt);
      ctx.markStaminaHit();
      inst.data.power = Math.max(power - 1, 3);
    },
  },
  {
    id: 'polonium',
    enName: 'Polonium',
    zhName: '钋',
    aliases: ['钋-210', '放射性毒药'],
    category: 'toxin',
    targets: ['辐射', '毒素'],
    color: '#787878',
    ph: 7,
    metabolizationRate: 0.125 * REAGENTS_METABOLISM, // 0.025u/s
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 0,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '极慢代谢强放射性毒剂（0.025u/s）：接触或入血概率直接令目标受辐射；一旦处于受辐射态，每秒额外追加 4 点毒素伤！',
    mechanicsNoteZh: 'toxpwr=0；未辐射时按 min(残留量/5, 3)%/s 概率引发持续辐射，受辐射期间即使有防辐药，钋本身仍按 4×ratio×dt 产毒。',
    exposeMob(ctx, method, volume) {
      if ((method !== 'TOUCH' && method !== 'VAPOR') || ctx.hasRadProtection() || ctx.state.irradiated) return;
      const chancePct = Math.min(volume * 3, 60);
      if (ctx.rngMode === 'expected' ? chancePct >= 50 : ctx.rng() * 100 < chancePct) {
        ctx.state.irradiated = true;
        ctx.addEvent('danger', 'status', '钋接触引发辐射感染', `无防辐射装备接触 ${volume.toFixed(1)}u 钋，目标进入受辐射状态！`);
      }
    },
    onMobLife(ctx, inst, ratio, dt) {
      if (!ctx.state.irradiated) {
        const p = Math.min(inst.volume / 5, 3);
        if (ctx.discreteChance(p)) {
          ctx.state.irradiated = true;
          ctx.addEvent('danger', 'status', '体内钋引发辐射感染', '体内放射性钋触发持续辐射状态，后续周期开始高额产毒！');
        }
      } else {
        ctx.state.tox += 4 * ratio * dt;
      }
    },
  },
  {
    id: 'formaldehyde',
    enName: 'Formaldehyde',
    zhName: '甲醛',
    aliases: ['防腐剂', '福尔马林'],
    category: 'toxin',
    targets: ['毒素'],
    color: '#B4004B',
    ph: 2.0,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM, // 0.1u/s
    defaultPurity: REAGENT_STANDARD_PURITY,
    overdoseThreshold: 0,
    inverseChemVal: 0.25,
    inverseChemId: 'methanol',
    isMedicine: false,
    isToxin: true,
    toxpwr: 1,
    silentToxin: true,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '防腐缓代谢弱毒剂：每秒 0.5 毒素伤，且每秒 2.5% 概率衰变生成 5–15u 组胺！低纯度(<25%)转为伤眼甲醇。',
    mechanicsNoteZh: 'metabolization_rate=0.1u/s（0.5×）；silent_toxin=TRUE；衰变产组胺有引发组胺过量(30u)的连锁风险。',
    onMobLife(ctx, inst, ratio, dt) {
      const p = ctx.chance(2.5);
      if (p > 0) {
        const histAmt = ctx.rngMode === 'expected' ? 10 * p : (ctx.rng() < 0.5 ? 5 : 15);
        ctx.addBloodReagent('histamine', histAmt, 1, ctx.state.chemTemp, true);
        inst.volume = Math.max(0, inst.volume - 2.4 * ratio * dt * p);
      }
      applyBaseToxinLife(ctx, inst, this, ratio, dt);
    },
  },
  {
    id: 'venom',
    enName: 'Venom',
    zhName: '毒液',
    aliases: ['猛毒'],
    category: 'toxin',
    targets: ['钝伤', '毒素'],
    color: '#F0FFF0',
    ph: 7,
    metabolizationRate: 0.25 * REAGENTS_METABOLISM, // 0.05u/s
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 0,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '剂量滚雪球型烈性毒液：钝伤（0.6×存量/s）与毒伤（toxpwr=0.1×存量）均随体内残留量放大，且每秒 8% 概率衰变产组胺。',
    mechanicsNoteZh: 'metabolization_rate=0.05u/s；高剂量存量时爆发极高钝伤+毒素伤+肝损，应尽快清血并防组胺过量。',
    onMobLife(ctx, inst, ratio, dt) {
      const dynToxpwr = 0.1 * inst.volume;
      inst.data.toxpwr = dynToxpwr;
      ctx.state.brute += 2 * (0.3 * inst.volume) * ratio * dt;
      const p = ctx.chance(8);
      if (ctx.rngMode === 'expected') {
        ctx.addBloodReagent('histamine', 7.5 * p, 1, ctx.state.chemTemp, true);
        inst.volume = Math.max(0, inst.volume - 1.1 * p);
        applyBaseToxinLife(ctx, inst, this, ratio * (1 - p), dt, dynToxpwr);
      } else if (p > 0) {
        ctx.addBloodReagent('histamine', ctx.rng() < 0.5 ? 5 : 10, 1, ctx.state.chemTemp, true);
        inst.volume = Math.max(0, inst.volume - 1.1);
      } else {
        applyBaseToxinLife(ctx, inst, this, ratio, dt, dynToxpwr);
      }
    },
  },
  {
    id: 'cyanide',
    enName: 'Cyanide',
    zhName: '氰化物',
    aliases: ['氰化钾', '氢氰酸'],
    category: 'toxin',
    targets: ['毒素', '窒息'],
    color: '#00B4FF',
    ph: 9.3,
    metabolizationRate: 0.125 * REAGENTS_METABOLISM, // 0.025u/s
    defaultPurity: REAGENT_STANDARD_PURITY,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 1.25,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '经典极慢代谢暗杀毒药（0.025u/s）：持续毒素伤（toxpwr=1.25），附带每秒 2.5% 失呼吸与 4% 突发 8 点剧毒+眩晕。',
    mechanicsNoteZh: '默认纯度 75%；基础毒伤与突发 8 点毒伤均按 纯度/75% 缩放（满纯 ×1.33），单 1u 可残留 40 秒。',
    onMobLife(ctx, inst, ratio, dt) {
      applyBaseToxinLife(ctx, inst, this, ratio, dt);
      const pBreath = ctx.chance(2.5);
      if (pBreath > 0) ctx.state.losebreath += 1 * pBreath;
      const pBurst = ctx.chance(4);
      if (pBurst > 0) {
        ctx.state.tox += 8 * normP(inst, this) * ratio * pBurst;
      }
    },
  },
  makeSimpleToxin({
    id: 'bad_food',
    enName: 'Bad Food',
    zhName: '坏食物',
    aliases: ['黑暗料理'],
    color: '#d6d6d8',
    ph: 7,
    toxpwr: 0.5,
    rateMult: 0.25,
    summaryZh: '劣质料理毒素：极慢代谢（0.05u/s），持续造成缓慢毒素伤（toxpwr=0.5）与肝损。',
    mechanicsNoteZh: 'metabolization_rate=0.05u/s（0.25×），受 METABOLIZE_FREE_CONSTANT 修正，实际每秒仍为 0.25 tox/s。',
  }),
  {
    id: 'itching_powder',
    enName: 'Itching Powder',
    zhName: '瘙痒粉',
    aliases: ['痒痒粉'],
    category: 'toxin',
    targets: ['钝伤', '毒素'],
    color: '#C8C8C8',
    ph: 7,
    metabolizationRate: 0.4 * REAGENTS_METABOLISM, // 0.08u/s
    defaultPurity: REAGENT_STANDARD_PURITY,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 0,
    silentToxin: true,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'TOUCH_VAPOR',
    summaryZh: '接触透皮骚扰粉剂：泼洒与喷雾均可透皮入血，诱发反复抓挠（每 tick 3 次 8%/s 判定各 0.25 钝伤）并有 1.5%/s 概率衰变产 1–3u 组胺。',
    mechanicsNoteZh: 'penetrates_skin=TOUCH|VAPOR；toxpwr=0，silent_toxin=TRUE。',
    onMobLife(ctx, inst, ratio) {
      for (let i = 0; i < 3; i++) {
        const pScratch = ctx.chance(8);
        if (pScratch > 0) {
          ctx.state.brute += 0.25 * ratio * pScratch;
        }
      }
      const pHist = ctx.chance(1.5);
      if (pHist > 0) {
        const histAmt = ctx.rngMode === 'expected' ? 2 * pHist : ctx.randRange(1, 3);
        ctx.addBloodReagent('histamine', histAmt, 1, ctx.state.chemTemp, true);
        inst.volume = Math.max(0, inst.volume - 1.2 * pHist);
      }
    },
  },
  {
    id: 'initropidril',
    enName: 'Initropidril',
    zhName: '伊尼曲匹得',
    aliases: ['骤停毒药'],
    category: 'toxin',
    targets: ['毒素', '窒息', '心脏'],
    color: '#7F10C0',
    ph: 7,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM, // 0.1u/s
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 2.5,
    silentToxin: true,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '致命暗杀复合毒剂：2.5× 高毒伤并重创肝脏，且每秒 13% 概率随机触发「瘫痪 6s / 重度窒息(+10失呼吸+10~50窒息) / 直接心脏骤停」！',
    mechanicsNoteZh: 'metabolization_rate=0.1u/s；silent_toxin=TRUE；已骤停时第三分支改为追加 +10 失呼吸与 5–25 窒息伤。',
    onMobLife(ctx, inst, ratio, dt) {
      applyBaseToxinLife(ctx, inst, this, ratio, dt);
      const p = ctx.chance(13);
      if (p <= 0) return;
      if (ctx.rngMode === 'expected') {
        const share = p / 3;
        // Branch 2: losebreath +10, oxy + 2 * avg(5,25) * ratio * dt
        ctx.state.losebreath += 10 * share;
        ctx.state.oxy += 2 * 15 * ratio * dt * share;
        // Branch 3: heart attack (or oxy if already heartAttack)
        if (!ctx.state.heartAttack) {
          ctx.state.heartAttack = true;
          ctx.addEvent('danger', 'organ', '伊尼曲匹得诱发心脏骤停！', '毒素触发心律崩溃，心脏停止搏动！需除颤或强心稳心。');
        } else {
          ctx.state.losebreath += 10 * share;
          ctx.state.oxy += 15 * share;
        }
      } else {
        const pick = Math.floor(ctx.rng() * 3) + 1;
        if (pick === 1) {
          ctx.addEvent('warn', 'status', '伊尼曲匹得诱发瘫痪', '毒素引起全身神经阻滞（瘫痪 6s）。');
        } else if (pick === 2) {
          ctx.state.losebreath += 10;
          ctx.state.oxy += 2 * ctx.randRange(5, 25) * ratio * dt;
        } else {
          if (!ctx.state.heartAttack && !ctx.state.traits.has('TRAIT_STABLEHEART')) {
            ctx.state.heartAttack = true;
            ctx.addEvent('danger', 'organ', '伊尼曲匹得诱发心脏骤停！', '毒素直接诱发急性心脏骤停！');
          } else {
            ctx.state.losebreath += 10;
            ctx.state.oxy += ctx.randRange(5, 25);
          }
        }
      }
    },
  },
  {
    id: 'pancuronium',
    enName: 'Pancuronium',
    zhName: '泮库溴铵',
    aliases: ['肌松毒药', '无味麻痹毒'],
    category: 'toxin',
    targets: ['窒息', '致幻/神经'],
    color: '#195096',
    ph: 7,
    metabolizationRate: 0.25 * REAGENTS_METABOLISM, // 0.05u/s
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 0,
    silentToxin: true,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '无味无痛神经肌肉阻滞剂（0.05u/s）：第 11 周期起持续强控瘫痪（8s/tick），且每秒 10% 概率引发呼吸肌麻痹（+4 失呼吸）。',
    mechanicsNoteZh: 'toxpwr=0，silent_toxin=TRUE；taste_mult=0（口服无味），常用于隐蔽制服或窒息暗杀。',
    onMobLife(ctx, inst) {
      if (inst.currentCycle === 11) {
        ctx.addEvent('danger', 'status', '泮库溴铵强效肌松生效', '周期 >10，目标肌肉完全麻痹失能（持续眩晕控制）。');
      }
      const p = ctx.chance(10);
      if (p > 0) {
        ctx.state.losebreath += 4 * p;
      }
    },
  },
  {
    id: 'sodium_thiopental',
    enName: 'Sodium Thiopental',
    zhName: '硫喷妥钠',
    aliases: ['吐真剂', '麻醉毒'],
    category: 'toxin',
    targets: ['镇静催眠', '耐力'],
    color: '#99CCFF',
    ph: 7,
    metabolizationRate: 0.75 * REAGENTS_METABOLISM, // 0.15u/s
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 0,
    silentToxin: true,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    addedTraits: ['TRAIT_ANTICONVULSANT'],
    summaryZh: '巴比妥类强效麻醉剂（0.15u/s）：持续轻微消耗耐力（0.67/s），第 11 周期起令目标昏睡（2.67s/s），同时赋予抗惊厥特性。',
    mechanicsNoteZh: 'toxpwr=0，silent_toxin=TRUE；无直接 HP 伤害，属于非致命强控麻醉毒。',
    onMobLife(ctx, inst, ratio, dt) {
      if (inst.currentCycle > 10) {
        ctx.state.sleeping = Math.max(ctx.state.sleeping, 2.667 * ratio * dt);
      }
      ctx.state.stamina = Math.min(MAX_STAMINA, ctx.state.stamina + 0.67 * ratio * dt);
      ctx.markStaminaHit();
    },
  },
  {
    id: 'sulfonal',
    enName: 'Sulfonal',
    zhName: '索佛那',
    aliases: ['隐蔽安眠毒'],
    category: 'toxin',
    targets: ['镇静催眠', '毒素'],
    color: '#7DC3A0',
    ph: 6,
    metabolizationRate: 0.125 * REAGENTS_METABOLISM, // 0.025u/s
    defaultPurity: REAGENT_STANDARD_PURITY,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 0.5,
    silentToxin: true,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '极慢代谢隐蔽催眠毒（0.025u/s）：前期仅造成轻微毒素伤（0.25/s），第 23 周期起强效持续昏睡（16s×纯度/s）。',
    mechanicsNoteZh: '默认纯度 75%，silent_toxin=TRUE；基础毒伤与昏睡时长均按 纯度/75% 缩放。',
    onMobLife(ctx, inst, ratio, dt) {
      applyBaseToxinLife(ctx, inst, this, ratio, dt);
      if (inst.currentCycle > 22) {
        ctx.state.sleeping = Math.max(ctx.state.sleeping, 16 * normP(inst, this) * ratio * dt);
      }
    },
  },
  {
    id: 'amanitin',
    enName: 'Amanitin',
    zhName: '鹅膏蕈氨酸',
    aliases: ['延时剧毒', '毒伞肽'],
    category: 'toxin',
    targets: ['毒素'],
    color: '#FFFFFF',
    ph: 7,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM, // 0.1u/s
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 0,
    silentToxin: true,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '潜伏爆发型剧毒（0.1u/s）：代谢期间表面零伤害，但在体内每秒暗中蓄积 6 点毒伤（每 1u 蓄积 60 毒伤），完全排空瞬间一次性引爆！',
    mechanicsNoteZh: 'toxpwr=0，silent_toxin=TRUE；必须尽早用解毒/清血药清除以减少蓄积时长，切忌等到自然排空。',
    onMobLife(_ctx, inst, ratio, dt) {
      const acc = typeof inst.data.delayedTox === 'number' ? inst.data.delayedTox : 0;
      inst.data.delayedTox = acc + 6 * ratio * dt;
    },
    onMobDelete(ctx, inst) {
      const burst = typeof inst.data.delayedTox === 'number' ? inst.data.delayedTox : 0;
      if (burst > 0) {
        ctx.state.tox += burst;
        ctx.addEvent(
          'danger',
          'vital',
          '鹅膏蕈氨酸延迟毒素爆发！',
          `鹅膏蕈氨酸完全清除瞬间一次性引爆 ${burst.toFixed(1)} 点毒素伤害！`,
        );
      }
    },
  },
  {
    id: 'lipolicide',
    enName: 'Lipolicide',
    zhName: '脂解剂',
    aliases: ['溶脂毒', '减肥毒'],
    category: 'toxin',
    targets: ['毒素'],
    color: '#F0FFF0',
    ph: 6,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM, // 0.1u/s
    defaultPurity: REAGENT_STANDARD_PURITY,
    overdoseThreshold: 0,
    inverseChemVal: 0.25,
    inverseChemId: 'ipecacide',
    isMedicine: false,
    isToxin: true,
    toxpwr: 0,
    silentToxin: true,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '极速燃脂毒素（0.1u/s）：持续消耗营养值，目标处于饥饿状态（代谢效率 ≤0.8x）时每秒造成 1 点毒素伤；低纯度(<25%)转为吐根苷。',
    mechanicsNoteZh: 'toxpwr=0，silent_toxin=TRUE；本模拟器以「饱食代谢效率 ≤0.8x（饥饿）」近似饥饿产毒条件。',
    onMobLife(ctx, _inst, ratio, dt) {
      if (ctx.state.metabolismEfficiency <= 0.8) {
        ctx.state.tox += 1 * ratio * dt;
      }
    },
  },
  {
    id: 'coniine',
    enName: 'Coniine',
    zhName: '毒芹碱',
    aliases: ['毒芹素'],
    category: 'toxin',
    targets: ['毒素', '窒息'],
    color: '#7DC3A0',
    ph: 7,
    metabolizationRate: 0.06 * REAGENTS_METABOLISM, // 0.012u/s
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 1.75,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '超慢代谢窒息毒药（0.012u/s，1u 持续 83s）：每秒 0.875 毒素伤并迅速将失呼吸层数顶满至 5，令目标持续缺氧窒息！',
    mechanicsNoteZh: 'toxpwr=1.75（纯度缩放）+ 失呼吸强制补至 5 层；极难自然排空，需尽快使用清血/氨化汞。',
    onMobLife(ctx, inst, ratio, dt) {
      applyBaseToxinLife(ctx, inst, this, ratio, dt);
      if (ctx.state.losebreath < 5) {
        ctx.state.losebreath = Math.min(ctx.state.losebreath + 41.67 * ratio * dt, 5);
      }
    },
  },
  {
    id: 'spewium',
    enName: 'Spewium',
    zhName: '喷吐素',
    aliases: ['催吐毒'],
    category: 'toxin',
    targets: ['清毒清除', '抗晕止吐'],
    color: '#2f6617',
    ph: 7,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 29,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 0,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '剧烈催吐毒剂：第 12 周期起高频呕吐（清胃并每次额外排出血液其他毒素 0.5u/s，10% 吐血）；过量 29u 且 >33t 甚至呕出内脏！',
    mechanicsNoteZh: 'toxpwr=0；过量阈值 29u，>33t 时每秒 7.5% 概率触发呕血与器官脱出（本模拟器以失血与危险事件提示）。',
    onMobLife(ctx, inst, ratio, dt) {
      if (inst.currentCycle > 11) {
        const p = ctx.chance(Math.min(31, inst.currentCycle));
        if (p > 0) {
          if (ctx.rngMode === 'expected') {
            ctx.state.bloodVolume = Math.max(0, ctx.state.bloodVolume - 20 * 0.1 * p);
            ctx.state.tox = Math.max(0, ctx.state.tox - 3 * 0.9 * p);
          } else {
            ctx.triggerVomit({ loseBlood: ctx.rng() < 0.1, sourceLabel: '喷吐素' });
          }
          for (const other of ctx.state.blood) {
            if (other.id === inst.id) continue;
            const odef = REAGENTS[other.id];
            if (odef?.isToxin) {
              other.volume = Math.max(
                0,
                other.volume - 0.5 * (odef.purgeMultiplier ?? 1) * ratio * dt * p,
              );
            }
          }
        }
      }
    },
    overdoseProcess(ctx, inst) {
      if (inst.currentCycle > 33) {
        const p = ctx.chance(7.5);
        if (p > 0) {
          ctx.state.bloodVolume = Math.max(0, ctx.state.bloodVolume - 20 * p);
          if (ctx.rngMode === 'random' || !inst.data.spewOrganLogged) {
            inst.data.spewOrganLogged = true;
            ctx.addEvent('danger', 'overdose', '喷吐素过量：呕出内脏！', '喷吐素过量且周期 >33，剧烈呕血并有器官脱出风险！');
          }
        }
      }
    },
  },
  {
    id: 'curare',
    enName: 'Curare',
    zhName: '箭毒',
    category: 'toxin',
    targets: ['毒素', '窒息', '致幻/神经'],
    color: '#191919',
    ph: 7,
    metabolizationRate: 0.125 * REAGENTS_METABOLISM, // 0.025u/s
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 1,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '慢代谢连锁麻痹箭毒（0.025u/s）：持续毒素伤（0.5/s）+ 高额窒息伤（2×ratio×dt），第 12 周期起进入连锁瘫痪！',
    mechanicsNoteZh: 'toxpwr=1（纯度缩放），配合每 tick 额外窒息伤（2×ratio×dt），在 0.025u/s 速率下单 1u 持续 40 秒。',
    onMobLife(ctx, inst, ratio, dt) {
      applyBaseToxinLife(ctx, inst, this, ratio, dt);
      if (inst.currentCycle === 12) {
        ctx.addEvent('danger', 'status', '箭毒连锁瘫痪触发', '箭毒进入第 12 周期，目标陷入持续全身麻痹！');
      }
      ctx.state.oxy += 2 * ratio * dt;
    },
  },
  {
    id: 'heparin',
    enName: 'Heparin',
    zhName: '肝素',
    aliases: ['抗凝剂', '抗凝血毒'],
    category: 'toxin',
    targets: ['清毒清除', '止血'],
    color: '#C8C8C8',
    ph: 11.6,
    metabolizationRate: 0.2 * REAGENTS_METABOLISM, // 0.04u/s
    defaultPurity: REAGENT_STANDARD_PURITY,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 0,
    silentToxin: true,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_BLOOD_FOUNTAIN'],
    summaryZh: '强力抗凝毒剂（0.04u/s）：挂载抗凝出血加速（阻止自然凝血且出血每 tick +0.25），并按 5×ratio×dt 快速清除体内血石（凝血剂）！',
    mechanicsNoteZh: 'toxpwr=0，silent_toxin=TRUE；在存在出血伤口时会令失血迅速恶化，须先清除肝素再施用凝血剂。',
    onMobLife(ctx, _inst, ratio, dt) {
      if (ctx.getBloodReagent('coagulant')) {
        ctx.removeBloodReagent('coagulant', 5 * ratio * dt);
      }
    },
  },
  {
    id: 'rotatium',
    enName: 'Rotatium',
    zhName: '旋转素',
    category: 'toxin',
    targets: ['毒素', '致幻/神经'],
    color: '#AC88CA',
    ph: 6.2,
    metabolizationRate: 0.6 * REAGENTS_METABOLISM, // 0.12u/s
    defaultPurity: REAGENT_STANDARD_PURITY,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 0.5,
    silentToxin: true,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '视角旋转恶搞毒素（0.12u/s）：每秒造成 0.25 毒素伤，第 20 周期起令玩家游戏画面持续左右摇晃旋转。',
    mechanicsNoteZh: 'toxpwr=0.5，silent_toxin=TRUE，纯度影响毒素伤害。',
    onMobLife(ctx, inst, ratio, dt) {
      applyBaseToxinLife(ctx, inst, this, ratio, dt);
      if (inst.currentCycle === 20) {
        ctx.addEvent('warn', 'status', '旋转素视角旋转生效', '目标画面开始大幅左右摇晃旋转，干扰操作与方向感。');
      }
    },
  },
  {
    id: 'delayed',
    enName: 'Toxin Microcapsules',
    zhName: '毒素微胶囊',
    aliases: ['延时毒素', '微囊毒素'],
    category: 'toxin',
    targets: ['毒素'],
    color: '#CF3600',
    ph: 7,
    metabolizationRate: 0,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 0,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '延迟释放剧毒微囊：前 31 个周期（62s）零消耗潜伏；第 32 周期起外壳溶解，以常规速率爆发 2.5 毒素/s（5 tox/tick）并概率瘫痪！',
    mechanicsNoteZh: 'metabolization_rate=0（潜伏期不消耗）；第 32 周期起自行消耗 0.2×代谢效率×dt 并每秒 5% 概率瘫痪 2s。',
    onMobLife(ctx, inst, _ratio, dt) {
      if (inst.currentCycle <= 31) return;
      if (inst.currentCycle === 32) {
        ctx.addEvent('danger', 'vital', '毒素微胶囊破壳激活！', '潜伏 62 秒后微胶囊溶解，开始高频释放剧毒（5 tox/tick）！');
      }
      const consumed = REAGENTS_METABOLISM * ctx.state.metabolismEfficiency * dt;
      inst.volume = Math.max(0, inst.volume - consumed);
      ctx.state.tox += 0.5 * 5 * dt;
    },
  },
  {
    id: 'mimesbane',
    enName: "Mime's Bane",
    zhName: '默剧演员之灾',
    aliases: ['哑剧克星'],
    category: 'toxin',
    targets: ['致幻/神经'],
    color: '#F0F8FF',
    ph: 1.7,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: REAGENT_STANDARD_PURITY,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 0,
    silentToxin: true,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_EMOTEMUTE'],
    summaryZh: '非致命神经干扰毒：代谢期间禁止目标做出任何表情/手势动作（TRAIT_EMOTEMUTE），无 HP 伤害。',
    mechanicsNoteZh: 'toxpwr=0，silent_toxin=TRUE。',
  },
  {
    id: 'bonehurtingjuice',
    enName: 'Bone Hurting Juice',
    zhName: '骨痛汁',
    aliases: ['痛骨汁'],
    category: 'toxin',
    targets: ['耐力', '钝伤'],
    color: '#AAAAAA77',
    ph: 3.1,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: REAGENT_STANDARD_PURITY,
    overdoseThreshold: 50,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 0,
    silentToxin: true,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '耐力消耗型恶搞毒剂：每秒造成 3.25 点耐力损耗；过量 50u 时每秒 2% 概率随机骨折四肢造成 20 点钝伤并伴随高额创伤加值！',
    mechanicsNoteZh: 'toxpwr=0，silent_toxin=TRUE；过量阈值 50u（默认纯度 75%，满纯上浮至 62.5u）。',
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.state.stamina = Math.min(MAX_STAMINA, ctx.state.stamina + 3.25 * ratio * dt);
      ctx.markStaminaHit();
    },
    overdoseProcess(ctx) {
      const p = ctx.chance(2);
      if (p > 0) {
        ctx.state.brute += 20 * p;
        if (ctx.rngMode === 'random') {
          ctx.addEvent('danger', 'overdose', '骨痛汁过量：四肢骨折！', '四肢之一突然脆裂，造成 20 点钝伤与高创伤加值！');
        }
      }
    },
  },
  {
    id: 'bungotoxin',
    enName: 'Bungotoxin',
    zhName: '邦戈毒素',
    aliases: ['邦戈果毒', '心脏毒'],
    category: 'toxin',
    targets: ['心脏'],
    color: '#EBFF8E',
    ph: 7,
    metabolizationRate: 0.5 * REAGENTS_METABOLISM, // 0.1u/s
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 0,
    silentToxin: true,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '隐蔽专攻心脏毒剂（0.1u/s）：无表面毒素伤，每 tick 造成 3 点心脏损伤（超过肝脏耐受后约需 ~7u 代谢即可诱发心衰骤停）！',
    mechanicsNoteZh: 'toxpwr=0，silent_toxin=TRUE；若目标同时处于眩晕状态，还会附加眩晕时长一半的混乱时间。',
    onMobLife(ctx, _inst, ratio, dt) {
      ctx.adjustOrganDamage('heart', 3 * ratio * dt);
      if (ctx.state.dizzy > 0) {
        ctx.state.confusion = Math.max(ctx.state.confusion, ctx.state.dizzy / 2);
      }
    },
  },
  {
    id: 'leadacetate',
    enName: 'Lead Acetate',
    zhName: '乙酸铅',
    aliases: ['铅糖', '醋酸铅'],
    category: 'toxin',
    targets: ['毒素', '大脑', '耳朵'],
    color: '#2b2b2b',
    ph: 7,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 0.5,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '甜味重金属慢毒：每秒造成 0.25 毒素伤，同时持续损伤大脑（0.5/s）与耳朵（0.5/s），并偶发 5s 混乱。',
    mechanicsNoteZh: 'toxpwr=0.5（纯度缩放），脑损与耳损不受纯度影响。',
    onMobLife(ctx, inst, ratio, dt) {
      applyBaseToxinLife(ctx, inst, this, ratio, dt);
      ctx.adjustOrganDamage('ears', 0.5 * ratio * dt);
      ctx.adjustOrganDamage('brain', 0.5 * ratio * dt);
      const p = ctx.chance(0.5);
      if (p > 0) ctx.state.confusion += 5 * p;
    },
  },
  makeSimpleToxin({
    id: 'hunterspider',
    enName: 'Spider Toxin',
    zhName: '蜘蛛毒素',
    aliases: ['猎蛛毒'],
    color: '#CF3600',
    ph: 7,
    toxpwr: 1.5,
    healthRequired: 40,
    liverDamageMultiplier: 0,
    summaryZh: '蜘蛛削弱毒：目标血量 > 40 时每秒造成 0.75 毒素伤，血量 ≤ 40 后停止产毒（不伤肝）。',
    mechanicsNoteZh: 'health_required=40，liver_damage_multiplier=0；不会单独致死但可将目标快速削弱至 40 HP。',
  }),
  {
    id: 'viperspider',
    enName: 'Viper Spider Toxin',
    zhName: '蝰蛇蜘蛛毒素',
    aliases: ['毒蛇蜘蛛毒'],
    category: 'toxin',
    targets: ['毒素', '致幻/神经'],
    color: '#CF3600',
    ph: 7,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 5,
    liverDamageMultiplier: 0,
    liverToleranceMultiplier: 1,
    healthRequired: 10,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '高烈度致幻蛛毒：目标血量 > 10 时每秒爆发 2.5 毒素伤（每 tick 5 tox）并持续致幻，血量 ≤ 10 后停止产毒（不伤肝）。',
    mechanicsNoteZh: 'health_required=10，toxpwr=5，liver_damage_multiplier=0；纯度影响毒素伤害。',
    onMobLife(ctx, inst, ratio, dt) {
      applyBaseToxinLife(ctx, inst, this, ratio, dt);
    },
  },
  {
    id: 'tetrodotoxin',
    enName: 'Tetrodotoxin',
    zhName: '河豚毒素',
    aliases: ['TTX'],
    category: 'toxin',
    targets: ['毒素', '耐力', '窒息', '大脑', '肺部', '心脏'],
    color: '#EEEEEE',
    ph: 7,
    metabolizationRate: 0.1 * REAGENTS_METABOLISM, // 0.02u/s
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 0,
    silentToxin: true,
    liverDamageMultiplier: 1.25,
    liverToleranceMultiplier: 0.1,
    purgeMultiplier: 0.15,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '无味无色极难清除的阶梯式神经剧毒（0.02u/s，清毒抗性 0.15×，肝脏耐受仅 0.1×）：随周期递进引发反胃→耐力崩溃→脑肺损伤→四肢逐一麻痹→阻断呼吸(>28t)→心脏骤停(>38t)！',
    mechanicsNoteZh: '7–12t 反胃颤抖；13–20t toxpwr=0.5+高耐力损+失呼吸；21–28t toxpwr=1+脑/肺伤；≥29t toxpwr=1.5+彻底阻断呼吸；四肢全麻且 >38t 概率心停！',
    onMobLife(ctx, inst, ratio, dt) {
      const c = inst.currentCycle;
      let dynToxpwr = 0;
      const paralyzedCount = typeof inst.data.paralyzedCount === 'number' ? inst.data.paralyzedCount : 0;

      const tryParalyze = (pct: number) => {
        if (paralyzedCount >= 4) return;
        const hit = ctx.discreteChance(pct);
        if (hit) {
          const nextCount = Math.min(4, paralyzedCount + 1);
          inst.data.paralyzedCount = nextCount;
          ctx.addEvent(
            'danger',
            'status',
            `河豚毒素肢体麻痹 (${nextCount}/4)`,
            nextCount >= 4
              ? '四肢已全部麻痹！周期 >38 后随时可能触发心脏骤停！'
              : `河豚毒素导致 ${nextCount} 处四肢丧失知觉与运动能力。`,
          );
        }
      };

      if (c >= 7 && c <= 12) {
        const pJit = ctx.chance(20);
        if (pJit > 0) ctx.state.jitter = Math.max(ctx.state.jitter, 5 * ctx.randRange(2, 3) * ratio * pJit);
        ctx.state.disgust = Math.min(100, ctx.state.disgust + 17.5 * ratio * dt);
      } else if (c >= 13 && c <= 20) {
        dynToxpwr = 0.5;
        ctx.state.stamina = Math.min(MAX_STAMINA, ctx.state.stamina + 22.5 * ratio * dt);
        ctx.markStaminaHit();
        const pBreath = ctx.chance(20);
        if (pBreath > 0) ctx.state.losebreath += 5 * ratio * pBreath;
        const pJit = ctx.chance(40);
        if (pJit > 0) ctx.state.jitter = Math.max(ctx.state.jitter, 5 * ctx.randRange(2, 3) * ratio * pJit);
        ctx.state.disgust = Math.min(100, ctx.state.disgust + 15 * ratio * dt);
        tryParalyze(4);
        const pConf = ctx.chance(10);
        if (pConf > 0) ctx.state.confusion += ctx.randRange(6, 8) * pConf;
      } else if (c >= 21 && c <= 28) {
        dynToxpwr = 1;
        ctx.adjustOrganDamage('brain', 0.5);
        ctx.adjustOrganDamage('lungs', 0.7);
        const pBreath = ctx.chance(40);
        if (pBreath > 0) ctx.state.losebreath += 10 * ratio * pBreath;
        ctx.state.disgust = Math.min(100, ctx.state.disgust + 15 * ratio * dt);
        ctx.state.stamina = Math.min(MAX_STAMINA, ctx.state.stamina + 25 * ratio * dt);
        ctx.markStaminaHit();
        tryParalyze(8);
        const pConf = ctx.chance(10);
        if (pConf > 0) ctx.state.confusion += ctx.randRange(6, 8) * pConf;
      } else if (c >= 29) {
        dynToxpwr = 1.5;
        if (c === 29) {
          ctx.addEvent('danger', 'status', '河豚毒素阻断呼吸！', '周期 >28，呼吸中枢受抑制导致完全无法自主呼吸！');
        }
        ctx.adjustOrganDamage('brain', 1, 200);
        ctx.adjustOrganDamage('lungs', 1.4);
        ctx.state.stamina = Math.min(MAX_STAMINA, ctx.state.stamina + 25 * ratio * dt);
        ctx.markStaminaHit();
        ctx.state.disgust = Math.min(100, ctx.state.disgust + 10 * ratio * dt);
        tryParalyze(15);
        const pConf = ctx.chance(20);
        if (pConf > 0) ctx.state.confusion += ctx.randRange(6, 8) * pConf;
      }

      inst.data.toxpwr = dynToxpwr;
      if (dynToxpwr > 0) {
        applyBaseToxinLife(ctx, inst, this, ratio, dt, dynToxpwr);
      }

      const curParalyzed = typeof inst.data.paralyzedCount === 'number' ? inst.data.paralyzedCount : 0;
      if (c > 38 && curParalyzed >= 4 && !ctx.state.heartAttack && ctx.discreteChance(5)) {
        ctx.state.heartAttack = true;
        ctx.addEvent('danger', 'organ', '河豚毒素诱发心脏骤停！', '四肢全麻且周期 >38，河豚毒素令心脏骤停！');
      }
    },
  },
  makeSimpleToxin({
    id: 'gatfruit',
    enName: 'Phytotoxin',
    zhName: '植物毒素',
    aliases: ['枪果毒素'],
    color: '#CF3600',
    ph: 7,
    toxpwr: 1,
    liverDamageMultiplier: 0,
    summaryZh: '枪果植物毒：每秒造成 0.5 点毒素伤害，不额外损伤肝脏（liver_damage_multiplier=0）。',
    mechanicsNoteZh: '标准毒素代谢（0.2u/s），受肝脏耐受过滤但不伤肝。',
  }),
  {
    id: 'gibbium',
    enName: 'Gibbium',
    zhName: '吉比姆',
    aliases: ['碎尸素', '自爆毒'],
    category: 'toxin',
    targets: ['致幻/神经'],
    color: '#ff0000',
    ph: 7,
    metabolizationRate: 4 * REAGENTS_METABOLISM, // 0.8u/s
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 0,
    silentToxin: true,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '极快消耗的致死病菌诱发剂（0.8u/s）：持续代谢达第 5 周期即强制感染致命非传染性 GBS（不及时用太空西林将直接碎尸）！',
    mechanicsNoteZh: 'toxpwr=0，silent_toxin=TRUE；本模拟器未建传染病进程，达第 5 周期（约需 ≥4u）时触发危险告警。',
    onMobLife(ctx, inst) {
      if (inst.currentCycle === 5) {
        ctx.addEvent('danger', 'vital', '吉比姆触发致命 GBS 病症！', '吉比姆持续至第 5 周期，强制感染非传染性 GBS（终末碎尸，须尽快施用太空西林治愈）！');
      }
    },
  },
  {
    id: 'spider_serum',
    enName: 'Spider Serum',
    zhName: '蜘蛛血清',
    category: 'toxin',
    targets: ['补血', '致幻/神经'],
    color: '#000000',
    ph: 7,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 0,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    summaryZh: '血肉异变血清：每 tick 有 10% 概率吐血(-20u)并产小蜘蛛；持续代谢满 30 周期（需 ≥12u）将永久异变为巨型蜘蛛！',
    mechanicsNoteZh: 'toxpwr=0；上游每 tick 使用原版 prob(10) 判定吐血与产卵。',
    onMobLife(ctx, inst) {
      if (ctx.rngMode === 'expected') {
        ctx.state.bloodVolume = Math.max(0, ctx.state.bloodVolume - 20 * 0.1);
      } else if (ctx.rng() < 0.1) {
        ctx.triggerVomit({ loseBlood: true, sourceLabel: '蜘蛛血清' });
      }
      if (inst.currentCycle === 30) {
        ctx.addEvent('danger', 'vital', '蜘蛛血清异变完成！', '持续代谢满 30 周期，目标已完全转化为巨型蜘蛛！');
      }
    },
  },
  {
    id: 'berserker',
    enName: 'Berserker Toxin',
    zhName: '狂战士毒素',
    aliases: ['狂暴毒素'],
    category: 'toxin',
    targets: ['止痛', '耐力', '大脑', '毒素'],
    color: '#ad378d',
    ph: 7,
    metabolizationRate: REAGENTS_METABOLISM,
    defaultPurity: 1,
    overdoseThreshold: 0,
    inverseChemVal: 0,
    isMedicine: false,
    isToxin: true,
    toxpwr: 0.2,
    silentToxin: true,
    liverDamageMultiplier: 1,
    liverToleranceMultiplier: 1,
    reverseMetabolism: false,
    penetratesSkin: 'VAPOR',
    metabolizedTraits: ['TRAIT_ANALGESIA', 'TRAIT_STIMULATED'],
    summaryZh: '战斗狂暴神经毒：赋予止痛与兴奋，每秒大幅恢复耐力（-10/s）并在濒临耐力倒地时一次性燃尽全量抵消倒地；代价是脑伤（0.75/s）与轻微毒伤（0.1/s）。',
    mechanicsNoteZh: 'toxpwr=0.2（纯度缩放），silent_toxin=TRUE；含致痉挛副作用与兴奋剂成瘾（30u）。',
    onMobLife(ctx, inst, ratio, dt) {
      applyBaseToxinLife(ctx, inst, this, ratio, dt);
      ctx.adjustOrganDamage('brain', 0.75 * ratio * dt);
      ctx.state.stamina = Math.max(0, ctx.state.stamina - 10 * ratio * dt);
    },
  },
];

/**
 * Reagents whose own therapeutic, side-effect, or toxic intensity depends on their own purity.
 * Excludes `super_melatonin`, which boosts other medicines' purity rather than scaling its own effect.
 */
export const PURITY_DEPENDENT_EFFECT_IDS: ReadonlySet<string> = new Set([
  // c2
  'libital',
  'helbital',
  'probital',
  'aiuri',
  'lenturi',
  'hercuri',
  'synthflesh',
  'multiver',
  'seiver',
  'syriniver',
  'musiver',
  'tirimol',
  'convermol',
  'penthrite',
  // superior
  'sal_acid',
  'oxandrolone',
  // unique
  'mannitol',
  'neurine',
  'ephedrine',
  'oculine',
  'inacusiate',
  'antihol',
  'morphine',
  // inverse
  'herignis',
  'monover',
  'technetium',
  'nooartrium',
  // toxins & anesthetics
  'toxin',
  'amatoxin',
  'anacea',
  'lexorin',
  'chloralhydrate',
  'fentanyl',
  'zombiepowder',
  'acid',
  'fluacid',
  'nitracid',
  'industrial_waste',
  'c4_b_gone',
  'plasma',
  'hot_ice',
  'carpotoxin',
  'ghoulpowder',
  'plantbgone',
  'weedkiller',
  'pestkiller',
  'pestkiller_organic',
  'spore',
  'spore_burning',
  'fakebeer',
  'coffeepowder',
  'teapowder',
  'mushroom_powder',
  'mutetoxin',
  'formaldehyde',
  'venom',
  'cyanide',
  'bad_food',
  'initropidril',
  'sulfonal',
  'coniine',
  'curare',
  'rotatium',
  'leadacetate',
  'hunterspider',
  'viperspider',
  'tetrodotoxin',
  'gatfruit',
  'berserker',
  // drugs
  'krokodil',
  'opium',
  'heroin',
  'blacktar',
  'blacktar_liquid',
  'quaalude',
  'thc',
  'thc_concentrated',
]);

/** Whether a reagent's own per-tick / exposure effect is independent of its own purity. */
export function isPurityIndependentEffect(def: ReagentDef): boolean {
  return !PURITY_DEPENDENT_EFFECT_IDS.has(def.id);
}

export const REAGENT_LIST: ReagentDef[] = ALL_REAGENTS;

export const ACTIVE_REAGENT_LIST: ReagentDef[] = REAGENT_LIST.filter((r) => !r.deprecated);

/**
 * Compatibility map for historical local reagent IDs renamed in later versions.
 * Keeps localStorage saved regimens and exported JSON files migrating seamlessly.
 */
export const LEGACY_REAGENT_ID_MAP: Readonly<Record<string, string>> = {};

export function resolveReagentId(rawId: string): string {
  const trimmed = rawId.trim();
  return LEGACY_REAGENT_ID_MAP[trimmed] ?? trimmed;
}

export const REAGENTS: Record<string, ReagentDef> = Object.fromEntries(
  REAGENT_LIST.map((r) => [r.id, r]),
);

export function getDisplayColor(hex: string): string {
  const lower = hex.toLowerCase();
  if (lower === '#000000' || lower === '#1b1b1b') return '#94a3b8';
  if (lower === '#1d3535' || lower === '#273333' || lower === '#353535') return '#64748b';
  if (lower === '#0000c8') return '#4f7cff';
  if (lower === '#002f06') return '#22c55e';
  if (lower === '#3c0b0b') return '#f87171';
  if (lower === '#300040') return '#c084fc';
  if (lower === '#2c1f63') return '#818cf8';
  return hex;
}

export function computeEffectiveOD(def: ReagentDef, purity: number): number {
  if (!def.overdoseThreshold) return 0;
  return Math.max(0, def.overdoseThreshold + (purity - def.defaultPurity) * def.overdoseThreshold);
}

/**
 * Upstream `GLOB.allergy_reagent_blacklist` (code/datums/quirks/negative_quirks/allergic.dm).
 * Includes `/medicine/c2/*` (except `granibitaluri`, which lives at `/medicine/granibitaluri`),
 * `/medicine/coagulant/*`, and explicit emergency/special medicines.
 */
export const ALLERGY_BLACKLIST_IDS: ReadonlySet<string> = new Set([
  // /datum/reagent/medicine/c2/*
  'libital',
  'helbital',
  'probital',
  'aiuri',
  'lenturi',
  'hercuri',
  'synthflesh',
  'multiver',
  'seiver',
  'syriniver',
  'musiver',
  'tirimol',
  'convermol',
  'penthrite',
  // /datum/reagent/medicine/coagulant/*
  'coagulant',
  'banana_peel',
  'seraka_extract',
  // Explicit emergency & special medicine entries
  'adminordrazine',
  'albuterol',
  'changelingadrenaline',
  'changelinghaste',
  'cordiolis_hepatico',
  'diphenhydramine',
  'epinephrine',
  'insulin',
  'muscle_stimulant',
  'godblood',
  'protozine',
  'regen_jelly',
  'diluted_regen_jelly',
  'salglu_solution',
  'sansufentanyl',
  'strange_reagent',
  'synaphydramine',
  'syndicate_nanites',
]);

/** Non-`/medicine` therapeutic reagents exempt from both medicine allergies. */
const NON_MED_THERAPEUTIC_IDS: ReadonlySet<string> = new Set(['determination', 'honey', 'peptides']);

/** Food reagents treated specially when purging non-food chemicals during vomit. */
export const STOMACH_FOOD_IDS: ReadonlySet<string> = new Set(['nutriment', 'peptides', 'sugar', 'honey']);

export function isExtremeAllergyCandidate(def: ReagentDef): boolean {
  return def.isMedicine && !def.deprecated && !ALLERGY_BLACKLIST_IDS.has(def.id);
}

export function isChemicalAllergyTrigger(def: ReagentDef): boolean {
  return (
    (def.isMedicine || Boolean(def.isDrug)) &&
    !ALLERGY_BLACKLIST_IDS.has(def.id) &&
    def.id !== 'mannitol' &&
    def.id !== 'mutadone'
  );
}

export function isNoAllergyReagent(def: ReagentDef): boolean {
  return def.isMedicine ? ALLERGY_BLACKLIST_IDS.has(def.id) : NON_MED_THERAPEUTIC_IDS.has(def.id);
}

export const EXTREME_ALLERGY_CANDIDATES: ReagentDef[] = REAGENT_LIST.filter(isExtremeAllergyCandidate);

export function rollRandomAllergies(count = 6, rng: () => number = Math.random): string[] {
  const pool = EXTREME_ALLERGY_CANDIDATES.map((r) => r.id);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }
  return pool.slice(0, Math.min(count, pool.length));
}

export type HandbookCategoryGroup = 'all' | 'medicine' | 'drug' | 'toxin' | 'inverse' | 'helper';

export const HANDBOOK_CATEGORY_GROUPS: ReadonlyArray<{
  id: HandbookCategoryGroup;
  label: string;
}> = [
  { id: 'all', label: '全部' },
  { id: 'medicine', label: '医疗药物' },
  { id: 'drug', label: '毒品' },
  { id: 'toxin', label: '毒素' },
  { id: 'inverse', label: '逆产物' },
  { id: 'helper', label: '辅助 / 底物' },
];

export const REAGENT_CATEGORY_LABELS: Readonly<Record<ReagentDef['category'], string>> = {
  c2: 'C2 医疗药',
  superior: '高阶医疗药',
  unique: '专效医疗药',
  special: '特殊医疗药',
  drug: '毒品',
  toxin: '毒素',
  inverse: '逆产物',
  helper: '辅助/底物',
};

export function getReagentHandbookGroup(def: ReagentDef): Exclude<HandbookCategoryGroup, 'all'> {
  if (
    def.category === 'c2' ||
    def.category === 'superior' ||
    def.category === 'unique' ||
    def.category === 'special'
  ) {
    return 'medicine';
  }
  return def.category;
}

export const MECHANISM_TRAITS = [
  '无过敏',
  '纯度无关效果',
  '无过量(无OD)',
  '有过量(OD)',
  '有逆反应',
  '无肝可代',
  '死后生效',
  '阿片类',
] as const;

export const EFFECT_TRAITS = [
  '全伤',
  '钝伤',
  '烧伤',
  '毒素',
  '窒息',
  '耐力',
  '止血',
  '补血',
  '伤口愈合',
  '清毒清除',
  '危急抢救',
  '止痛',
  '大脑',
  '心脏',
  '肝脏',
  '肺部',
  '胃部',
  '眼睛',
  '耳朵',
  '辐射',
  '专效解毒',
  '抗晕止吐',
  '镇静催眠',
  '促醒清醒',
  '致幻/神经',
  '温控灭火',
  '尸体复活',
  '催化/底物',
] as const;

/**
 * Derive unified filterable traits combining reagent targets and source-code pharmacology flags.
 */
export function getReagentTraits(def: ReagentDef): string[] {
  const traits = new Set<string>(def.targets);
  if (isNoAllergyReagent(def)) traits.add('无过敏');
  if (isPurityIndependentEffect(def)) traits.add('纯度无关效果');
  if (def.overdoseThreshold === 0) traits.add('无过量(无OD)');
  else traits.add('有过量(OD)');
  if (def.inverseChemVal > 0) traits.add('有逆反应');
  if (def.selfConsuming) traits.add('无肝可代');
  if (def.deadProcess) traits.add('死后生效');
  if (def.isOpioid) traits.add('阿片类');
  return Array.from(traits);
}
