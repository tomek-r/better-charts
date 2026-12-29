import type { RenderBar } from '../../chart/engine/bars/renderBar';
import type { IndicatorFrame, IndicatorPlot } from '../../chart/engine/indicators/indicatorFrame';
import type { SettingValues } from '../../chart/engine/settings/settingInputs';
import { BarByBarIndicator } from '../barByBarIndicator';
import { closedAverageOf, type ClosedAverage } from '../closedAverage';
import { linePlotSetting, numberSetting } from '../indicatorSettingValues';
import { trueRangeOf } from '../trueRange';

/** The stored ids of the inputs naming the average true range's window and the band multiple. */
export const ATR_LENGTH_INPUT = 'atrLength';
export const FACTOR_INPUT = 'factor';

export const DEFAULT_ATR_LENGTH = 10;
export const DEFAULT_FACTOR = 3;

/** The stored ids, titles and default colours of the two trend lines, one per side of the price. */
export const UP_TREND_STYLE = 'upTrend';
export const DOWN_TREND_STYLE = 'downTrend';
export const UP_TREND_TITLE = 'Up Trend';
export const DOWN_TREND_TITLE = 'Down Trend';
export const UP_TREND_COLOR = '#089981';
export const DOWN_TREND_COLOR = '#F23645';

const PLOT_WIDTH = 1;
/** How many windows of the average its seed's bias takes to fade. */
const SEED_WARMUP_WINDOWS = 3;
const NO_VALUES = [null, null] as const;

/** The side of the price the band holds: an uptrend trails below it, a downtrend above it. */
type TrendDirection = -1 | 1;

const UP_TREND: TrendDirection = -1;
const DOWN_TREND: TrendDirection = 1;

/** The bands and direction the last bar that had an average left behind, which the next bar builds on. */
interface SupertrendState {
  readonly upper: number | null;
  readonly lower: number | null;
  readonly direction: TrendDirection | null;
  readonly close: number | null;
}

const NO_BANDS: SupertrendState = { upper: null, lower: null, direction: null, close: null };

/** The final bands and direction one bar makes of the state before it. */
interface SupertrendStep {
  readonly upper: number;
  readonly lower: number;
  readonly direction: TrendDirection;
}

/** The upper band Pine holds: a basic one that only moves down, unless the close before broke above it. */
function heldUpper(state: SupertrendState, basicUpper: number): number {
  if (state.upper === null || state.close === null || basicUpper < state.upper) {
    return basicUpper;
  }
  return state.close > state.upper ? basicUpper : state.upper;
}

/** The lower band Pine holds: a basic one that only moves up, unless the close before broke below it. */
function heldLower(state: SupertrendState, basicLower: number): number {
  if (state.lower === null || state.close === null || basicLower > state.lower) {
    return basicLower;
  }
  return state.close < state.lower ? basicLower : state.lower;
}

/** The direction a bar takes: the one before it, turned when the bar closed through the opposite band. */
function directionAfter(state: SupertrendState, close: number, upper: number, lower: number): TrendDirection {
  if (state.direction === null) {
    return DOWN_TREND;
  }
  if (state.direction === UP_TREND && close < lower) {
    return DOWN_TREND;
  }
  if (state.direction === DOWN_TREND && close > upper) {
    return UP_TREND;
  }
  return state.direction;
}

/** The bands one bar makes: the halves of its range with the average `factor` times either side of them. */
function supertrendStep(state: SupertrendState, bar: RenderBar, atr: number, factor: number): SupertrendStep {
  const half = (bar.high + bar.low) / 2;
  const upper = heldUpper(state, half + factor * atr);
  const lower = heldLower(state, half - factor * atr);
  return { upper, lower, direction: directionAfter(state, bar.close, upper, lower) };
}

/** One of the two trend lines, which breaks rather than joins across the bars it has no value for. */
function trendPlot(settings: SettingValues, styleId: string, title: string, color: string): IndicatorPlot {
  const look = { title, color, width: PLOT_WIDTH };
  return { ...linePlotSetting(settings, styleId, look), gaps: 'break' };
}

/**
 * Pine's `ta.supertrend`: the band that trails the price a multiple of the average true range away from it,
 * tightened as the trend runs and flipped over the price when a bar closes through it. The state stays as of
 * the last closed bar, so a tick draws its own band without moving the bands or the direction after it.
 */
export class SupertrendIndicator extends BarByBarIndicator {
  private factor = DEFAULT_FACTOR;
  private atr: ClosedAverage = closedAverageOf('RMA', DEFAULT_ATR_LENGTH);
  private previousClose: number | null = null;
  private state: SupertrendState = NO_BANDS;

  /** The bars of its own timeframe the average needs before its first value is right: three of its windows. */
  warmupBars(settings: SettingValues): number {
    return numberSetting(settings, ATR_LENGTH_INPUT, DEFAULT_ATR_LENGTH) * SEED_WARMUP_WINDOWS;
  }

  protected reset(settings: SettingValues): void {
    this.factor = numberSetting(settings, FACTOR_INPUT, DEFAULT_FACTOR);
    this.atr = closedAverageOf('RMA', numberSetting(settings, ATR_LENGTH_INPUT, DEFAULT_ATR_LENGTH));
    this.previousClose = null;
    this.state = NO_BANDS;
  }

  /**
   * The band the bar trails: the lower one while the trend is up, the upper one while it is down. Nothing
   * draws while the average still has no value to place either band with.
   */
  protected valuesAt(bar: RenderBar): readonly (number | null)[] {
    const atr = this.atr.valueWith(trueRangeOf(bar, this.previousClose));
    if (atr === null) {
      return NO_VALUES;
    }
    const step = supertrendStep(this.state, bar, atr, this.factor);
    if (step.direction === UP_TREND) {
      return [step.lower, null];
    }
    return [null, step.upper];
  }

  /** A closed bar moves the average on and leaves the bands the next bar reads its own against. */
  protected commit(bar: RenderBar): void {
    const range = trueRangeOf(bar, this.previousClose);
    const atr = this.atr.valueWith(range);
    if (atr !== null) {
      const step = supertrendStep(this.state, bar, atr, this.factor);
      this.state = { ...step, close: bar.close };
    }
    this.atr.commit(range);
    this.previousClose = bar.close;
  }

  protected frameStyle(settings: SettingValues): Omit<IndicatorFrame, 'bars'> {
    return {
      plots: [
        trendPlot(settings, UP_TREND_STYLE, UP_TREND_TITLE, UP_TREND_COLOR),
        trendPlot(settings, DOWN_TREND_STYLE, DOWN_TREND_TITLE, DOWN_TREND_COLOR),
      ],
    };
  }
}
