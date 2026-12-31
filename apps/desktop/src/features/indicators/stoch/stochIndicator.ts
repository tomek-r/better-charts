import type { RenderBar } from '../../chart/engine/bars/renderBar';
import type { IndicatorFrame } from '../../chart/engine/indicators/indicatorFrame';
import type { SettingValues } from '../../chart/engine/settings/settingInputs';
import { BarByBarIndicator } from '../barByBarIndicator';
import { numberSetting } from '../indicatorSettingValues';
import { StochasticOscillator, stochasticFrameStyle, stochasticLines } from '../stochasticOscillator';

export const K_LENGTH_INPUT = 'kLength';
export const K_SMOOTHING_INPUT = 'kSmoothing';
export const D_SMOOTHING_INPUT = 'dSmoothing';
export const DEFAULT_K_LENGTH = 14;
export const DEFAULT_K_SMOOTHING = 1;
export const DEFAULT_D_SMOOTHING = 3;
export const STOCH_PRECISION = 2;
export const K_TITLE = '%K';
export const D_TITLE = '%D';

/** The three lengths the settings name, which `warmupBars` and `reset` both read. */
interface StochLengths {
  readonly kLength: number;
  readonly kSmoothing: number;
  readonly dSmoothing: number;
}

function stochLengthsOf(settings: SettingValues): StochLengths {
  return {
    kLength: numberSetting(settings, K_LENGTH_INPUT, DEFAULT_K_LENGTH),
    kSmoothing: numberSetting(settings, K_SMOOTHING_INPUT, DEFAULT_K_SMOOTHING),
    dSmoothing: numberSetting(settings, D_SMOOTHING_INPUT, DEFAULT_D_SMOOTHING),
  };
}

/**
 * Pine's `ta.stoch`: where the close sits inside the highest high and the lowest low of the last `kLength`
 * bars, smoothed by a simple mean into the %K and by a second one into the %D. The state stays as of the last
 * closed bar, so a tick reads its own bar without moving the extrema span or either mean on.
 */
export class StochIndicator extends BarByBarIndicator {
  private readonly oscillator = new StochasticOscillator(DEFAULT_K_SMOOTHING, DEFAULT_D_SMOOTHING);

  /** The bars of its own timeframe a first value is right after: the extrema span and the two means over it. */
  warmupBars(settings: SettingValues): number {
    const lengths = stochLengthsOf(settings);
    return lengths.kLength + lengths.kSmoothing + lengths.dSmoothing;
  }

  protected reset(settings: SettingValues): void {
    const lengths = stochLengthsOf(settings);
    this.oscillator.reset(lengths.kLength, lengths.kSmoothing, lengths.dSmoothing);
  }

  protected valuesAt(bar: RenderBar): readonly (number | null)[] {
    return this.oscillator.plotsOf(this.rawAt(bar));
  }

  /** A bar that closed joins the extrema span, whose raw %K the two means then smooth. */
  protected commit(bar: RenderBar): void {
    const rawK = this.rawAt(bar);
    this.oscillator.pushRange(bar.high, bar.low);
    if (rawK !== null) {
      this.oscillator.commit(rawK);
    }
  }

  protected frameStyle(settings: SettingValues): Omit<IndicatorFrame, 'bars'> {
    return stochasticFrameStyle(settings, stochasticLines(settings, K_TITLE, D_TITLE), STOCH_PRECISION);
  }

  /** The raw %K of a bar, or nothing while the extrema span it reads is still filling. */
  private rawAt(bar: RenderBar): number | null {
    return this.oscillator.rawKOf(bar.close, bar.high, bar.low);
  }
}
