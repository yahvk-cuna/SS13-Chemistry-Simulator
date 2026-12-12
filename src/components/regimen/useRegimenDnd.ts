import {
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  pointerWithin,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragMoveEvent,
  type DragOverEvent,
  type DragStartEvent,
  type Over,
} from '@dnd-kit/core';
import { useCallback, useRef, useState } from 'react';
import { clamp } from '../../engine/constants';
import {
  type DndTransformResult,
  mergeGroups,
  moveDoseToGroup,
  reorderGroupBlock,
  reorderWithinGroup,
  splitDoseToNewGroup,
} from '../../engine/doseDnd';
import type { ContainerGroupSummary } from '../../engine/regimenWarnings';
import type { DoseEvent } from '../../engine/types';
import type { DndDragData, DndDropData } from '../RegimenDndPrimitives';

export type DropIntent =
  | { type: 'reorder-group'; targetGroupId: number; edge: 'before' | 'after' }
  | { type: 'merge-groups'; targetGroupId: number }
  | { type: 'reorder-member'; groupId: number; targetDoseId: string; edge: 'before' | 'after' }
  | { type: 'insert-in-group'; targetGroupId: number; targetDoseId?: string; edge?: 'before' | 'after' }
  | { type: 'split-to-new-group'; targetGroupId?: number; edge?: 'before' | 'after' };

function computeDropIntent(
  drag: DndDragData | null,
  over: Over | null,
  pointerY: number | null,
): DropIntent | null {
  if (!drag || !over) return null;
  const dropData = over.data.current as DndDropData | undefined;
  if (!dropData) return null;

  const rect = over.rect;
  const ratio =
    pointerY !== null && rect.height > 0 ? clamp((pointerY - rect.top) / rect.height, 0, 1) : 0.5;

  if (drag.kind === 'group') {
    if (dropData.kind === 'group') {
      if (dropData.groupId === drag.groupId) return null;
      if (ratio < 0.22) return { type: 'reorder-group', targetGroupId: dropData.groupId, edge: 'before' };
      if (ratio > 0.78) return { type: 'reorder-group', targetGroupId: dropData.groupId, edge: 'after' };
      return { type: 'merge-groups', targetGroupId: dropData.groupId };
    }
    return null;
  }

  if (dropData.kind === 'eject') {
    return { type: 'split-to-new-group' };
  }
  if (dropData.kind === 'member') {
    if (dropData.doseId === drag.doseId) return null;
    const edge: 'before' | 'after' = ratio < 0.5 ? 'before' : 'after';
    if (dropData.groupId === drag.fromGroupId) {
      return { type: 'reorder-member', groupId: dropData.groupId, targetDoseId: dropData.doseId, edge };
    }
    return { type: 'insert-in-group', targetGroupId: dropData.groupId, targetDoseId: dropData.doseId, edge };
  }
  if (dropData.kind === 'group') {
    if (dropData.groupId === drag.fromGroupId) {
      if (ratio < 0.14 || ratio > 0.86) {
        return { type: 'split-to-new-group', targetGroupId: dropData.groupId, edge: ratio < 0.14 ? 'before' : 'after' };
      }
      return null;
    }
    if (ratio < 0.2 || ratio > 0.8) {
      return { type: 'split-to-new-group', targetGroupId: dropData.groupId, edge: ratio < 0.2 ? 'before' : 'after' };
    }
    return { type: 'insert-in-group', targetGroupId: dropData.groupId };
  }
  return null;
}

interface UseRegimenDndOptions {
  doses: DoseEvent[];
  containerGroupMap: ReadonlyMap<number, ContainerGroupSummary>;
  onDragStartExtra: () => void;
  onApplyTransform: (result: DndTransformResult) => void;
}

export function useRegimenDnd({
  doses,
  containerGroupMap,
  onDragStartExtra,
  onApplyTransform,
}: UseRegimenDndOptions) {
  const [activeDrag, setActiveDrag] = useState<DndDragData | null>(null);
  const [dropIntent, setDropIntent] = useState<DropIntent | null>(null);
  const activeDragRef = useRef<DndDragData | null>(null);
  const dropIntentRef = useRef<DropIntent | null>(null);
  const dragStartPointerRef = useRef<{ x: number; y: number } | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 6 } }),
    useSensor(KeyboardSensor),
  );

  const collisionDetection: CollisionDetection = useCallback((args) => {
    const dragData = args.active.data.current as DndDragData | undefined;
    if (!dragData) return [];

    const filtered = args.droppableContainers.filter((container) => {
      const dropData = container.data.current as DndDropData | undefined;
      if (!dropData) return false;
      if (dragData.kind === 'group') {
        return dropData.kind === 'group' && dropData.groupId !== dragData.groupId;
      }
      if (dropData.kind === 'member') {
        return dropData.doseId !== dragData.doseId;
      }
      return dropData.kind === 'group' || dropData.kind === 'eject';
    });

    if (args.pointerCoordinates) {
      const hits = pointerWithin({ ...args, droppableContainers: filtered });
      if (dragData.kind === 'member' && hits.length > 0) {
        const memberHits = hits.filter((h) => {
          const dropData = h.data?.droppableContainer?.data?.current as DndDropData | undefined;
          return dropData?.kind === 'member';
        });
        if (memberHits.length > 0) return memberHits;
      }
      return hits;
    }

    return closestCenter({ ...args, droppableContainers: filtered });
  }, []);

  const getPointerYForDrag = (deltaY: number, translatedRect: { top: number; height: number } | null): number | null => {
    if (dragStartPointerRef.current) return dragStartPointerRef.current.y + deltaY;
    if (translatedRect) return translatedRect.top + translatedRect.height / 2;
    return null;
  };

  const clearDragState = useCallback(() => {
    activeDragRef.current = null;
    dropIntentRef.current = null;
    dragStartPointerRef.current = null;
    setActiveDrag(null);
    setDropIntent(null);
  }, []);

  const handleDragStart = (event: DragStartEvent) => {
    onDragStartExtra();
    const data = (event.active.data.current as DndDragData | undefined) ?? null;
    activeDragRef.current = data;
    setActiveDrag(data);
    dropIntentRef.current = null;
    setDropIntent(null);

    const ev = event.activatorEvent;
    let startPt: { x: number; y: number } | null = null;
    if (ev && 'clientX' in ev && typeof ev.clientX === 'number' && 'clientY' in ev && typeof ev.clientY === 'number') {
      startPt = { x: ev.clientX, y: ev.clientY };
    } else if (ev && 'touches' in ev) {
      const touches = (ev as TouchEvent).touches;
      if (touches && touches.length > 0) {
        startPt = { x: touches[0].clientX, y: touches[0].clientY };
      }
    } else if (event.active.rect.current.initial) {
      const r = event.active.rect.current.initial;
      startPt = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }
    dragStartPointerRef.current = startPt;
  };

  const handleDragMoveOrOver = (event: DragMoveEvent | DragOverEvent) => {
    const pointerY = getPointerYForDrag(event.delta.y, event.active.rect.current.translated);
    const nextIntent = computeDropIntent(activeDragRef.current, event.over, pointerY);
    dropIntentRef.current = nextIntent;
    setDropIntent(nextIntent);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const drag = activeDragRef.current;
    const pointerY = getPointerYForDrag(event.delta.y, event.active.rect.current.translated);
    const intent = computeDropIntent(drag, event.over, pointerY) ?? dropIntentRef.current;
    clearDragState();

    if (!drag || !intent) return;

    let result: DndTransformResult = { next: doses, changed: false };
    if (drag.kind === 'group') {
      if (intent.type === 'reorder-group') {
        result = reorderGroupBlock(doses, drag.groupId, intent.targetGroupId, intent.edge);
      } else if (intent.type === 'merge-groups') {
        result = mergeGroups(doses, drag.groupId, intent.targetGroupId);
      }
    } else {
      if (intent.type === 'reorder-member') {
        result = reorderWithinGroup(doses, intent.groupId, drag.doseId, intent.targetDoseId, intent.edge);
      } else if (intent.type === 'insert-in-group') {
        result = moveDoseToGroup(doses, drag.doseId, intent.targetGroupId, intent.targetDoseId, intent.edge);
      } else if (intent.type === 'split-to-new-group') {
        result = splitDoseToNewGroup(doses, drag.doseId, intent.targetGroupId, intent.edge);
      }
    }

    onApplyTransform(result);
  };

  const getOverlayActionLabel = (): string | null => {
    if (!dropIntent) return null;
    if (dropIntent.type === 'reorder-group' || dropIntent.type === 'reorder-member') return '调整顺序';
    if (dropIntent.type === 'insert-in-group') {
      const targetGroup = containerGroupMap.get(dropIntent.targetGroupId);
      return targetGroup ? `加入 ${targetGroup.meta.groupLabel} #${targetGroup.groupId}` : '加入分组';
    }
    if (dropIntent.type === 'merge-groups') {
      const targetGroup = containerGroupMap.get(dropIntent.targetGroupId);
      return targetGroup ? `合并至 ${targetGroup.meta.groupLabel} #${targetGroup.groupId}` : '合并分组';
    }
    if (dropIntent.type === 'split-to-new-group') return '拆分为新分组';
    return null;
  };

  return {
    sensors,
    collisionDetection,
    activeDrag,
    dropIntent,
    handleDragStart,
    handleDragMoveOrOver,
    handleDragEnd,
    clearDragState,
    overlayActionLabel: getOverlayActionLabel(),
  };
}
