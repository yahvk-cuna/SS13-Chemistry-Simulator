import {
  CHEMICAL_VOLUME_ROUNDING,
  PATCH_TRANSFER_PER_TICK,
  STOMACH_DEFAULT_EFFICIENCY,
  STOMACH_METABOLISM_CONSTANT,
  roundStep,
} from '../constants';
import { runInBodyReactions } from '../reactions';
import { REAGENTS } from '../reagents';
import type {
  ActiveTransferComponent,
  DoseEvent,
  SimContext,
} from '../types';

export interface ScheduledDosePlan {
  groupedPatches: Map<number, DoseEvent[]>;
  sortedPatchGroupIds: number[];
  firedPatchGroups: Set<number>;
  groupedIvDrips: Map<number, DoseEvent[]>;
  sortedIvGroupIds: number[];
  firedIvGroups: Set<number>;
  standaloneDoses: DoseEvent[];
  firedDoseIds: Set<string>;
}

const INSTANT_METHOD_LABELS: Partial<Record<DoseEvent['method'], string>> = {
  INJECT: '注射',
  INGEST: '口服',
  TOUCH: '接触泼洒',
  VAPOR: '蒸气喷洒',
};

export function prepareScheduledDoses(doses: DoseEvent[]): ScheduledDosePlan {
  const activeDoses = doses.filter((d) => d.enabled && d.volume > 0 && REAGENTS[d.reagentId]);
  const groupedPatches = new Map<number, DoseEvent[]>();
  const groupedIvDrips = new Map<number, DoseEvent[]>();
  const standaloneDoses: DoseEvent[] = [];

  for (const d of activeDoses) {
    if (d.method === 'PATCH' && d.groupId !== undefined) {
      const list = groupedPatches.get(d.groupId) ?? [];
      list.push(d);
      groupedPatches.set(d.groupId, list);
    } else if (d.method === 'IV_DRIP' && d.groupId !== undefined) {
      const list = groupedIvDrips.get(d.groupId) ?? [];
      list.push(d);
      groupedIvDrips.set(d.groupId, list);
    } else {
      standaloneDoses.push(d);
    }
  }

  return {
    groupedPatches,
    sortedPatchGroupIds: Array.from(groupedPatches.keys()).sort((a, b) => a - b),
    firedPatchGroups: new Set<number>(),
    groupedIvDrips,
    sortedIvGroupIds: Array.from(groupedIvDrips.keys()).sort((a, b) => a - b),
    firedIvGroups: new Set<number>(),
    standaloneDoses,
    firedDoseIds: new Set<string>(),
  };
}

function mergeGroupComponents(groupDoses: DoseEvent[]) {
  const compMap = new Map<string, ActiveTransferComponent>();
  for (const d of groupDoses) {
    const existing = compMap.get(d.reagentId);
    if (existing) {
      const total = existing.remaining + d.volume;
      existing.purity = (existing.purity * existing.remaining + d.purity * d.volume) / total;
      existing.temp = (existing.temp * existing.remaining + d.temp * d.volume) / total;
      existing.remaining = total;
    } else {
      compMap.set(d.reagentId, {
        reagentId: d.reagentId,
        remaining: d.volume,
        purity: d.purity,
        temp: d.temp,
      });
    }
  }
  const components = Array.from(compMap.values());
  const totalVol = components.reduce((sum, c) => sum + c.remaining, 0);
  const compNames = components.map((c) => REAGENTS[c.reagentId]?.zhName ?? c.reagentId);
  const detailParts = components.map(
    (c) =>
      `${REAGENTS[c.reagentId]?.zhName ?? c.reagentId} ${Number(c.remaining.toFixed(2))}u (${Math.round(c.purity * 100)}%)`,
  );
  return { components, totalVol, compNames, detailParts };
}

function enqueueGroupedTransfers(
  ctx: SimContext,
  groupIds: number[],
  groups: Map<number, DoseEvent[]>,
  firedGroups: Set<number>,
  kind: 'PATCH' | 'IV_DRIP',
): void {
  for (const groupId of groupIds) {
    if (firedGroups.has(groupId)) continue;
    const groupDoses = groups.get(groupId)!;
    const groupStartTime = Math.min(...groupDoses.map((d) => d.startTime));
    if (groupStartTime > ctx.time) continue;
    firedGroups.add(groupId);

    const { components, totalVol, compNames, detailParts } = mergeGroupComponents(groupDoses);
    const isPatch = kind === 'PATCH';
    const ratePerTick = isPatch ? PATCH_TRANSFER_PER_TICK : Math.max(0.5, groupDoses[0].ivRate);
    const label = isPatch
      ? components.length > 1
        ? `复合贴片 #${groupId} (${compNames.join('+')})`
        : `${compNames[0]} 贴片 #${groupId}`
      : components.length > 1
        ? `混合静滴 #${groupId} (${compNames.join('+')})`
        : `${compNames[0]} 静滴 #${groupId}`;

    ctx.state.activeTransfers.push({
      id: `${isPatch ? 'patch' : 'iv'}-group-${groupId}`,
      label,
      reagentId: components[0].reagentId,
      remaining: totalVol,
      ratePerTick,
      purity: components[0].purity,
      temp: components[0].temp,
      method: isPatch ? 'PATCH' : 'INJECT',
      components,
    });

    const title = isPatch
      ? `贴附${components.length > 1 ? '复合' : '缓释'}贴片 #${groupId}：${compNames.join(' + ')}`
      : `连接${components.length > 1 ? '混合' : ''}静脉滴注 #${groupId}：${compNames.join(' + ')}`;
    const rateText = isPatch ? '0.75u/tick' : `${ratePerTick}u/tick`;
    ctx.addEvent(
      'info',
      'dose',
      title,
      `总量 ${Number(totalVol.toFixed(2))}u（${detailParts.join('，')}），按比例共享总计 ${rateText}。`,
    );
  }
}

export type DeliverInstantFn = (
  reagentId: string,
  volume: number,
  method: DoseEvent['method'],
  purity: number,
  temp: number,
) => void;

export function enqueueScheduledDoses(
  ctx: SimContext,
  plan: ScheduledDosePlan,
  deliverNow: DeliverInstantFn,
): void {
  enqueueGroupedTransfers(ctx, plan.sortedPatchGroupIds, plan.groupedPatches, plan.firedPatchGroups, 'PATCH');
  enqueueGroupedTransfers(ctx, plan.sortedIvGroupIds, plan.groupedIvDrips, plan.firedIvGroups, 'IV_DRIP');

  for (const d of plan.standaloneDoses) {
    if (plan.firedDoseIds.has(d.id) || d.startTime > ctx.time) continue;
    plan.firedDoseIds.add(d.id);
    const def = REAGENTS[d.reagentId];
    if (d.method === 'PATCH') {
      ctx.state.activeTransfers.push({
        id: d.id,
        label: `${def.zhName} 贴片`,
        reagentId: d.reagentId,
        remaining: d.volume,
        ratePerTick: PATCH_TRANSFER_PER_TICK,
        purity: d.purity,
        temp: d.temp,
        method: 'PATCH',
        components: [{ reagentId: d.reagentId, remaining: d.volume, purity: d.purity, temp: d.temp }],
      });
      ctx.addEvent(
        'info',
        'dose',
        `贴附缓释贴片：${def.zhName}`,
        `总量 ${d.volume}u (纯度 ${(d.purity * 100).toFixed(0)}%)，每 tick 释放 0.75u。`,
      );
    } else if (d.method === 'IV_DRIP') {
      ctx.state.activeTransfers.push({
        id: d.id,
        label: `${def.zhName} 静脉滴注`,
        reagentId: d.reagentId,
        remaining: d.volume,
        ratePerTick: Math.max(0.5, d.ivRate),
        purity: d.purity,
        temp: d.temp,
        method: 'INJECT',
        components: [{ reagentId: d.reagentId, remaining: d.volume, purity: d.purity, temp: d.temp }],
      });
      ctx.addEvent(
        'info',
        'dose',
        `连接静脉滴注：${def.zhName}`,
        `总容量 ${d.volume}u，速率 ${d.ivRate}u/tick (纯度 ${(d.purity * 100).toFixed(0)}%)。`,
      );
    } else {
      ctx.addEvent(
        'info',
        'dose',
        `${INSTANT_METHOD_LABELS[d.method] ?? d.method}：${def.zhName} ${d.volume}u`,
        `纯度 ${(d.purity * 100).toFixed(0)}%${d.reagentId === 'seiver' ? `，药液温度 ${d.temp}K` : ''}。`,
      );
      deliverNow(d.reagentId, d.volume, d.method, d.purity, d.temp);
    }
  }
}

export function stepActiveTransfers(ctx: SimContext): void {
  const { state } = ctx;
  for (let i = state.activeTransfers.length - 1; i >= 0; i--) {
    const tr = state.activeTransfers[i];
    if (tr.method === 'PATCH' && state.inStasis) continue;
    const components =
      tr.components && tr.components.length > 0
        ? tr.components
        : [{ reagentId: tr.reagentId, remaining: tr.remaining, purity: tr.purity, temp: tr.temp }];
    const totalRem = components.reduce((sum, c) => sum + c.remaining, 0);
    const stepTotal = Math.min(totalRem, tr.ratePerTick);
    if (totalRem > 0 && stepTotal > 0) {
      for (const c of components) {
        const share = components.length === 1 ? stepTotal : (c.remaining / totalRem) * stepTotal;
        if (share <= 0) continue;
        c.remaining = Math.max(0, c.remaining - share);
        const def = REAGENTS[c.reagentId];
        const added = ctx.addBloodReagent(c.reagentId, share, c.purity, c.temp, true, {
          suppressInverseEvent: Boolean(c.inverseLogged),
          inverseSourceLabel: tr.label,
        });
        if (added > 0) {
          c.inverseLogged = true;
        }
        def?.exposeMob?.(ctx, tr.method, share, c.purity, c.temp, state.touchProtection);
      }
      runInBodyReactions(ctx);
    }
    tr.components = components.filter((c) => c.remaining >= CHEMICAL_VOLUME_ROUNDING);
    tr.remaining = tr.components.reduce((sum, c) => sum + c.remaining, 0);
    if (tr.remaining < CHEMICAL_VOLUME_ROUNDING) {
      state.activeTransfers.splice(i, 1);
    }
  }
}

export function stepStomachDigestion(ctx: SimContext): void {
  const { state, dt } = ctx;
  if (state.inStasis || state.stat === 'DEAD' || state.organs.stomach.failing) return;
  for (const bit of [...state.stomach]) {
    const def = REAGENTS[bit.id];
    if (!def) continue;
    const rateMin = Math.max(bit.metabolizationRate, STOMACH_METABOLISM_CONSTANT);
    const amount = Math.min(
      (roundStep(STOMACH_DEFAULT_EFFICIENCY * bit.volume, 0.05) + rateMin) * dt,
      bit.volume,
    );
    if (amount > 0) {
      bit.volume -= amount;
      ctx.addBloodReagent(bit.id, amount, bit.creationPurity, state.chemTemp, false);
      if (Object.keys(bit.data).length > 0) {
        const bloodInst = state.blood.find((r) => r.id === bit.id);
        if (bloodInst) {
          Object.assign(bloodInst.data, bit.data);
        }
      }
      runInBodyReactions(ctx);
    }
  }
  state.stomach = state.stomach.filter((r) => r.volume >= CHEMICAL_VOLUME_ROUNDING);
}
