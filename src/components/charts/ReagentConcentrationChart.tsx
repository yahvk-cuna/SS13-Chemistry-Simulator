import { type CSSProperties, type ReactNode, useMemo, useState } from 'react';
import { REAGENTS, computeEffectiveOD, getDisplayColor } from '../../engine/reagents';
import type { SimResult, TickSnapshot } from '../../engine/types';
import { isFocusVisible } from '../../utils/browser';
import { ChartPanelShell, ChartSvgFrame } from './ChartSvgFrame';
import {
  CHART_PAD_B,
  CHART_PAD_L,
  CHART_PAD_R,
  CHART_PAD_T,
  CHART_W,
  type ChartPointerHandlers,
  type HoverState,
  buildPolyline,
  formatOdValue,
} from './chartUtils';

const H2 = 215;
const P2_H = H2 - CHART_PAD_T - CHART_PAD_B;

interface ReagentConcentrationChartProps {
  result: SimResult;
  pinnedReagent: string | null;
  onPinnedReagentChange: (next: string | null) => void;
  timeTicks: number[];
  xOf: (t: number) => number;
  selectedTime: number;
  displaySnap: TickSnapshot;
  hoverState: HoverState | null;
  tooltipStyle: CSSProperties | undefined;
  pointerHandlers: ChartPointerHandlers;
  headerSlot?: ReactNode;
  tabPanelId?: string;
  tabLabelledBy?: string;
}

export function ReagentConcentrationChart({
  result,
  pinnedReagent,
  onPinnedReagentChange,
  timeTicks,
  xOf,
  selectedTime,
  displaySnap,
  hoverState,
  tooltipStyle,
  pointerHandlers,
  headerSlot,
  tabPanelId,
  tabLabelledBy,
}: ReagentConcentrationChartProps) {
  const { snapshots, reagentsSeen, summary } = result;
  const [hoveredReagent, setHoveredReagent] = useState<string | null>(null);
  const [focusedReagent, setFocusedReagent] = useState<string | null>(null);

  const allReagentIds = useMemo(() => {
    const set = new Set<string>(reagentsSeen);
    for (const s of snapshots) {
      for (const r of s.stomachReagents) set.add(r.id);
    }
    return Array.from(set);
  }, [reagentsSeen, snapshots]);

  const validPinned = pinnedReagent && allReagentIds.includes(pinnedReagent) ? pinnedReagent : null;
  const validHovered = hoveredReagent && allReagentIds.includes(hoveredReagent) ? hoveredReagent : null;
  const validFocused = focusedReagent && allReagentIds.includes(focusedReagent) ? focusedReagent : null;
  const activeReagent = validHovered ?? validFocused ?? validPinned;

  const maxReagentVol = useMemo(() => {
    let m = 10;
    for (const s of snapshots) {
      for (const r of s.bloodReagents) m = Math.max(m, r.volume);
      for (const r of s.stomachReagents) m = Math.max(m, r.volume);
    }
    return Math.ceil(m / 5) * 5;
  }, [snapshots]);

  const reagentOdStats = useMemo(() => {
    const stomachStats = new Map<string, { peakVol: number; peakOd: number; minOd: number; maxOd: number }>();
    for (const s of snapshots) {
      for (const r of s.stomachReagents) {
        const def = REAGENTS[r.id];
        if (!def || def.overdoseThreshold <= 0) continue;
        const od = Number(computeEffectiveOD(def, r.purity).toFixed(2));
        const prev = stomachStats.get(r.id);
        if (!prev) {
          stomachStats.set(r.id, { peakVol: r.volume, peakOd: od, minOd: od, maxOd: od });
        } else {
          if (r.volume > prev.peakVol) {
            prev.peakVol = r.volume;
            prev.peakOd = od;
          }
          prev.minOd = Math.min(prev.minOd, od);
          prev.maxOd = Math.max(prev.maxOd, od);
        }
      }
    }

    const merged = new Map<string, { peakOd: number; minOd: number; maxOd: number }>();
    for (const id of allReagentIds) {
      const bloodEntry = result.reagentEffectiveODs[id];
      if (bloodEntry) {
        merged.set(id, bloodEntry);
      } else {
        const stomachEntry = stomachStats.get(id);
        if (stomachEntry) {
          merged.set(id, { peakOd: stomachEntry.peakOd, minOd: stomachEntry.minOd, maxOd: stomachEntry.maxOd });
        }
      }
    }
    return merged;
  }, [allReagentIds, result.reagentEffectiveODs, snapshots]);

  const yOf = (v: number) => CHART_PAD_T + ((maxReagentVol - v) / maxReagentVol) * P2_H;

  const summaryText = useMemo(() => {
    if (allReagentIds.length === 0) return '当前模拟时长内血液与胃部均未出现试剂。';
    const peaks = new Map<string, { blood: number; stomach: number }>();
    for (const id of allReagentIds) peaks.set(id, { blood: 0, stomach: 0 });
    for (const s of snapshots) {
      for (const r of s.bloodReagents) {
        const entry = peaks.get(r.id);
        if (entry) entry.blood = Math.max(entry.blood, r.volume);
      }
      for (const r of s.stomachReagents) {
        const entry = peaks.get(r.id);
        if (entry) entry.stomach = Math.max(entry.stomach, r.volume);
      }
    }
    const items = allReagentIds.map((id) => {
      const p = peaks.get(id) ?? { blood: 0, stomach: 0 };
      const name = REAGENTS[id]?.zhName ?? id;
      return p.stomach > 0.05
        ? `${name}（血液峰值 ${p.blood.toFixed(1)}u，胃部峰值 ${p.stomach.toFixed(1)}u）`
        : `${name}（血液峰值 ${p.blood.toFixed(1)}u）`;
    });
    const odNote = summary.triggeredODs.length > 0 ? `；触发过量：${summary.triggeredODs.join('、')}` : '';
    return `共监测 ${allReagentIds.length} 种试剂：${items.join('，')}${odNote}。`;
  }, [allReagentIds, snapshots, summary.triggeredODs]);

  const legend = (
    <div className="legend-row">
      {allReagentIds.map((id) => {
        const def = REAGENTS[id];
        if (!def) return null;
        const col = getDisplayColor(def.color);
        const isPinned = validPinned === id;
        const isActive = activeReagent === id;
        const odStats = reagentOdStats.get(id);
        const baseOd = def.overdoseThreshold;
        const effOd = odStats ? odStats.peakOd : baseOd;
        const odTitle =
          baseOd > 0
            ? odStats && Math.abs(odStats.maxOd - odStats.minOd) > 0.05
              ? `点击固定高亮并锁定过量参考线（有效 OD: ${formatOdValue(odStats.minOd)}–${formatOdValue(odStats.maxOd)}u，基础 ${formatOdValue(baseOd)}u）；悬停或聚焦可预览`
              : Math.abs(effOd - baseOd) > 0.05
                ? `点击固定高亮并锁定过量参考线（有效 OD: ${formatOdValue(effOd)}u，基础 ${formatOdValue(baseOd)}u）；悬停或聚焦可预览`
                : `点击固定高亮并锁定过量参考线（有效 OD: ${formatOdValue(effOd)}u）；悬停或聚焦可预览`
            : '点击固定高亮曲线；悬停或聚焦可预览';
        return (
          <button
            key={id}
            type="button"
            aria-pressed={isPinned}
            data-tooltip={odTitle}
            className={`legend-pill ${isActive ? 'active' : ''} ${isPinned ? 'pinned' : ''}`}
            onPointerEnter={(e) => {
              if (e.pointerType !== 'touch') setHoveredReagent(id);
            }}
            onPointerLeave={(e) => {
              if (e.pointerType !== 'touch') {
                setHoveredReagent((prev) => (prev === id ? null : prev));
              }
            }}
            onFocus={(e) => {
              if (isFocusVisible(e.currentTarget)) setFocusedReagent(id);
            }}
            onBlur={() => setFocusedReagent((prev) => (prev === id ? null : prev))}
            onClick={() => {
              const next = pinnedReagent === id ? null : id;
              onPinnedReagentChange(next);
              if (next === null) setFocusedReagent((f) => (f === id ? null : f));
            }}
          >
            <span className="color-dot" style={{ background: col }} />
            <span>{def.zhName}</span>
          </button>
        );
      })}
      {allReagentIds.length === 0 && <span className="dose-sub">暂无体内试剂</span>}
    </div>
  );

  const hasTooltipData = displaySnap.bloodReagents.length > 0 || displaySnap.stomachReagents.length > 0;

  return (
    <ChartPanelShell
      title="体内药液浓度曲线 (实线=血液 · 虚线=胃部)"
      legend={legend}
      headerSlot={headerSlot}
      tabPanelId={tabPanelId}
      tabLabelledBy={tabLabelledBy}
    >
      <ChartSvgFrame
        chartId="reagents"
        height={H2}
        ariaLabel={`体内药液浓度曲线图表：共 ${allReagentIds.length} 种试剂`}
        summaryText={summaryText}
        timeTicks={timeTicks}
        xOf={xOf}
        selectedTime={selectedTime}
        hoverState={hoverState}
        tooltipStyle={tooltipStyle}
        pointerHandlers={pointerHandlers}
        tooltipContent={
          hasTooltipData ? (
            <>
              <div style={{ fontWeight: 700, marginBottom: 4 }}>体内药液 t = {displaySnap.time}s</div>
              {displaySnap.bloodReagents.map((r) => (
                <div key={r.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
                  <span style={{ color: getDisplayColor(r.color) }}>{r.zhName}</span>
                  <span>
                    {r.volume.toFixed(2)}u {r.overdosed ? 'OD!' : ''}
                  </span>
                </div>
              ))}
              {displaySnap.stomachReagents.length > 0 && (
                <div
                  style={{
                    marginTop: displaySnap.bloodReagents.length > 0 ? 4 : 0,
                    paddingTop: displaySnap.bloodReagents.length > 0 ? 4 : 0,
                    borderTop:
                      displaySnap.bloodReagents.length > 0 ? '1px solid rgba(148,163,184,0.2)' : undefined,
                    color: 'var(--text-muted)',
                  }}
                >
                  {displaySnap.stomachReagents.map((r) => (
                    <div key={`st-${r.id}`} style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
                      <span style={{ color: getDisplayColor(r.color) }}>胃·{r.zhName}</span>
                      <span>{r.volume.toFixed(2)}u</span>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : null
        }
      >
        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const v = maxReagentVol * f;
          return (
            <g key={f}>
              <line x1={CHART_PAD_L} x2={CHART_W - CHART_PAD_R} y1={yOf(v)} y2={yOf(v)} stroke="rgba(148,163,184,0.12)" />
              <text x={CHART_PAD_L - 6} y={yOf(v) + 4} textAnchor="end" fontSize="10" fill="#8b9cb3">
                {v.toFixed(0)}u
              </text>
            </g>
          );
        })}

        {/* Effective OD threshold reference line */}
        {activeReagent &&
          REAGENTS[activeReagent]?.overdoseThreshold > 0 &&
          (() => {
            const def = REAGENTS[activeReagent];
            const baseOd = def.overdoseThreshold;
            const stats = reagentOdStats.get(activeReagent);
            const displayEntry =
              displaySnap.bloodReagents.find((r) => r.id === activeReagent) ??
              displaySnap.stomachReagents.find((r) => r.id === activeReagent);
            const varies = Boolean(stats && Math.abs(stats.maxOd - stats.minOd) > 0.05);
            const od = (varies ? displayEntry?.overdoseThreshold : undefined) ?? stats?.peakOd ?? baseOd;
            const aboveRange = od > maxReagentVol;
            const lineY = aboveRange ? CHART_PAD_T : yOf(od);
            const labelY = aboveRange ? CHART_PAD_T + 12 : lineY - 4 < CHART_PAD_T + 10 ? lineY + 12 : lineY - 4;
            const detailSuffix =
              varies && stats
                ? `（全程 ${formatOdValue(stats.minOd)}–${formatOdValue(stats.maxOd)}u · 基础 ${formatOdValue(baseOd)}u）`
                : Math.abs(od - baseOd) > 0.05
                  ? `（基础 ${formatOdValue(baseOd)}u）`
                  : '';
            const odLabel = `${aboveRange ? '↑ ' : ''}${def.zhName} 有效OD: ${formatOdValue(od)}u${detailSuffix}${aboveRange ? '（高于当前坐标上限）' : ''}`;
            return (
              <g>
                <line
                  x1={CHART_PAD_L}
                  x2={CHART_W - CHART_PAD_R}
                  y1={lineY}
                  y2={lineY}
                  stroke={aboveRange ? 'rgba(239,68,68,0.55)' : '#ef4444'}
                  strokeDasharray="4 3"
                />
                <text x={CHART_W - CHART_PAD_R - 4} y={labelY} textAnchor="end" fontSize="10" fill="#fca5a5">
                  {odLabel}
                </text>
              </g>
            );
          })()}

        {allReagentIds.map((id) => {
          const def = REAGENTS[id];
          if (!def) return null;
          const col = getDisplayColor(def.color);
          const dimmed = activeReagent !== null && activeReagent !== id;
          const bloodPts: [number, number][] = snapshots.map((s) => [
            xOf(s.time),
            yOf(s.bloodReagents.find((r) => r.id === id)?.volume ?? 0),
          ]);
          const stomPts: [number, number][] = snapshots.map((s) => [
            xOf(s.time),
            yOf(s.stomachReagents.find((r) => r.id === id)?.volume ?? 0),
          ]);
          const hasStom = stomPts.some((p) => p[1] < yOf(0.01));
          return (
            <g key={id} opacity={dimmed ? 0.22 : 1}>
              <polyline fill="none" stroke={col} strokeWidth="2" points={buildPolyline(bloodPts)} />
              {hasStom && (
                <polyline
                  fill="none"
                  stroke={col}
                  strokeWidth="1.5"
                  strokeDasharray="4 3"
                  points={buildPolyline(stomPts)}
                />
              )}
            </g>
          );
        })}
      </ChartSvgFrame>
    </ChartPanelShell>
  );
}
