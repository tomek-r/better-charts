import type { RenderBar } from '../../chart/engine/bars/renderBar';
import { sourceValue } from '../../chart/engine/indicators/indicatorSource';
import type { SettingInputSource } from '../../chart/engine/settings/settingInputs';

/**
 * The least-squares line through the bars of a time slice: the pure maths a regression drawing needs,
 * kept apart from the pane so it can be checked on its own. A bar's own index inside the slice is the
 * line's x, so the fit ignores session gaps and the drawn line stays straight across them.
 */

/** A fitted line and everything a drawing shows about it. */
export interface RegressionResult {
  /** Index of the slice's first bar in the bars the fit was given. */
  startIndex: number;
  /** Index of the slice's last bar in the bars the fit was given. */
  endIndex: number;
  /** Open time of the slice's first bar, in epoch milliseconds. */
  startTimeMs: number;
  /** Open time of the slice's last bar, in epoch milliseconds. */
  endTimeMs: number;
  /** Price change per bar, in price units. */
  slope: number;
  /** Price the line names at slice index 0, which is also `startPrice`. */
  intercept: number;
  /** Price the line names at the slice's first bar. */
  startPrice: number;
  /** Price the line names at the slice's last bar. */
  endPrice: number;
  /** Sample standard deviation of the bars around the line, in price units: the spread TradingView's bands use. */
  stdDev: number;
  /**
   * How closely the bars follow the line, from -1 through 0 to 1, signed the way TradingView signs it: the
   * prices read against bars back from the slice's end, so a falling slice reads positive.
   */
  pearsonR: number;
  /** How many bars of the slice were fitted. */
  barCount: number;
}

/** Bar times arrive in epoch seconds; a slice is named in epoch milliseconds. */
const MS_PER_SECOND = 1000;

/** Fewer bars than this name no line: two points are the smallest fit there is. */
const MIN_FIT_BARS = 2;

/** A slice of bars as the fit reads it: one price per bar and the ends those bars came from. */
interface RegressionSample {
  readonly prices: readonly number[];
  readonly startIndex: number;
  readonly endIndex: number;
}

/** The line through the prices, in the slice's own 0..n-1 index space. */
interface LineFit {
  readonly slope: number;
  readonly intercept: number;
  readonly stdDev: number;
  readonly pearsonR: number;
}

/**
 * The line through the `source` prices of the bars opening between the two instants, inclusive and in
 * either order, or null while fewer than two bars fall inside. Bars are expected in ascending time,
 * the way the pane holds them, so the slice's first and last bar are the ends it starts and stops on.
 */
export function computeLinearRegression(
  bars: readonly RenderBar[],
  startTimeMs: number,
  endTimeMs: number,
  source: SettingInputSource,
): RegressionResult | null {
  const fromMs = Math.min(startTimeMs, endTimeMs);
  const toMs = Math.max(startTimeMs, endTimeMs);
  const sample = sampleOf(bars, fromMs, toMs, source);
  const { prices } = sample;
  const barCount = prices.length;
  if (barCount < MIN_FIT_BARS) {
    return null;
  }
  const fit = fitLine(prices);
  return {
    startIndex: sample.startIndex,
    endIndex: sample.endIndex,
    startTimeMs: bars[sample.startIndex].time * MS_PER_SECOND,
    endTimeMs: bars[sample.endIndex].time * MS_PER_SECOND,
    slope: fit.slope,
    intercept: fit.intercept,
    startPrice: fit.intercept,
    endPrice: fit.intercept + fit.slope * (barCount - 1),
    stdDev: fit.stdDev,
    pearsonR: fit.pearsonR,
    barCount,
  };
}

/** The prices of the bars opening inside the range, with the indexes of the first and the last of them. */
function sampleOf(
  bars: readonly RenderBar[],
  fromMs: number,
  toMs: number,
  source: SettingInputSource,
): RegressionSample {
  const prices: number[] = [];
  let startIndex = -1;
  let endIndex = -1;
  bars.forEach((bar, index) => {
    const timeMs = bar.time * MS_PER_SECOND;
    if (timeMs < fromMs || timeMs > toMs) {
      return;
    }
    if (startIndex < 0) {
      startIndex = index;
    }
    endIndex = index;
    prices.push(sourceValue(bar, source));
  });
  return { prices, startIndex, endIndex };
}

/**
 * Ordinary least squares over the prices at x = 0..n-1: the line's slope and intercept, the sample standard
 * deviation of the bars around it, and the correlation of the prices with their index. A slice whose prices
 * are all the same follows its flat line exactly and correlates with nothing, so it reads 0 rather than the
 * NaN the correlation formula would divide out.
 */
function fitLine(prices: readonly number[]): LineFit {
  const count = prices.length;
  const meanIndex = (count - 1) / 2;
  const meanPrice = prices.reduce((sum, price) => sum + price, 0) / count;
  let covariance = 0;
  let indexSpread = 0;
  let priceSpread = 0;
  prices.forEach((price, index) => {
    const indexOffset = index - meanIndex;
    const priceOffset = price - meanPrice;
    covariance += indexOffset * priceOffset;
    indexSpread += indexOffset * indexOffset;
    priceSpread += priceOffset * priceOffset;
  });
  const slope = covariance / indexSpread;
  const intercept = meanPrice - slope * meanIndex;
  const residualSum = prices.reduce((sum, price, index) => {
    const residual = price - (intercept + slope * index);
    return sum + residual * residual;
  }, 0);
  return {
    slope,
    intercept,
    // TradingView's bands use the sample standard deviation, over n − 1 rather than n.
    stdDev: Math.sqrt(residualSum / (count - 1)),
    // TradingView correlates the prices against bars back from the slice's end, so a falling slice reads positive.
    pearsonR: priceSpread === 0 ? 0 : -covariance / Math.sqrt(indexSpread * priceSpread),
  };
}
