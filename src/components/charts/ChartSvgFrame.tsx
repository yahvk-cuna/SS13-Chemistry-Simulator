import { type CSSProperties, type ReactNode, useId } from 'react';
import {
  CHART_PAD_B,
  CHART_PAD_T,
  CHART_W,
  type ChartId,
  type ChartPointerHandlers,
  type HoverState,
} from './chartUtils';

interface ChartSvgFrameProps {
  chartId: ChartId;
  height: number;
  ariaLabel: string;
  summaryText: string;
  timeTicks: number[];
  xOf: (t: number) => number;
  selectedTime: number;
  hoverState: HoverState | null;
  tooltipStyle: CSSProperties | undefined;
  pointerHandlers: ChartPointerHandlers;
  tooltipContent?: ReactNode;
  children: ReactNode;
}

export function ChartSvgFrame({
  chartId,
  height,
  ariaLabel,
  summaryText,
  timeTicks,
  xOf,
  selectedTime,
  hoverState,
  tooltipStyle,
  pointerHandlers,
  tooltipContent,
  children,
}: ChartSvgFrameProps) {
  const summaryId = useId();
  const showTooltip = hoverState?.chart === chartId && tooltipContent !== undefined && tooltipContent !== null;

  return (
    <>
      <p id={summaryId} className="sr-only">
        {summaryText}
      </p>
      <div className="chart-wrap">
        <svg
          role="img"
          aria-label={ariaLabel}
          aria-describedby={summaryId}
          viewBox={`0 0 ${CHART_W} ${height}`}
          className="chart-svg"
          style={{ touchAction: 'none' }}
          onPointerMove={(e) =>
            pointerHandlers.onPointerMove(e, chartId, e.buttons === 1 || e.pointerType === 'touch')
          }
          onPointerDown={(e) => pointerHandlers.onPointerDown(e, chartId)}
          onPointerUp={pointerHandlers.onPointerEnd}
          onPointerCancel={pointerHandlers.onPointerEnd}
          onPointerLeave={pointerHandlers.onPointerLeave}
        >
          {/* X-axis grid & labels */}
          {timeTicks.map((t) => (
            <g key={t}>
              <line
                x1={xOf(t)}
                x2={xOf(t)}
                y1={CHART_PAD_T}
                y2={height - CHART_PAD_B}
                stroke="rgba(148,163,184,0.1)"
              />
              <text x={xOf(t)} y={height - 8} textAnchor="middle" fontSize="10" fill="#8b9cb3">
                {t}s
              </text>
            </g>
          ))}

          {children}

          {/* Selected time & hover cursors */}
          <line
            x1={xOf(selectedTime)}
            x2={xOf(selectedTime)}
            y1={CHART_PAD_T}
            y2={height - CHART_PAD_B}
            stroke="#38bdf8"
            strokeWidth="1.6"
          />
          {hoverState && hoverState.time !== selectedTime && (
            <line
              x1={xOf(hoverState.time)}
              x2={xOf(hoverState.time)}
              y1={CHART_PAD_T}
              y2={height - CHART_PAD_B}
              stroke="rgba(255,255,255,0.35)"
              strokeDasharray="3 3"
            />
          )}
        </svg>

        {showTooltip && (
          <div className="chart-tooltip mono" style={tooltipStyle}>
            {tooltipContent}
          </div>
        )}
      </div>
    </>
  );
}

interface LegendLineChipProps {
  color: string;
  label: string;
  dash?: string;
  width?: number;
  strokeWidth?: number;
}

export function LegendLineChip({
  color,
  label,
  dash,
  width = 20,
  strokeWidth = 2,
}: LegendLineChipProps) {
  return (
    <span className="tag-chip">
      <svg width={width} height="8" aria-hidden="true" style={{ flexShrink: 0 }}>
        <line
          x1="0"
          y1="4"
          x2={width}
          y2="4"
          stroke={color}
          strokeWidth={strokeWidth}
          strokeDasharray={dash}
        />
      </svg>
      {label}
    </span>
  );
}

interface ChartPanelShellProps {
  title: string;
  legend: ReactNode;
  headerSlot?: ReactNode;
  tabPanelId?: string;
  tabLabelledBy?: string;
  children: ReactNode;
}

export function ChartPanelShell({
  title,
  legend,
  headerSlot,
  tabPanelId,
  tabLabelledBy,
  children,
}: ChartPanelShellProps) {
  return (
    <section className="panel">
      <div className="chart-toolbar">
        {headerSlot ?? <h2 className="panel-title">{title}</h2>}
        {legend}
      </div>
      {tabPanelId ? (
        <div id={tabPanelId} role="tabpanel" aria-labelledby={tabLabelledBy}>
          {children}
        </div>
      ) : (
        children
      )}
    </section>
  );
}
