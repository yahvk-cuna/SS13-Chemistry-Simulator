import { DndContext, DragOverlay } from '@dnd-kit/core';
import { AlertTriangle, Layers, Plus, Syringe, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  type DndTransformResult,
  buildGroupBlocks,
  getNextGroupId,
  mergeAllGroups,
  splitAllGroups,
  splitDoseToNewGroup,
  splitGroup,
} from '../engine/doseDnd';
import {
  REAGENTS,
  getDisplayColor,
  isChemicalAllergyTrigger,
  isNoAllergyReagent,
  isPurityIndependentEffect,
} from '../engine/reagents';
import { type PlainTextRecipeFormat, formatRegimenPlainText } from '../engine/regimenRecipe';
import { cloneRegimenDoses, formatGroupTitle } from '../engine/regimenStorage';
import {
  type ContainerGroupSummary,
  buildContainerGroupSummaries,
  computePreflightWarnings,
} from '../engine/regimenWarnings';
import type { DoseEvent, ReagentDef } from '../engine/types';
import { type BannerNotice, UNDO_TOAST_DURATION_MS } from '../hooks/useToast';
import { copyTextToClipboard } from '../utils/browser';
import { ReagentFloat } from './ReagentFloat';
import { EjectDropZone } from './RegimenDndPrimitives';
import { DoseGroupCard, type DoseGroupCardActions } from './regimen/DoseGroupCard';
import { RecipeExportDrawer } from './regimen/RecipeExportDrawer';
import { SavedRegimensDrawer } from './regimen/SavedRegimensDrawer';
import { useReagentPopovers } from './regimen/useReagentPopovers';
import { useRegimenDnd } from './regimen/useRegimenDnd';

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
  const [schemeName, setSchemeName] = useState('');
  const [plainTextOpen, setPlainTextOpen] = useState(false);
  const [plainTextFormat, setPlainTextFormat] = useState<PlainTextRecipeFormat>('multiline');
  const [plainTextIncludeDisabled, setPlainTextIncludeDisabled] = useState(false);
  const [collapsedIds, setCollapsedIds] = useState<Record<string, boolean>>({});
  const [collapsedGroupIds, setCollapsedGroupIds] = useState<Record<number, boolean>>({});

  useEffect(() => {
    if (!expandGroupSignal) return;
    setCollapsedGroupIds((prev) => {
      if (!prev[expandGroupSignal.groupId]) return prev;
      const next = { ...prev };
      delete next[expandGroupSignal.groupId];
      return next;
    });
  }, [expandGroupSignal]);

  const groupBlocks = useMemo(() => buildGroupBlocks(doses), [doses]);
  const containerGroupSummaries = useMemo(() => buildContainerGroupSummaries(groupBlocks), [groupBlocks]);
  const containerGroupMap = useMemo(() => {
    const map = new Map<number, ContainerGroupSummary>();
    for (const g of containerGroupSummaries) map.set(g.groupId, g);
    return map;
  }, [containerGroupSummaries]);

  const activeGroup = activeGroupId !== null ? (containerGroupMap.get(activeGroupId) ?? null) : null;
  const hasMultiDrugGroup = useMemo(
    () => containerGroupSummaries.some((g) => g.members.length >= 2),
    [containerGroupSummaries],
  );

  const preflightWarnings = useMemo(
    () => computePreflightWarnings(doses, containerGroupSummaries, patientAllergySet, hasChemicalAllergy),
    [doses, containerGroupSummaries, patientAllergySet, hasChemicalAllergy],
  );

  const commitDosesWithUndo = useCallback(
    (
      nextDoses: DoseEvent[],
      opts: {
        nextActiveGroupId?: number | null;
        nextSchemeName?: string;
        toastText?: string;
        toastType?: BannerNotice['type'];
        onlyUndoIfPreviousNonEmpty?: boolean;
        emptyNoticeType?: BannerNotice['type'];
      },
    ) => {
      const prevDoses = doses.map((d) => ({ ...d }));
      const prevActiveGroupId = activeGroupId;
      const prevSchemeName = schemeName;
      onChange(nextDoses);
      if (opts.nextActiveGroupId !== undefined) {
        onActiveGroupChange(opts.nextActiveGroupId);
      }
      if (opts.nextSchemeName !== undefined) {
        setSchemeName(opts.nextSchemeName);
      }
      if (!opts.toastText) return;
      if (opts.onlyUndoIfPreviousNonEmpty && prevDoses.length === 0) {
        onNotify?.({ type: opts.emptyNoticeType ?? 'good', text: opts.toastText });
        return;
      }
      onNotify?.({
        type: opts.toastType ?? 'neutral',
        text: opts.toastText,
        durationMs: UNDO_TOAST_DURATION_MS,
        action: {
          label: '撤销',
          onAction: () => {
            onChange(prevDoses);
            onActiveGroupChange(prevActiveGroupId);
            if (opts.nextSchemeName !== undefined) setSchemeName(prevSchemeName);
          },
        },
      });
    },
    [doses, activeGroupId, schemeName, onChange, onActiveGroupChange, onNotify],
  );

  const applyTransformWithUndo = useCallback(
    (result: DndTransformResult, fallbackToast?: string) => {
      if (!result.changed) return;
      commitDosesWithUndo(result.next, {
        nextActiveGroupId: result.focusGroupId,
        toastText: result.toastText ?? fallbackToast,
      });
    },
    [commitDosesWithUndo],
  );

  const popovers = useReagentPopovers(doses);
  const dnd = useRegimenDnd({
    doses,
    containerGroupMap,
    onDragStartExtra: popovers.clearHoverTooltip,
    onApplyTransform: applyTransformWithUndo,
  });

  const handleCopyPlainText = useCallback(
    async (targetDoses: DoseEvent[], label?: string, includeDisabled?: boolean) => {
      const text = formatRegimenPlainText(targetDoses, {
        format: plainTextFormat,
        title: label?.trim() || undefined,
        includeDisabled: includeDisabled ?? plainTextIncludeDisabled,
      });
      if (!text) {
        onNotify?.({ type: 'neutral', text: '当前没有可导出的有效给药条目' });
        return;
      }
      if (await copyTextToClipboard(text)) {
        onNotify?.({
          type: 'good',
          text: label ? `已复制「${label}」纯文本配方` : `已复制${plainTextFormat === 'compact' ? '单行' : '多行'}纯文本配方`,
        });
        return;
      }
      setPlainTextOpen(true);
      onNotify?.({ type: 'neutral', text: '已在「导出纯文本配方」预览框生成，可手动复制' });
    },
    [plainTextFormat, plainTextIncludeDisabled, onNotify],
  );

  const updateDose = (id: string, patch: Partial<DoseEvent>) => {
    const target = doses.find((d) => d.id === id);
    onChange(doses.map((d) => (d.id === id ? { ...d, ...patch } : d)));
    if (target?.groupId !== undefined) onActiveGroupChange(target.groupId);
  };

  const updateGroup = (
    groupId: number,
    patch: Partial<Pick<DoseEvent, 'method' | 'startTime' | 'ivRate' | 'enabled'>>,
  ) => {
    onChange(doses.map((d) => (d.groupId === groupId ? { ...d, ...patch } : d)));
    onActiveGroupChange(groupId);
  };

  const duplicateGroup = (groupId: number) => {
    const members = doses.filter((d) => d.groupId === groupId);
    if (members.length === 0) return;
    const newGid = getNextGroupId(doses);
    const clones = cloneRegimenDoses(members).map((d) => ({ ...d, groupId: newGid }));
    const lastIdx = doses.reduce((acc, d, idx) => (d.groupId === groupId ? idx : acc), -1);
    const next = [...doses.slice(0, lastIdx + 1), ...clones, ...doses.slice(lastIdx + 1)];
    const sourceTitle = formatGroupTitle(members, groupId, members[0].method);
    commitDosesWithUndo(next, { nextActiveGroupId: newGid, toastText: `已复制 ${sourceTitle}` });
  };

  const removeGroup = (groupId: number) => {
    const members = doses.filter((d) => d.groupId === groupId);
    if (members.length === 0) return;
    const title = formatGroupTitle(members, groupId, members[0].method);
    commitDosesWithUndo(
      doses.filter((d) => d.groupId !== groupId),
      {
        nextActiveGroupId: activeGroupId === groupId ? null : undefined,
        toastText: `已删除 ${title}`,
      },
    );
  };

  const removeDose = (id: string) => {
    const target = doses.find((d) => d.id === id);
    if (!target) return;
    const label = REAGENTS[target.reagentId]?.zhName ?? target.reagentId;
    const remainingDoses = doses.filter((d) => d.id !== id);
    let nextActiveGroupId: number | null | undefined;
    if (target.groupId !== undefined) {
      const remainingInGroup = remainingDoses.filter((d) => d.groupId === target.groupId).length;
      if (remainingInGroup === 0) {
        if (activeGroupId === target.groupId) nextActiveGroupId = null;
      } else {
        nextActiveGroupId = target.groupId;
      }
    }
    commitDosesWithUndo(remainingDoses, { nextActiveGroupId, toastText: `已移除「${label}」` });
  };

  const handleClearDoses = () => {
    if (doses.length === 0) return;
    commitDosesWithUndo([], {
      nextActiveGroupId: null,
      nextSchemeName: '',
      toastType: 'danger',
      toastText: `已清空当前给药方案（共 ${doses.length} 项）`,
    });
  };

  const allergyContext = { patientAllergySet, hasChemicalAllergy };
  const groupCardActions: DoseGroupCardActions = {
    onActivateGroup: onActiveGroupChange,
    onToggleGroupCollapse: (gid) => setCollapsedGroupIds((prev) => ({ ...prev, [gid]: !prev[gid] })),
    onToggleMemberCollapse: (id) => setCollapsedIds((prev) => ({ ...prev, [id]: !prev[id] })),
    onUpdateGroup: updateGroup,
    onUpdateDose: updateDose,
    onOpenReagentLibrary,
    onDuplicateGroup: duplicateGroup,
    onSplitGroup: (gid) => applyTransformWithUndo(splitGroup(doses, gid)),
    onRemoveGroup: removeGroup,
    onSplitMember: (doseId, fromGid) =>
      applyTransformWithUndo(splitDoseToNewGroup(doses, doseId, fromGid, 'after')),
    onRemoveDose: removeDose,
    onInspectReagent,
  };

  const renderReagentDetails = (def: ReagentDef) => (
    <>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 12.5 }}>
          <span className="color-dot" style={{ background: getDisplayColor(def.color) }} aria-hidden="true" />
          <span>{def.zhName}</span>
          <span className="dose-sub">{def.enName}</span>
        </div>
        <span className="tag-chip mono">pH {def.ph}</span>
      </div>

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

  const dragOverlayContent = (() => {
    const activeDrag = dnd.activeDrag;
    if (!activeDrag) return null;
    if (activeDrag.kind === 'group') {
      const g = containerGroupMap.get(activeDrag.groupId);
      if (!g) return null;
      return (
        <div className="dnd-overlay-card">
          <Layers size={13} style={{ color: 'var(--accent)', flexShrink: 0 }} aria-hidden="true" />
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{g.title}</span>
          <span className="dose-sub mono" style={{ whiteSpace: 'nowrap' }}>
            {Number(g.totalVol.toFixed(1))}u
            {g.members.length >= 2 ? ` · ${g.members.length}药` : ''}
          </span>
          {dnd.overlayActionLabel && <span className="dnd-overlay-action">{dnd.overlayActionLabel}</span>}
        </div>
      );
    }
    const d = doses.find((item) => item.id === activeDrag.doseId);
    const def = d ? REAGENTS[d.reagentId] : undefined;
    if (!d || !def) return null;
    return (
      <div className="dnd-overlay-card">
        <span className="color-dot" style={{ background: getDisplayColor(def.color) }} aria-hidden="true" />
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{def.zhName}</span>
        <span className="dose-sub mono" style={{ whiteSpace: 'nowrap' }}>
          {d.volume}u · {Math.round(d.purity * 100)}%
        </span>
        {dnd.overlayActionLabel && <span className="dnd-overlay-action">{dnd.overlayActionLabel}</span>}
      </div>
    );
  })();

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
        <SavedRegimensDrawer
          doses={doses}
          schemeName={schemeName}
          onSchemeNameChange={setSchemeName}
          scenarioVersion={scenarioVersion}
          onReplaceDosesWithUndo={(nextDoses, nextActiveGid, nextName, toastText, emptyNoticeType) =>
            commitDosesWithUndo(nextDoses, {
              nextActiveGroupId: nextActiveGid,
              nextSchemeName: nextName,
              toastText,
              onlyUndoIfPreviousNonEmpty: true,
              emptyNoticeType,
            })
          }
          onAppendDoses={(toAppend, toastText) => {
            onChange([...doses, ...toAppend]);
            onNotify?.({ type: 'good', text: toastText });
          }}
          onCopyPlainText={handleCopyPlainText}
          onNotify={onNotify}
        />

        <RecipeExportDrawer
          open={plainTextOpen}
          onToggle={() => setPlainTextOpen((v) => !v)}
          doses={doses}
          schemeName={schemeName}
          format={plainTextFormat}
          onFormatChange={setPlainTextFormat}
          includeDisabled={plainTextIncludeDisabled}
          onIncludeDisabledChange={setPlainTextIncludeDisabled}
          onCopyPlainText={handleCopyPlainText}
          onNotify={onNotify}
        />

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
                  onMouseEnter={(e) => popovers.showHoverTooltip(r, e.currentTarget)}
                  onMouseLeave={popovers.clearHoverTooltip}
                  onFocus={(e) => popovers.showHoverTooltip(r, e.currentTarget)}
                  onBlur={popovers.clearHoverTooltip}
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
                      onClick={() => applyTransformWithUndo(mergeAllGroups(doses, activeGroupId))}
                    >
                      全部合并
                    </button>
                  )}
                  {hasMultiDrugGroup && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      data-tooltip="将全部混合分组拆分为单项给药"
                      onClick={() => applyTransformWithUndo(splitAllGroups(doses))}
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

        <DndContext
          sensors={dnd.sensors}
          collisionDetection={dnd.collisionDetection}
          onDragStart={dnd.handleDragStart}
          onDragMove={dnd.handleDragMoveOrOver}
          onDragOver={dnd.handleDragMoveOrOver}
          onDragEnd={dnd.handleDragEnd}
          onDragCancel={dnd.clearDragState}
        >
          {groupBlocks.map((block) => {
            const g = containerGroupMap.get(block.groupId);
            if (!g) return null;
            return (
              <DoseGroupCard
                key={block.key}
                group={g}
                blockKey={block.key}
                isActive={activeGroupId === g.groupId}
                isGroupCollapsed={Boolean(collapsedGroupIds[g.groupId])}
                collapsedMemberIds={collapsedIds}
                dropIntent={dnd.dropIntent}
                allergyContext={allergyContext}
                popover={popovers}
                actions={groupCardActions}
              />
            );
          })}

          {dnd.activeDrag?.kind === 'member' && (
            <EjectDropZone
              active={dnd.dropIntent?.type === 'split-to-new-group' && dnd.dropIntent.targetGroupId === undefined}
            />
          )}

          <DragOverlay dropAnimation={null}>{dragOverlayContent}</DragOverlay>
        </DndContext>
      </div>

      {popovers.openPopoverEntries.map(({ dose, def, z }) => {
        const rank = popovers.openPopoverEntries.filter((o) => o.z < z).length;
        return (
          <ReagentFloat
            key={dose.id}
            anchorEl={popovers.doseNameBtnRefs.current[dose.id] ?? null}
            interactive
            zIndex={Math.min(54, 20 + rank)}
            onAnchorLost={() => popovers.closePopover(dose.id)}
            containerRef={(node) => popovers.registerPopoverNode(dose.id, node)}
            id={`dose-popover-${dose.id}`}
            role="dialog"
            ariaLabel={`${def.zhName} 详情`}
          >
            {renderReagentDetails(def)}
          </ReagentFloat>
        );
      })}

      {popovers.hoveredInfo && (
        <ReagentFloat
          anchorEl={popovers.hoveredInfo.anchor}
          interactive={false}
          onAnchorLost={popovers.clearHoverTooltip}
          role="tooltip"
        >
          {renderReagentDetails(popovers.hoveredInfo.def)}
        </ReagentFloat>
      )}
    </section>
  );
}
