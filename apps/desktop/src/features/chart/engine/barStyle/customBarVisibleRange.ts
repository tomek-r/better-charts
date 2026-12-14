import type { CustomBarItemData, CustomData, Time } from 'lightweight-charts';
import type { VisibleBarIndices } from './customBarRenderer';

/**
 * The visible bars the price scale can place, in the order they are drawn: the plot callback turns each bar
 * into what the renderer paints, or null when the price scale cannot place it. The callback also hears the
 * bar's index in the pane data, for the geometries that join a bar to the one before it.
 */
export function plottedVisibleBars<Point extends CustomData<Time>, Plotted>(
  bars: readonly CustomBarItemData<Time, Point>[],
  visibleBars: VisibleBarIndices,
  plot: (point: Point, x: number, index: number) => Plotted | null,
): Plotted[] {
  const plotted: Plotted[] = [];
  for (let index = visibleBars.from; index < visibleBars.to; index += 1) {
    const bar = bars[index];
    if (bar === undefined) {
      continue;
    }
    const one = plot(bar.originalData, bar.x, index);
    if (one === null) {
      continue;
    }
    plotted.push(one);
  }
  return plotted;
}

/**
 * Whether every bar still hands over the very point points holds, index for index: the identity memo the
 * whole-series computations (kagi strokes, the point & figure grid, the footprint zones) are kept under, so
 * a pan, a zoom or a hover that replaces no point reuses them.
 */
export function sameOriginalData<Point extends CustomData<Time>>(
  points: readonly Point[],
  bars: readonly CustomBarItemData<Time, Point>[],
): boolean {
  return points.length === bars.length && bars.every((bar, index) => points[index] === bar.originalData);
}
