import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { REAGENTS } from '../../engine/reagents';
import type { DoseEvent, ReagentDef } from '../../engine/types';

export function useReagentPopovers(doses: DoseEvent[]) {
  const [openPopovers, setOpenPopovers] = useState<{ doseId: string; z: number }[]>([]);
  const [hoveredInfo, setHoveredInfo] = useState<{ def: ReagentDef; anchor: HTMLElement } | null>(null);
  const popoverRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const popoverZRef = useRef(0);
  const doseNameBtnRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const showHoverTooltip = useCallback((def: ReagentDef, anchor: HTMLElement) => {
    setHoveredInfo({ def, anchor });
  }, []);

  const clearHoverTooltip = useCallback(() => {
    setHoveredInfo(null);
  }, []);

  useEffect(() => {
    if (!hoveredInfo) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setHoveredInfo(null);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [hoveredInfo]);

  const openPopoverEntries = useMemo(
    () =>
      openPopovers.flatMap(({ doseId, z }) => {
        const dose = doses.find((d) => d.id === doseId);
        const def = dose ? REAGENTS[dose.reagentId] : undefined;
        return dose && def ? [{ dose, def, z }] : [];
      }),
    [openPopovers, doses],
  );

  useEffect(() => {
    if (openPopoverEntries.length === openPopovers.length) return;
    setOpenPopovers((prev) => prev.filter((p) => openPopoverEntries.some((e) => e.dose.id === p.doseId)));
  }, [openPopovers, openPopoverEntries]);

  const closePopover = useCallback((doseId: string) => {
    setOpenPopovers((prev) => prev.filter((p) => p.doseId !== doseId));
  }, []);

  const bringPopoverToFront = useCallback((doseId: string) => {
    const z = ++popoverZRef.current;
    setOpenPopovers((prev) => {
      const current = prev.find((p) => p.doseId === doseId);
      if (!current || prev.every((p) => p.z <= current.z)) return prev;
      return prev.map((p) => (p.doseId === doseId ? { ...p, z } : p));
    });
  }, []);

  useEffect(() => {
    if (openPopovers.length === 0) return;

    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      for (const [doseId, el] of Object.entries(popoverRefs.current)) {
        if (el?.contains(target)) {
          bringPopoverToFront(doseId);
          return;
        }
      }
      for (const btn of Object.values(doseNameBtnRefs.current)) {
        if (btn?.contains(target)) return;
      }
      setOpenPopovers([]);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const top = openPopovers.reduce((a, b) => (b.z > a.z ? b : a));
      closePopover(top.doseId);
      doseNameBtnRefs.current[top.doseId]?.focus();
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openPopovers, bringPopoverToFront, closePopover]);

  const toggleDosePopover = useCallback((doseId: string) => {
    setHoveredInfo(null);
    const z = ++popoverZRef.current;
    setOpenPopovers((prev) =>
      prev.some((p) => p.doseId === doseId) ? prev.filter((p) => p.doseId !== doseId) : [...prev, { doseId, z }],
    );
  }, []);

  const openDoseIdSet = useMemo(() => new Set(openPopovers.map((p) => p.doseId)), [openPopovers]);

  const registerDoseNameBtn = useCallback((doseId: string, el: HTMLButtonElement | null) => {
    if (el) doseNameBtnRefs.current[doseId] = el;
    else delete doseNameBtnRefs.current[doseId];
  }, []);

  const registerPopoverNode = useCallback((doseId: string, node: HTMLDivElement | null) => {
    if (node) popoverRefs.current[doseId] = node;
    else delete popoverRefs.current[doseId];
  }, []);

  return {
    openPopoverEntries,
    openDoseIdSet,
    hoveredInfo,
    doseNameBtnRefs,
    showHoverTooltip,
    clearHoverTooltip,
    toggleDosePopover,
    closePopover,
    registerDoseNameBtn,
    registerPopoverNode,
  };
}
