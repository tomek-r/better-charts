import type { RenderBar } from '../../chart/engine/bars/renderBar';
import { sourceValue } from '../../chart/engine/indicators/indicatorSource';
import type { SettingInputSource } from '../../chart/engine/settings/settingInputs';
import type { GeometricAnchor } from '../geometry/anchorPoint';

/**
 * The running sums of an anchored VWAP and the ones each drawing keeps. One bar adds its volume to the
 * weight, its volume times its source price to the weighted price and that times the price again to the
 * weighted price squared, which is all the average and its deviation need. The closed bars' prefix sums
 * are kept per drawing and grown as bars arrive; the newest bar is added on top at every paint, because
 * its price and volume still move.
 */

/** The source price an anchored VWAP counts with unless the drawing asks for another. */
export const DEFAULT_SOURCE_PRICE: SettingInputSource = 'hlc3';

/** The weight, weighted price and weighted price squared of the bars summed so far. */
export interface VwapSums {
  readonly weight: number;
  readonly weightedPrice: number;
  readonly weightedPriceSquared: number;
}

/** The sums of no bars at all: no weight, so no value until a bar with volume is counted. */
export const EMPTY_VWAP_SUMS: VwapSums = { weight: 0, weightedPrice: 0, weightedPriceSquared: 0 };

/** The average an anchored VWAP draws and the deviation its bands stand either side of it by. */
export interface VwapValue {
  readonly vwap: number;
  readonly deviation: number;
}

/** The closed bars' prefix sums of one drawing, from its anchor bar to the newest bar but the last. */
export interface VwapSumsSeries {
  readonly anchorIndex: number;
  readonly source: SettingInputSource;
  readonly bars: readonly RenderBar[];
  readonly firstBarTime: number;
  readonly prefix: readonly VwapSums[];
}

/**
 * The sums series each drawing keeps, keyed by the anchors it was built for: a drawing's anchors stay the
 * same array until the drawing moves, so a moved anchor starts its sums over and a drawing that is gone
 * takes its sums with it.
 */
const SUMS_SERIES_BY_ANCHORS = new WeakMap<readonly GeometricAnchor[], VwapSumsSeries>();

/** One bar added to the running sums: its volume weights its source price. */
export function sumsWithBar(sums: VwapSums, bar: RenderBar, source: SettingInputSource): VwapSums {
  const weight = bar.volume;
  const price = sourceValue(bar, source);
  return {
    weight: sums.weight + weight,
    weightedPrice: sums.weightedPrice + weight * price,
    weightedPriceSquared: sums.weightedPriceSquared + weight * price * price,
  };
}

/** The VWAP the sums name and its deviation, or null while no volume has been summed yet. */
export function vwapValueOf(sums: VwapSums): VwapValue | null {
  if (sums.weight === 0) {
    return null;
  }
  const vwap = sums.weightedPrice / sums.weight;
  const variance = sums.weightedPriceSquared / sums.weight - vwap * vwap;
  return { vwap, deviation: Math.sqrt(Math.max(0, variance)) };
}

/**
 * The closed bars' prefix sums of a drawing, rebuilt when its anchor bar, its source, the symbol's bars
 * or the first loaded bar changed, and grown with the bars that closed since they were last read.
 */
export function vwapSumsSeriesOf(
  anchors: readonly GeometricAnchor[],
  bars: readonly RenderBar[],
  anchorIndex: number,
  source: SettingInputSource,
): VwapSumsSeries {
  const cached = SUMS_SERIES_BY_ANCHORS.get(anchors);
  const series =
    cached !== undefined && continuesSeries(cached, bars, anchorIndex, source)
      ? grownSeries(cached, bars)
      : rebuiltSeries(bars, anchorIndex, source);
  SUMS_SERIES_BY_ANCHORS.set(anchors, series);
  return series;
}

/**
 * The sums of one bar: a closed bar's prefix sums, or, for the newest bar, the closed sums plus the bar
 * itself, counted afresh at every paint because its price and volume still move.
 */
export function barSumsOf(series: VwapSumsSeries, bars: readonly RenderBar[], barIndex: number): VwapSums {
  const newestIndex = bars.length - 1;
  if (barIndex !== newestIndex) {
    return series.prefix[barIndex - series.anchorIndex] ?? EMPTY_VWAP_SUMS;
  }
  const newestBar = bars[newestIndex];
  if (newestBar === undefined) {
    return EMPTY_VWAP_SUMS;
  }
  const closedSums = series.prefix[newestIndex - 1 - series.anchorIndex] ?? EMPTY_VWAP_SUMS;
  return sumsWithBar(closedSums, newestBar, series.source);
}

/** Whether the cached sums still count the same bars: same anchor bar, source, bar series and first bar. */
function continuesSeries(
  cached: VwapSumsSeries,
  bars: readonly RenderBar[],
  anchorIndex: number,
  source: SettingInputSource,
): boolean {
  return (
    cached.anchorIndex === anchorIndex &&
    cached.source === source &&
    cached.bars === bars &&
    cached.firstBarTime === firstBarTimeOf(bars)
  );
}

/** The sums of the closed bars from the anchor on, summed from nothing. */
function rebuiltSeries(bars: readonly RenderBar[], anchorIndex: number, source: SettingInputSource): VwapSumsSeries {
  const empty: VwapSumsSeries = {
    anchorIndex,
    source,
    bars,
    firstBarTime: firstBarTimeOf(bars),
    prefix: [],
  };
  return grownSeries(empty, bars);
}

/** The cached sums with every bar that closed since they were last grown added on. */
function grownSeries(cached: VwapSumsSeries, bars: readonly RenderBar[]): VwapSumsSeries {
  const closedCount = closedBarCount(bars.length, cached.anchorIndex);
  if (cached.prefix.length >= closedCount) {
    return cached;
  }
  const prefix = [...cached.prefix];
  while (prefix.length < closedCount) {
    const previous = prefix[prefix.length - 1] ?? EMPTY_VWAP_SUMS;
    prefix.push(sumsWithBar(previous, bars[cached.anchorIndex + prefix.length], cached.source));
  }
  return { ...cached, prefix };
}

/** The bars a drawing sums: every bar but the newest one, from its anchor bar on. */
function closedBarCount(barCount: number, anchorIndex: number): number {
  return Math.max(0, barCount - 1 - anchorIndex);
}

/** The time of the oldest loaded bar, or NaN while none is loaded. */
function firstBarTimeOf(bars: readonly RenderBar[]): number {
  const [oldest] = bars;
  return oldest === undefined ? Number.NaN : oldest.time;
}
