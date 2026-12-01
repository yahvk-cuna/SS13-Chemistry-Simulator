import { REAGENTS } from './reagents';
import { getContainerMeta } from './regimenStorage';
import type { DoseEvent } from './types';

export type TopLevelBlock =
  | { kind: 'group'; groupId: number; key: string; doses: DoseEvent[] }
  | { kind: 'standalone'; dose: DoseEvent; key: string };

export interface DndTransformResult {
  next: DoseEvent[];
  changed: boolean;
  toastText?: string;
}

export function buildTopLevelBlocks(doses: DoseEvent[]): TopLevelBlock[] {
  const groupBuckets = new Map<number, DoseEvent[]>();
  for (const d of doses) {
    if (d.groupId !== undefined) {
      const list = groupBuckets.get(d.groupId) ?? [];
      list.push(d);
      groupBuckets.set(d.groupId, list);
    }
  }

  const seenGroups = new Set<number>();
  const blocks: TopLevelBlock[] = [];
  for (const d of doses) {
    if (d.groupId !== undefined) {
      if (seenGroups.has(d.groupId)) continue;
      seenGroups.add(d.groupId);
      blocks.push({
        kind: 'group',
        groupId: d.groupId,
        key: `group:${d.groupId}`,
        doses: [...(groupBuckets.get(d.groupId) ?? [])],
      });
    } else {
      blocks.push({
        kind: 'standalone',
        dose: d,
        key: `dose:${d.id}`,
      });
    }
  }
  return blocks;
}

export function flattenTopLevelBlocks(blocks: TopLevelBlock[]): DoseEvent[] {
  const result: DoseEvent[] = [];
  for (const b of blocks) {
    if (b.kind === 'group') {
      result.push(...b.doses);
    } else {
      result.push(b.dose);
    }
  }
  return result;
}

export function getNextGroupId(doses: DoseEvent[]): number {
  const used = new Set<number>();
  for (const d of doses) {
    if (d.groupId !== undefined) used.add(d.groupId);
  }
  let n = 1;
  while (used.has(n) && n < 99) n += 1;
  return n;
}

function sameDoseIdOrder(a: DoseEvent[], b: DoseEvent[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].id !== b[i].id) return false;
  }
  return true;
}

function removeDoseFromBlocks(blocks: TopLevelBlock[], doseId: string): {
  blocks: TopLevelBlock[];
  removed?: DoseEvent;
  originalBlockIdx: number;
} {
  let removed: DoseEvent | undefined;
  let originalBlockIdx = -1;
  const nextBlocks: TopLevelBlock[] = [];

  blocks.forEach((b, idx) => {
    if (b.kind === 'standalone') {
      if (b.dose.id === doseId) {
        removed = b.dose;
        originalBlockIdx = idx;
      } else {
        nextBlocks.push(b);
      }
    } else {
      const idxInGroup = b.doses.findIndex((d) => d.id === doseId);
      if (idxInGroup !== -1) {
        removed = b.doses[idxInGroup];
        originalBlockIdx = idx;
        const remaining = b.doses.filter((d) => d.id !== doseId);
        if (remaining.length > 0) {
          nextBlocks.push({ ...b, doses: remaining });
        }
      } else {
        nextBlocks.push(b);
      }
    }
  });

  return { blocks: nextBlocks, removed, originalBlockIdx };
}

export function reorderTopLevelBlock(
  doses: DoseEvent[],
  activeKey: string,
  targetKey: string,
  edge: 'before' | 'after',
): DndTransformResult {
  if (activeKey === targetKey) return { next: doses, changed: false };
  const blocks = buildTopLevelBlocks(doses);
  const activeIdx = blocks.findIndex((b) => b.key === activeKey);
  const targetIdx = blocks.findIndex((b) => b.key === targetKey);
  if (activeIdx === -1 || targetIdx === -1) return { next: doses, changed: false };

  const [moved] = blocks.splice(activeIdx, 1);
  const adjustedTargetIdx = blocks.findIndex((b) => b.key === targetKey);
  const insertIdx = edge === 'before' ? adjustedTargetIdx : adjustedTargetIdx + 1;
  blocks.splice(insertIdx, 0, moved);

  const next = flattenTopLevelBlocks(blocks);
  if (sameDoseIdOrder(doses, next)) return { next: doses, changed: false };
  return { next, changed: true };
}

export function reorderWithinGroup(
  doses: DoseEvent[],
  groupId: number,
  activeDoseId: string,
  targetDoseId: string,
  edge: 'before' | 'after',
): DndTransformResult {
  if (activeDoseId === targetDoseId) return { next: doses, changed: false };
  const blocks = buildTopLevelBlocks(doses);
  const groupBlock = blocks.find((b) => b.kind === 'group' && b.groupId === groupId);
  if (!groupBlock || groupBlock.kind !== 'group') return { next: doses, changed: false };

  const activeIdx = groupBlock.doses.findIndex((d) => d.id === activeDoseId);
  const targetIdx = groupBlock.doses.findIndex((d) => d.id === targetDoseId);
  if (activeIdx === -1 || targetIdx === -1) return { next: doses, changed: false };

  const [moved] = groupBlock.doses.splice(activeIdx, 1);
  const adjustedTargetIdx = groupBlock.doses.findIndex((d) => d.id === targetDoseId);
  const insertIdx = edge === 'before' ? adjustedTargetIdx : adjustedTargetIdx + 1;
  groupBlock.doses.splice(insertIdx, 0, moved);

  const next = flattenTopLevelBlocks(blocks);
  if (sameDoseIdOrder(doses, next)) return { next: doses, changed: false };
  return { next, changed: true };
}

export function moveDoseToGroup(
  doses: DoseEvent[],
  doseId: string,
  targetGroupId: number,
  insertTargetDoseId?: string,
  edge: 'before' | 'after' = 'after',
): DndTransformResult {
  const sourceDose = doses.find((d) => d.id === doseId);
  if (!sourceDose || sourceDose.groupId === targetGroupId) {
    return { next: doses, changed: false };
  }

  const initialBlocks = buildTopLevelBlocks(doses);
  const { blocks, removed } = removeDoseFromBlocks(initialBlocks, doseId);
  if (!removed) return { next: doses, changed: false };

  const targetBlock = blocks.find((b) => b.kind === 'group' && b.groupId === targetGroupId);
  if (!targetBlock || targetBlock.kind !== 'group' || targetBlock.doses.length === 0) {
    return { next: doses, changed: false };
  }

  const template = targetBlock.doses[0];
  const movedDose: DoseEvent = {
    ...removed,
    groupId: targetGroupId,
    method: template.method,
    startTime: template.startTime,
    ivRate: template.ivRate,
  };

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
    next: flattenTopLevelBlocks(blocks),
    changed: true,
    toastText: `已将「${zhName}」加入 ${targetMeta.groupLabel} #${targetGroupId}`,
  };
}

export function ejectDoseFromGroup(
  doses: DoseEvent[],
  doseId: string,
  targetBlockKey?: string,
  edge: 'before' | 'after' = 'after',
): DndTransformResult {
  const sourceDose = doses.find((d) => d.id === doseId);
  if (!sourceDose || sourceDose.groupId === undefined) {
    return { next: doses, changed: false };
  }

  const initialBlocks = buildTopLevelBlocks(doses);
  const { blocks, removed, originalBlockIdx } = removeDoseFromBlocks(initialBlocks, doseId);
  if (!removed) return { next: doses, changed: false };

  const ejectedDose: DoseEvent = { ...removed };
  delete ejectedDose.groupId;
  const newBlock: TopLevelBlock = {
    kind: 'standalone',
    dose: ejectedDose,
    key: `dose:${ejectedDose.id}`,
  };

  if (targetBlockKey) {
    const targetIdx = blocks.findIndex((b) => b.key === targetBlockKey);
    if (targetIdx !== -1) {
      const insertIdx = edge === 'before' ? targetIdx : targetIdx + 1;
      blocks.splice(insertIdx, 0, newBlock);
    } else if (originalBlockIdx >= 0 && originalBlockIdx <= blocks.length) {
      blocks.splice(originalBlockIdx, 0, newBlock);
    } else {
      blocks.push(newBlock);
    }
  } else {
    blocks.push(newBlock);
  }

  const zhName = REAGENTS[removed.reagentId]?.zhName ?? removed.reagentId;
  return {
    next: flattenTopLevelBlocks(blocks),
    changed: true,
    toastText: `已将「${zhName}」移出为独立给药`,
  };
}

export function mergeDosesIntoNewGroup(
  doses: DoseEvent[],
  sourceDoseId: string,
  targetDoseId: string,
): DndTransformResult {
  if (sourceDoseId === targetDoseId) return { next: doses, changed: false };
  const targetDose = doses.find((d) => d.id === targetDoseId);
  if (!targetDose || targetDose.groupId !== undefined) {
    return { next: doses, changed: false };
  }

  const initialBlocks = buildTopLevelBlocks(doses);
  const { blocks, removed: sourceDose } = removeDoseFromBlocks(initialBlocks, sourceDoseId);
  if (!sourceDose) return { next: doses, changed: false };

  const targetBlockIdx = blocks.findIndex((b) => b.kind === 'standalone' && b.dose.id === targetDoseId);
  if (targetBlockIdx === -1) return { next: doses, changed: false };

  const newGid = getNextGroupId(doses);
  const mergedTarget: DoseEvent = { ...targetDose, groupId: newGid };
  const mergedSource: DoseEvent = {
    ...sourceDose,
    groupId: newGid,
    method: targetDose.method,
    startTime: targetDose.startTime,
    ivRate: targetDose.ivRate,
  };

  blocks[targetBlockIdx] = {
    kind: 'group',
    groupId: newGid,
    key: `group:${newGid}`,
    doses: [mergedTarget, mergedSource],
  };

  const targetMeta = getContainerMeta(targetDose.method);
  return {
    next: flattenTopLevelBlocks(blocks),
    changed: true,
    toastText: `已合并为 ${targetMeta.groupLabel} #${newGid}`,
  };
}

export function mergeGroups(
  doses: DoseEvent[],
  sourceGroupId: number,
  targetGroupId: number,
): DndTransformResult {
  if (sourceGroupId === targetGroupId) return { next: doses, changed: false };
  const blocks = buildTopLevelBlocks(doses);
  const sourceIdx = blocks.findIndex((b) => b.kind === 'group' && b.groupId === sourceGroupId);
  const targetIdx = blocks.findIndex((b) => b.kind === 'group' && b.groupId === targetGroupId);
  if (sourceIdx === -1 || targetIdx === -1) return { next: doses, changed: false };

  const sourceBlock = blocks[sourceIdx];
  const targetBlock = blocks[targetIdx];
  if (sourceBlock.kind !== 'group' || targetBlock.kind !== 'group' || targetBlock.doses.length === 0) {
    return { next: doses, changed: false };
  }

  const template = targetBlock.doses[0];
  const syncedSources = sourceBlock.doses.map((d) => ({
    ...d,
    groupId: targetGroupId,
    method: template.method,
    startTime: template.startTime,
    ivRate: template.ivRate,
  }));

  targetBlock.doses.push(...syncedSources);
  blocks.splice(sourceIdx, 1);

  const sourceMeta = getContainerMeta(sourceBlock.doses[0].method);
  const targetMeta = getContainerMeta(template.method);
  return {
    next: flattenTopLevelBlocks(blocks),
    changed: true,
    toastText: `已将 ${sourceMeta.groupLabel} #${sourceGroupId} 合并至 ${targetMeta.groupLabel} #${targetGroupId}`,
  };
}

export function mergeGroupWithStandalone(
  doses: DoseEvent[],
  sourceGroupId: number,
  targetDoseId: string,
): DndTransformResult {
  const blocks = buildTopLevelBlocks(doses);
  const sourceIdx = blocks.findIndex((b) => b.kind === 'group' && b.groupId === sourceGroupId);
  const targetIdx = blocks.findIndex((b) => b.kind === 'standalone' && b.dose.id === targetDoseId);
  if (sourceIdx === -1 || targetIdx === -1) return { next: doses, changed: false };

  const sourceBlock = blocks[sourceIdx];
  const targetBlock = blocks[targetIdx];
  if (sourceBlock.kind !== 'group' || targetBlock.kind !== 'standalone') {
    return { next: doses, changed: false };
  }

  const targetDose = targetBlock.dose;
  const syncedTarget: DoseEvent = {
    ...targetDose,
    groupId: sourceGroupId,
  };
  const syncedSources = sourceBlock.doses.map((d) => ({
    ...d,
    groupId: sourceGroupId,
    method: targetDose.method,
    startTime: targetDose.startTime,
    ivRate: targetDose.ivRate,
  }));

  blocks[targetIdx] = {
    kind: 'group',
    groupId: sourceGroupId,
    key: `group:${sourceGroupId}`,
    doses: [syncedTarget, ...syncedSources],
  };
  blocks.splice(sourceIdx, 1);

  const targetMeta = getContainerMeta(targetDose.method);
  return {
    next: flattenTopLevelBlocks(blocks),
    changed: true,
    toastText: `已合并至 ${targetMeta.groupLabel} #${sourceGroupId}`,
  };
}
