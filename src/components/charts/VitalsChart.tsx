import { type CSSProperties, type ReactNode, useMemo } from 'react';
import type { TickSnapshot } from '../../engine/types';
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
const BLOOD_TICKS = [0, 112, 280, 420, 560] as const;

interface VitalsChartProps {
  snapshots: TickSnapshot[];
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

export function VitalsChart({
  snapshots,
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
}: VitalsChartProps) {
  const tempBounds = useMemo(() => {
    let min = 260;
    let max = 360;
    for (const s of snapshots) {
      min = Math.min(min, s.bodyTemp - 10, s.coreTemp - 10);
      max = Math.max(max, s.bodyTemp + 10, s.coreTemp + 10);
    }
    return { min: Math.floor(min / 20) * 20, max: Math.ceil(max / 20) * 20 };
  }, [snapshots]);

  const yTempOf = (k: number) => CHART_PAD_T + ((tempBounds.max - k) / (tempBounds.max - tempBounds.min)) * P3_H;
  const yBloodOf = (b: number) => CHART_PAD_T + ((560 - b) / 560) * P3_H;

  const summaryText = useMemo(() => {
    const lastSnap = snapshots[snapshots.length - 1];
    if (!lastSnap) return '';
    let minBody = lastSnap.bodyTemp;
    let maxBody = lastSnap.bodyTemp;
    let minCore = lastSnap.coreTemp;
    let maxCore = lastSnap.coreTemp;
    let minBlood = lastSnap.effectiveBloodVolume;
    for (const s of snapshots) {
      minBody = Math.min(minBody, s.bodyTemp);
      maxBody = Math.max(maxBody, s.bodyTemp);
      minCore = Math.min(minCore, s.coreTemp);
      maxCore = Math.max(maxCore, s.coreTemp);
      minBlood = Math.min(minBlood, s.effectiveBloodVolume);
    }
    return `终末体表温度 ${lastSnap.bodyTemp.toFixed(1)}K（范围 ${minBody.toFixed(1)}–${maxBody.toFixed(1)}K），核心体温 ${lastSnap.coreTemp.toFixed(1)}K（范围 ${minCore.toFixed(1)}–${maxCore.toFixed(1)}K），有效血量 ${lastSnap.effectiveBloodVolume.toFixed(0)}u（最低 ${minBlood.toFixed(0)}u）。`;
  }, [snapshots]);

  const legend = (
    <div className="legend-row">
      <LegendLineChip color="var(--c-temp)" width={18} label="体表温度 (左轴 K)" />
      <LegendLineChip color="#fbbf24" width={18} strokeWidth={1.8} dash="4 3" label="核心体温 (左轴 K)" />
      <LegendLineChip color="var(--c-blood)" width={18} label="有效血量 (右轴 u)" />
    </div>
  );

  return (
    <ChartPanelShell
      title="体温 (K) 与血量 (u)"
      legend={legend}
      headerSlot={headerSlot}
      tabPanelId={tabPanelId}
      tabLabelledBy={tabLabelledBy}
    >
      <ChartSvgFrame
        chartId="vitals"
        height={H3}
        ariaLabel="体温与有效血量演化曲线图表"
        summaryText={summaryText}
        timeTicks={timeTicks}
        xOf={xOf}
        selectedTime={selectedTime}
        hoverState={hoverState}
        tooltipStyle={tooltipStyle}
        pointerHandlers={pointerHandlers}
        tooltipContent={
          <>
            <div style={{ fontWeight: 700, marginBottom: 4 }}>体温与血量 t = {displaySnap.time}s</div>
            <div style={{ color: 'var(--c-temp)' }}>体表温: {displaySnap.bodyTemp.toFixed(1)} K</div>
            <div style={{ color: '#fbbf24' }}>核心温: {displaySnap.coreTemp.toFixed(1)} K</div>
            <div style={{ color: '#fca5a5' }}>有效血量: {displaySnap.effectiveBloodVolume.toFixed(0)} u</div>
          </>
        }
      >
        {[tempBounds.min, 270.15, 310.15, 340.15, tempBounds.max]
          .filter((v, i, arr) => v >= tempBounds.min && v <= tempBounds.max && arr.indexOf(v) === i)
          .map((v) => (
            <g key={v}>
              <line
                x1={CHART_PAD_L}
                x2={CHART_W - CHART_PAD_R}
                y1={yTempOf(v)}
                y2={yTempOf(v)}
                stroke={v === 310.15 ? 'rgba(34,197,94,0.35)' : 'rgba(148,163,184,0.12)'}
                strokeDasharray="3 3"
              />
              <text x={CHART_PAD_L - 6} y={yTempOf(v) + 4} textAnchor="end" fontSize="10" fill="#8b9cb3">
                {v.toFixed(0)}K
              </text>
            </g>
          ))}

        {/* Right Y-axis for effective blood volume (u) */}
        <line
          x1={CHART_W - CHART_PAD_R}
          x2={CHART_W - CHART_PAD_R}
          y1={CHART_PAD_T}
          y2={H3 - CHART_PAD_B}
          stroke="rgba(248, 113, 113, 0.35)"
        />
        {BLOOD_TICKS.map((b) => (
          <g key={`blood-${b}`}>
            {b === 112 && (
              <line
                x1={CHART_PAD_L}
                x2={CHART_W - CHART_PAD_R}
                y1={yBloodOf(b)}
                y2={yBloodOf(b)}
                stroke="rgba(220, 38, 38, 0.28)"
                strokeDasharray="2 3"
              />
            )}
            <line
              x1={CHART_W - CHART_PAD_R}
              x2={CHART_W - CHART_PAD_R + 4}
              y1={yBloodOf(b)}
              y2={yBloodOf(b)}
              stroke="rgba(248, 113, 113, 0.55)"
            />
            <text x={CHART_W - CHART_PAD_R + 6} y={yBloodOf(b) + 3.5} textAnchor="start" fontSize="10" fill="#fca5a5">
              {b}u
            </text>
          </g>
        ))}

        <polyline
          fill="none"
          stroke="#fb923c"
          strokeWidth="2"
          points={buildPolyline(snapshots.map((s) => [xOf(s.time), yTempOf(s.bodyTemp)]))}
        />
        <polyline
          fill="none"
          stroke="#fbbf24"
          strokeWidth="1.6"
          strokeDasharray="4 3"
          points={buildPolyline(snapshots.map((s) => [xOf(s.time), yTempOf(s.coreTemp)]))}
        />
        <polyline
          fill="none"
          stroke="#dc2626"
          strokeWidth="2"
          points={buildPolyline(snapshots.map((s) => [xOf(s.time), yBloodOf(s.effectiveBloodVolume)]))}
        />
      </ChartSvgFrame>
    </ChartPanelShell>
  );
}
