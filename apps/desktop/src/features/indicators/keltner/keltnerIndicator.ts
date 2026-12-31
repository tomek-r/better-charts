// Every module states its own imports, so this block is a deliberately independent copy.
// jscpd:ignore-start
import type { RenderBar } from '../../chart/engine/bars/renderBar';
import type { IndicatorFrame } from '../../chart/engine/indicators/indicatorFrame';
import { sourceValue } from '../../chart/engine/indicators/indicatorSource';
import type { SettingInputSource, SettingValues } from '../../chart/engine/settings/settingInputs';
import { BarByBarIndicator } from '../barByBarIndicator';
import { channelFrame } from '../channelBandStyle';
import { closedAverageOf, type ClosedAverage, type MovingAverageKind } from '../closedAverage';
import { resolveWindowSettings, type WindowSettings } from '../closedValueWindow';
import { booleanSetting, numberSetting } from '../indicatorSettingValues';
import { trueRangeOf } from '../trueRange';
// jscpd:ignore-end

/** The stored ids of the inputs naming the band multiplier, the exponential basis and the range's window. */
export const MULT_INPUT = 'mult';
export const USE_EXP_INPUT = 'useExp';
export const ATR_LENGTH_INPUT = 'atrLength';

export const DEFAULT_LENGTH = 20;
export const DEFAULT_MULT = 2;
export const DEFAULT_SOURCE: SettingInputSource = 'close';
export const DEFAULT_USE_EXP = true;
export const DEFAULT_ATR_LENGTH = 10;

/** The values of a bar whose basis or range is still filling: the plots break rather than draw a number. */
const NO_VALUES = [null, null, null] as const;
/** How many windows of the basis and the range their seeds' bias takes to fade. */
const SEED_WARMUP_WINDOWS = 3;
const DEFAULT_WINDOW_SETTINGS: WindowSettings = { length: DEFAULT_LENGTH, source: DEFAULT_SOURCE };

/** The average the basis is smoothed with: exponential while the switch is on, simple once it is off. */
function basisKindOf(settings: SettingValues): MovingAverageKind {
  return booleanSetting(settings, USE_EXP_INPUT, DEFAULT_USE_EXP) ? 'EMA' : 'SMA';
}

/**
 * The average of the source with its two bands `mult` average true ranges away from it: the basis is a simple
 * or exponential average of the source, and the range is Wilder's average of the true range. The state stays
 * as of the last closed bar, so a tick draws its own bands without moving either average or the close the
 * next true range gaps from.
 */
export class KeltnerIndicator extends BarByBarIndicator {
  private source: SettingInputSource = DEFAULT_SOURCE;
  private mult = DEFAULT_MULT;
  private basis: ClosedAverage = closedAverageOf('EMA', DEFAULT_LENGTH);
  private range: ClosedAverage = closedAverageOf('RMA', DEFAULT_ATR_LENGTH);
  private previousClose: number | null = null;

  /** Three windows of the slower of the two averages: the bars its seed bias takes to fade. */
  warmupBars(settings: SettingValues): number {
    const length = resolveWindowSettings(settings, DEFAULT_WINDOW_SETTINGS).length;
    const atrLength = numberSetting(settings, ATR_LENGTH_INPUT, DEFAULT_ATR_LENGTH);
    return Math.max(length, atrLength) * SEED_WARMUP_WINDOWS;
  }

  protected reset(settings: SettingValues): void {
    const window = resolveWindowSettings(settings, DEFAULT_WINDOW_SETTINGS);
    this.source = window.source;
    this.mult = numberSetting(settings, MULT_INPUT, DEFAULT_MULT);
    this.basis = closedAverageOf(basisKindOf(settings), window.length);
    this.range = closedAverageOf('RMA', numberSetting(settings, ATR_LENGTH_INPUT, DEFAULT_ATR_LENGTH));
    this.previousClose = null;
  }

  protected valuesAt(bar: RenderBar): readonly (number | null)[] {
    const basis = this.basis.valueWith(sourceValue(bar, this.source));
    const range = this.range.valueWith(trueRangeOf(bar, this.previousClose));
    if (basis === null || range === null) {
      return NO_VALUES;
    }
    const offset = this.mult * range;
    return [basis, basis + offset, basis - offset];
  }

  /** Both averages move on to a bar that closed, whose close the next true range then gaps from. */
  protected commit(bar: RenderBar): void {
    this.basis.commit(sourceValue(bar, this.source));
    this.range.commit(trueRangeOf(bar, this.previousClose));
    this.previousClose = bar.close;
  }

  protected frameStyle(settings: SettingValues): Omit<IndicatorFrame, 'bars'> {
    return channelFrame(settings);
  }
}
