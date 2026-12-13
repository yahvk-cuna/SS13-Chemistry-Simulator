import {
  ArrowUpRight,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Copy,
  GripVertical,
  Plus,
  Trash2,
  Unlink2,
} from 'lucide-react';
import { MAX_DURATION_SECONDS, PATCH_TRANSFER_PER_TICK } from '../../engine/constants';
import { REAGENTS, isChemicalAllergyTrigger } from '../../engine/reagents';
import {
  type ContainerGroupSummary,
  formatGroupCapAlert,
  formatGroupCapBadge,
} from '../../engine/regimenWarnings';
import type { DeliveryMethod, DoseEvent, ReagentDef } from '../../engine/types';
import { NumericInput } from '../NumericInput';
import { DraggableDroppableBlock, DraggableDroppableMember } from '../RegimenDndPrimitives';
import { DoseMemberControls, DoseNameButton } from './DoseMemberEditor';
import type { DropIntent } from './useRegimenDnd';

const DELIVERY_OPTIONS: readonly { value: DeliveryMethod; label: string }[] = [
  { value: 'INJECT', label: '注射' },
  { value: 'INGEST', label: '口服 / 药丸' },
  { value: 'PATCH', label: '贴片' },
  { value: 'IV_DRIP', label: '静脉滴注' },
  { value: 'TOUCH', label: '接触泼洒' },
  { value: 'VAPOR', label: '蒸气喷洒' },
];

export interface DoseGroupCardActions {
  onActivateGroup: (groupId: number) => void;
  onToggleGroupCollapse: (groupId: number) => void;
  onToggleMemberCollapse: (doseId: string) => void;
  onUpdateGroup: (
    groupId: number,
    patch: Partial<Pick<DoseEvent, 'method' | 'startTime' | 'ivRate' | 'enabled'>>,
  ) => void;
  onUpdateDose: (id: string, patch: Partial<DoseEvent>) => void;
  onOpenReagentLibrary: (targetGroupId: number) => void;
  onDuplicateGroup: (groupId: number) => void;
  onSplitGroup: (groupId: number) => void;
  onRemoveGroup: (groupId: number) => void;
  onSplitMember: (doseId: string, fromGroupId: number) => void;
  onRemoveDose: (doseId: string) => void;
  onInspectReagent?: (def: ReagentDef) => void;
}

export interface DoseGroupCardPopover {
  openDoseIdSet: ReadonlySet<string>;
  registerDoseNameBtn: (doseId: string, el: HTMLButtonElement | null) => void;
  toggleDosePopover: (doseId: string) => void;
  showHoverTooltip: (def: ReagentDef, anchor: HTMLElement) => void;
  clearHoverTooltip: () => void;
}

interface DoseGroupCardProps {
  group: ContainerGroupSummary;
  blockKey: string;
  isActive: boolean;
  isGroupCollapsed: boolean;
  collapsedMemberIds: Readonly<Record<string, boolean>>;
  dropIntent: DropIntent | null;
  allergyContext: {
    patientAllergySet: ReadonlySet<string>;
    hasChemicalAllergy: boolean;
  };
  popover: DoseGroupCardPopover;
  actions: DoseGroupCardActions;
}

export function DoseGroupCard({
  group: g,
  blockKey,
  isActive,
  isGroupCollapsed,
  collapsedMemberIds,
  dropIntent,
  allergyContext,
  popover,
  actions,
}: DoseGroupCardProps) {
  const { patientAllergySet, hasChemicalAllergy } = allergyContext;
  const isSingleDrug = g.members.length === 1;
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

  const getAllergyFlags = (dose: DoseEvent, def: ReagentDef) => {
    const hitsExtreme = patientAllergySet.has(dose.reagentId);
    const hitsChemical = hasChemicalAllergy && isChemicalAllergyTrigger(def);
    return { hitsExtreme, hitsChemical, isHit: dose.enabled && (hitsExtreme || hitsChemical) };
  };

  return (
    <DraggableDroppableBlock
      dragId={`drag:${blockKey}`}
      dropId={`drop:${blockKey}`}
      dragData={{ kind: 'group', groupId: g.groupId }}
      dropData={{ kind: 'group', groupId: g.groupId }}
      className={`dose-group-card${isActive ? ' is-active' : ''}${!g.someEnabled ? ' disabled' : ''}${g.hasIncompatible ? ' has-danger' : ''}${isGroupMergeTarget ? ' dnd-merge-target' : ''}${isGroupInsertBefore ? ' dnd-insert-before' : ''}${isGroupInsertAfter ? ' dnd-insert-after' : ''}`}
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest('[data-no-activate]')) {
          actions.onActivateGroup(g.groupId);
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
                  onClick={() => actions.onToggleGroupCollapse(g.groupId)}
                >
                  {isGroupCollapsed ? <ChevronRight size={12} aria-hidden="true" /> : <ChevronDown size={12} aria-hidden="true" />}
                </button>
                <input
                  ref={(el) => {
                    if (el) el.indeterminate = g.someEnabled && !g.allEnabled;
                  }}
                  type="checkbox"
                  checked={g.allEnabled}
                  aria-label={`启用 ${g.title}`}
                  onChange={(e) => actions.onUpdateGroup(g.groupId, { enabled: e.target.checked })}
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
                onClick={() => actions.onOpenReagentLibrary(g.groupId)}
              >
                <Plus size={11} aria-hidden="true" />
                加药
              </button>
              <button
                type="button"
                className="btn dose-group-action-btn"
                data-tooltip="复制此组"
                onClick={() => actions.onDuplicateGroup(g.groupId)}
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
                  onClick={() => actions.onSplitGroup(g.groupId)}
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
                onClick={() => actions.onRemoveGroup(g.groupId)}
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
                  {g.method === 'IV_DRIP' ? ` · ${g.ivRate}u/t` : ''} · 纯度 {Math.round(singleMember.purity * 100)}%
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
                      onChange={(e) => actions.onUpdateGroup(g.groupId, { method: e.target.value as DeliveryMethod })}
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
                      onCommit={(v) => actions.onUpdateGroup(g.groupId, { startTime: v })}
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
                      onCommit={(v) => actions.onUpdateGroup(g.groupId, { ivRate: v })}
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
                    const allergy = getAllergyFlags(singleMember, singleDef);
                    return (
                      <div className={`dose-group-member${singleMember.enabled ? '' : ' disabled'}${allergy.isHit ? ' allergy-hit' : ''}`}>
                        <div className="dose-head">
                          <div className="dose-name" style={{ flex: 1 }}>
                            <DoseNameButton
                              dose={singleMember}
                              def={singleDef}
                              hitsExtremeAllergy={allergy.hitsExtreme}
                              hitsChemicalAllergy={allergy.hitsChemical}
                              showEnName
                              isPopoverOpen={popover.openDoseIdSet.has(singleMember.id)}
                              registerBtnRef={popover.registerDoseNameBtn}
                              onTogglePopover={popover.toggleDosePopover}
                              onShowHover={popover.showHoverTooltip}
                              onClearHover={popover.clearHoverTooltip}
                            />
                          </div>
                          {actions.onInspectReagent && (
                            <button
                              type="button"
                              className="btn btn-icon"
                              style={{ width: 22, height: 22, flexShrink: 0 }}
                              data-no-activate="true"
                              data-tooltip="在图鉴中查看详情"
                              aria-label="在图鉴中查看详情"
                              onClick={() => actions.onInspectReagent?.(singleDef)}
                            >
                              <BookOpen size={12} aria-hidden="true" />
                            </button>
                          )}
                        </div>
                        <DoseMemberControls
                          dose={singleMember}
                          def={singleDef}
                          deliveryRatePerTick={sharedChannelRate}
                          onUpdateDose={actions.onUpdateDose}
                        />
                      </div>
                    );
                  })()
                ) : (
                  g.members.map((member) => {
                    const def = REAGENTS[member.reagentId];
                    if (!def) return null;
                    const isMemberCollapsed = Boolean(collapsedMemberIds[member.id]);
                    const allergy = getAllergyFlags(member, def);
                    const memberDeliveryRate =
                      sharedChannelRate !== null && member.enabled && member.volume > 0 && g.totalVol > 0
                        ? sharedChannelRate * (member.volume / g.totalVol)
                        : null;
                    const memberShareRate =
                      memberDeliveryRate !== null ? `${memberDeliveryRate.toFixed(2)}u/t` : null;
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
                        className={`dose-group-member${member.enabled ? '' : ' disabled'}${allergy.isHit ? ' allergy-hit' : ''}${isMemberInsertBefore ? ' dnd-insert-before' : ''}${isMemberInsertAfter ? ' dnd-insert-after' : ''}`}
                      >
                        {(memberHandle) => (
                          <>
                            <div className="dose-head">
                              <div style={{ display: 'flex', alignItems: 'center', gap: 4, minWidth: 0, flex: 1 }}>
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
                                  onClick={() => actions.onToggleMemberCollapse(member.id)}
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
                                    onChange={(e) => actions.onUpdateDose(member.id, { enabled: e.target.checked })}
                                  />
                                  <DoseNameButton
                                    dose={member}
                                    def={def}
                                    hitsExtremeAllergy={allergy.hitsExtreme}
                                    hitsChemicalAllergy={allergy.hitsChemical}
                                    showEnName={false}
                                    isPopoverOpen={popover.openDoseIdSet.has(member.id)}
                                    registerBtnRef={popover.registerDoseNameBtn}
                                    onTogglePopover={popover.toggleDosePopover}
                                    onShowHover={popover.showHoverTooltip}
                                    onClearHover={popover.clearHoverTooltip}
                                  />
                                </div>
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 3, flexShrink: 0 }}>
                                <button
                                  type="button"
                                  className="btn btn-icon"
                                  style={{ width: 22, height: 22 }}
                                  data-no-activate="true"
                                  data-tooltip="拆分为新分组"
                                  aria-label="拆分为新分组"
                                  onClick={() => actions.onSplitMember(member.id, g.groupId)}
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
                                  onClick={() => actions.onRemoveDose(member.id)}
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
                              <DoseMemberControls
                                dose={member}
                                def={def}
                                shareRateLabel={memberShareRate}
                                deliveryRatePerTick={memberDeliveryRate}
                                onUpdateDose={actions.onUpdateDose}
                              />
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
}
