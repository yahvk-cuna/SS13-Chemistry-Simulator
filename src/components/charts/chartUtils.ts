import type { CSSProperties, PointerEvent } from 'react';

export const CHART_W = 820;
export const CHART_PAD_L = 44;
export const CHART_PAD_R = 56;
export const CHART_PAD_T = 14;
export const CHART_PAD_B = 26;
export const CHART_PLOT_W = CHART_W - CHART_PAD_L - CHART_PAD_R;

export type ChartId = 'health' | 'reagents' | 'organs' | 'vitals';

export interface HoverState {
  time: number;
  chart: ChartId;
  clientX: number;
  clientY: number;
  relX: number;
  rectTop: number;
  rectBottom: number;
  rectLeft: number;
  rectRight: number;
}

export interface ChartPointerHandlers {
  onPointerMove: (e: PointerEvent<SVGSVGElement>, chart: ChartId, commit: boolean) => void;
  onPointerDown: (e: PointerEvent<SVGSVGElement>, chart: ChartId) => void;
  onPointerEnd: (e: PointerEvent<SVGSVGElement>) => void;
  onPointerLeave: () => void;
}

export function buildPolyline(points: [number, number][]): string {
  return points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
}

export function formatOdValue(val: number): string {
  return Number(val.toFixed(2)).toString();
}

export function computeTimeTicks(maxTime: number): number[] {
  const step =
    maxTime <= 40
      ? 6
      : maxTime <= 90
        ? 10
        : maxTime <= 240
          ? 30
          : maxTime <= 600
            ? 60
            : maxTime <= 1200
              ? 120
              : 180;
  const arr: number[] = [];
  for (let t = 0; t <= maxTime; t += step) arr.push(t);
  return arr;
}

export function computeTooltipStyle(hover: HoverState): CSSProperties {
  const winW = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const winH = typeof window !== 'undefined' ? window.innerHeight : 800;

  const verticalStyle: CSSProperties =
    hover.rectTop >= 175
      ? { bottom: Math.max(8, winH - hover.rectTop + 6), top: 'auto' }
      : winH - hover.rectBottom >= 140
        ? { top: hover.rectBottom + 6, bottom: 'auto' }
        : hover.clientY - hover.rectTop < (hover.rectBottom - hover.rectTop) / 2
          ? { top: hover.rectBottom - 4, bottom: 'auto' }
          : { bottom: Math.max(8, winH - hover.rectTop - 4), top: 'auto' };

  const horizontalStyle: CSSProperties =
    hover.relX <= 0.55
      ? {
          left: Math.min(Math.max(8, hover.clientX + 14), Math.max(8, winW - 220)),
          right: 'auto',
        }
      : {
          right: Math.min(Math.max(8, winW - hover.clientX + 14), Math.max(8, winW - 220)),
          left: 'auto',
        };

  return {
    position: 'fixed',
    ...verticalStyle,
    ...horizontalStyle,
  };
}
