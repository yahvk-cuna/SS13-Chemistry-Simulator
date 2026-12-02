import { type DraggableAttributes, useDraggable, useDroppable } from '@dnd-kit/core';
import type { SyntheticListenerMap } from '@dnd-kit/core/dist/hooks/utilities';
import { type MouseEvent, type ReactNode, useCallback } from 'react';

export type DndDragData =
  | { kind: 'group'; groupId: number }
  | { kind: 'member'; doseId: string; fromGroupId: number };

export type DndDropData =
  | { kind: 'group'; groupId: number }
  | { kind: 'member'; doseId: string; groupId: number }
  | { kind: 'eject' };

export interface DragHandleProps {
  attributes: DraggableAttributes;
  listeners: SyntheticListenerMap | undefined;
  setActivatorNodeRef: (element: HTMLElement | null) => void;
}

interface DraggableDroppableItemProps {
  dragId: string;
  dropId: string;
  dragData: DndDragData;
  dropData: DndDropData;
  className: string;
  onClick?: (e: MouseEvent<HTMLDivElement>) => void;
  children: (handleProps: DragHandleProps) => ReactNode;
}

export function DraggableDroppableItem({
  dragId,
  dropId,
  dragData,
  dropData,
  className,
  onClick,
  children,
}: DraggableDroppableItemProps) {
  const {
    attributes,
    listeners,
    setNodeRef: setDraggableRef,
    setActivatorNodeRef,
    isDragging,
  } = useDraggable({
    id: dragId,
    data: dragData,
  });

  const { setNodeRef: setDroppableRef } = useDroppable({
    id: dropId,
    data: dropData,
  });

  const setNodeRef = useCallback(
    (node: HTMLElement | null) => {
      setDraggableRef(node);
      setDroppableRef(node);
    },
    [setDraggableRef, setDroppableRef],
  );

  return (
    <div
      ref={setNodeRef}
      className={`${className}${isDragging ? ' dnd-dragging-source' : ''}`}
      onClick={onClick}
    >
      {children({ attributes, listeners, setActivatorNodeRef })}
    </div>
  );
}

export const DraggableDroppableBlock = DraggableDroppableItem;
export const DraggableDroppableMember = DraggableDroppableItem;

interface EjectDropZoneProps {
  active: boolean;
}

export function EjectDropZone({ active }: EjectDropZoneProps) {
  const { setNodeRef, isOver } = useDroppable({
    id: 'drop:eject',
    data: { kind: 'eject' } satisfies DndDropData,
  });

  return (
    <div ref={setNodeRef} className={`dnd-eject-zone${active || isOver ? ' active' : ''}`}>
      拖到此处松手，拆分为新分组
    </div>
  );
}
