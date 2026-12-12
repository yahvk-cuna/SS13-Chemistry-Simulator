import { type CSSProperties, useMemo, useState } from 'react';
import type { SimResult, TickSnapshot } from '../../engine/types';
import { DAMAGE_META } from '../uiMeta';
import { ChartSvgFrame, LegendLineChip } from './ChartSvgFrame';
import {
  CHART_PAD_B,
  CHART_PAD_L,
  CHART_PAD_R,
  CHART_PAD_T,
  CHART_PLOT_W,
  CHART_W,
  type ChartPointerHandlers,
  type HoverState,
  buildPolyline,
} from './chartUtils';

type HealthSeriesKey = 'health' | 'brute' | 'burn' | 'tox' | 'oxy' | 'stamina';

const HEALTH_SERIES: { key: HealthSeriesKey; label: string; color: string }[] = [
  { key: 'health', label: '生命值 (HP)', color: '#f8fafc' },
  ...DAMAGE_META.map((d) => ({ key: d.key, label: d.key === 'stamina' ? '耐力损耗' : d.shortLabel, color: d.hexColor })),
];

const H1 = 235;
const P1_H = H1 - CHART_PAD_T - CHART_PAD_B;

interface HealthDamageChartProps {
  result: SimResult;
  baselineResult: SimResult | null;
  maxTime: number;
  timeTicks: number[];
  xOf: (t: number) => number;
  selectedTime: number;
  displaySnap: TickSnapshot;
  hoverState: HoverState | null;
  tooltipStyle: CSSProperties | undefined;
  pointerHandlers: ChartPointerHandlers;
}

export function HealthDamageChart({
  result,
  baselineResult,
  maxTime,
  timeTicks,
  xOf,
  selectedTime,
  displaySnap,
  hoverState,
  tooltipStyle,
  pointerHandlers,
}: HealthDamageChartProps) {
  const { snapshots, events, summary } = result;
  const [visibleHealth, setVisibleHealth] = useState<Record<HealthSeriesKey, boolean>>({
    health: true,
    brute: true,
    burn: true,
    tox: true,
    oxy: true,
    stamina: false,
  });

  const yBounds = useMemo(() => {
    let min = -100;
    let max = 110;
    for (const s of snapshots) {
      if (visibleHealth.health) {
        min = Math.min(min, s.health - 5);
        max = Math.max(max, s.health + 5);
      }
      for (const k of ['brute', 'burn', 'tox', 'oxy', 'stamina'] as const) {
        if (visibleHealth[k]) max = Math.max(max, s[k] + 8);
      }
    }
    return {
      min: Math.min(-100, Math.floor(min / 20) * 20),
      max: Math.max(110, Math.ceil(max / 20) * 20),
    };
  }, [snapshots, visibleHealth]);

  const yOf = (v: number) => CHART_PAD_T + ((yBounds.max - v) / (yBounds.max - yBounds.min)) * P1_H;

  const summaryText = useMemo(() => {
    let peakBrute = 0;
    let peakBurn = 0;
    let peakTox = 0;
    let peakOxy = 0;
    let peakStamina = 0;
    for (const s of snapshots) {
      peakBrute = Math.max(peakBrute, s.brute);
      peakBurn = Math.max(peakBurn, s.burn);
      peakTox = Math.max(peakTox, s.tox);
      peakOxy = Math.max(peakOxy, s.oxy);
      peakStamina = Math.max(peakStamina, s.stamina);
    }
    const basePart = baselineResult
      ? `；对比基准终末 HP ${baselineResult.summary.finalHealth.toFixed(1)}`
      : '';
    return `初始 HP ${summary.initialHealth.toFixed(1)}，终末 HP ${summary.finalHealth.toFixed(1)}（${summary.finalStat}），最低 HP ${summary.minHealth.toFixed(1)}，最高 HP ${summary.maxHealth.toFixed(1)}；峰值伤势：钝伤 ${peakBrute.toFixed(1)}、烧伤 ${peakBurn.toFixed(1)}、毒素 ${peakTox.toFixed(1)}、窒息 ${peakOxy.toFixed(1)}、耐力损耗 ${peakStamina.toFixed(1)}${basePart}。`;
  }, [baselineResult, snapshots, summary]);

  const significantEvents = useMemo(
    () => events.filter((ev) => ev.severity === 'danger' || ev.severity === 'warn' || ev.category === 'reaction'),
    [events],
  );

  return (
    <section className="panel">
      <div className="chart-toolbar">
        <h2 className="panel-title">生命值与五维伤势演化曲线</h2>
        <div className="legend-row">
          {HEALTH_SERIES.map((s) => (
            <button
              key={s.key}
              type="button"
              aria-pressed={visibleHealth[s.key]}
              className={`legend-pill ${visibleHealth[s.key] ? 'active' : 'muted'}`}
              onClick={() => setVisibleHealth((prev) => ({ ...prev, [s.key]: !prev[s.key] }))}
            >
              <span className="color-dot" style={{ background: s.color }} />
              <span>{s.label}</span>
            </button>
          ))}
          {baselineResult && (
            <LegendLineChip color="#94a3b8" dash="5 4" strokeWidth={1.8} label="虚线 = 固定基准" />
          )}
        </div>
      </div>

      <ChartSvgFrame
        chartId="health"
        height={H1}
        ariaLabel={`生命值与五维伤势演化曲线图表：终末 HP ${summary.finalHealth.toFixed(1)}，状态 ${summary.finalStat}`}
        summaryText={summaryText}
        timeTicks={timeTicks}
        xOf={xOf}
        selectedTime={selectedTime}
        hoverState={hoverState}
        tooltipStyle={tooltipStyle}
        pointerHandlers={pointerHandlers}
        tooltipContent={
          <>
            <div style={{ fontWeight: 700, marginBottom: 4 }}>
              t = {displaySnap.time}s · {displaySnap.stat}
            </div>
            <div className="chart-tooltip-grid">
              <div>HP: {displaySnap.health.toFixed(1)}</div>
              {DAMAGE_META.map((d) => (
                <div key={d.key} style={{ color: d.cssVar }}>
                  {d.shortLabel}: {displaySnap[d.key].toFixed(1)}
                </div>
              ))}
            </div>
          </>
        }
      >
        {/* Soft Crit (0..-30) & Hard Crit (-30..-100) bands */}
        <rect
          x={CHART_PAD_L}
          y={yOf(0)}
          width={CHART_PLOT_W}
          height={Math.max(0, yOf(-30) - yOf(0))}
          fill="rgba(245, 158, 11, 0.08)"
        />
        <rect
          x={CHART_PAD_L}
          y={yOf(-30)}
          width={CHART_PLOT_W}
          height={Math.max(0, yOf(-100) - yOf(-30))}
          fill="rgba(239, 68, 68, 0.1)"
        />

        {/* Grid & Y labels */}
        {[-100, -30, 0, 50, 100, 150, 200]
          .filter((v) => v >= yBounds.min && v <= yBounds.max)
          .map((v) => (
            <g key={v}>
              <line
                x1={CHART_PAD_L}
                x2={CHART_W - CHART_PAD_R}
                y1={yOf(v)}
                y2={yOf(v)}
                stroke={v === 0 ? 'rgba(245,158,11,0.4)' : v === -30 ? 'rgba(239,68,68,0.4)' : 'rgba(148,163,184,0.12)'}
                strokeDasharray={v === 0 || v === -30 ? '4 3' : undefined}
              />
              <text x={CHART_PAD_L - 6} y={yOf(v) + 4} textAnchor="end" fontSize="10" fill="#8b9cb3">
                {v}
              </text>
            </g>
          ))}

        {/* Event markers */}
        {significantEvents.map((ev, i) => (
          <line
            key={i}
            x1={xOf(ev.time)}
            x2={xOf(ev.time)}
            y1={CHART_PAD_T}
            y2={H1 - CHART_PAD_B}
            stroke={ev.severity === 'danger' ? 'rgba(239,68,68,0.45)' : 'rgba(245,158,11,0.35)'}
            strokeDasharray="2 3"
          />
        ))}

        {/* Baseline HP ghost curve */}
        {baselineResult && (
          <polyline
            fill="none"
            stroke="#94a3b8"
            strokeWidth="1.8"
            strokeDasharray="5 4"
            points={buildPolyline(
              baselineResult.snapshots
                .filter((s) => s.time <= maxTime)
                .map((s) => [xOf(s.time), yOf(s.health)]),
            )}
          />
        )}

        {/* Active Health/Damage lines */}
        {HEALTH_SERIES.filter((s) => visibleHealth[s.key]).map((s) => (
          <polyline
            key={s.key}
            fill="none"
            stroke={s.color}
            strokeWidth={s.key === 'health' ? 2.4 : 1.7}
            points={buildPolyline(snapshots.map((snap) => [xOf(snap.time), yOf(snap[s.key])]))}
          />
        ))}
      </ChartSvgFrame>
    </section>
  );
}
