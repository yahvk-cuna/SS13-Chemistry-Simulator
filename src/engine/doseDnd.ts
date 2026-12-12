import { REAGENTS } from './reagents';
import {
  allocateUnusedGroupId,
  collectUsedGroupIds,
  ensureDoseGroups,
  formatGroupTitle,
  getContainerMeta,
} from './regimenStorage';
import type { DoseEvent } from './types';

export interface GroupBlock {
  groupId: number;
  key: string;
  doses: DoseEvent[];
}

export interface DndTransformResult {
  next: DoseEvent[];
  changed: boolean;
  toastText?: string;
  focusGroupId?: number | null;
}

function collectBlockGroupIds(blocks: GroupBlock[]): Set<number> {
  const used = new Set<number>();
  for (const b of blocks) used.add(b.groupId);
  return used;
}

function applyGroupTemplate(dose: DoseEvent, targetGroupId: number, template: DoseEvent): DoseEvent {
  return {
    ...dose,
    groupId: targetGroupId,
    method: template.method,
    startTime: template.startTime,
    ivRate: template.ivRate,
  };
}

function reorderByEdge<T>(
  items: T[],
  activeIdx: number,
  findTargetIdx: () => number,
  edge: 'before' | 'after',
): void {
  const [moved] = items.splice(activeIdx, 1);
  const adjustedTargetIdx = findTargetIdx();
  const insertIdx = edge === 'before' ? adjustedTargetIdx : adjustedTargetIdx + 1;
  items.splice(insertIdx, 0, moved);
}

function expandBlockToSingletons(block: GroupBlock, used: Set<number>): GroupBlock[] {
  return block.doses.map((member, mIdx) => {
    const gid = mIdx === 0 ? block.groupId : allocateUnusedGroupId(used);
    return {
      groupId: gid,
      key: `group:${gid}`,
      doses: [{ ...member, groupId: gid }],
    };
  });
}

export function buildGroupBlocks(doses: DoseEvent[]): GroupBlock[] {
  const normalized = ensureDoseGroups(doses);
  const groupBuckets = new Map<number, DoseEvent[]>();
  for (const d of normalized) {
    const gid = d.groupId!;
    const list = groupBuckets.get(gid) ?? [];
    list.push(d);
    groupBuckets.set(gid, list);
  }

  const seenGroups = new Set<number>();
  const blocks: GroupBlock[] = [];
  for (const d of normalized) {
    const gid = d.groupId!;
    if (seenGroups.has(gid)) continue;
    seenGroups.add(gid);
    blocks.push({
      groupId: gid,
      key: `group:${gid}`,
      doses: [...(groupBuckets.get(gid) ?? [])],
    });
  }
  return blocks;
}

export function flattenGroupBlocks(blocks: GroupBlock[]): DoseEvent[] {
  const result: DoseEvent[] = [];
  for (const b of blocks) {
    result.push(...b.doses);
  }
  return result;
}

export function getNextGroupId(doses: DoseEvent[]): number {
  return allocateUnusedGroupId(collectUsedGroupIds(doses));
}

function sameDoseIdOrder(a: DoseEvent[], b: DoseEvent[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].id !== b[i].id) return false;
  }
  return true;
}

function removeDoseFromBlocks(blocks: GroupBlock[], doseId: string): {
  blocks: GroupBlock[];
  removed?: DoseEvent;
  sourceGroupId?: number;
} {
  let removed: DoseEvent | undefined;
  let sourceGroupId: number | undefined;
  const nextBlocks: GroupBlock[] = [];

  for (const b of blocks) {
    const idxInGroup = b.doses.findIndex((d) => d.id === doseId);
    if (idxInGroup !== -1) {
      removed = b.doses[idxInGroup];
      sourceGroupId = b.groupId;
      const remaining = b.doses.filter((d) => d.id !== doseId);
      if (remaining.length > 0) {
        nextBlocks.push({ ...b, doses: remaining });
      }
    } else {
      nextBlocks.push(b);
    }
  }

  return { blocks: nextBlocks, removed, sourceGroupId };
}

export function reorderGroupBlock(
  doses: DoseEvent[],
  activeGroupId: number,
  targetGroupId: number,
  edge: 'before' | 'after',
): DndTransformResult {
  if (activeGroupId === targetGroupId) return { next: doses, changed: false };
  const blocks = buildGroupBlocks(doses);
  const activeIdx = blocks.findIndex((b) => b.groupId === activeGroupId);
  const targetIdx = blocks.findIndex((b) => b.groupId === targetGroupId);
  if (activeIdx === -1 || targetIdx === -1) return { next: doses, changed: false };

  reorderByEdge(blocks, activeIdx, () => blocks.findIndex((b) => b.groupId === targetGroupId), edge);

  const next = flattenGroupBlocks(blocks);
  if (sameDoseIdOrder(doses, next)) return { next: doses, changed: false };
  return { next, changed: true, focusGroupId: activeGroupId };
}

export function reorderWithinGroup(
  doses: DoseEvent[],
  groupId: number,
  activeDoseId: string,
  targetDoseId: string,
  edge: 'before' | 'after',
): DndTransformResult {
  if (activeDoseId === targetDoseId) return { next: doses, changed: false };
  const blocks = buildGroupBlocks(doses);
  const groupBlock = blocks.find((b) => b.groupId === groupId);
  if (!groupBlock) return { next: doses, changed: false };

  const activeIdx = groupBlock.doses.findIndex((d) => d.id === activeDoseId);
  const targetIdx = groupBlock.doses.findIndex((d) => d.id === targetDoseId);
  if (activeIdx === -1 || targetIdx === -1) return { next: doses, changed: false };

  reorderByEdge(
    groupBlock.doses,
    activeIdx,
    () => groupBlock.doses.findIndex((d) => d.id === targetDoseId),
    edge,
  );

  const next = flattenGroupBlocks(blocks);
  if (sameDoseIdOrder(doses, next)) return { next: doses, changed: false };
  return { next, changed: true, focusGroupId: groupId };
}

export function moveDoseToGroup(
  doses: DoseEvent[],
  doseId: string,
  targetGroupId: number,
  insertTargetDoseId?: string,
  edge: 'before' | 'after' = 'after',
): DndTransformResult {
  const initialBlocks = buildGroupBlocks(doses);
  const sourceBlock = initialBlocks.find((b) => b.doses.some((d) => d.id === doseId));
  if (!sourceBlock || sourceBlock.groupId === targetGroupId) {
    return { next: doses, changed: false };
  }

  const { blocks, removed } = removeDoseFromBlocks(initialBlocks, doseId);
  if (!removed) return { next: doses, changed: false };

  const targetBlock = blocks.find((b) => b.groupId === targetGroupId);
  if (!targetBlock || targetBlock.doses.length === 0) {
    return { next: doses, changed: false };
  }

  const template = targetBlock.doses[0];
  const movedDose = applyGroupTemplate(removed, targetGroupId, template);

  if (insertTargetDoseId) {
    const targetMemberIdx = targetBlock.doses.findIndex((d) => d.id === insertTargetDoseId);
    if (targetMemberIdx !== -1) {
      const insertIdx = edge === 'before' ? targetMemberIdx : targetMemberIdx + 1;
      targetBlock.doses.splice(insertIdx, 0, movedDose);
    } else {
      targetBlock.doses.push(movedDose);
    }
  } else {
    targetBlock.doses.push(movedDose);
  }

  const zhName = REAGENTS[removed.reagentId]?.zhName ?? removed.reagentId;
  const targetMeta = getContainerMeta(template.method);
  return {
    next: flattenGroupBlocks(blocks),
    changed: true,
    focusGroupId: targetGroupId,
    toastText: `已将「${zhName}」加入 ${targetMeta.groupLabel} #${targetGroupId}`,
  };
}

export function splitDoseToNewGroup(
  doses: DoseEvent[],
  doseId: string,
  targetGroupId?: number,
  edge: 'before' | 'after' = 'after',
): DndTransformResult {
  const initialBlocks = buildGroupBlocks(doses);
  const sourceBlock = initialBlocks.find((b) => b.doses.some((d) => d.id === doseId));
  if (!sourceBlock) return { next: doses, changed: false };

  if (sourceBlock.doses.length <= 1) {
    if (targetGroupId !== undefined && targetGroupId !== sourceBlock.groupId) {
      return reorderGroupBlock(doses, sourceBlock.groupId, targetGroupId, edge);
    }
    return { next: doses, changed: false };
  }

  const used = collectBlockGroupIds(initialBlocks);
  const newGid = allocateUnusedGroupId(used);
  const { blocks, removed } = removeDoseFromBlocks(initialBlocks, doseId);
  if (!removed) return { next: doses, changed: false };

  const newBlock: GroupBlock = {
    groupId: newGid,
    key: `group:${newGid}`,
    doses: [{ ...removed, groupId: newGid }],
  };

  if (targetGroupId !== undefined) {
    const targetIdx = blocks.findIndex((b) => b.groupId === targetGroupId);
    if (targetIdx !== -1) {
      const insertIdx = edge === 'before' ? targetIdx : targetIdx + 1;
      blocks.splice(insertIdx, 0, newBlock);
    } else {
      blocks.push(newBlock);
    }
  } else {
    blocks.push(newBlock);
  }

  const zhName = REAGENTS[removed.reagentId]?.zhName ?? removed.reagentId;
  return {
    next: flattenGroupBlocks(blocks),
    changed: true,
    focusGroupId: newGid,
    toastText: `已将「${zhName}」拆分为新分组`,
  };
}

export function mergeGroups(
  doses: DoseEvent[],
  sourceGroupId: number,
  targetGroupId: number,
): DndTransformResult {
  if (sourceGroupId === targetGroupId) return { next: doses, changed: false };
  const blocks = buildGroupBlocks(doses);
  const sourceIdx = blocks.findIndex((b) => b.groupId === sourceGroupId);
  const targetIdx = blocks.findIndex((b) => b.groupId === targetGroupId);
  if (sourceIdx === -1 || targetIdx === -1) return { next: doses, changed: false };

  const sourceBlock = blocks[sourceIdx];
  const targetBlock = blocks[targetIdx];
  if (sourceBlock.doses.length === 0 || targetBlock.doses.length === 0) {
    return { next: doses, changed: false };
  }

  const sourceTitle = formatGroupTitle(sourceBlock.doses, sourceGroupId, sourceBlock.doses[0].method);
  const template = targetBlock.doses[0];
  targetBlock.doses.push(...sourceBlock.doses.map((d) => applyGroupTemplate(d, targetGroupId, template)));
  blocks.splice(sourceIdx, 1);

  const targetMeta = getContainerMeta(template.method);
  return {
    next: flattenGroupBlocks(blocks),
    changed: true,
    focusGroupId: targetGroupId,
    toastText: `已将 ${sourceTitle} 合并至 ${targetMeta.groupLabel} #${targetGroupId}`,
  };
}

export function mergeAllGroups(
  doses: DoseEvent[],
  targetGroupId?: number | null,
): DndTransformResult {
  const blocks = buildGroupBlocks(doses);
  if (blocks.length < 2) return { next: doses, changed: false };

  const destBlock =
    (targetGroupId !== undefined && targetGroupId !== null
      ? blocks.find((b) => b.groupId === targetGroupId)
      : undefined) ?? blocks[0];
  const template = destBlock.doses[0];
  const mergedDoses: DoseEvent[] = [...destBlock.doses];

  for (const b of blocks) {
    if (b.groupId === destBlock.groupId) continue;
    for (const d of b.doses) {
      mergedDoses.push(applyGroupTemplate(d, destBlock.groupId, template));
    }
  }

  const targetMeta = getContainerMeta(template.method);
  return {
    next: mergedDoses,
    changed: true,
    focusGroupId: destBlock.groupId,
    toastText: `已将全部 ${blocks.length} 个分组合并至 ${targetMeta.groupLabel} #${destBlock.groupId}`,
  };
}

export function splitGroup(doses: DoseEvent[], groupId: number): DndTransformResult {
  const blocks = buildGroupBlocks(doses);
  const idx = blocks.findIndex((b) => b.groupId === groupId);
  if (idx === -1 || blocks[idx].doses.length < 2) {
    return { next: doses, changed: false };
  }

  const targetBlock = blocks[idx];
  const used = collectBlockGroupIds(blocks);
  const meta = getContainerMeta(targetBlock.doses[0].method);
  const replacement = expandBlockToSingletons(targetBlock, used);

  blocks.splice(idx, 1, ...replacement);
  return {
    next: flattenGroupBlocks(blocks),
    changed: true,
    focusGroupId: groupId,
    toastText: `已拆分 ${meta.groupLabel} #${groupId}`,
  };
}

export function splitAllGroups(doses: DoseEvent[]): DndTransformResult {
  const blocks = buildGroupBlocks(doses);
  const multiCount = blocks.filter((b) => b.doses.length >= 2).length;
  if (multiCount === 0) return { next: doses, changed: false };

  const used = collectBlockGroupIds(blocks);
  const nextBlocks: GroupBlock[] = [];

  for (const b of blocks) {
    if (b.doses.length < 2) {
      nextBlocks.push(b);
    } else {
      nextBlocks.push(...expandBlockToSingletons(b, used));
    }
  }

  return {
    next: flattenGroupBlocks(nextBlocks),
    changed: true,
    toastText: `已拆分全部 ${multiCount} 个混合分组`,
  };
}
