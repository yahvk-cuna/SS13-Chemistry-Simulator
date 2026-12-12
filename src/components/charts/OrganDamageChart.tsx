import { type CSSProperties, type ReactNode, useMemo } from 'react';
import type { SimResult, TickSnapshot } from '../../engine/types';
import { ORGAN_META, getOrganDamagePct } from '../uiMeta';
import { ChartPanelShell, ChartSvgFrame, LegendLineChip } from './ChartSvgFrame';
import {
  CHART_PAD_B,
  CHART_PAD_L,
  CHART_PAD_R,
  CHART_PAD_T,
  CHART_W,
  type ChartPointerHandlers,
  type HoverState,
  buildPolyline,
} from './chartUtils';

const H3 = 195;
const P3_H = H3 - CHART_PAD_T - CHART_PAD_B;

interface OrganDamageChartProps {
  result: SimResult;
  maxTime: number;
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

export function OrganDamageChart({
  result,
  maxTime,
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
}: OrganDamageChartProps) {
  const { snapshots, summary } = result;

  const maxOrganPct = useMemo(() => {
    let m = 100;
    for (const s of snapshots) {
      for (const { slot } of ORGAN_META) {
        const o = s.organs[slot];
        if (o.maxHealth > 0) m = Math.max(m, (o.damage / o.maxHealth) * 100);
      }
    }
    return Math.min(105, Math.max(50, Math.ceil(m / 10) * 10));
  }, [snapshots]);

  const yOf = (pct: number) => CHART_PAD_T + ((maxOrganPct - pct) / maxOrganPct) * P3_H;

  const endLabels = useMemo(() => {
    const lastSnap = snapshots[snapshots.length - 1];
    if (!lastSnap) return [];
    const minGap = 11;
    const topLimit = CHART_PAD_T + 7;
    const bottomLimit = H3 - CHART_PAD_B - 3;

    const items = ORGAN_META.map((o, idx) => {
      const finalPct = getOrganDamagePct(lastSnap.organs[o.slot]);
      const endY = yOf(finalPct);
      return { ...o, idx, finalPct, endY, labelY: endY };
    });

    items.sort((a, b) => a.endY - b.endY || a.idx - b.idx);
    for (let i = 0; i < items.length; i++) {
      const prevY = i > 0 ? items[i - 1].labelY + minGap : topLimit;
      items[i].labelY = Math.max(items[i].labelY, prevY, topLimit);
    }
    if (items.length > 0 && items[items.length - 1].labelY > bottomLimit) {
      items[items.length - 1].labelY = bottomLimit;
      for (let i = items.length - 2; i >= 0; i--) {
        if (items[i].labelY > items[i + 1].labelY - minGap) {
          items[i].labelY = items[i + 1].labelY - minGap;
        }
      }
    }
    return items;
  }, [maxOrganPct, snapshots]);

  const summaryText = useMemo(() => {
    const lastSnap = snapshots[snapshots.length - 1];
    if (!lastSnap) return '';
    const details = ORGAN_META.map((o) => {
      let peakPct = 0;
      for (const s of snapshots) {
        peakPct = Math.max(peakPct, getOrganDamagePct(s.organs[o.slot]));
      }
      const finalPct = getOrganDamagePct(lastSnap.organs[o.slot]);
      return `${o.label} 峰值 ${peakPct.toFixed(0)}%/终末 ${finalPct.toFixed(0)}%`;
    });
    const worstPct = getOrganDamagePct(summary.worstOrgan);
    return `最严重器官为 ${summary.worstOrgan.label}（${worstPct.toFixed(0)}%）；各器官损伤：${details.join('，')}。`;
  }, [snapshots, summary.worstOrgan]);

  const legend = (
    <div className="legend-row">
      {ORGAN_META.map((o) => (
        <LegendLineChip key={o.slot} color={o.chartColor} dash={o.chartDash} label={o.label} />
      ))}
    </div>
  );

  return (
    <ChartPanelShell
      title="器官损伤百分比 (%)"
      legend={legend}
      headerSlot={headerSlot}
      tabPanelId={tabPanelId}
      tabLabelledBy={tabLabelledBy}
    >
      <ChartSvgFrame
        chartId="organs"
        height={H3}
        ariaLabel={`器官损伤百分比曲线图表：最严重器官 ${summary.worstOrgan.label}`}
        summaryText={summaryText}
        timeTicks={timeTicks}
        xOf={xOf}
        selectedTime={selectedTime}
        hoverState={hoverState}
        tooltipStyle={tooltipStyle}
        pointerHandlers={pointerHandlers}
        tooltipContent={
          <>
            <div style={{ fontWeight: 700, marginBottom: 4 }}>器官损伤 t = {displaySnap.time}s</div>
            <div className="chart-tooltip-grid">
              {ORGAN_META.map((o) => (
                <div key={o.slot} style={{ color: o.chartColor }}>
                  {o.label}: {getOrganDamagePct(displaySnap.organs[o.slot]).toFixed(0)}%
                </div>
              ))}
            </div>
          </>
        }
      >
        {[0, 10, 45, 100]
          .filter((p) => p <= maxOrganPct)
          .map((p) => (
            <g key={p}>
              <line
                x1={CHART_PAD_L}
                x2={CHART_W - CHART_PAD_R}
                y1={yOf(p)}
                y2={yOf(p)}
                stroke={p === 45 ? 'rgba(245,158,11,0.35)' : p === 100 ? 'rgba(239,68,68,0.4)' : 'rgba(148,163,184,0.12)'}
                strokeDasharray={p === 10 || p === 45 || p === 100 ? '4 3' : undefined}
              />
              <text x={CHART_PAD_L - 6} y={yOf(p) + 4} textAnchor="end" fontSize="10" fill="#8b9cb3">
                {p}%
              </text>
            </g>
          ))}

        {ORGAN_META.map((o) => (
          <polyline
            key={o.slot}
            fill="none"
            stroke={o.chartColor}
            strokeWidth="1.8"
            strokeDasharray={o.chartDash}
            points={buildPolyline(
              snapshots.map((s) => [xOf(s.time), yOf(getOrganDamagePct(s.organs[o.slot]))]),
            )}
          />
        ))}

        {/* Direct end-of-line labels for colorblind accessibility */}
        {endLabels.map((o) => {
          const endX = xOf(maxTime);
          const label = o.finalPct >= 0.5 ? `${o.label} ${Math.round(o.finalPct)}%` : o.label;
          return (
            <g key={`lbl-${o.slot}`}>
              <line
                x1={endX}
                y1={o.endY}
                x2={endX + 4}
                y2={o.labelY}
                stroke={o.chartColor}
                strokeOpacity="0.7"
                strokeWidth="1"
              />
              <text x={endX + 6} y={o.labelY + 3.2} textAnchor="start" fontSize="9.5" fill={o.chartColor}>
                {label}
              </text>
            </g>
          );
        })}
      </ChartSvgFrame>
    </ChartPanelShell>
  );
}
