import {
  ACID_DECAY_BASE,
  ACID_DECAY_SCALING,
  CLOTHING_ZONE_META,
  MOVABLE_ACID_DAMAGE_MAX,
  MOVABLE_ACID_VOLUME_MAX,
  clamp,
} from '../constants';
import type { SimContext } from '../types';

function rollHeadDisfigurement(
  ctx: SimContext,
  disfigPct: number,
  sourceLabel: string,
  expectedDetail: string,
  randomDetail: string,
): number {
  const { state } = ctx;
  if (ctx.rngMode === 'expected') {
    const p = clamp(disfigPct / 100, 0, 1);
    if (p >= 0.5 && !state.disfigured) {
      state.disfigured = true;
      ctx.addEvent('danger', 'status', `酸液毁容（${sourceLabel}）`, expectedDetail);
    }
    return p;
  }
  if (ctx.rng() * 100 < disfigPct) {
    if (!state.disfigured) {
      state.disfigured = true;
      ctx.addEvent('danger', 'status', `酸液毁容（${sourceLabel}）`, randomDetail);
    }
    return 1;
  }
  return 0;
}

export function applyAcidAct(
  ctx: SimContext,
  acidpwr: number,
  volume: number,
  sourceLabel = '强酸',
): void {
  if (acidpwr <= 0 || volume <= 0) return;
  const { state } = ctx;
  const acidity = acidpwr * Math.min(volume * 0.005, 0.1);

  if (state.clothingMode === 'simple') {
    const exposedRatio = clamp(1 - state.touchProtection, 0, 1);
    if (exposedRatio <= 0) {
      ctx.addEvent(
        'info',
        'status',
        `衣物防护挡下体表酸蚀（${sourceLabel}）`,
        `简化模式生物防护 100%，酸液 (${volume.toFixed(1)}u, 强度 ${acidpwr}) 未伤及体表。`,
      );
      return;
    }
    const disfigPct = Math.min(acidpwr * volume * 0.1, 90) * exposedRatio;
    const extra = rollHeadDisfigurement(
      ctx,
      disfigPct,
      sourceLabel,
      `头部裸露毁容期望概率 ${disfigPct.toFixed(0)}%，造成额外面部腐蚀。`,
      '酸液腐蚀裸露头部，触发毁容与 2 倍头部伤害！',
    );
    state.brute += 6 * exposedRatio * acidity + acidity * extra;
    state.burn += 12 * exposedRatio * acidity + acidity * 2 * extra;
    return;
  }

  // Detailed 4-zone clothing protection & acid_act (human_defense.dm:386-523)
  let totalBrute = 0;
  let totalBurn = 0;
  for (const meta of CLOTHING_ZONE_META) {
    const z = state.clothingZones[meta.zone];
    if (z.coverage === 'acidproof') continue;
    if (z.coverage === 'normal' && !z.melted) {
      if (z.acidVolume > 0) {
        z.acidPower = (z.acidPower * z.acidVolume + acidpwr * volume) / (z.acidVolume + volume);
        z.acidVolume = clamp(z.acidVolume + volume, 0, MOVABLE_ACID_VOLUME_MAX);
      } else {
        z.acidPower = acidpwr;
        z.acidVolume = clamp(volume, 0, MOVABLE_ACID_VOLUME_MAX);
      }
      continue;
    }
    if (meta.zone === 'head') {
      const disfigPct = Math.min(acidpwr * volume * 0.1, 90);
      const mod =
        1 +
        rollHeadDisfigurement(
          ctx,
          disfigPct,
          sourceLabel,
          `头部裸露遭受强酸腐蚀（毁容概率 ${disfigPct.toFixed(0)}%），伤害加倍！`,
          '强酸腐蚀裸露头部，触发毁容与 2 倍头部伤害！',
        );
      totalBrute += acidity * mod;
      totalBurn += acidity * mod * 2;
    } else {
      totalBrute += meta.bodypartCount * acidity;
      totalBurn += meta.bodypartCount * acidity * 2;
    }
  }
  state.brute += totalBrute;
  state.burn += totalBurn;
}

export function stepDetailedClothingAcid(ctx: SimContext): void {
  const { state, dt } = ctx;
  if (state.clothingMode !== 'detailed') return;
  for (const meta of CLOTHING_ZONE_META) {
    const z = state.clothingZones[meta.zone];
    if (z.coverage !== 'normal' || z.melted || z.acidVolume <= 0) continue;
    for (let s = 0; s < dt; s++) {
      if (z.acidVolume <= 0 || z.melted) break;
      const dmg = Math.min(
        1 + Math.round(Math.sqrt(z.acidPower * z.acidVolume) * 0.3),
        MOVABLE_ACID_DAMAGE_MAX,
      );
      z.integrity = Math.max(0, z.integrity - dmg);
      const decay = ACID_DECAY_BASE + ACID_DECAY_SCALING * Math.round(Math.sqrt(z.acidVolume));
      z.acidVolume = Math.max(0, z.acidVolume - decay);
      if (z.integrity <= 0) {
        z.melted = true;
        z.acidVolume = 0;
        ctx.addEvent(
          'danger',
          'status',
          `衣物被酸熔穿（${z.label}）`,
          `${z.label}衣物耐久归零已溶解，后续酸液将直接烧伤该裸露部位！`,
        );
      }
    }
  }
}
