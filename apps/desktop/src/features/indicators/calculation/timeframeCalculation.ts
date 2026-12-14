import type { RenderBar } from '../../chart/engine/bars/renderBar';
import type { ChartIndicator } from '../../chart/engine/indicators/indicatorContract';
import type { IndicatorFrame } from '../../chart/engine/indicators/indicatorFrame';
import type { SettingValues } from '../../chart/engine/settings/settingInputs';
import { projectFrameBars } from '../indicatorFrameBars';
import { canGroupIntoHigherTimeframe, type TickCalculationMode } from './calculationChoice';
import { bucketBars, bucketIndexesOf, newestBucketIndex, withFormingBucket } from './higherTimeframeBars';
import { projectHigherTimeframeFrame, type HigherTimeframeSource } from './higherTimeframeFrame';
import { shownLowerBars, type LowerTimeframeSource } from './lowerTimeframeFrame';
import type { TickBarSeries } from './tickBars';
import { shownTickBars, type TickBarSource } from './tickFrame';

/** What a calculation on another timeframe reads: the plugin, its settings, and the chart's own bars. */
export interface CalculationInputs {
  readonly indicator: ChartIndicator;
  readonly settings: SettingValues;
  readonly chartBars: readonly RenderBar[];
  readonly chartTimeframe: string;
}

/**
 * One whole calculation on another timeframe: the frame written onto the chart's bars, and where a live bar
 * starts changing it.
 */
export interface TimeframeCalculation {
  readonly frame: IndicatorFrame;
  /** The first chart bar a live bar can change: the one that opens the newest calculation bar. */
  readonly liveFrom: number;
}

/**
 * The plugin's indicator calculated on `bars`, its own timeframe's, and written onto the chart's bars: each
 * chart bar carries the values of the bar `shownOf` names for it.
 */
function projectedCalculation(
  { indicator, settings, chartBars }: CalculationInputs,
  bars: readonly RenderBar[],
  barTimeframe: string,
  shownOf: readonly number[],
): TimeframeCalculation {
  const frame = indicator.load(bars, settings, barTimeframe);
  return {
    frame: { ...frame, bars: projectFrameBars(frame, chartBars, (index) => shownOf[index]) },
    liveFrom: chartBars.length - 1,
  };
}

/**
 * The plugin's indicator calculated on `timeframe`'s own `bars`, the newest bucket taken from the chart's bars,
 * and written back onto them.
 */
function higherCalculation(
  { indicator, settings, chartBars }: Pick<CalculationInputs, 'indicator' | 'settings' | 'chartBars'>,
  timeframe: string,
  bars: readonly RenderBar[],
  bucketOf: readonly number[],
  source: HigherTimeframeSource,
): TimeframeCalculation {
  const frame = indicator.load(bars, settings, timeframe);
  return {
    frame: { ...frame, bars: projectHigherTimeframeFrame(frame, { chartBars, bucketOf }, source) },
    liveFrom: newestBucketIndex(chartBars, timeframe),
  };
}

/** The chart's bars grouped into `timeframe`, calculated, and written back onto the chart's bars. */
export function groupedCalculation(
  { indicator, settings, chartBars }: CalculationInputs,
  timeframe: string,
  source: HigherTimeframeSource,
): TimeframeCalculation {
  const buckets = bucketBars(chartBars, timeframe);
  return higherCalculation({ indicator, settings, chartBars }, timeframe, buckets.bars, buckets.bucketOf, source);
}

/**
 * The plugin's indicator calculated on `timeframe`'s own `bars`, written onto the chart's bars. Where the chart's
 * bars group into `timeframe`, the newest calculation bar is taken from them, which carry the ticks the read does
 * not; where they do not, the read's own bars stand as they are.
 */
export function higherSeriesCalculation(
  inputs: CalculationInputs,
  timeframe: string,
  bars: readonly RenderBar[],
  source: HigherTimeframeSource,
): TimeframeCalculation {
  const { chartBars } = inputs;
  const calculationBars = canGroupIntoHigherTimeframe(inputs.chartTimeframe, timeframe)
    ? withFormingBucket(bars, chartBars, timeframe)
    : bars;
  const bucketOf = bucketIndexesOf(calculationBars, timeframe, chartBars);
  return higherCalculation(inputs, timeframe, calculationBars, bucketOf, source);
}

/** The plugin's indicator calculated on `timeframe`'s own `bars`: every chart bar shows the bar it names. */
export function lowerSeriesCalculation(
  inputs: CalculationInputs,
  timeframe: string,
  bars: readonly RenderBar[],
  source: LowerTimeframeSource,
): TimeframeCalculation {
  const shownOf = shownLowerBars(bars, inputs.chartBars, inputs.chartTimeframe, source);
  return projectedCalculation(inputs, bars, timeframe, shownOf);
}

/**
 * The plugin's indicator calculated on the N-tick bars read so far: every chart bar shows the last tick bar that
 * ended inside it, or, under the wait switch, the last one that has all its ticks.
 */
export function tickSeriesCalculation(
  inputs: CalculationInputs,
  series: TickBarSeries,
  mode: TickCalculationMode,
  source: TickBarSource,
): TimeframeCalculation {
  const shownOf = shownTickBars(series, inputs.chartBars, inputs.chartTimeframe, source);
  return projectedCalculation(inputs, series.bars, mode.label, shownOf);
}
