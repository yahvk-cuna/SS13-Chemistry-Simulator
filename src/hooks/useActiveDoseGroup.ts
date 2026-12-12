import { type Dispatch, type MutableRefObject, type SetStateAction, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getNextGroupId } from '../engine/doseDnd';
import { createDefaultDose, ensureDoseGroups, formatGroupTitle } from '../engine/regimenStorage';
import type { DoseEvent, ReagentDef } from '../engine/types';

interface UseActiveDoseGroupOptions {
  doses: DoseEvent[];
  setDoses: Dispatch<SetStateAction<DoseEvent[]>>;
  latestDosesRef: MutableRefObject<DoseEvent[]>;
  isAnyModalOpen: boolean;
}

export function useActiveDoseGroup({
  doses,
  setDoses,
  latestDosesRef,
  isAnyModalOpen,
}: UseActiveDoseGroupOptions) {
  const [activeGroupId, setActiveGroupId] = useState<number | null>(null);
  const [expandGroupSignal, setExpandGroupSignal] = useState<{ groupId: number; seq: number } | null>(null);
  const activeGroupIdRef = useRef<number | null>(activeGroupId);
  activeGroupIdRef.current = activeGroupId;

  const resolvedActiveGroupId = useMemo(
    () => (activeGroupId !== null && doses.some((d) => d.groupId === activeGroupId) ? activeGroupId : null),
    [activeGroupId, doses],
  );

  useEffect(() => {
    if (activeGroupId !== null && resolvedActiveGroupId === null) {
      activeGroupIdRef.current = null;
      setActiveGroupId(null);
    }
  }, [activeGroupId, resolvedActiveGroupId]);

  const handleDosesChange = useCallback(
    (next: DoseEvent[]) => {
      const grouped = ensureDoseGroups(next);
      latestDosesRef.current = grouped;
      setDoses(grouped);
    },
    [latestDosesRef, setDoses],
  );

  const handleActiveGroupChange = useCallback((groupId: number | null) => {
    activeGroupIdRef.current = groupId;
    setActiveGroupId(groupId);
  }, []);

  useEffect(() => {
    if (resolvedActiveGroupId === null || isAnyModalOpen) return;

    const isPreservedTarget = (target: EventTarget | null): boolean => {
      if (!(target instanceof Element)) return true;
      return Boolean(
        target.closest(
          '.dose-group-card, [data-preserve-active-group], dialog.modal-dialog, .reagent-float, .toast-container, .app-tooltip, button, input, select, textarea, a, label, summary, [role="button"], [role="tab"], [role="slider"], .chart-svg',
        ),
      );
    };

    let downOnBackground = false;
    const handlePointerDown = (e: PointerEvent) => {
      downOnBackground = e.button === 0 && !isPreservedTarget(e.target);
    };
    const handleClick = (e: MouseEvent) => {
      if (downOnBackground && !isPreservedTarget(e.target)) {
        handleActiveGroupChange(null);
      }
      downOnBackground = false;
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('click', handleClick);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('click', handleClick);
    };
  }, [resolvedActiveGroupId, isAnyModalOpen, handleActiveGroupChange]);

  const handleAddReagent = useCallback(
    (def: ReagentDef) => {
      const prevDoses = latestDosesRef.current;
      const curActiveGid = activeGroupIdRef.current;
      const base = createDefaultDose(def);

      if (curActiveGid !== null) {
        const template = prevDoses.find((d) => d.groupId === curActiveGid);
        if (template) {
          const newDose: DoseEvent = {
            ...base,
            groupId: template.groupId,
            method: template.method,
            startTime: template.startTime,
            ivRate: template.ivRate,
          };
          const lastIdx = prevDoses.reduce((acc, d, idx) => (d.groupId === curActiveGid ? idx : acc), -1);
          const next =
            lastIdx !== -1
              ? [...prevDoses.slice(0, lastIdx + 1), newDose, ...prevDoses.slice(lastIdx + 1)]
              : [...prevDoses, newDose];
          latestDosesRef.current = next;
          setDoses(next);
          setExpandGroupSignal((s) => ({ groupId: curActiveGid, seq: (s?.seq ?? 0) + 1 }));
          return;
        }
      }

      const newGid = getNextGroupId(prevDoses);
      const newDose: DoseEvent = { ...base, groupId: newGid };
      const next = [...prevDoses, newDose];
      latestDosesRef.current = next;
      activeGroupIdRef.current = newGid;
      setDoses(next);
      setActiveGroupId(newGid);
    },
    [latestDosesRef, setDoses],
  );

  const activeGroupLabel = useMemo(() => {
    if (resolvedActiveGroupId === null) return undefined;
    const members = doses.filter((d) => d.groupId === resolvedActiveGroupId);
    if (members.length === 0) return undefined;
    const template = members[0];
    const title = formatGroupTitle(members, resolvedActiveGroupId, template.method);
    const ratePart = template.method === 'IV_DRIP' ? ` · ${template.ivRate}u/t` : '';
    return `${title} · t=${template.startTime}s${ratePart}`;
  }, [resolvedActiveGroupId, doses]);

  return {
    resolvedActiveGroupId,
    expandGroupSignal,
    activeGroupLabel,
    handleDosesChange,
    handleActiveGroupChange,
    handleAddReagent,
  };
}
