import type { IndicatorFrame, IndicatorPlot } from '../chart/engine/indicators/indicatorFrame';
import type { SettingValues } from '../chart/engine/settings/settingInputs';
import type { SettingStyleDefinition } from '../chart/engine/settings/settingStyles';
import { SimpleClosedAverage } from './closedAverage';
import { lineStyle } from './indicatorInputs';
import { linePlotSetting } from './indicatorSettingValues';
import { bandFill, bandLevels, bandStyles } from './oscillatorBands';
import { BOUNDED_BANDS } from './oscillatorBandSets';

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
