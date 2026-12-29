import type { RenderBar } from '../../chart/engine/bars/renderBar';
import type { IndicatorFrame } from '../../chart/engine/indicators/indicatorFrame';
import { sourceValue } from '../../chart/engine/indicators/indicatorSource';
import type { SettingInputSource, SettingValues } from '../../chart/engine/settings/settingInputs';
import { BarByBarIndicator } from '../barByBarIndicator';
import { SOURCE_INPUT } from '../indicatorInputs';
import { numberSetting, sourceSetting } from '../indicatorSettingValues';
import { ClosedExtremaWindow } from '../rollingExtrema';
import { RsiAverage } from '../rsiAverage';
import { rawStochasticOf, StochasticSmoothing, stochasticFrameStyle, stochasticLines } from '../stochasticOscillator';

export const RSI_LENGTH_INPUT = 'rsiLength';
export const STOCH_LENGTH_INPUT = 'stochLength';
export const K_SMOOTHING_INPUT = 'kSmoothing';
export const D_SMOOTHING_INPUT = 'dSmoothing';
export const DEFAULT_RSI_LENGTH = 14;
export const DEFAULT_STOCH_LENGTH = 14;
export const DEFAULT_K_SMOOTHING = 3;
export const DEFAULT_D_SMOOTHING = 3;
export const DEFAULT_SOURCE: SettingInputSource = 'close';
export const STOCH_RSI_PRECISION = 2;
export const K_TITLE = 'K';
export const D_TITLE = 'D';
/** The RSI's two Wilder means lean on their seeds, so this many windows of changes smooth that bias away. */
const SEED_WARMUP_WINDOWS = 3;

/** The four lengths the settings name, which `warmupBars` and `reset` both read. */
interface StochRsiLengths {
  readonly rsiLength: number;
  readonly stochLength: number;
  readonly kSmoothing: number;
  readonly dSmoothing: number;
}

/** What one bar of the RSI stream gives: the change it moves on with, the RSI itself and the raw %K of it. */
interface RsiReading {
  readonly change: number | null;
  readonly rsi: number | null;
  readonly rawK: number | null;
}

function stochRsiLengthsOf(settings: SettingValues): StochRsiLengths {
  return {
    rsiLength: numberSetting(settings, RSI_LENGTH_INPUT, DEFAULT_RSI_LENGTH),
    stochLength: numberSetting(settings, STOCH_LENGTH_INPUT, DEFAULT_STOCH_LENGTH),
    kSmoothing: numberSetting(settings, K_SMOOTHING_INPUT, DEFAULT_K_SMOOTHING),
    dSmoothing: numberSetting(settings, D_SMOOTHING_INPUT, DEFAULT_D_SMOOTHING),
  };
}

/**
 * The Stochastic RSI: an RSI of the source read as the close of a stochastic oscillator, so the trading range
 * is the span of the RSI values rather than of the prices. The state stays as of the last closed bar, so a
 * tick reads its own bar without moving the RSI, the extrema span or either mean on.
 */
export class StochRsiIndicator extends BarByBarIndicator {
  private source: SettingInputSource = DEFAULT_SOURCE;
  private previousSource: number | null = null;
  private rsi = new RsiAverage(DEFAULT_RSI_LENGTH);
  private readonly highs = new ClosedExtremaWindow();
  private readonly lows = new ClosedExtremaWindow();
  private smoothing = new StochasticSmoothing(DEFAULT_K_SMOOTHING, DEFAULT_D_SMOOTHING);

  /** The bars of its own timeframe a first value is right after: the RSI seed, then the stochastic over it. */
  warmupBars(settings: SettingValues): number {
    const lengths = stochRsiLengthsOf(settings);
    return lengths.rsiLength * SEED_WARMUP_WINDOWS + lengths.stochLength + lengths.kSmoothing + lengths.dSmoothing;
  }

  protected reset(settings: SettingValues): void {
    const lengths = stochRsiLengthsOf(settings);
    this.source = sourceSetting(settings, SOURCE_INPUT, DEFAULT_SOURCE);
    this.previousSource = null;
    this.rsi = new RsiAverage(lengths.rsiLength);
    this.highs.reset(lengths.stochLength);
    this.lows.reset(lengths.stochLength);
    this.smoothing = new StochasticSmoothing(lengths.kSmoothing, lengths.dSmoothing);
  }

  protected valuesAt(bar: RenderBar): readonly (number | null)[] {
    return this.smoothing.plotsOf(this.readingAt(bar).rawK);
  }

  /** A bar that closed moves the RSI and its extrema span on, whose raw %K the two means then smooth. */
  protected commit(bar: RenderBar): void {
    const { change, rsi, rawK } = this.readingAt(bar);
    if (change !== null) {
      this.rsi.commit(change);
    }
    if (rsi !== null) {
      this.highs.push(rsi);
      this.lows.push(rsi);
    }
    if (rawK !== null) {
      this.smoothing.commit(rawK);
    }
    this.previousSource = sourceValue(bar, this.source);
  }

  protected frameStyle(settings: SettingValues): Omit<IndicatorFrame, 'bars'> {
    return stochasticFrameStyle(settings, stochasticLines(settings, K_TITLE, D_TITLE), STOCH_RSI_PRECISION);
  }

  /** The RSI of a bar and the raw %K it reads, with the state left as the last closed bar left it. */
  private readingAt(bar: RenderBar): RsiReading {
    const change = this.changeAt(bar);
    const rsi = change === null ? null : this.rsi.valueWith(change);
    return { change, rsi, rawK: rsi === null ? null : this.rawKAt(rsi) };
  }

  /** The change of a bar against the last closed source value, or nothing for the bar that opens the series. */
  private changeAt(bar: RenderBar): number | null {
    return this.previousSource === null ? null : sourceValue(bar, this.source) - this.previousSource;
  }

  /** The raw %K of an RSI value inside the span of the closed RSI values before it, or nothing while it fills. */
  private rawKAt(rsi: number): number | null {
    const highest = this.highs.highestWith(rsi);
    const lowest = this.lows.lowestWith(rsi);
    if (highest === null || lowest === null) {
      return null;
    }
    return rawStochasticOf(rsi, lowest, highest);
  }
}
