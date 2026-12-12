import {
  DndContext,
  DragOverlay,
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
import {
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  Bookmark,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FileText,
  GripVertical,
  Layers,
  Plus,
  Save,
  Syringe,
  Trash2,
  Unlink2,
  Upload,
} from 'lucide-react';
import { type ChangeEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  MAX_DURATION_SECONDS,
  PATCH_MAX_VOLUME,
  PATCH_TRANSFER_PER_TICK,
  PILL_MAX_VOLUME,
  SYRINGE_MAX_VOLUME,
  clamp,
} from '../engine/constants';
import {
  type DndTransformResult,
  buildGroupBlocks,
  getNextGroupId,
  mergeAllGroups,
  mergeGroups,
  moveDoseToGroup,
  reorderGroupBlock,
  reorderWithinGroup,
  splitAllGroups,
  splitDoseToNewGroup,
  splitGroup,
} from '../engine/doseDnd';
import { NumericInput } from './NumericInput';
import { ReagentFloat } from './ReagentFloat';
import {
  type DndDragData,
  type DndDropData,
  DraggableDroppableBlock,
  DraggableDroppableMember,
  EjectDropZone,
} from './RegimenDndPrimitives';
import {
  REAGENTS,
  computeEffectiveOD,
  getDisplayColor,
  isChemicalAllergyTrigger,
  isNoAllergyReagent,
  isPurityIndependentEffect,
} from '../engine/reagents';
import {
  type ContainerMeta,
  type PlainTextRecipeFormat,
  areReagentsContainerIncompatible,
  cloneRegimenDoses,
  cloneRegimenDosesForAppend,
  createOrUpdateSavedRegimen,
  ensureDoseGroups,
  formatGroupTitle,
  formatRegimenPlainText,
  getContainerMeta,
  loadSavedRegimensFromStorage,
  parseRegimensJson,
  saveRegimensToStorage,
  serializeRegimensJson,
} from '../engine/regimenStorage';
import type { BannerNotice } from '../App';
import type { DeliveryMethod, DoseEvent, ReagentDef, SavedRegimen } from '../engine/types';

interface RegimenPanelProps {
  doses: DoseEvent[];
  onChange: (next: DoseEvent[]) => void;
  activeGroupId: number | null;
  onActiveGroupChange: (groupId: number | null) => void;
  onAddReagent: (def: ReagentDef) => void;
  expandGroupSignal?: { groupId: number; seq: number } | null;
  patientAllergies: string[];
  hasChemicalAllergy: boolean;
  scenarioVersion?: number;
  onNotify?: (notice: BannerNotice) => void;
  onOpenReagentLibrary: (targetGroupId?: number) => void;
  onInspectReagent?: (def: ReagentDef) => void;
}

const QUICK_ADD_IDS = [
  'libital',
  'lenturi',
  'sal_acid',
  'oxandrolone',
  'multiver',
  'syriniver',
  'salbutamol',
  'atropine',
];

const DELIVERY_OPTIONS: { value: DeliveryMethod; label: string }[] = [
  { value: 'INJECT', label: '注射' },
  { value: 'INGEST', label: '口服 / 药丸' },
  { value: 'PATCH', label: '贴片' },
  { value: 'IV_DRIP', label: '静脉滴注' },
  { value: 'TOUCH', label: '接触泼洒' },
  { value: 'VAPOR', label: '蒸气喷洒' },
];

export function RegimenPanel({
  doses,
  onChange,
  activeGroupId,
  onActiveGroupChange,
  onAddReagent,
  expandGroupSignal,
  patientAllergies,
  hasChemicalAllergy,
  scenarioVersion,
  onNotify,
  onOpenReagentLibrary,
  onInspectReagent,
}: RegimenPanelProps) {
  const patientAllergySet = useMemo(() => new Set(patientAllergies), [patientAllergies]);
  const [savedOpen, setSavedOpen] = useState(false);
  const [plainTextOpen, setPlainTextOpen] = useState(false);
  const [plainTextFormat, setPlainTextFormat] = useState<PlainTextRecipeFormat>('multiline');
  const [plainTextIncludeDisabled, setPlainTextIncludeDisabled] = useState(false);
  const [savedRegimens, setSavedRegimens] = useState<SavedRegimen[]>(() => loadSavedRegimensFromStorage());
  const [schemeName, setSchemeName] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmOverwriteId, setConfirmOverwriteId] = useState<string | null>(null);
  const prevScenarioVersionRef = useRef(scenarioVersion);
  const [collapsedIds, setCollapsedIds] = useState<Record<string, boolean>>({});
  const [collapsedGroupIds, setCollapsedGroupIds] = useState<Record<number, boolean>>({});
  const [openPopovers, setOpenPopovers] = useState<{ doseId: string; z: number }[]>([]);
  const [hoveredInfo, setHoveredInfo] = useState<{ def: ReagentDef; anchor: HTMLElement } | null>(null);
  const popoverRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const popoverZRef = useRef(0);
  const doseNameBtnRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  type DropIntent =
    | { type: 'reorder-group'; targetGroupId: number; edge: 'before' | 'after' }
    | { type: 'merge-groups'; targetGroupId: number }
    | { type: 'reorder-member'; groupId: number; targetDoseId: string; edge: 'before' | 'after' }
    | { type: 'insert-in-group'; targetGroupId: number; targetDoseId?: string; edge?: 'before' | 'after' }
    | { type: 'split-to-new-group'; targetGroupId?: number; edge?: 'before' | 'after' };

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

  const showHoverTooltip = (def: ReagentDef, el: HTMLElement) => {
    setHoveredInfo({ def, anchor: el });
  };

  useEffect(() => {
    if (!hoveredInfo) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setHoveredInfo(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [hoveredInfo]);

  useEffect(() => {
    if (prevScenarioVersionRef.current === scenarioVersion) return;
    prevScenarioVersionRef.current = scenarioVersion;
    setSchemeName('');
    setConfirmDeleteId(null);
    setConfirmOverwriteId(null);
  }, [scenarioVersion]);

  useEffect(() => {
    if (!confirmDeleteId) return;
    const timer = window.setTimeout(() => setConfirmDeleteId(null), 3000);
    return () => window.clearTimeout(timer);
  }, [confirmDeleteId]);

  useEffect(() => {
    if (!expandGroupSignal) return;
    setCollapsedGroupIds((prev) => {
      if (!prev[expandGroupSignal.groupId]) return prev;
      const next = { ...prev };
      delete next[expandGroupSignal.groupId];
      return next;
    });
  }, [expandGroupSignal]);

  useEffect(() => {
    if (!confirmOverwriteId) return;
    const timer = window.setTimeout(() => setConfirmOverwriteId(null), 3000);
    return () => window.clearTimeout(timer);
  }, [confirmOverwriteId]);

  const updateSavedList = (next: SavedRegimen[]) => {
    setSavedRegimens(next);
    saveRegimensToStorage(next);
  };

  const matchedByName = useMemo(() => {
    const clean = schemeName.trim();
    return clean ? savedRegimens.some((item) => item.name.trim() === clean) : false;
  }, [savedRegimens, schemeName]);

  const handleSaveCurrent = () => {
    if (doses.length === 0) return;
    const prevSaved = savedRegimens;
    const isOverwrite = matchedByName;
    const { list, saved } = createOrUpdateSavedRegimen(savedRegimens, schemeName, doses);
    updateSavedList(list);
    setSchemeName(saved.name);
    if (isOverwrite && onNotify) {
      onNotify({
        type: 'neutral',
        text: `已覆盖保存方案「${saved.name}」（共 ${saved.doses.length} 项）`,
        durationMs: 12000,
        action: {
          label: '撤销',
          onAction: () => {
            updateSavedList(prevSaved);
          },
        },
      });
    } else {
      onNotify?.({ type: 'good', text: `已保存方案「${saved.name}」（共 ${saved.doses.length} 项）` });
    }
  };

  const handleOverwriteRegimen = (item: SavedRegimen) => {
    if (doses.length === 0) return;
    if (confirmOverwriteId !== item.id) {
      setConfirmOverwriteId(item.id);
      return;
    }
    const { list, saved } = createOrUpdateSavedRegimen(savedRegimens, item.name, doses, item.id);
    updateSavedList(list);
    setConfirmOverwriteId(null);
    onNotify?.({ type: 'good', text: `已用当前给药覆盖「${saved.name}」` });
  };

  const handleLoadRegimen = (item: SavedRegimen) => {
    const prevDoses = doses.map((d) => ({ ...d }));
    const prevActiveGroupId = activeGroupId;
    const prevSchemeName = schemeName;
    onChange(ensureDoseGroups(cloneRegimenDoses(item.doses)));
    onActiveGroupChange(null);
    setSchemeName(item.name);
    if (prevDoses.length > 0 && onNotify) {
      onNotify({
        type: 'neutral',
        text: `已加载方案「${item.name}」`,
        durationMs: 12000,
        action: {
          label: '撤销',
          onAction: () => {
            onChange(prevDoses);
            onActiveGroupChange(prevActiveGroupId);
            setSchemeName(prevSchemeName);
          },
        },
      });
    } else {
      onNotify?.({ type: 'good', text: `已加载方案「${item.name}」` });
    }
  };

  const handleAppendRegimen = (item: SavedRegimen) => {
    onChange([...doses, ...cloneRegimenDosesForAppend(item.doses, doses)]);
    onNotify?.({ type: 'good', text: `已追加「${item.name}」的 ${item.doses.length} 项药品` });
  };

  const handleDeleteRegimen = (item: SavedRegimen) => {
    if (confirmDeleteId !== item.id) {
      setConfirmDeleteId(item.id);
      return;
    }
    const next = savedRegimens.filter((r) => r.id !== item.id);
    updateSavedList(next);
    setConfirmDeleteId(null);
    onNotify?.({ type: 'neutral', text: `已删除方案「${item.name}」` });
  };

  const copyJsonPayload = async (targets: SavedRegimen[], successLabel: string) => {
    const json = serializeRegimensJson(targets);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(json);
        onNotify?.({ type: 'good', text: successLabel });
        return;
      }
    } catch {
      // Fallback to import drawer textarea below
    }
    setSavedOpen(true);
    setImportOpen(true);
    setImportText(json);
    onNotify?.({ type: 'neutral', text: '已在「方案存档」文本框生成 JSON，可手动复制' });
  };

  const handleCopyCurrentJson = () => {
    if (doses.length === 0) return;
    const currentItem = createOrUpdateSavedRegimen([], schemeName, doses).saved;
    void copyJsonPayload([currentItem], `已复制当前方案「${currentItem.name}」JSON`);
  };

  const handleDownloadAllJson = () => {
    if (savedRegimens.length === 0) return;
    const json = serializeRegimensJson(savedRegimens);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ss13-regimens.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    onNotify?.({ type: 'good', text: `已导出全部 ${savedRegimens.length} 套方案至 ss13-regimens.json` });
  };

  const plainTextPreview = useMemo(
    () =>
      formatRegimenPlainText(doses, {
        format: plainTextFormat,
        title: schemeName.trim() || undefined,
        includeDisabled: plainTextIncludeDisabled,
      }),
    [doses, plainTextFormat, schemeName, plainTextIncludeDisabled],
  );

  const hasDisabledDoses = useMemo(() => doses.some((d) => !d.enabled), [doses]);

  const handleCopyPlainText = async (targetDoses: DoseEvent[], label?: string, includeDisabled?: boolean) => {
    const text = formatRegimenPlainText(targetDoses, {
      format: plainTextFormat,
      title: label?.trim() || undefined,
      includeDisabled: includeDisabled ?? plainTextIncludeDisabled,
    });
    if (!text) {
      onNotify?.({ type: 'neutral', text: '当前没有可导出的有效给药条目' });
      return;
    }
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        onNotify?.({
          type: 'good',
          text: label ? `已复制「${label}」纯文本配方` : `已复制${plainTextFormat === 'compact' ? '单行' : '多行'}纯文本配方`,
        });
        return;
      }
    } catch {
      // Fallback: open plain-text export drawer so user can copy manually
    }
    setPlainTextOpen(true);
    onNotify?.({ type: 'neutral', text: '已在「导出纯文本配方」预览框生成，可手动复制' });
  };

  const handleDownloadPlainText = () => {
    if (!plainTextPreview) return;
    const blob = new Blob([plainTextPreview], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ss13-recipe.txt';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    onNotify?.({ type: 'good', text: '已下载纯文本配方 ss13-recipe.txt' });
  };

  const applyImportedText = (rawText: string) => {
    try {
      const imported = parseRegimensJson(rawText);
      let nextList = [...savedRegimens];
      for (let i = imported.length - 1; i >= 0; i--) {
        const reg = imported[i];
        const res = createOrUpdateSavedRegimen(nextList, reg.name, reg.doses);
        nextList = res.list;
      }
      const prevDoses = doses.map((d) => ({ ...d }));
      const prevActiveGroupId = activeGroupId;
      const prevSchemeName = schemeName;
      updateSavedList(nextList);
      if (imported.length === 1) {
        onChange(ensureDoseGroups(cloneRegimenDoses(imported[0].doses)));
        onActiveGroupChange(null);
        setSchemeName(imported[0].name);
      }
      setImportText('');
      setImportOpen(false);
      if (imported.length === 1 && prevDoses.length > 0 && onNotify) {
        onNotify({
          type: 'neutral',
          text: `已导入并加载方案「${imported[0].name}」`,
          durationMs: 12000,
          action: {
            label: '撤销',
            onAction: () => {
              onChange(prevDoses);
              onActiveGroupChange(prevActiveGroupId);
              setSchemeName(prevSchemeName);
            },
          },
        });
      } else {
        onNotify?.({
          type: 'good',
          text:
            imported.length === 1
              ? `已导入并加载方案「${imported[0].name}」`
              : `成功导入 ${imported.length} 套给药方案`,
        });
      }
    } catch (err) {
      onNotify?.({
        type: 'danger',
        text: err instanceof Error ? err.message : '导入 JSON 失败',
      });
    }
  };

  const handleFileImport = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        applyImportedText(reader.result);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const updateDose = (id: string, patch: Partial<DoseEvent>) => {
    const target = doses.find((d) => d.id === id);
    onChange(doses.map((d) => (d.id === id ? { ...d, ...patch } : d)));
    if (target?.groupId !== undefined) {
      onActiveGroupChange(target.groupId);
    }
  };

  const updateGroup = (
    groupId: number,
    patch: Partial<Pick<DoseEvent, 'method' | 'startTime' | 'ivRate' | 'enabled'>>,
  ) => {
    onChange(doses.map((d) => (d.groupId === groupId ? { ...d, ...patch } : d)));
    onActiveGroupChange(groupId);
  };

  const groupBlocks = useMemo(() => buildGroupBlocks(doses), [doses]);

  interface ContainerGroupSummary {
    groupId: number;
    method: DeliveryMethod;
    startTime: number;
    ivRate: number;
    members: DoseEvent[];
    activeMembers: DoseEvent[];
    activeCount: number;
    totalVol: number;
    allEnabled: boolean;
    someEnabled: boolean;
    meta: ContainerMeta;
    overCap: boolean;
    hasIncompatible: boolean;
    title: string;
  }

  const containerGroupSummaries = useMemo<ContainerGroupSummary[]>(
    () =>
      groupBlocks.map((block) => {
        const members = block.doses;
        const template = members[0];
        const method = template.method;
        const startTime = template.startTime;
        const ivRate = template.ivRate;
        const meta = getContainerMeta(method);
        const activeMembers = members.filter((m) => m.enabled && m.volume > 0);
        const totalVol = activeMembers.reduce((sum, m) => sum + m.volume, 0);
        const enabledCount = members.filter((m) => m.enabled).length;
        let hasIncompatible = false;
        for (let i = 0; i < activeMembers.length && !hasIncompatible; i++) {
          for (let j = i + 1; j < activeMembers.length; j++) {
            if (areReagentsContainerIncompatible(activeMembers[i].reagentId, activeMembers[j].reagentId)) {
              hasIncompatible = true;
              break;
            }
          }
        }
        return {
          groupId: block.groupId,
          method,
          startTime,
          ivRate,
          members,
          activeMembers,
          activeCount: activeMembers.length,
          totalVol,
          allEnabled: enabledCount === members.length,
          someEnabled: enabledCount > 0,
          meta,
          overCap: meta.maxVolume !== null && totalVol > meta.maxVolume + 1e-6,
          hasIncompatible,
          title: formatGroupTitle(members, block.groupId, method),
        };
      }),
    [groupBlocks],
  );

  const containerGroupMap = useMemo(() => {
    const map = new Map<number, ContainerGroupSummary>();
    for (const g of containerGroupSummaries) {
      map.set(g.groupId, g);
    }
    return map;
  }, [containerGroupSummaries]);

  const activeGroup = activeGroupId !== null ? (containerGroupMap.get(activeGroupId) ?? null) : null;
  const hasMultiDrugGroup = useMemo(
    () => containerGroupSummaries.some((g) => g.members.length >= 2),
    [containerGroupSummaries],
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

  const computeDropIntent = (
    drag: DndDragData | null,
    over: Over | null,
    pointerY: number | null,
  ): DropIntent | null => {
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

    // drag.kind === 'member'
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
          const edge: 'before' | 'after' = ratio < 0.14 ? 'before' : 'after';
          return { type: 'split-to-new-group', targetGroupId: dropData.groupId, edge };
        }
        return null;
      }
      if (ratio < 0.2 || ratio > 0.8) {
        const edge: 'before' | 'after' = ratio < 0.2 ? 'before' : 'after';
        return { type: 'split-to-new-group', targetGroupId: dropData.groupId, edge };
      }
      return { type: 'insert-in-group', targetGroupId: dropData.groupId };
    }
    return null;
  };

  const getPointerYForDrag = (deltaY: number, translatedRect: { top: number; height: number } | null): number | null => {
    if (dragStartPointerRef.current) return dragStartPointerRef.current.y + deltaY;
    if (translatedRect) return translatedRect.top + translatedRect.height / 2;
    return null;
  };

  const handleDragStart = (event: DragStartEvent) => {
    setHoveredInfo(null);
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

  const clearDragState = () => {
    activeDragRef.current = null;
    dropIntentRef.current = null;
    dragStartPointerRef.current = null;
    setActiveDrag(null);
    setDropIntent(null);
  };

  const applyTransformWithUndo = (
    result: DndTransformResult,
    fallbackToast?: string,
  ) => {
    if (!result.changed) return;
    const prevDoses = doses.map((d) => ({ ...d }));
    const prevActiveGroupId = activeGroupId;
    onChange(result.next);
    if (result.focusGroupId !== undefined) {
      onActiveGroupChange(result.focusGroupId);
    }
    const toastText = result.toastText ?? fallbackToast;
    if (toastText) {
      onNotify?.({
        type: 'neutral',
        text: toastText,
        durationMs: 12000,
        action: {
          label: '撤销',
          onAction: () => {
            onChange(prevDoses);
            onActiveGroupChange(prevActiveGroupId);
          },
        },
      });
    }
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

    applyTransformWithUndo(result);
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

  const handleMergeAllGroups = () => {
    applyTransformWithUndo(mergeAllGroups(doses, activeGroupId));
  };

  const handleSplitAllGroups = () => {
    applyTransformWithUndo(splitAllGroups(doses));
  };

  const handleSplitGroup = (groupId: number) => {
    applyTransformWithUndo(splitGroup(doses, groupId));
  };

  const handleSplitMember = (doseId: string, fromGroupId: number) => {
    applyTransformWithUndo(splitDoseToNewGroup(doses, doseId, fromGroupId, 'after'));
  };

  const duplicateGroup = (groupId: number) => {
    const members = doses.filter((d) => d.groupId === groupId);
    if (members.length === 0) return;
    const prevDoses = doses.map((d) => ({ ...d }));
    const prevActiveGroupId = activeGroupId;
    const newGid = getNextGroupId(doses);
    const clones = cloneRegimenDoses(members).map((d) => ({ ...d, groupId: newGid }));
    const lastIdx = doses.reduce((acc, d, idx) => (d.groupId === groupId ? idx : acc), -1);
    const next = [...doses.slice(0, lastIdx + 1), ...clones, ...doses.slice(lastIdx + 1)];
    const sourceTitle = formatGroupTitle(members, groupId, members[0].method);
    onChange(next);
    onActiveGroupChange(newGid);
    onNotify?.({
      type: 'neutral',
      text: `已复制 ${sourceTitle}`,
      durationMs: 12000,
      action: {
        label: '撤销',
        onAction: () => {
          onChange(prevDoses);
          onActiveGroupChange(prevActiveGroupId);
        },
      },
    });
  };

  const removeGroup = (groupId: number) => {
    const members = doses.filter((d) => d.groupId === groupId);
    if (members.length === 0) return;
    const prevDoses = doses.map((d) => ({ ...d }));
    const prevActiveGroupId = activeGroupId;
    const title = formatGroupTitle(members, groupId, members[0].method);
    onChange(doses.filter((d) => d.groupId !== groupId));
    if (activeGroupId === groupId) {
      onActiveGroupChange(null);
    }
    onNotify?.({
      type: 'neutral',
      text: `已删除 ${title}`,
      durationMs: 12000,
      action: {
        label: '撤销',
        onAction: () => {
          onChange(prevDoses);
          onActiveGroupChange(prevActiveGroupId);
        },
      },
    });
  };

  const removeDose = (id: string) => {
    const target = doses.find((d) => d.id === id);
    if (!target) return;
    const prevDoses = doses.map((d) => ({ ...d }));
    const prevActiveGroupId = activeGroupId;
    const label = REAGENTS[target.reagentId]?.zhName ?? target.reagentId;
    const remainingDoses = doses.filter((d) => d.id !== id);
    onChange(remainingDoses);

    if (target.groupId !== undefined) {
      const remainingInGroup = remainingDoses.filter((d) => d.groupId === target.groupId).length;
      if (remainingInGroup === 0) {
        if (activeGroupId === target.groupId) {
          onActiveGroupChange(null);
        }
      } else {
        onActiveGroupChange(target.groupId);
      }
    }

    onNotify?.({
      type: 'neutral',
      text: `已移除「${label}」`,
      durationMs: 12000,
      action: {
        label: '撤销',
        onAction: () => {
          onChange(prevDoses);
          onActiveGroupChange(prevActiveGroupId);
        },
      },
    });
  };

  const handleClearDoses = () => {
    if (doses.length === 0) return;
    const prevDoses = doses.map((d) => ({ ...d }));
    const prevActiveGroupId = activeGroupId;
    const prevSchemeName = schemeName;
    onChange([]);
    onActiveGroupChange(null);
    setSchemeName('');
    onNotify?.({
      type: 'danger',
      text: `已清空当前给药方案（共 ${prevDoses.length} 项）`,
      durationMs: 12000,
      action: {
        label: '撤销',
        onAction: () => {
          onChange(prevDoses);
          onActiveGroupChange(prevActiveGroupId);
          setSchemeName(prevSchemeName);
        },
      },
    });
  };

  const preflightWarnings = useMemo(() => {
    const warnings: { level: 'danger' | 'warn' | 'info'; text: string }[] = [];
    const active = doses.filter((d) => d.enabled && d.volume > 0);
    const ids = new Set(active.map((d) => d.reagentId));

    if (ids.has('penthrite') && (ids.has('epinephrine') || ids.has('atropine'))) {
      warnings.push({
        level: 'danger',
        text: '配伍禁忌：彭斯莱特与肾上腺素/阿托品相遇会立即体内爆炸并清空所有血液试剂！',
      });
    }

    if (ids.has('epinephrine') && ids.has('lexorin')) {
      warnings.push({
        level: 'warn',
        text: '药理冲突：肾上腺素遇到莱克索林时将停止治疗并生成组胺。',
      });
    }

    for (const d of active) {
      const def = REAGENTS[d.reagentId];
      if (!def) continue;
      if (d.method !== 'IV_DRIP' && d.method !== 'PATCH') {
        const effOD = computeEffectiveOD(def, d.purity);
        if (effOD > 0 && d.volume >= effOD) {
          warnings.push({
            level: 'warn',
            text: `过量预警：${def.zhName} 单次 ${d.volume}u ≥ 有效过量阈值 ${effOD.toFixed(1)}u。`,
          });
        }
      }
      if (def.inverseChemVal > 0 && d.purity < def.inverseChemVal) {
        const invDef = def.inverseChemId ? REAGENTS[def.inverseChemId] : null;
        warnings.push({
          level: 'warn',
          text: `逆反应预警：${def.zhName} 纯度 ${(d.purity * 100).toFixed(0)}% < ${(def.inverseChemVal * 100).toFixed(0)}%，入体将转化为 ${invDef?.zhName ?? '逆产物'}。`,
        });
      }
      if (d.reagentId === 'synthflesh' && (d.method === 'INJECT' || d.method === 'INGEST')) {
        warnings.push({
          level: 'info',
          text: '给药方式提示：合成肉仅在 贴片/接触/蒸气 时生效，注射或口服无治疗效果。',
        });
      }
    }

    if ((ids.has('calomel') || ids.has('pen_acid')) && active.length > 1) {
      warnings.push({
        level: 'info',
        text: '清血药提示：甘汞与喷替酸会同时加速清除体内共存的其他有效治疗药物。',
      });
    }

    const extremeHits = Array.from(
      new Set(
        active
          .filter((d) => patientAllergySet.has(d.reagentId))
          .map((d) => REAGENTS[d.reagentId]?.zhName ?? d.reagentId),
      ),
    );
    if (extremeHits.length > 0) {
      const hasEpi = ids.has('epinephrine');
      warnings.push({
        level: 'danger',
        text: hasEpi
          ? `命中患者过敏原（${extremeHits.join(' / ')}）：方案含肾上腺素可阻断毒素与组胺，但过敏原消耗会被暂停，耗尽前需清血。`
          : `命中患者过敏原（${extremeHits.join(' / ')}）：每 tick 将产 +6 毒与 +6u 组胺并伴呕吐内脏伤！建议改用「无过敏」药物或配肾上腺素+苯海拉明。`,
      });
    }

    if (hasChemicalAllergy) {
      const chemHits = Array.from(
        new Set(
          active
            .filter((d) => {
              const def = REAGENTS[d.reagentId];
              return def && isChemicalAllergyTrigger(def);
            })
            .map((d) => REAGENTS[d.reagentId]?.zhName ?? d.reagentId),
        ),
      );
      if (chemHits.length > 0) {
        warnings.push({
          level: 'danger',
          text: `命中「化学过敏」突变（${chemHits.join(' / ')}）：存量 ≥1u 时诱发毒素、失血与呼吸抑制，且不受肾上腺素阻断。`,
        });
      }
    }

    for (const g of containerGroupSummaries) {
      if (g.hasIncompatible) {
        warnings.push({
          level: 'danger',
          text: `${g.title} 配伍禁忌：彭斯莱特不可与肾上腺素或阿托品混合，将立即爆炸。`,
        });
      }
      if (g.overCap && g.meta.maxVolume !== null) {
        if (!g.meta.softCap) {
          warnings.push({
            level: 'warn',
            text: `${g.title} 超出容量上限：共 ${Number(g.totalVol.toFixed(2))}u，超过${g.meta.singleLabel} ${g.meta.maxVolume}u 上限。`,
          });
        } else {
          warnings.push({
            level: 'info',
            text: `${g.title} 共 ${Number(g.totalVol.toFixed(2))}u，${
              g.method === 'IV_DRIP'
                ? '超出 200u 血袋容量，需中途更换容器。'
                : '超出标准针管 15u 容量，需使用大针管或注射枪。'
            }`,
          });
        }
      }
    }

    return warnings;
  }, [doses, patientAllergySet, hasChemicalAllergy, containerGroupSummaries]);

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

  const closePopover = (doseId: string) => {
    setOpenPopovers((prev) => prev.filter((p) => p.doseId !== doseId));
  };

  const bringPopoverToFront = (doseId: string) => {
    const z = ++popoverZRef.current;
    setOpenPopovers((prev) => {
      const current = prev.find((p) => p.doseId === doseId);
      if (!current || prev.every((p) => p.z <= current.z)) return prev;
      return prev.map((p) => (p.doseId === doseId ? { ...p, z } : p));
    });
  };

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
  }, [openPopovers]);

  const toggleDosePopover = (doseId: string) => {
    setHoveredInfo(null);
    const z = ++popoverZRef.current;
    setOpenPopovers((prev) =>
      prev.some((p) => p.doseId === doseId) ? prev.filter((p) => p.doseId !== doseId) : [...prev, { doseId, z }],
    );
  };

  const renderReagentDetails = (def: ReagentDef, showTitle: boolean) => (
    <>
      {showTitle ? (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 12.5 }}>
            <span className="color-dot" style={{ background: getDisplayColor(def.color) }} aria-hidden="true" />
            <span>{def.zhName}</span>
            <span className="dose-sub">{def.enName}</span>
          </div>
          <span className="tag-chip mono">pH {def.ph}</span>
        </div>
      ) : (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
          <span className="control-label">机制与特性</span>
          <span className="tag-chip mono">pH {def.ph}</span>
        </div>
      )}

      <div className="quick-chips">
        {isNoAllergyReagent(def) && <span className="tag-chip good">无过敏</span>}
        {isPurityIndependentEffect(def) && <span className="tag-chip">纯度无关效果</span>}
        {patientAllergySet.has(def.id) && <span className="tag-chip danger">患者过敏原</span>}
        {hasChemicalAllergy && isChemicalAllergyTrigger(def) && (
          <span className="tag-chip warn">触发化学过敏</span>
        )}
        {def.targets.map((t) => (
          <span key={t} className="tag-chip">
            {t}
          </span>
        ))}
      </div>

      <div className="mono" style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 10px', fontSize: 11 }}>
        <span>代谢 {(def.metabolizationRate * 2).toFixed(2)}u/t</span>
        <span style={{ color: def.overdoseThreshold > 0 ? 'var(--warn)' : 'var(--text-dim)' }}>
          {def.overdoseThreshold > 0
            ? `OD ${def.overdoseThreshold}u (基准${Math.round(def.defaultPurity * 100)}%)`
            : '无OD'}
        </span>
        {def.inverseChemVal > 0 && (
          <span style={{ color: 'var(--warn)' }}>
            逆 &lt;{Math.round(def.inverseChemVal * 100)}% →{' '}
            {REAGENTS[def.inverseChemId ?? '']?.zhName ?? '逆产物'}
          </span>
        )}
      </div>

      <div style={{ fontSize: 11.5, lineHeight: 1.45, color: 'var(--text)' }}>{def.summaryZh}</div>
      {def.mechanicsNoteZh && (
        <div style={{ fontSize: 11, lineHeight: 1.45, color: 'var(--text-muted)' }}>{def.mechanicsNoteZh}</div>
      )}
    </>
  );

  return (
    <section className="panel">
      <div className="panel-header">
        <h2 className="panel-title">
          <Syringe size={15} style={{ color: 'var(--accent)' }} aria-hidden="true" />
          给药方案 ({doses.filter((d) => d.enabled).length})
        </h2>
        <div style={{ display: 'flex', gap: 5 }}>
          {doses.length > 0 && (
            <button
              type="button"
              className="btn btn-sm"
              data-tooltip="清空当前全部给药条目（支持在提示中撤销）"
              onClick={handleClearDoses}
            >
              <Trash2 size={12} aria-hidden="true" />
              清空
            </button>
          )}
          <button type="button" className="btn btn-primary btn-sm" onClick={() => onOpenReagentLibrary()}>
            <Plus size={13} aria-hidden="true" />
            添加药品
          </button>
        </div>
      </div>

      <div className="panel-body">
        <button
          type="button"
          className="collapse-btn"
          aria-expanded={savedOpen}
          aria-controls="regimen-saved-panel"
          onClick={() => setSavedOpen((v) => !v)}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Bookmark size={13} style={{ color: 'var(--accent)' }} aria-hidden="true" />
            <span>方案存档与导入导出 ({savedRegimens.length})</span>
          </span>
          {savedOpen ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
        </button>

        {savedOpen && (
          <div id="regimen-saved-panel" className="sub-box">
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                type="text"
                className="ui-input"
                style={{ flex: 1, minWidth: 0, fontSize: 12 }}
                placeholder="输入方案名称（留空则按药品自动命名）..."
                value={schemeName}
                onChange={(e) => setSchemeName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                    if (doses.length > 0) {
                      handleSaveCurrent();
                    }
                  }
                }}
              />
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={doses.length === 0}
                onClick={handleSaveCurrent}
              >
                <Save size={12} />
                {matchedByName ? '覆盖同名' : '保存当前'}
              </button>
            </div>

            <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-sm"
                disabled={doses.length === 0}
                data-tooltip="仅复制当前正在编排的给药方案 JSON"
                onClick={handleCopyCurrentJson}
              >
                <Copy size={11} aria-hidden="true" />
                复制当前 JSON
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={savedRegimens.length === 0}
                data-tooltip="导出全部已保存方案为 JSON 文件"
                onClick={handleDownloadAllJson}
              >
                <Download size={11} aria-hidden="true" />
                导出全部
              </button>
              <button
                type="button"
                className={`btn btn-sm ${importOpen ? 'btn-primary' : ''}`}
                onClick={() => setImportOpen((v) => !v)}
              >
                <Upload size={11} />
                导入 JSON
              </button>
            </div>

            {importOpen && (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  padding: 8,
                  borderRadius: 6,
                  background: 'var(--bg-panel)',
                  border: '1px solid var(--border)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <span className="control-label">读取 .json 文件或粘贴文本</span>
                  <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
                    <Upload size={11} />
                    选择文件
                    <input
                      type="file"
                      accept=".json,application/json"
                      style={{ display: 'none' }}
                      onChange={handleFileImport}
                    />
                  </label>
                </div>
                <textarea
                  className="ui-input mono"
                  rows={3}
                  style={{ width: '100%', resize: 'vertical', fontSize: 11 }}
                  placeholder='粘贴方案 JSON（支持 {"regimens":[...]} 或单方案对象）...'
                  value={importText}
                  onChange={(e) => setImportText(e.target.value)}
                />
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                  <button type="button" className="btn btn-sm" onClick={() => setImportOpen(false)}>
                    取消
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={!importText.trim()}
                    onClick={() => applyImportedText(importText)}
                  >
                    确认导入
                  </button>
                </div>
              </div>
            )}

            {savedRegimens.length === 0 ? (
              <div className="dose-sub" style={{ textAlign: 'center', padding: '6px 0' }}>
                暂无本地存档，输入名称并点击「保存当前」即可存入浏览器本地。
              </div>
            ) : (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  maxHeight: 220,
                  overflowY: 'auto',
                }}
              >
                {savedRegimens.map((item) => {
                  const summaryParts = item.doses
                    .map((d) => {
                      const r = REAGENTS[d.reagentId];
                      return r ? `${r.zhName} ${d.volume}u` : d.reagentId;
                    })
                    .join(' / ');
                  const isConfirmDelete = confirmDeleteId === item.id;
                  const isConfirmOverwrite = confirmOverwriteId === item.id;
                  return (
                    <div key={item.id} className="saved-regimen-item">
                      <div style={{ minWidth: 0 }}>
                        <div
                          style={{
                            fontSize: 12,
                            fontWeight: 600,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                          data-tooltip={item.name}
                          data-tooltip-overflow=""
                        >
                          {item.name}
                        </div>
                        <div
                          className="dose-sub"
                          style={{
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                          data-tooltip={summaryParts}
                          data-tooltip-overflow=""
                        >
                          {item.doses.length} 项 · {summaryParts}
                        </div>
                      </div>
                      <div className="saved-regimen-actions">
                        <div style={{ display: 'flex', gap: 4 }}>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            data-tooltip="替换当前给药方案（保留患者当前伤势）"
                            onClick={() => handleLoadRegimen(item)}
                          >
                            加载
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            data-tooltip="追加合并到当前给药方案末尾"
                            onClick={() => handleAppendRegimen(item)}
                          >
                            追加
                          </button>
                          <button
                            type="button"
                            className={`btn btn-sm ${isConfirmOverwrite ? 'btn-primary' : ''}`}
                            disabled={doses.length === 0}
                            data-tooltip="用当前给药方案覆盖此存档内容（保留原存档名）"
                            onClick={() => handleOverwriteRegimen(item)}
                          >
                            {isConfirmOverwrite ? '确认覆盖?' : '覆盖'}
                          </button>
                        </div>
                        <div style={{ display: 'flex', gap: 4 }}>
                          <button
                            type="button"
                            className="btn btn-icon"
                            data-tooltip="复制此单套方案纯文本配方"
                            aria-label="复制此单套方案纯文本配方"
                            onClick={() => void handleCopyPlainText(item.doses, item.name, true)}
                          >
                            <FileText size={12} aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            className="btn btn-icon"
                            data-tooltip="复制此单套方案 JSON"
                            aria-label="复制此单套方案 JSON"
                            onClick={() => void copyJsonPayload([item], `已复制方案「${item.name}」JSON`)}
                          >
                            <Copy size={12} aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            className={`btn btn-danger ${isConfirmDelete ? 'btn-sm' : 'btn-icon'}`}
                            data-tooltip="删除此存档（需二次点击确认）"
                            aria-label={isConfirmDelete ? undefined : '删除此存档（需二次点击确认）'}
                            onClick={() => handleDeleteRegimen(item)}
                          >
                            {isConfirmDelete ? '确认删?' : <Trash2 size={12} aria-hidden="true" />}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        <button
          type="button"
          className="collapse-btn"
          aria-expanded={plainTextOpen}
          aria-controls="regimen-plaintext-panel"
          onClick={() => setPlainTextOpen((v) => !v)}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <FileText size={13} style={{ color: 'var(--accent)' }} aria-hidden="true" />
            <span>导出纯文本配方</span>
          </span>
          {plainTextOpen ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
        </button>

        {plainTextOpen && (
          <div id="regimen-plaintext-panel" className="sub-box">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
              <div className="seg-toggle">
                <button
                  type="button"
                  className={`seg-btn ${plainTextFormat === 'multiline' ? 'active' : ''}`}
                  onClick={() => setPlainTextFormat('multiline')}
                >
                  多行清单
                </button>
                <button
                  type="button"
                  className={`seg-btn ${plainTextFormat === 'compact' ? 'active' : ''}`}
                  onClick={() => setPlainTextFormat('compact')}
                >
                  单行紧凑
                </button>
              </div>
              {hasDisabledDoses && (
                <label className={`checkbox-pill ${plainTextIncludeDisabled ? 'checked' : ''}`}>
                  <input
                    type="checkbox"
                    checked={plainTextIncludeDisabled}
                    onChange={(e) => setPlainTextIncludeDisabled(e.target.checked)}
                  />
                  <span>含禁用项</span>
                </label>
              )}
            </div>

            <textarea
              readOnly
              className="ui-input mono"
              rows={plainTextFormat === 'multiline' ? 6 : 3}
              style={{ width: '100%', resize: 'vertical', fontSize: 11 }}
              value={plainTextPreview}
              placeholder="当前暂无启用的给药条目..."
              onFocus={(e) => e.currentTarget.select()}
              aria-label="纯文本给药配方预览"
            />

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
              <button
                type="button"
                className="btn btn-sm"
                disabled={!plainTextPreview}
                onClick={handleDownloadPlainText}
              >
                <Download size={11} />
                下载 .txt
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={!plainTextPreview}
                onClick={() => void handleCopyPlainText(doses, schemeName)}
              >
                <Copy size={11} />
                复制纯文本
              </button>
            </div>
          </div>
        )}

        <div>
          <div className="control-label" style={{ marginBottom: 5 }}>
            常用速添
          </div>
          <div className="quick-chips">
            {QUICK_ADD_IDS.map((id) => {
              const r = REAGENTS[id];
              if (!r) return null;
              return (
                <button
                  key={id}
                  type="button"
                  className="quick-chip"
                  onClick={() => onAddReagent(r)}
                  onMouseEnter={(e) => showHoverTooltip(r, e.currentTarget)}
                  onMouseLeave={() => setHoveredInfo(null)}
                  onFocus={(e) => showHoverTooltip(r, e.currentTarget)}
                  onBlur={() => setHoveredInfo(null)}
                >
                  <span className="color-dot" style={{ background: getDisplayColor(r.color) }} />
                  <span>{r.zhName}</span>
                </button>
              );
            })}
          </div>
        </div>

        {doses.length > 0 && (
          <div className="sub-box regimen-group-bar" data-preserve-active-group="true">
            <div className="regimen-group-bar-row">
              {activeGroup ? (
                <>
                  <span className="regimen-active-status">
                    <span className="active-group-dot" aria-hidden="true" />
                    <span
                      className="regimen-active-status-text"
                      data-tooltip={`当前活动分组：${activeGroup.title}`}
                      data-tooltip-overflow=""
                    >
                      当前分组：{activeGroup.title}
                    </span>
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    data-tooltip="取消选中当前组，下次添加药品将自动新建分组"
                    onClick={() => onActiveGroupChange(null)}
                  >
                    新建分组
                  </button>
                </>
              ) : (
                <span className="control-label">当前未选分组，下次添加将新建分组</span>
              )}
            </div>

            {(groupBlocks.length >= 2 || hasMultiDrugGroup) && (
              <div className="regimen-group-bar-row">
                <span className="control-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <Layers size={12} style={{ color: 'var(--accent)' }} aria-hidden="true" />
                  <span>分组操作</span>
                </span>
                <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                  {groupBlocks.length >= 2 && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      data-tooltip={activeGroup ? '将全部分组合并至当前活动组' : '将全部分组合并至首个分组'}
                      onClick={handleMergeAllGroups}
                    >
                      全部合并
                    </button>
                  )}
                  {hasMultiDrugGroup && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      data-tooltip="将全部混合分组拆分为单项给药"
                      onClick={handleSplitAllGroups}
                    >
                      全部拆分
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {preflightWarnings.map((w, idx) => (
          <div key={idx} className={`warning-banner ${w.level}`}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6 }}>
              <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>{w.text}</span>
            </div>
          </div>
        ))}

        {doses.length === 0 && (
          <div style={{ padding: 14, textAlign: 'center', color: 'var(--text-muted)', fontSize: 12 }}>
            尚未添加任何药品，请点击「添加药品」或上方速添按钮。
          </div>
        )}

        {(() => {
          const renderDoseNameButton = (
            dose: DoseEvent,
            def: ReagentDef,
            hitsExtremeAllergy: boolean,
            hitsChemicalAllergy: boolean,
            showEnName = true,
          ) => {
            const isPopoverOpen = openPopovers.some((p) => p.doseId === dose.id);
            const popoverId = `dose-popover-${dose.id}`;
            return (
              <button
                ref={(el) => {
                  if (el) {
                    doseNameBtnRefs.current[dose.id] = el;
                  } else {
                    delete doseNameBtnRefs.current[dose.id];
                  }
                }}
                type="button"
                className="dose-name-btn"
                aria-expanded={isPopoverOpen}
                aria-haspopup="dialog"
                aria-controls={popoverId}
                data-tooltip={isPopoverOpen ? '关闭药品详情悬浮窗' : undefined}
                onClick={() => toggleDosePopover(dose.id)}
                onPointerEnter={(e) => {
                  if (
                    e.pointerType === 'mouse' &&
                    !isPopoverOpen &&
                    !(e.target instanceof Element && e.target.closest('.deprecated-badge'))
                  ) {
                    showHoverTooltip(def, e.currentTarget);
                  }
                }}
                onPointerLeave={() => setHoveredInfo(null)}
              >
                <span className="color-dot" style={{ background: getDisplayColor(def.color) }} aria-hidden="true" />
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {def.zhName}
                </span>
                {showEnName && (
                  <span className="dose-sub" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {def.enName}
                  </span>
                )}
                {def.deprecated ? (
                  <span
                    className="deprecated-badge"
                    style={{ flexShrink: 0 }}
                    data-tooltip={
                      def.deprecated.replacedBy && REAGENTS[def.deprecated.replacedBy]
                        ? `${def.deprecated.noteZh}（建议替换：${REAGENTS[def.deprecated.replacedBy].zhName}）`
                        : def.deprecated.noteZh
                    }
                    onPointerEnter={() => setHoveredInfo(null)}
                    onPointerLeave={(e) => {
                      if (e.pointerType === 'mouse' && !isPopoverOpen) {
                        const btn = e.currentTarget.closest<HTMLElement>('.dose-name-btn');
                        if (btn && e.relatedTarget instanceof Node && btn.contains(e.relatedTarget)) {
                          showHoverTooltip(def, btn);
                        }
                      }
                    }}
                  >
                    已移除
                  </span>
                ) : null}
                {hitsExtremeAllergy ? (
                  <span className="allergy-badge" style={{ flexShrink: 0 }}>
                    过敏原
                  </span>
                ) : hitsChemicalAllergy ? (
                  <span className="allergy-badge" style={{ flexShrink: 0 }}>
                    化学过敏
                  </span>
                ) : null}
              </button>
            );
          };

          const renderDoseVolumeBlock = (dose: DoseEvent) => (
            <div className="slider-row">
              <span className="slider-label">剂量(u)</span>
              <input
                type="range"
                min={0.5}
                max={100}
                step={0.5}
                value={dose.volume}
                onChange={(e) => updateDose(dose.id, { volume: Number(e.target.value) })}
              />
              <NumericInput
                className="num-input-sm"
                min={0}
                max={500}
                step={0.5}
                fallback={0}
                value={dose.volume}
                onCommit={(v) => updateDose(dose.id, { volume: v })}
              />
            </div>
          );

          const renderDosePurityBlock = (
            dose: DoseEvent,
            def: ReagentDef,
            shareRateLabel?: string | null,
          ) => {
            const effOD = computeEffectiveOD(def, dose.purity);
            const purityPresets = def.defaultPurity === 0.5 ? [0.5, 0.75, 1] : [0.75, 1];
            const odText = effOD > 0 ? `有效OD ${effOD.toFixed(1)}u` : '无OD';
            const metabText = `${(def.metabolizationRate * 2).toFixed(2)}u/t`;
            return (
              <div>
                <div className="dose-purity-head">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <span>
                      纯度 <strong className="mono">{Math.round(dose.purity * 100)}%</strong>
                    </span>
                    <span className="purity-presets">
                      {purityPresets.map((p) => (
                        <button
                          key={p}
                          type="button"
                          className={`purity-pill mono ${Math.abs(dose.purity - p) < 0.001 ? 'active' : ''}`}
                          onClick={() => updateDose(dose.id, { purity: p })}
                        >
                          {Math.round(p * 100)}%
                        </button>
                      ))}
                    </span>
                  </span>
                  {def.inverseChemVal > 0 && (
                    <span className="mono" style={{ whiteSpace: 'nowrap' }}>
                      逆 &lt;{Math.round(def.inverseChemVal * 100)}%
                    </span>
                  )}
                </div>
                <div className="purity-slider-row">
                  <input
                    type="range"
                    min={0.05}
                    max={1}
                    step={0.05}
                    value={dose.purity}
                    onChange={(e) => updateDose(dose.id, { purity: Number(e.target.value) })}
                  />
                  <div className="purity-input-wrap">
                    <NumericInput
                      className="num-input-sm purity-number-input"
                      min={5}
                      max={100}
                      step={1}
                      integer
                      fallback={Math.round(dose.purity * 100)}
                      ariaLabel={`${def.zhName} 纯度百分比`}
                      value={Math.round(dose.purity * 100)}
                      onCommit={(pct) => updateDose(dose.id, { purity: Number((pct / 100).toFixed(2)) })}
                    />
                    <span className="purity-input-unit mono">%</span>
                  </div>
                </div>
                <div className="dose-meta-row">
                  {shareRateLabel ? (
                    <>
                      <span className="dose-group-rate-pill mono">分摊 {shareRateLabel}</span>
                      <span className="mono" style={{ whiteSpace: 'nowrap' }}>
                        {odText} · 代谢 {metabText}
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="mono" style={{ whiteSpace: 'nowrap' }}>
                        {odText}
                      </span>
                      <span className="mono" style={{ whiteSpace: 'nowrap' }}>
                        代谢 {metabText}
                      </span>
                    </>
                  )}
                </div>
              </div>
            );
          };

          const renderSeiverTempField = (dose: DoseEvent) =>
            dose.reagentId === 'seiver' ? (
              <div>
                <div className="control-label" style={{ marginBottom: 3 }}>
                  药液温度 (K)
                </div>
                <NumericInput
                  className="ui-input mono"
                  style={{ width: '100%' }}
                  min={5}
                  max={1200}
                  step={10}
                  fallback={300}
                  value={dose.temp}
                  onCommit={(v) => updateDose(dose.id, { temp: v })}
                />
              </div>
            ) : null;

          const formatGroupCapBadge = (g: ContainerGroupSummary) => {
            const volStr = Number(g.totalVol.toFixed(1));
            if (g.method === 'PATCH') return `${volStr}/${PATCH_MAX_VOLUME}u`;
            if (g.method === 'INGEST') return `${volStr}/${PILL_MAX_VOLUME}u`;
            if (g.method === 'IV_DRIP') return `${volStr}u · ${g.ivRate}u/t`;
            if (g.method === 'INJECT') return `${volStr}/${SYRINGE_MAX_VOLUME}u`;
            return `${volStr}u`;
          };

          const formatGroupCapAlert = (g: ContainerGroupSummary) => {
            if (!g.overCap) return '';
            if (g.method === 'PATCH') return `超出贴片 ${PATCH_MAX_VOLUME}u 容量上限`;
            if (g.method === 'INGEST') return `超出药丸 ${PILL_MAX_VOLUME}u 容量上限`;
            if (g.method === 'INJECT') return `超出标准针管 ${SYRINGE_MAX_VOLUME}u 容量，需使用大针管或注射枪`;
            if (g.method === 'IV_DRIP') return '超出 200u 血袋容量，需中途更换容器';
            return '';
          };

          return (
            <DndContext
              sensors={sensors}
              collisionDetection={collisionDetection}
              onDragStart={handleDragStart}
              onDragMove={handleDragMoveOrOver}
              onDragOver={handleDragMoveOrOver}
              onDragEnd={handleDragEnd}
              onDragCancel={clearDragState}
            >
              {groupBlocks.map((block) => {
                const g = containerGroupMap.get(block.groupId);
                if (!g) return null;

                const isSingleDrug = g.members.length === 1;
                const isActive = activeGroupId === g.groupId;
                const isGroupCollapsed = Boolean(collapsedGroupIds[g.groupId]);
                const capStatusClass = g.hasIncompatible
                  ? 'danger'
                  : g.overCap
                    ? g.meta.softCap
                      ? 'info'
                      : 'warn'
                    : 'good';
                const sharedChannelRate =
                  g.method === 'PATCH'
                    ? PATCH_TRANSFER_PER_TICK
                    : g.method === 'IV_DRIP'
                      ? Math.max(0.5, g.ivRate)
                      : null;
                const memberNamesSummary = g.members
                  .map((m) => REAGENTS[m.reagentId]?.zhName ?? m.reagentId)
                  .join(' + ');

                const isGroupMergeTarget =
                  (dropIntent?.type === 'merge-groups' && dropIntent.targetGroupId === g.groupId) ||
                  (dropIntent?.type === 'insert-in-group' &&
                    dropIntent.targetGroupId === g.groupId &&
                    !dropIntent.targetDoseId);
                const isGroupInsertBefore =
                  ((dropIntent?.type === 'reorder-group' && dropIntent.targetGroupId === g.groupId) ||
                    (dropIntent?.type === 'split-to-new-group' && dropIntent.targetGroupId === g.groupId)) &&
                  dropIntent.edge === 'before';
                const isGroupInsertAfter =
                  ((dropIntent?.type === 'reorder-group' && dropIntent.targetGroupId === g.groupId) ||
                    (dropIntent?.type === 'split-to-new-group' && dropIntent.targetGroupId === g.groupId)) &&
                  dropIntent.edge === 'after';

                const singleMember = isSingleDrug ? g.members[0] : null;
                const singleDef = singleMember ? REAGENTS[singleMember.reagentId] : undefined;

                return (
                  <DraggableDroppableBlock
                    key={block.key}
                    dragId={`drag:${block.key}`}
                    dropId={`drop:${block.key}`}
                    dragData={{ kind: 'group', groupId: g.groupId }}
                    dropData={{ kind: 'group', groupId: g.groupId }}
                    className={`dose-group-card${isActive ? ' is-active' : ''}${!g.someEnabled ? ' disabled' : ''}${g.hasIncompatible ? ' has-danger' : ''}${isGroupMergeTarget ? ' dnd-merge-target' : ''}${isGroupInsertBefore ? ' dnd-insert-before' : ''}${isGroupInsertAfter ? ' dnd-insert-after' : ''}`}
                    onClick={(e) => {
                      if (!(e.target as HTMLElement).closest('[data-no-activate]')) {
                        onActiveGroupChange(g.groupId);
                      }
                    }}
                  >
                    {(groupHandle) => (
                      <>
                        <div className="dose-group-header">
                          <div className="dose-group-head">
                            <div style={{ display: 'flex', alignItems: 'center', gap: 4, minWidth: 0, flex: 1 }}>
                              <button
                                ref={groupHandle.setActivatorNodeRef}
                                type="button"
                                className="dnd-handle"
                                data-no-activate="true"
                                data-tooltip="拖动调整顺序或叠放合并分组"
                                aria-label={`拖动 ${g.title}`}
                                {...groupHandle.attributes}
                                {...groupHandle.listeners}
                              >
                                <GripVertical size={12} aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                className="btn btn-icon"
                                style={{ width: 22, height: 22 }}
                                data-no-activate="true"
                                data-tooltip={isGroupCollapsed ? '展开分组' : '收起分组'}
                                aria-label={isGroupCollapsed ? '展开分组' : '收起分组'}
                                aria-expanded={!isGroupCollapsed}
                                onClick={() =>
                                  setCollapsedGroupIds((prev) => ({
                                    ...prev,
                                    [g.groupId]: !prev[g.groupId],
                                  }))
                                }
                              >
                                {isGroupCollapsed ? (
                                  <ChevronRight size={12} aria-hidden="true" />
                                ) : (
                                  <ChevronDown size={12} aria-hidden="true" />
                                )}
                              </button>
                              <input
                                ref={(el) => {
                                  if (el) el.indeterminate = g.someEnabled && !g.allEnabled;
                                }}
                                type="checkbox"
                                checked={g.allEnabled}
                                aria-label={`启用 ${g.title}`}
                                onChange={(e) => updateGroup(g.groupId, { enabled: e.target.checked })}
                              />
                              <span className="dose-group-title" data-tooltip={g.title} data-tooltip-overflow="">
                                {g.title}
                              </span>
                              {isActive && <span className="dose-group-active-pill">当前</span>}
                            </div>
                            <span className={`tag-chip mono dose-group-cap ${capStatusClass}`}>
                              {formatGroupCapBadge(g)}
                            </span>
                          </div>
                          <div className="dose-group-actions">
                            <button
                              type="button"
                              className="btn btn-primary dose-group-action-btn"
                              data-tooltip="向此组添加药品"
                              onClick={() => onOpenReagentLibrary(g.groupId)}
                            >
                              <Plus size={11} aria-hidden="true" />
                              加药
                            </button>
                            <button
                              type="button"
                              className="btn dose-group-action-btn"
                              data-tooltip="复制此组"
                              onClick={() => duplicateGroup(g.groupId)}
                            >
                              <Copy size={11} aria-hidden="true" />
                              复制
                            </button>
                            {!isSingleDrug && (
                              <button
                                type="button"
                                className="btn dose-group-action-btn"
                                data-no-activate="true"
                                data-tooltip="拆分此组"
                                onClick={() => handleSplitGroup(g.groupId)}
                              >
                                <Unlink2 size={11} aria-hidden="true" />
                                拆分
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn btn-danger dose-group-action-btn"
                              style={{ marginLeft: 'auto' }}
                              data-no-activate="true"
                              data-tooltip="删除此组"
                              aria-label="删除此组"
                              onClick={() => removeGroup(g.groupId)}
                            >
                              <Trash2 size={11} aria-hidden="true" />
                              删除
                            </button>
                          </div>
                        </div>

                        {isGroupCollapsed ? (
                          <div className="dose-sub mono dose-group-collapsed-summary">
                            {isSingleDrug && singleMember ? (
                              <>
                                {singleMember.volume}u · t={g.startTime}s
                                {g.method === 'IV_DRIP' ? ` · ${g.ivRate}u/t` : ''} · 纯度{' '}
                                {Math.round(singleMember.purity * 100)}%
                              </>
                            ) : (
                              <>
                                {g.activeCount}/{g.members.length}药 · {Number(g.totalVol.toFixed(1))}u · t={g.startTime}s
                                {g.method === 'IV_DRIP' ? ` · ${g.ivRate}u/t` : ''} · {memberNamesSummary}
                              </>
                            )}
                          </div>
                        ) : (
                          <>
                            <div className="dose-group-controls">
                              <div className="grid-2">
                                <div>
                                  <div className="control-label" style={{ marginBottom: 3 }}>
                                    给药方式
                                  </div>
                                  <select
                                    className="ui-select"
                                    style={{ width: '100%' }}
                                    value={g.method}
                                    onChange={(e) =>
                                      updateGroup(g.groupId, { method: e.target.value as DeliveryMethod })
                                    }
                                  >
                                    {DELIVERY_OPTIONS.map((opt) => (
                                      <option key={opt.value} value={opt.value}>
                                        {opt.label}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <div>
                                  <div className="control-label" style={{ marginBottom: 3 }}>
                                    给药时间 (s)
                                  </div>
                                  <NumericInput
                                    className="ui-input mono"
                                    style={{ width: '100%' }}
                                    min={0}
                                    max={MAX_DURATION_SECONDS}
                                    step={2}
                                    integer
                                    fallback={0}
                                    value={g.startTime}
                                    onCommit={(v) => updateGroup(g.groupId, { startTime: v })}
                                  />
                                </div>
                              </div>

                              {g.method === 'IV_DRIP' && (
                                <div className="dose-group-iv-row">
                                  <span className="control-label" style={{ whiteSpace: 'nowrap' }}>
                                    总滴速 (u/t)
                                  </span>
                                  <NumericInput
                                    className="ui-input mono"
                                    style={{ width: 78 }}
                                    min={0.5}
                                    max={20}
                                    step={0.5}
                                    fallback={1}
                                    value={g.ivRate}
                                    onCommit={(v) => updateGroup(g.groupId, { ivRate: v })}
                                  />
                                  {!isSingleDrug && <span className="dose-group-hint">按余量比例分配</span>}
                                </div>
                              )}

                              {g.method === 'PATCH' && (
                                <div className="dose-group-hint">
                                  {isSingleDrug
                                    ? `缓释速率 ${PATCH_TRANSFER_PER_TICK}u/t`
                                    : `总速率 ${PATCH_TRANSFER_PER_TICK}u/t，按余量比例缓释`}
                                </div>
                              )}

                              {g.hasIncompatible && (
                                <div className="dose-group-alert danger">
                                  配伍禁忌：彭斯莱特不可与肾上腺素或阿托品混合，将立即爆炸
                                </div>
                              )}
                              {g.overCap && (
                                <div className={`dose-group-alert ${g.meta.softCap ? 'info' : 'warn'}`}>
                                  {formatGroupCapAlert(g)}
                                </div>
                              )}
                            </div>

                            <div className="dose-group-members">
                              {isSingleDrug && singleMember && singleDef ? (
                                (() => {
                                  const hitsExtremeAllergy = patientAllergySet.has(singleMember.reagentId);
                                  const hitsChemicalAllergy =
                                    hasChemicalAllergy && isChemicalAllergyTrigger(singleDef);
                                  const isAllergyHit =
                                    singleMember.enabled && (hitsExtremeAllergy || hitsChemicalAllergy);
                                  return (
                                    <div
                                      className={`dose-group-member${singleMember.enabled ? '' : ' disabled'}${isAllergyHit ? ' allergy-hit' : ''}`}
                                    >
                                      <div className="dose-head">
                                        <div className="dose-name" style={{ flex: 1 }}>
                                          {renderDoseNameButton(
                                            singleMember,
                                            singleDef,
                                            hitsExtremeAllergy,
                                            hitsChemicalAllergy,
                                            true,
                                          )}
                                        </div>
                                        {onInspectReagent && (
                                          <button
                                            type="button"
                                            className="btn btn-icon"
                                            style={{ width: 22, height: 22, flexShrink: 0 }}
                                            data-no-activate="true"
                                            data-tooltip="在药品图鉴中查看详参"
                                            aria-label="在药品图鉴中查看详参"
                                            onClick={() => onInspectReagent(singleDef)}
                                          >
                                            <BookOpen size={12} aria-hidden="true" />
                                          </button>
                                        )}
                                      </div>
                                      {renderDoseVolumeBlock(singleMember)}
                                      {renderDosePurityBlock(singleMember, singleDef)}
                                      {renderSeiverTempField(singleMember)}
                                    </div>
                                  );
                                })()
                              ) : (
                                g.members.map((member) => {
                                  const def = REAGENTS[member.reagentId];
                                  if (!def) return null;
                                  const isMemberCollapsed = Boolean(collapsedIds[member.id]);
                                  const hitsExtremeAllergy = patientAllergySet.has(member.reagentId);
                                  const hitsChemicalAllergy = hasChemicalAllergy && isChemicalAllergyTrigger(def);
                                  const isAllergyHit = member.enabled && (hitsExtremeAllergy || hitsChemicalAllergy);
                                  const memberShareRate =
                                    sharedChannelRate !== null && member.enabled && member.volume > 0 && g.totalVol > 0
                                      ? `${(sharedChannelRate * (member.volume / g.totalVol)).toFixed(2)}u/t`
                                      : null;
                                  const isMemberInsertBefore =
                                    (dropIntent?.type === 'reorder-member' || dropIntent?.type === 'insert-in-group') &&
                                    dropIntent.targetDoseId === member.id &&
                                    dropIntent.edge === 'before';
                                  const isMemberInsertAfter =
                                    (dropIntent?.type === 'reorder-member' || dropIntent?.type === 'insert-in-group') &&
                                    dropIntent.targetDoseId === member.id &&
                                    dropIntent.edge === 'after';

                                  return (
                                    <DraggableDroppableMember
                                      key={member.id}
                                      dragId={`drag:dose:${member.id}`}
                                      dropId={`drop:member:${member.id}`}
                                      dragData={{ kind: 'member', doseId: member.id, fromGroupId: g.groupId }}
                                      dropData={{ kind: 'member', doseId: member.id, groupId: g.groupId }}
                                      className={`dose-group-member${member.enabled ? '' : ' disabled'}${isAllergyHit ? ' allergy-hit' : ''}${isMemberInsertBefore ? ' dnd-insert-before' : ''}${isMemberInsertAfter ? ' dnd-insert-after' : ''}`}
                                    >
                                      {(memberHandle) => (
                                        <>
                                          <div className="dose-head">
                                            <div
                                              style={{
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: 4,
                                                minWidth: 0,
                                                flex: 1,
                                              }}
                                            >
                                              <button
                                                ref={memberHandle.setActivatorNodeRef}
                                                type="button"
                                                className="dnd-handle"
                                                style={{ width: 16, height: 20 }}
                                                data-no-activate="true"
                                                data-tooltip="拖动排序、跨组移动或拆分为新分组"
                                                aria-label={`拖动 ${def.zhName}`}
                                                {...memberHandle.attributes}
                                                {...memberHandle.listeners}
                                              >
                                                <GripVertical size={11} aria-hidden="true" />
                                              </button>
                                              <button
                                                type="button"
                                                className="btn btn-icon"
                                                style={{ width: 20, height: 20 }}
                                                data-no-activate="true"
                                                data-tooltip={isMemberCollapsed ? '展开单药参数' : '收起单药参数'}
                                                aria-label={isMemberCollapsed ? '展开单药参数' : '收起单药参数'}
                                                aria-expanded={!isMemberCollapsed}
                                                onClick={() =>
                                                  setCollapsedIds((prev) => ({
                                                    ...prev,
                                                    [member.id]: !prev[member.id],
                                                  }))
                                                }
                                              >
                                                {isMemberCollapsed ? (
                                                  <ChevronRight size={11} aria-hidden="true" />
                                                ) : (
                                                  <ChevronDown size={11} aria-hidden="true" />
                                                )}
                                              </button>
                                              <div className="dose-name" style={{ flex: 1 }}>
                                                <input
                                                  type="checkbox"
                                                  checked={member.enabled}
                                                  aria-label={`启用 ${def.zhName}`}
                                                  onChange={(e) =>
                                                    updateDose(member.id, { enabled: e.target.checked })
                                                  }
                                                />
                                                {renderDoseNameButton(
                                                  member,
                                                  def,
                                                  hitsExtremeAllergy,
                                                  hitsChemicalAllergy,
                                                  false,
                                                )}
                                              </div>
                                            </div>
                                            <div
                                              style={{
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: 3,
                                                flexShrink: 0,
                                              }}
                                            >
                                              <button
                                                type="button"
                                                className="btn btn-icon"
                                                style={{ width: 22, height: 22 }}
                                                data-no-activate="true"
                                                data-tooltip="拆分为新分组"
                                                aria-label="拆分为新分组"
                                                onClick={() => handleSplitMember(member.id, g.groupId)}
                                              >
                                                <ArrowUpRight size={11} aria-hidden="true" />
                                              </button>
                                              <button
                                                type="button"
                                                className="btn btn-icon btn-danger"
                                                style={{ width: 22, height: 22 }}
                                                data-no-activate="true"
                                                data-tooltip="移除"
                                                aria-label="移除"
                                                onClick={() => removeDose(member.id)}
                                              >
                                                <Trash2 size={11} aria-hidden="true" />
                                              </button>
                                            </div>
                                          </div>

                                          {isMemberCollapsed ? (
                                            <div className="dose-sub mono" style={{ paddingLeft: 25 }}>
                                              {member.volume}u · 纯度 {Math.round(member.purity * 100)}%
                                              {memberShareRate ? ` · 分摊 ${memberShareRate}` : ''}
                                            </div>
                                          ) : (
                                            <>
                                              {renderDoseVolumeBlock(member)}
                                              {renderDosePurityBlock(member, def, memberShareRate)}
                                              {renderSeiverTempField(member)}
                                            </>
                                          )}
                                        </>
                                      )}
                                    </DraggableDroppableMember>
                                  );
                                })
                              )}
                            </div>
                          </>
                        )}
                      </>
                    )}
                  </DraggableDroppableBlock>
                );
              })}

              {activeDrag?.kind === 'member' && (
                <EjectDropZone
                  active={dropIntent?.type === 'split-to-new-group' && dropIntent.targetGroupId === undefined}
                />
              )}

              <DragOverlay dropAnimation={null}>
                {(() => {
                  if (!activeDrag) return null;
                  const actionLabel = getOverlayActionLabel();
                  if (activeDrag.kind === 'group') {
                    const g = containerGroupMap.get(activeDrag.groupId);
                    if (!g) return null;
                    return (
                      <div className="dnd-overlay-card">
                        <Layers size={13} style={{ color: 'var(--accent)', flexShrink: 0 }} aria-hidden="true" />
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {g.title}
                        </span>
                        <span className="dose-sub mono" style={{ whiteSpace: 'nowrap' }}>
                          {Number(g.totalVol.toFixed(1))}u
                          {g.members.length >= 2 ? ` · ${g.members.length}药` : ''}
                        </span>
                        {actionLabel && <span className="dnd-overlay-action">{actionLabel}</span>}
                      </div>
                    );
                  }
                  const d = doses.find((item) => item.id === activeDrag.doseId);
                  const def = d ? REAGENTS[d.reagentId] : undefined;
                  if (!d || !def) return null;
                  return (
                    <div className="dnd-overlay-card">
                      <span
                        className="color-dot"
                        style={{ background: getDisplayColor(def.color) }}
                        aria-hidden="true"
                      />
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {def.zhName}
                      </span>
                      <span className="dose-sub mono" style={{ whiteSpace: 'nowrap' }}>
                        {d.volume}u · {Math.round(d.purity * 100)}%
                      </span>
                      {actionLabel && <span className="dnd-overlay-action">{actionLabel}</span>}
                    </div>
                  );
                })()}
              </DragOverlay>
            </DndContext>
          );
        })()}
      </div>

      {openPopoverEntries.map(({ dose, def, z }) => {
        const rank = openPopoverEntries.filter((o) => o.z < z).length;
        return (
          <ReagentFloat
            key={dose.id}
            anchorEl={doseNameBtnRefs.current[dose.id] ?? null}
            interactive
            zIndex={Math.min(54, 20 + rank)}
            onAnchorLost={() => closePopover(dose.id)}
            containerRef={(node) => {
              if (node) popoverRefs.current[dose.id] = node;
              else delete popoverRefs.current[dose.id];
            }}
            id={`dose-popover-${dose.id}`}
            role="dialog"
            ariaLabel={`${def.zhName} 详情`}
          >
            {renderReagentDetails(def, true)}
          </ReagentFloat>
        );
      })}

      {hoveredInfo && (
        <ReagentFloat
          anchorEl={hoveredInfo.anchor}
          interactive={false}
          onAnchorLost={() => setHoveredInfo(null)}
          role="tooltip"
        >
          {renderReagentDetails(hoveredInfo.def, true)}
        </ReagentFloat>
      )}
    </section>
  );
}
