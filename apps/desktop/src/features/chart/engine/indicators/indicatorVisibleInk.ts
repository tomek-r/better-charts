import type { IChartApi, Logical, LogicalRange } from 'lightweight-charts';
import type { PlotChartPoint, PlotInk } from './indicatorPlotHits';
import { runInk, type PlotDrawing } from './indicatorPlotInk';
import { plotStyleRuleOf } from './indicatorPlotSeries';
import { PLOT_BASE_PRICE, plotDrawingOf, type IndicatorPlotSeries } from './indicatorPlotStyles';
import { numericPointAt } from './indicatorSeriesValue';

/** One bar either side of the visible range, so a run leaving the pane can still be clicked near its edge. */
const HIT_RANGE_MARGIN_BARS = 1;

/** How far from the pointer a narrowed scan reads when the caller names no tolerance, in CSS pixels. */
const DEFAULT_HIT_MARGIN_PX = 12;

/** The first bar a hit test reads. */
function firstHitBar(range: LogicalRange): number {
  return Math.floor(range.from) - HIT_RANGE_MARGIN_BARS;
}

/** The last bar a hit test reads. */
function lastHitBar(range: LogicalRange): number {
  return Math.ceil(range.to) + HIT_RANGE_MARGIN_BARS;
}

/**
 * The bars a hit test reads: every visible bar, or when the pointer's `targetX` is known, only the bars its
 * `marginPx` tolerance can reach. A pointer over a chart holding hundreds of bars picks over the handful
 * under it instead of drawing every visible plot again on each move.
 */
function scanRangeOf(
  chart: IChartApi,
  range: LogicalRange,
  targetX: number | undefined,
  marginPx: number | undefined,
): { readonly from: number; readonly to: number } {
  const from = firstHitBar(range);
  const to = lastHitBar(range);
  if (targetX === undefined) {
    return { from, to };
  }
  const center = chart.timeScale().coordinateToLogical(targetX);
  if (center === null) {
    return { from, to };
  }
  // A zoomed-out chart packs many bars into a pixel, so a floor of one bar would under-estimate the
  // columns a pointer's tolerance covers and drop the bars nearest its edges from the scan.
  const barSpacing = Math.max(0.1, chart.timeScale().options().barSpacing);
  const barMargin = Math.ceil((marginPx ?? DEFAULT_HIT_MARGIN_PX) / barSpacing) + 2;
  return {
    from: Math.max(from, Math.floor(center) - barMargin),
    to: Math.min(to, Math.ceil(center) + barMargin),
  };
}

/** How a plot's series draws what it plots, and where its pane puts the price its columns grow from. */
function drawingOf(series: IndicatorPlotSeries): PlotDrawing {
  const rule = plotStyleRuleOf(series);
  return plotDrawingOf(rule, rule.drawsFromZero ? series.priceToCoordinate(PLOT_BASE_PRICE) : null);
}

/** The point `series` draws at bar `index`, in its pane's CSS pixels; null where it draws none. */
function plotPointAt(chart: IChartApi, series: IndicatorPlotSeries, index: number): PlotChartPoint | null {
  const x = chart.timeScale().logicalToCoordinate(index as Logical);
  const point = numericPointAt(series, index);
  const y = point === null ? null : series.priceToCoordinate(point.value);
  return x === null || y === null ? null : { x, y };
}

/**
 * The ink `series` draws inside `chart`'s visible range, in its pane's CSS pixels: its points run together
 * while they sit on neighbouring bars, and a bar without a point breaks the run as it breaks the line.
 *
 * A caller that knows where the pointer rests passes its `x` and the tolerance it picks within, and the
 * scan narrows to the bars around that column: nothing further can reach the pointer.
 */
export function visibleInkOf(
  chart: IChartApi,
  series: IndicatorPlotSeries,
  targetX?: number,
  marginPx?: number,
): readonly PlotInk[] {
  const range = chart.timeScale().getVisibleLogicalRange();
  if (range === null) {
    return [];
  }
  const drawing = drawingOf(series);
  const ink: PlotInk[] = [];
  const { from, to } = scanRangeOf(chart, range, targetX, marginPx);
  let run: PlotChartPoint[] = [];
  for (let index = from; index <= to; index += 1) {
    const point = plotPointAt(chart, series, index);
    if (point === null) {
      ink.push(...runInk(run, drawing));
      run = [];
      continue;
    }
    run.push(point);
  }
  ink.push(...runInk(run, drawing));
  return ink;
}
