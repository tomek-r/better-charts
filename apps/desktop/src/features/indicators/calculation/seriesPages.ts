import { timeframeBarTime, timeframeSeconds } from '../../../shared/bridge/timeframes';
import type { RenderBar } from '../../chart/engine/bars/renderBar';
import { isHigherTimeframe } from './calculationChoice';
import { MS_PER_SECOND } from '../../../shared/time/units';

/** The most candles one request may ask for: the bridge's own history page bound. */
export const SERIES_PAGE_BARS = 1000;

/**
 * The most pages a read walks back before it accepts a shorter range than the chart's: enough for a higher
 * timeframe whose candles cover far more than one page of the chart's loaded bars.
 */
export const SERIES_MAX_PAGES = 25;

/**
 * Bars of the calculation timeframe the plugin's state needs before its first value is right: longer than the
 * deepest built-in lookback (MACD's slow average and its signal), with room for a longer moving average.
 */
export const SERIES_WARMUP_BARS = 200;

/** One bar for each end of the range, which the oldest and the newest timeframe bar only partly cover. */
const EDGE_BARS = 1;

/** The seconds the chart's loaded bars span, the one still forming included. */
export function chartRangeSeconds(chartBars: readonly RenderBar[], chartTimeframe: string): number {
  const oldest = chartBars[0];
  const newest = chartBars.at(-1);
  if (oldest === undefined || newest === undefined) {
    return timeframeSeconds(chartTimeframe);
  }
  return timeframeBarTime(chartTimeframe, newest.time, 1) - oldest.time;
}

/**
 * The candles of `timeframe` that cover `rangeSeconds` of chart bars and the plugin's warm-up. A plugin whose own
 * lookback outgrows the shared warm-up asks for its own instead; a shorter one, none at all or an unmeasurable
 * one leaves the shared warm-up standing.
 */
export function seriesCandlesCovering(
  rangeSeconds: number,
  timeframe: string,
  warmupBars = SERIES_WARMUP_BARS,
): number {
  const warmup = Math.max(
    SERIES_WARMUP_BARS,
    Number.isFinite(warmupBars) && warmupBars > 0 ? Math.ceil(warmupBars) : 0,
  );
  return Math.ceil(rangeSeconds / timeframeSeconds(timeframe)) + EDGE_BARS + warmup;
}

/** The candles one request asks for: never none, and never more than a page. */
export function seriesPageBars(candles: number): number {
  return Math.min(SERIES_PAGE_BARS, Math.max(1, Math.ceil(candles)));
}

/** The page sizes a read of `candles` candles asks for, newest first, no more than the read may walk back. */
export function seriesPageSizes(candles: number): readonly number[] {
  const sizes: number[] = [];
  let candlesLeft = candles;
  while (candlesLeft > 0 && sizes.length < SERIES_MAX_PAGES) {
    const bars = seriesPageBars(candlesLeft);
    sizes.push(bars);
    candlesLeft -= bars;
  }
  return sizes;
}

/**
 * The candles a read asks for: one newest page, or pages walking back until they reach the oldest chart candle —
 * which a higher timeframe's read needs only when its candles cover more than that one page.
 */
export type SeriesReadPlan =
  | { readonly kind: 'newest'; readonly timeframe: string; readonly pages: readonly number[] }
  | {
      readonly kind: 'paged';
      readonly timeframe: string;
      readonly pages: readonly number[];
      /** The oldest chart candle in epoch milliseconds: a page reaching it ends the walk. */
      readonly oldestMs: number;
    };

/** What a read of `timeframe` for the chart's loaded bars asks for, warmed up by `warmupBars` of its candles. */
export function seriesReadPlan(
  chartBars: readonly RenderBar[],
  chartTimeframe: string,
  timeframe: string,
  warmupBars = SERIES_WARMUP_BARS,
): SeriesReadPlan {
  const candles = seriesCandlesCovering(chartRangeSeconds(chartBars, chartTimeframe), timeframe, warmupBars);
  if (isHigherTimeframe(timeframe, chartTimeframe) && candles <= SERIES_PAGE_BARS) {
    return { kind: 'newest', timeframe, pages: [seriesPageBars(candles)] };
  }
  const oldest = chartBars[0]?.time ?? 0;
  return { kind: 'paged', timeframe, pages: seriesPageSizes(candles), oldestMs: oldest * MS_PER_SECOND };
}
