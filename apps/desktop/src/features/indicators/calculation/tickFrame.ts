import { isSpanlessInterval } from '../../../shared/bridge/chartIntervals';
import { timeframeBarTime } from '../../../shared/bridge/timeframes';
import type { RenderBar } from '../../chart/engine/bars/renderBar';
import { NO_FRAME_BAR } from '../indicatorFrameBars';
import type { TickBarSeries } from './tickBars';

/** Which tick bar a chart bar takes its values from. */
export type TickBarSource =
  /** The last tick bar whose final tick arrived inside the chart bar, the forming one included. */
  | 'last-in-chart-bar'
  /** The last tick bar inside it that has all its ticks, so the forming one is left out. */
  | 'last-closed-in-chart-bar';

const MILLISECONDS_PER_SECOND = 1000;

/** How many of `series`' bars a chart bar may show: the closed ones, or the closed and the forming one. */
function shownCount(series: TickBarSeries, source: TickBarSource): number {
  return source === 'last-closed-in-chart-bar' ? series.closedCount : series.bars.length;
}

/**
 * The instant the chart bar at `index` ends: a tick or range chart's bar spans up to the next bar's open, and its
 * forming bar takes every newer tick, while any other chart bar ends where its own interval closes.
 */
function chartBarEndMs(chartBars: readonly RenderBar[], index: number, chartSpan: number | string): number {
  if (typeof chartSpan === 'number') {
    return (chartBars[index].time + chartSpan) * MILLISECONDS_PER_SECOND;
  }
  if (isSpanlessInterval(chartSpan)) {
    const nextBar = chartBars[index + 1];
    return nextBar === undefined ? Number.POSITIVE_INFINITY : nextBar.time * MILLISECONDS_PER_SECOND;
  }
  return timeframeBarTime(chartSpan, chartBars[index].time, 1) * MILLISECONDS_PER_SECOND;
}

/**
 * For every chart bar, the index of the tick bar it shows: the last one whose final tick arrived inside it, or,
 * when `source` asks for closes, the last one that has all its ticks. `NO_FRAME_BAR` while no such bar ends
 * inside it, which is every chart bar older than the ticks the read holds.
 */
export function shownTickBars(
  series: TickBarSeries,
  chartBars: readonly RenderBar[],
  chartSpan: number | string,
  source: TickBarSource,
): readonly number[] {
  const lastShown = shownCount(series, source) - 1;
  const shownOf: number[] = [];
  let next = 0;
  for (let index = 0; index < chartBars.length; index += 1) {
    const chartStartMs = chartBars[index].time * MILLISECONDS_PER_SECOND;
    const chartEndMs = chartBarEndMs(chartBars, index, chartSpan);
    while (next <= lastShown && series.endsMs[next] < chartStartMs) {
      next += 1;
    }
    let shown = NO_FRAME_BAR;
    while (next <= lastShown && series.endsMs[next] < chartEndMs) {
      shown = next;
      next += 1;
    }
    shownOf.push(shown);
  }
  return shownOf;
}
