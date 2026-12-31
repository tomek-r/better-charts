import type { IndicatorFrame, IndicatorPlot } from '../chart/engine/indicators/indicatorFrame';
import type { SettingValues } from '../chart/engine/settings/settingInputs';
import type { SettingStyleDefinition } from '../chart/engine/settings/settingStyles';
import { SimpleClosedAverage } from './closedAverage';
import { lineStyle } from './indicatorInputs';
import { linePlotSetting } from './indicatorSettingValues';
import { bandFill, bandLevels, bandStyles } from './oscillatorBands';
import { BOUNDED_BANDS } from './oscillatorBandSets';
import { ClosedExtremaWindow } from './rollingExtrema';

/** The stored ids of the two lines a stochastic oscillator draws. */
const K_STYLE = 'k';
const D_STYLE = 'd';
const K_COLOR = '#2962FF';
const D_COLOR = '#FF6D00';
/** A span that closed onto itself leaves nothing to measure against, so its reading sits at the middle. */
const FLAT_STOCHASTIC = 50;
/** The values of an oscillator whose raw %K does not exist yet: both plots break. */
const NO_VALUES: readonly (number | null)[] = [null, null];
const LINE_WIDTH = 1;

/** The raw %K of a value inside its range: 100 at the highest, 0 at the lowest and 50 in a flat range. */
export function rawStochasticOf(value: number, lowest: number, highest: number): number {
  if (highest === lowest) {
    return FLAT_STOCHASTIC;
  }
  return (100 * (value - lowest)) / (highest - lowest);
}

/**
 * The %K and %D of a raw %K: the %K is the `kSmoothing` simple mean of the raw readings and the %D the
 * `dSmoothing` simple mean of that %K. The state stays as of the last closed bar, so a tick smooths its own
 * reading without moving either mean on.
 */
export class StochasticSmoothing {
  private readonly kAverage: SimpleClosedAverage;
  private readonly dAverage: SimpleClosedAverage;

  constructor(kSmoothing: number, dSmoothing: number) {
    this.kAverage = new SimpleClosedAverage(kSmoothing);
    this.dAverage = new SimpleClosedAverage(dSmoothing);
  }

  /** The two plotted values of a raw %K: nothing until it exists, then the %K and the %D that smooths it. */
  plotsOf(rawK: number | null): readonly (number | null)[] {
    if (rawK === null) {
      return NO_VALUES;
    }
    const k = this.kAverage.valueWith(rawK);
    return [k, k === null ? null : this.dAverage.valueWith(k)];
  }

  /** Moves both means on to a raw %K that closed: the %D reads the %K before that mean moves on. */
  commit(rawK: number): void {
    const k = this.kAverage.valueWith(rawK);
    if (k === null) {
      this.kAverage.commit(rawK);
      return;
    }
    this.dAverage.commit(k);
    this.kAverage.commit(rawK);
  }
}

/**
 * The raw %K of a stream inside the span of its closed values, together with the two means that smooth it
 * into the %K and %D lines. The state stays as of the last closed value, so a tick reads its own value
 * without moving the span or either mean on.
 */
export class StochasticOscillator {
  private readonly highs = new ClosedExtremaWindow();
  private readonly lows = new ClosedExtremaWindow();
  private smoothing: StochasticSmoothing;

  constructor(kSmoothing: number, dSmoothing: number) {
    this.smoothing = new StochasticSmoothing(kSmoothing, dSmoothing);
  }

  /** Sets the length the span is measured over and the two lengths of the means that smooth over it. */
  reset(length: number, kSmoothing: number, dSmoothing: number): void {
    this.highs.reset(length);
    this.lows.reset(length);
    this.smoothing = new StochasticSmoothing(kSmoothing, dSmoothing);
  }

  /**
   * The raw %K of `value` inside the span the closed values and the `low` and `high` it reached together
   * with them make, or nothing while that span is still filling.
   */
  rawKOf(value: number, high: number, low: number): number | null {
    const highest = this.highs.highestWith(high);
    const lowest = this.lows.lowestWith(low);
    return highest === null || lowest === null ? null : rawStochasticOf(value, lowest, highest);
  }

  /** Moves the highest and the lowest a value that closed reached into the span. */
  pushRange(high: number, low: number): void {
    this.highs.push(high);
    this.lows.push(low);
  }

  /** The two plotted values of a raw %K this span read: nothing until it exists, then the %K and the %D. */
  plotsOf(rawK: number | null): readonly (number | null)[] {
    return this.smoothing.plotsOf(rawK);
  }

  /** Moves both means on to a raw %K that closed. */
  commit(rawK: number): void {
    this.smoothing.commit(rawK);
  }
}

/** The two lines a stochastic oscillator draws, titled the way its legend names them. */
export function stochasticLines(settings: SettingValues, kTitle: string, dTitle: string): IndicatorPlot[] {
  return [
    linePlotSetting(settings, K_STYLE, { title: kTitle, color: K_COLOR, width: LINE_WIDTH }),
    linePlotSetting(settings, D_STYLE, { title: dTitle, color: D_COLOR, width: LINE_WIDTH }),
  ];
}

/** The style rows of a stochastic oscillator: its two lines, its three bands and the fill inside the outer two. */
export function stochasticStyles(kTitle: string, dTitle: string): SettingStyleDefinition[] {
  return [lineStyle(K_STYLE, kTitle, K_COLOR), lineStyle(D_STYLE, dTitle, D_COLOR), ...bandStyles(BOUNDED_BANDS)];
}

/** The way a stochastic oscillator is drawn: its lines, the 80/50/20 bands and the fill between the outer two. */
export function stochasticFrameStyle(
  settings: SettingValues,
  plots: readonly IndicatorPlot[],
  precision: number,
): Omit<IndicatorFrame, 'bars'> {
  return {
    plots,
    levels: bandLevels(settings, BOUNDED_BANDS),
    fills: bandFill(settings, BOUNDED_BANDS.background),
    precision,
  };
}
