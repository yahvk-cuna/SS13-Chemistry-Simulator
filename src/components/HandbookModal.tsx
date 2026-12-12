import { ArrowDown, ArrowUp, ArrowUpDown, Plus, RotateCcw, Search, X } from 'lucide-react';
import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react';
import {
  ACTIVE_REAGENT_LIST,
  EFFECT_TRAITS,
  HANDBOOK_CATEGORY_GROUPS,
  MECHANISM_TRAITS,
  REAGENTS,
  REAGENT_CATEGORY_LABELS,
  REAGENT_LIST,
  getDisplayColor,
  getReagentHandbookGroup,
  getReagentTraits,
  isChemicalAllergyTrigger,
  isNoAllergyReagent,
  isPurityIndependentEffect,
  type HandbookCategoryGroup,
} from '../engine/reagents';
import type { ReagentDef } from '../engine/types';
import { useModalA11y } from './useModalA11y';

const CATEGORY_TOOLTIPS: Readonly<Record<HandbookCategoryGroup, string>> = {
  all: '显示全部已收录试剂，默认将医疗药物排在前方。',
  medicine: '用于急救与临床治疗的药物，代谢效率越低反而消耗越快。',
  drug: '兴奋、迷幻或致瘾类违禁品，可被氟哌啶醇快速清除。',
  toxin: '毒剂与神经/催眠类毒药，低存量会被有机肝直接过滤跳过效果，且可被氨化汞专项清除。',
  inverse: '试剂入体纯度低于逆反应阈值时自动转化生成的产物。',
  helper: '不属于医疗药物、毒品与毒素的普通试剂，多为反应底物、稀释溶剂或特殊麻醉/辅助介质。',
};

const MECHANISM_TOOLTIPS: Readonly<Record<(typeof MECHANISM_TRAITS)[number], string>> = {
  无过敏: '豁免药物过敏机制，不会触发极端药物过敏反应与化学过敏突变。',
  纯度无关效果: '单 Tick 主效果强度不随纯度缩放；若存在过量阈值或逆反应，仍按纯度判定。',
  '无过量(无OD)': '无过量阈值，高剂量给药不会触发粘滞过量惩罚。',
  '有过量(OD)': '存在随纯度相对基准值缩放的过量阈值，血药浓度达标后持续触发过量惩罚直至排空。',
  有逆反应: '入体纯度低于阈值时自动反相转化为对应的逆产物。',
  无肝可代: '不依赖肝脏代谢，在无肝或肝衰竭状态下仍可正常消耗并生效。',
  死后生效: '患者处于死亡状态（HP ≤ -100）时仍继续代谢并发挥效果。',
  阿片类: '属于阿片拮抗清除对象，可被纳洛酮加速清除出血液。',
};

const EFFECT_TOOLTIPS: Readonly<Record<(typeof EFFECT_TRAITS)[number], string>> = {
  全伤: '同时作用于钝伤、烧伤、毒素、窒息等多类综合伤势。',
  钝伤: '治疗或造成物理钝伤（Brute）。',
  烧伤: '治疗或造成火焰与灼烧伤（Burn）。',
  毒素: '清除毒素伤害，或直接造成毒素伤害。',
  窒息: '治疗或造成缺氧窒息伤害（Oxy）。',
  耐力: '恢复耐力损耗，或造成耐力崩溃。',
  止血: '促进凝血并降低持续出血速率。',
  补血: '直接补充血量或提供等效血量代偿。',
  伤口愈合: '推进中/重/危重伤口愈合进度并减少伤口与出血。',
  清毒清除: '加速清除血液中的毒素、药物或违禁品。',
  危急抢救: '面向危重抢救，提供免危、稳心、抑制危重恶化或危重状态爆发治疗。',
  止痛: '提供无痛觉状态或缓解疼痛与伤势影响。',
  大脑: '修复或损伤大脑器官。',
  心脏: '稳定、修复或损伤心脏器官。',
  肝脏: '稳定、修复或损伤肝脏器官。',
  肺部: '修复或损伤肺部器官。',
  胃部: '影响或损伤胃部器官。',
  眼睛: '修复或影响眼部损伤与视力。',
  耳朵: '修复或影响耳部损伤与听力。',
  辐射: '阻断辐射持续产毒或清除辐射损伤。',
  专效解毒: '针对特定介质或靶标进行专项清除与拮抗。',
  抗晕止吐: '缩减晕眩与受控时间、抑制反胃或缓解混乱眩晕。',
  镇静催眠: '诱导困倦、睡眠、假死或强效镇静麻醉。',
  促醒清醒: '驱散困倦、解除睡眠或提供免疫睡眠状态。',
  '致幻/神经': '产生致幻、迷幻、狂暴、隐身或神经精神干扰效应。',
  温控灭火: '调节核心体温、降温或扑灭体表火焰。',
  尸体复活: '具备尸体复活、清除焦尸或死后神经修复能力。',
  '催化/底物': '参与体内催化反应或作为基础营养与稀释底物。',
};

interface HandbookModalProps {
  open: boolean;
  onClose: () => void;
  onAddReagent?: (reagent: ReagentDef) => void;
  addedCounts?: Record<string, number>;
  targetGroupLabel?: string;
  onClearTargetGroup?: () => void;
  initialQuery?: string;
  patientAllergies?: string[];
  hasChemicalAllergy?: boolean;
}

type SortKey = 'default' | 'rate_asc' | 'rate_desc' | 'od_asc' | 'od_desc';

export function HandbookModal({
  open,
  onClose,
  onAddReagent,
  addedCounts = {},
  targetGroupLabel,
  onClearTargetGroup,
  initialQuery,
  patientAllergies = [],
  hasChemicalAllergy = false,
}: HandbookModalProps) {
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<HandbookCategoryGroup>('all');
  const [selectedTraits, setSelectedTraits] = useState<string[]>([]);
  const [sortBy, setSortBy] = useState<SortKey>('default');
  const [closeOnAdd, setCloseOnAdd] = useState(false);
  const [showDeprecated, setShowDeprecated] = useState(false);
  const [justAddedName, setJustAddedName] = useState<string | null>(null);
  const hasDeprecatedReagents = REAGENT_LIST.length > ACTIVE_REAGENT_LIST.length;
  const baseReagentList = showDeprecated ? REAGENT_LIST : ACTIVE_REAGENT_LIST;
  const wasOpenRef = useRef(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const patientAllergySet = useMemo(() => new Set(patientAllergies), [patientAllergies]);
  const { dialogRef, dialogProps } = useModalA11y({
    open,
    onClose,
    initialFocusRef: searchInputRef,
  });

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      if (initialQuery !== undefined) {
        setSearch(initialQuery);
        if (initialQuery) {
          setSelectedCategory('all');
          setSelectedTraits([]);
        }
      }
    }
    wasOpenRef.current = open;
  }, [open, initialQuery]);

  useEffect(() => {
    if (!justAddedName) return;
    const timer = window.setTimeout(() => setJustAddedName(null), 2200);
    return () => window.clearTimeout(timer);
  }, [justAddedName]);

  const traitsById = useMemo(() => {
    const map: Record<string, string[]> = {};
    for (const r of REAGENT_LIST) {
      map[r.id] = getReagentTraits(r);
    }
    return map;
  }, []);

  const searchMatched = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return baseReagentList;
    return baseReagentList.filter((r) => {
      const traits = traitsById[r.id] ?? r.targets;
      return (
        r.zhName.toLowerCase().includes(q) ||
        r.enName.toLowerCase().includes(q) ||
        (r.aliases ?? []).some((a) => a.toLowerCase().includes(q)) ||
        REAGENT_CATEGORY_LABELS[r.category].toLowerCase().includes(q) ||
        traits.some((t) => t.toLowerCase().includes(q)) ||
        r.summaryZh.toLowerCase().includes(q) ||
        r.mechanicsNoteZh.toLowerCase().includes(q)
      );
    });
  }, [search, traitsById, baseReagentList]);

  const categoryMatched = useMemo(() => {
    if (selectedCategory === 'all') return searchMatched;
    return searchMatched.filter((r) => getReagentHandbookGroup(r) === selectedCategory);
  }, [searchMatched, selectedCategory]);

  const categoryHitCounts = useMemo(() => {
    const counts: Record<HandbookCategoryGroup, number> = {
      all: 0,
      medicine: 0,
      drug: 0,
      toxin: 0,
      inverse: 0,
      helper: 0,
    };
    const traitFiltered =
      selectedTraits.length === 0
        ? searchMatched
        : searchMatched.filter((r) => {
            const traits = traitsById[r.id] ?? r.targets;
            return selectedTraits.every((t) => traits.includes(t));
          });
    counts.all = traitFiltered.length;
    for (const r of traitFiltered) {
      counts[getReagentHandbookGroup(r)] += 1;
    }
    return counts;
  }, [searchMatched, selectedTraits, traitsById]);

  const filtered = useMemo(() => {
    const list =
      selectedTraits.length === 0
        ? categoryMatched
        : categoryMatched.filter((r) => {
            const traits = traitsById[r.id] ?? r.targets;
            return selectedTraits.every((t) => traits.includes(t));
          });

    if (sortBy === 'default') return list;

    return list.toSorted((a, b) => {
      if (sortBy === 'rate_asc') return a.metabolizationRate - b.metabolizationRate;
      if (sortBy === 'rate_desc') return b.metabolizationRate - a.metabolizationRate;
      const aOd = a.overdoseThreshold > 0 ? a.overdoseThreshold : Number.POSITIVE_INFINITY;
      const bOd = b.overdoseThreshold > 0 ? b.overdoseThreshold : Number.POSITIVE_INFINITY;
      if (sortBy === 'od_asc') return aOd - bOd;
      const aOdDesc = a.overdoseThreshold > 0 ? a.overdoseThreshold : -1;
      const bOdDesc = b.overdoseThreshold > 0 ? b.overdoseThreshold : -1;
      return bOdDesc - aOdDesc;
    });
  }, [categoryMatched, selectedTraits, traitsById, sortBy]);

  const traitHitCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const r of filtered) {
      for (const t of traitsById[r.id] ?? []) {
        counts[t] = (counts[t] ?? 0) + 1;
      }
    }
    return counts;
  }, [filtered, traitsById]);

  const hasFilters = Boolean(
    search.trim() || selectedCategory !== 'all' || selectedTraits.length > 0 || sortBy !== 'default',
  );

  const toggleTrait = (trait: string) => {
    setSelectedTraits((prev) => (prev.includes(trait) ? prev.filter((t) => t !== trait) : [...prev, trait]));
  };

  const resetFilters = () => {
    setSearch('');
    setSelectedCategory('all');
    setSelectedTraits([]);
    setSortBy('default');
  };

  const toggleRateSort = () => {
    setSortBy((prev) => (prev === 'rate_desc' ? 'rate_asc' : prev === 'rate_asc' ? 'default' : 'rate_desc'));
  };

  const toggleOdSort = () => {
    setSortBy((prev) => (prev === 'od_asc' ? 'od_desc' : prev === 'od_desc' ? 'default' : 'od_asc'));
  };

  return (
    <dialog
      ref={dialogRef}
      className="modal-dialog"
      aria-labelledby="handbook-modal-title"
      style={{ '--modal-width': '1140px' } as CSSProperties}
      {...dialogProps}
    >
      {open && (
        <>
        <div className="modal-header">
          <h1 id="handbook-modal-title" className="panel-title">
            天关13 药品图鉴与选药库（源码精确参数）
          </h1>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {onAddReagent && (
              targetGroupLabel ? (
                <>
                  <span className="handbook-target-pill">添加至：{targetGroupLabel}</span>
                  {onClearTargetGroup && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      data-tooltip="取消选中当前组，改为新建分组添加"
                      onClick={onClearTargetGroup}
                    >
                      新建分组
                    </button>
                  )}
                </>
              ) : (
                <span className="handbook-target-pill is-new">添加至：新建分组</span>
              )
            )}
            {justAddedName && <span className="tag-chip good">已加入方案：{justAddedName}</span>}
            {onAddReagent && (
              <label
                className={`checkbox-pill ${closeOnAdd ? 'checked' : ''}`}
                data-tooltip="勾选后每次点击「加入」会自动关闭图鉴，适合单次快速挑药"
              >
                <input type="checkbox" checked={closeOnAdd} onChange={(e) => setCloseOnAdd(e.target.checked)} />
                <span>加入后关闭</span>
              </label>
            )}
            <button type="button" className="btn btn-sm" onClick={onClose}>
              完成
            </button>
            <button
              type="button"
              className="btn btn-icon"
              style={{ minWidth: 32, minHeight: 32 }}
              onClick={onClose}
              aria-label="关闭图鉴"
            >
              <X size={15} aria-hidden="true" />
            </button>
          </div>
        </div>

        <search className="modal-toolbar" aria-label="药品检索与筛选">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div className="search-wrap" style={{ minWidth: 240 }}>
              <Search
                size={14}
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  left: 10,
                  color: 'var(--text-muted)',
                  pointerEvents: 'none',
                }}
              />
              <input
                ref={searchInputRef}
                type="search"
                className="ui-input"
                style={{ width: '100%', paddingLeft: 30, paddingRight: search ? 28 : 8 }}
                placeholder="搜索药品名、英文名、Wiki别名、特征或药理机制..."
                aria-label="搜索药品名、英文名、Wiki别名、特征或药理机制"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              {search && (
                <button
                  type="button"
                  className="search-clear-btn"
                  aria-label="清空搜索"
                  onClick={() => {
                    setSearch('');
                    searchInputRef.current?.focus();
                  }}
                >
                  <X size={13} aria-hidden="true" />
                </button>
              )}
            </div>

            <span className="dose-sub mono">
              显示 {filtered.length} / {baseReagentList.length} 种
            </span>

            {hasDeprecatedReagents && (
              <label className="dose-sub" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={showDeprecated}
                  onChange={(e) => setShowDeprecated(e.target.checked)}
                />
                <span>包含上游已移除旧药</span>
              </label>
            )}

            {hasFilters && (
              <button type="button" className="btn btn-sm" onClick={resetFilters}>
                <RotateCcw size={11} />
                清空筛选
              </button>
            )}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6 }}>
              <span className="control-label" style={{ paddingTop: 3, minWidth: 56 }}>
                试剂分类
              </span>
              <div className="quick-chips" role="group" aria-label="按试剂分类筛选">
                {HANDBOOK_CATEGORY_GROUPS.map((group) => {
                  const active = selectedCategory === group.id;
                  const count = categoryHitCounts[group.id] ?? 0;
                  return (
                    <button
                      key={group.id}
                      type="button"
                      className={`tag-chip-btn ${active ? 'active' : ''}`}
                      aria-pressed={active}
                      data-tooltip-title={group.label}
                      data-tooltip={CATEGORY_TOOLTIPS[group.id]}
                      style={{ opacity: !active && count === 0 ? 0.38 : 1 }}
                      onClick={() => setSelectedCategory(group.id)}
                    >
                      <span>{group.label}</span>
                      <span className="mono" style={{ fontSize: 10, opacity: 0.75 }}>
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6 }}>
              <span className="control-label" style={{ paddingTop: 3, minWidth: 56 }}>
                机制安全
              </span>
              <div className="quick-chips" role="group" aria-label="按机制安全多选筛选">
                {MECHANISM_TRAITS.map((trait) => {
                  const active = selectedTraits.includes(trait);
                  const count = traitHitCounts[trait] ?? 0;
                  return (
                    <button
                      key={trait}
                      type="button"
                      className={`tag-chip-btn ${active ? 'active' : ''}`}
                      aria-pressed={active}
                      data-tooltip-title={trait}
                      data-tooltip={MECHANISM_TOOLTIPS[trait]}
                      style={{ opacity: !active && count === 0 ? 0.38 : 1 }}
                      onClick={() => toggleTrait(trait)}
                    >
                      <span>{trait}</span>
                      <span className="mono" style={{ fontSize: 10, opacity: 0.75 }}>
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6 }}>
              <span className="control-label" style={{ paddingTop: 3, minWidth: 56 }}>
                作用特征
              </span>
              <div className="quick-chips" role="group" aria-label="按作用特征多选筛选">
                {EFFECT_TRAITS.map((trait) => {
                  const active = selectedTraits.includes(trait);
                  const count = traitHitCounts[trait] ?? 0;
                  return (
                    <button
                      key={trait}
                      type="button"
                      className={`tag-chip-btn ${active ? 'active' : ''}`}
                      aria-pressed={active}
                      data-tooltip-title={trait}
                      data-tooltip={EFFECT_TOOLTIPS[trait]}
                      style={{ opacity: !active && count === 0 ? 0.38 : 1 }}
                      onClick={() => toggleTrait(trait)}
                    >
                      <span>{trait}</span>
                      <span className="mono" style={{ fontSize: 10, opacity: 0.75 }}>
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </search>

        <div className="modal-scroll-flush">
          {filtered.length === 0 ? (
            <div style={{ textAlign: 'center', padding: 36, color: 'var(--text-muted)' }}>
              <div style={{ marginBottom: 12 }}>当前多选特征交集下没有匹配的药品或试剂。</div>
              <button type="button" className="btn btn-primary btn-sm" onClick={resetFilters}>
                清空全部筛选条件
              </button>
            </div>
          ) : (
            <table className="handbook-table">
              <caption className="sr-only">药品图鉴与源码精确参数列表</caption>
              <thead>
                <tr>
                  <th scope="col" style={{ width: 195 }}>药品名称与源码特性</th>
                  <th scope="col" style={{ width: 138 }}>特征标签（点击筛选）</th>
                  <th scope="col" style={{ width: 112 }}>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <button
                        type="button"
                        className={`sort-th-btn ${sortBy === 'rate_asc' || sortBy === 'rate_desc' ? 'active' : ''}`}
                        data-tooltip="按代谢速率排序"
                        onClick={toggleRateSort}
                      >
                        <span>代谢</span>
                        {sortBy === 'rate_desc' ? (
                          <ArrowDown size={11} aria-hidden="true" />
                        ) : sortBy === 'rate_asc' ? (
                          <ArrowUp size={11} aria-hidden="true" />
                        ) : (
                          <ArrowUpDown size={11} aria-hidden="true" />
                        )}
                      </button>
                      <span aria-hidden="true">/</span>
                      <button
                        type="button"
                        className={`sort-th-btn ${sortBy === 'od_asc' || sortBy === 'od_desc' ? 'active' : ''}`}
                        data-tooltip="按过量阈值排序"
                        onClick={toggleOdSort}
                      >
                        <span>OD</span>
                        {sortBy === 'od_desc' ? (
                          <ArrowDown size={11} aria-hidden="true" />
                        ) : sortBy === 'od_asc' ? (
                          <ArrowUp size={11} aria-hidden="true" />
                        ) : (
                          <ArrowUpDown size={11} aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </th>
                  <th scope="col" style={{ width: 145 }}>纯度与逆反应</th>
                  <th scope="col">Tianguan13 药理与源码细节</th>
                  {onAddReagent && <th scope="col" style={{ width: 88, textAlign: 'right' }}>加入方案</th>}
                </tr>
              </thead>
              <tbody>
                {filtered.map((r) => {
                  const inv = r.inverseChemId ? REAGENTS[r.inverseChemId] : null;
                  const count = addedCounts[r.id] ?? 0;
                  return (
                    <tr key={r.id}>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                          <span className="color-dot" style={{ background: getDisplayColor(r.color) }} />
                          <span>{r.zhName}</span>
                          {r.deprecated && (
                            <span className="deprecated-badge" data-tooltip={r.deprecated.noteZh}>
                              已移除
                            </span>
                          )}
                        </div>
                        <div className="dose-sub">
                          {r.enName}
                          {r.aliases?.length ? ` (${r.aliases.join(' / ')})` : ''}
                        </div>
                        <div className="quick-chips" style={{ marginTop: 5 }}>
                          <span className="tag-chip mono">pH {r.ph}</span>
                          {r.category === 'drug' && <span className="tag-chip warn">毒品</span>}
                          {r.category === 'toxin' && <span className="tag-chip danger">毒素</span>}
                          {r.category === 'inverse' && <span className="tag-chip danger">逆产物</span>}
                          {r.category === 'helper' && <span className="tag-chip">辅助/底物</span>}
                          {r.isOpioid && (
                            <span className="tag-chip warn" data-tooltip={MECHANISM_TOOLTIPS.阿片类}>
                              阿片类
                            </span>
                          )}
                          {isNoAllergyReagent(r) && (
                            <span className="tag-chip good" data-tooltip={MECHANISM_TOOLTIPS.无过敏}>
                              无过敏
                            </span>
                          )}
                          {isPurityIndependentEffect(r) && (
                            <span className="tag-chip" data-tooltip={MECHANISM_TOOLTIPS.纯度无关效果}>
                              纯度无关效果
                            </span>
                          )}
                          {patientAllergySet.has(r.id) && <span className="tag-chip danger">患者过敏原</span>}
                          {hasChemicalAllergy && isChemicalAllergyTrigger(r) && (
                            <span className="tag-chip warn">触发化学过敏</span>
                          )}
                          {r.ignoreStasis && <span className="tag-chip good">静滞有效</span>}
                          {r.deadProcess && <span className="tag-chip good">死后生效</span>}
                          {r.selfConsuming && <span className="tag-chip">无肝可代</span>}
                          {r.penetratesSkin === 'TOUCH_VAPOR' && <span className="tag-chip">经皮吸收</span>}
                        </div>
                      </td>
                      <td>
                        <div className="quick-chips">
                          {r.targets.map((t) => (
                            <button
                              key={t}
                              type="button"
                              className={`tag-chip-btn ${selectedTraits.includes(t) ? 'active' : ''}`}
                              data-tooltip={`勾选/取消「${t}」特征筛选`}
                              onClick={() => toggleTrait(t)}
                            >
                              {t}
                            </button>
                          ))}
                        </div>
                      </td>
                      <td className="mono" style={{ fontSize: 11.5 }}>
                        <div>{(r.metabolizationRate * 2).toFixed(2)}u/tick</div>
                        <div style={{ color: r.overdoseThreshold > 0 ? 'var(--warn)' : 'var(--text-dim)', marginTop: 2 }}>
                          {r.overdoseThreshold > 0 ? `OD ${r.overdoseThreshold}u` : '无OD'}
                        </div>
                      </td>
                      <td className="mono" style={{ fontSize: 11.5 }}>
                        <div>默认 {(r.defaultPurity * 100).toFixed(0)}%</div>
                        {r.inverseChemVal > 0 ? (
                          <div style={{ marginTop: 2 }}>
                            {inv ? (
                              <button
                                type="button"
                                className="inline-link-btn"
                                data-tooltip={`点击查看逆产物「${inv.zhName}」`}
                                onClick={() => {
                                  setSelectedCategory('all');
                                  setSelectedTraits([]);
                                  setSearch(inv.zhName);
                                }}
                              >
                                &lt;{(r.inverseChemVal * 100).toFixed(0)}% → {inv.zhName}
                              </button>
                            ) : (
                              <span style={{ color: 'var(--warn)' }}>
                                &lt;{(r.inverseChemVal * 100).toFixed(0)}% → 逆产物
                              </span>
                            )}
                          </div>
                        ) : (
                          <div style={{ color: 'var(--text-dim)', marginTop: 2 }}>无逆产物</div>
                        )}
                      </td>
                      <td>
                        <div style={{ fontSize: 12.5 }}>{r.summaryZh}</div>
                        <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 3 }}>
                          {r.mechanicsNoteZh}
                        </div>
                      </td>
                      {onAddReagent && (
                        <td style={{ textAlign: 'right' }}>
                          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => {
                                onAddReagent(r);
                                if (closeOnAdd) {
                                  onClose();
                                } else {
                                  setJustAddedName(r.zhName);
                                }
                              }}
                            >
                              <Plus size={11} />
                              加入
                            </button>
                            {count > 0 && <span className="tag-chip good mono">已添 ×{count}</span>}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
        </>
      )}
    </dialog>
  );
}
