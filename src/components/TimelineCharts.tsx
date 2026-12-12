import { Pause, Play, RotateCcw } from 'lucide-react';
import { type PointerEvent, useEffect, useMemo, useState } from 'react';
import type { SimResult } from '../engine/types';
import { EventLog } from './EventLog';
import { HealthDamageChart } from './charts/HealthDamageChart';
import { OrganDamageChart } from './charts/OrganDamageChart';
import { ReagentConcentrationChart } from './charts/ReagentConcentrationChart';
import { VitalsChart } from './charts/VitalsChart';
import {
  CHART_PAD_L,
  CHART_PLOT_W,
  CHART_W,
  type ChartId,
  type ChartPointerHandlers,
  type HoverState,
  computeTimeTicks,
  computeTooltipStyle,
} from './charts/chartUtils';
import { getSnapshotAtTime } from './uiMeta';

interface TimelineChartsProps {
  result: SimResult;
  baselineResult: SimResult | null;
  selectedTime: number;
  onSelectTime: (time: number) => void;
  isPlaying: boolean;
  onTogglePlay: () => void;
  playSpeed: number;
  onPlaySpeedChange: (speed: number) => void;
  onResetPlay: () => void;
  isCompact: boolean;
}

type CompactTab = 'reagents' | 'organs' | 'vitals' | 'events';

export function TimelineCharts({
  result,
  baselineResult,
  selectedTime,
  onSelectTime,
  isPlaying,
  onTogglePlay,
  playSpeed,
  onPlaySpeedChange,
  onResetPlay,
  isCompact,
}: TimelineChartsProps) {
  const { snapshots, events } = result;
  const maxTime = snapshots[snapshots.length - 1]?.time || 120;

  const [hoverState, setHoverState] = useState<HoverState | null>(null);
  const [compactTab, setCompactTab] = useState<CompactTab>('reagents');
  const [pinnedReagent, setPinnedReagent] = useState<string | null>(null);

  const displayTime = hoverState?.time ?? selectedTime;
  const displaySnap = getSnapshotAtTime(snapshots, displayTime);
  const xOf = (t: number) => CHART_PAD_L + (t / maxTime) * CHART_PLOT_W;
  const timeTicks = useMemo(() => computeTimeTicks(maxTime), [maxTime]);
  const tooltipStyle = hoverState ? computeTooltipStyle(hoverState) : undefined;

  useEffect(() => {
    if (!hoverState) return;
    const onScroll = () => setHoverState(null);
    window.addEventListener('scroll', onScroll, { passive: true, capture: true });
    return () => window.removeEventListener('scroll', onScroll, true);
  }, [hoverState]);

  const handleSvgPointer = (e: PointerEvent<SVGSVGElement>, chart: ChartId, commit: boolean) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const svgX = ((e.clientX - rect.left) / rect.width) * CHART_W;
    const relX = Math.min(1, Math.max(0, (svgX - CHART_PAD_L) / CHART_PLOT_W));
    const snapped = Math.round((relX * maxTime) / 2) * 2;
    setHoverState({
      time: snapped,
      chart,
      clientX: e.clientX,
      clientY: e.clientY,
      relX,
      rectTop: rect.top,
      rectBottom: rect.bottom,
      rectLeft: rect.left,
      rectRight: rect.right,
    });
    if (commit) onSelectTime(snapped);
  };

  const pointerHandlers: ChartPointerHandlers = {
    onPointerMove: handleSvgPointer,
    onPointerDown: (e, chart) => {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic/unsupported pointer capture errors
      }
      handleSvgPointer(e, chart, true);
    },
    onPointerEnd: (e) => {
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore release errors
      }
      if (e.pointerType === 'touch' || e.type === 'pointercancel') {
        setHoverState(null);
      }
    },
    onPointerLeave: () => setHoverState(null),
  };

  const sharedChartProps = {
    timeTicks,
    xOf,
    selectedTime,
    displaySnap,
    hoverState,
    tooltipStyle,
    pointerHandlers,
  };

  const compactTabBar = (
    <div className="chart-tab-bar" role="tablist" aria-label="分析视图切换">
      {(
        [
          ['reagents', '药液浓度'],
          ['organs', '器官损伤 (%)'],
          ['vitals', '体温与血量'],
          ['events', `事件日志 (${events.length})`],
        ] as const
      ).map(([id, label], idx, tabs) => (
        <button
          key={id}
          id={`compact-tab-${id}`}
          type="button"
          role="tab"
          aria-selected={compactTab === id}
          aria-controls={`compact-tabpanel-${id}`}
          tabIndex={compactTab === id ? 0 : -1}
          className={`chart-tab-btn ${compactTab === id ? 'active' : ''}`}
          onClick={() => setCompactTab(id)}
          onKeyDown={(e) => {
            let nextIdx: number | null = null;
            if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
            else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
            else if (e.key === 'Home') nextIdx = 0;
            else if (e.key === 'End') nextIdx = tabs.length - 1;
            if (nextIdx === null) return;
            e.preventDefault();
            e.stopPropagation();
            const nextId = tabs[nextIdx][0];
            setCompactTab(nextId);
            document.getElementById(`compact-tab-${nextId}`)?.focus();
          }}
        >
          {label}
        </button>
      ))}
    </div>
  );

  return (
    <div className="col-stack">
      <div className="panel" style={{ padding: '8px 12px' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={onTogglePlay}
            data-tooltip="播放/暂停 (快捷键: Space，非输入状态可用)"
            aria-keyshortcuts="Space"
          >
            {isPlaying ? <Pause size={13} /> : <Play size={13} />}
            {isPlaying ? '暂停' : '播放'}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={onResetPlay}
            aria-label="回到 t=0"
            data-tooltip="回到 t=0"
          >
            <RotateCcw size={13} aria-hidden="true" />
          </button>
          <div className="seg-toggle">
            {[1, 4, 10].map((spd) => (
              <button
                key={spd}
                type="button"
                className={`seg-btn mono ${playSpeed === spd ? 'active' : ''}`}
                onClick={() => onPlaySpeedChange(spd)}
              >
                {spd}x
              </button>
            ))}
          </div>
          <input
            type="range"
            aria-label="模拟时间轴"
            aria-keyshortcuts="ArrowLeft ArrowRight"
            data-tooltip="拖拽时间轴，或使用 ←/→ 键步进 2s"
            style={{ flex: 1, minWidth: 140 }}
            min={0}
            max={maxTime}
            step={2}
            value={selectedTime}
            onChange={(e) => onSelectTime(Number(e.target.value))}
          />
          <span className="mono" style={{ fontSize: 12, fontWeight: 600 }}>
            t = {selectedTime}s / {maxTime}s <span style={{ color: 'var(--text-muted)' }}>(Tick {selectedTime / 2})</span>
          </span>
        </div>
      </div>

      <HealthDamageChart
        result={result}
        baselineResult={baselineResult}
        maxTime={maxTime}
        {...sharedChartProps}
      />

      {isCompact ? (
        compactTab === 'reagents' ? (
          <ReagentConcentrationChart
            result={result}
            pinnedReagent={pinnedReagent}
            onPinnedReagentChange={setPinnedReagent}
            {...sharedChartProps}
            headerSlot={compactTabBar}
            tabPanelId="compact-tabpanel-reagents"
            tabLabelledBy="compact-tab-reagents"
          />
        ) : compactTab === 'organs' ? (
          <OrganDamageChart
            result={result}
            maxTime={maxTime}
            {...sharedChartProps}
            headerSlot={compactTabBar}
            tabPanelId="compact-tabpanel-organs"
            tabLabelledBy="compact-tab-organs"
          />
        ) : compactTab === 'vitals' ? (
          <VitalsChart
            snapshots={snapshots}
            {...sharedChartProps}
            headerSlot={compactTabBar}
            tabPanelId="compact-tabpanel-vitals"
            tabLabelledBy="compact-tab-vitals"
          />
        ) : (
          <section className="panel">
            <div className="chart-toolbar">{compactTabBar}</div>
            <div id="compact-tabpanel-events" role="tabpanel" aria-labelledby="compact-tab-events">
              <EventLog events={events} selectedTime={selectedTime} onJumpToTime={onSelectTime} embedded />
            </div>
          </section>
        )
      ) : (
        <>
          <ReagentConcentrationChart
            result={result}
            pinnedReagent={pinnedReagent}
            onPinnedReagentChange={setPinnedReagent}
            {...sharedChartProps}
          />
          <OrganDamageChart result={result} maxTime={maxTime} {...sharedChartProps} />
          <VitalsChart snapshots={snapshots} {...sharedChartProps} />
        </>
      )}
    </div>
  );
}
