import type { RenderBar } from '../../chart/engine/bars/renderBar';
import type { IndicatorFrame, IndicatorPlot } from '../../chart/engine/indicators/indicatorFrame';
import type { SettingValues } from '../../chart/engine/settings/settingInputs';
import { BarByBarIndicator } from '../barByBarIndicator';
import { WilderClosedAverage } from '../closedAverage';
import { linePlotSetting, numberSetting } from '../indicatorSettingValues';
import { trueRangeOf } from '../trueRange';

export const DI_LENGTH_INPUT = 'diLength';
export const ADX_SMOOTHING_INPUT = 'adxSmoothing';
export const ADX_STYLE = 'adx';
export const PLUS_DI_STYLE = 'plusDi';
export const MINUS_DI_STYLE = 'minusDi';
export const DEFAULT_DI_LENGTH = 14;
export const DEFAULT_ADX_SMOOTHING = 14;
export const DEFAULT_ADX_COLOR = '#F44336';
export const DEFAULT_PLUS_DI_COLOR = '#2962FF';
export const DEFAULT_MINUS_DI_COLOR = '#FF6D00';
export const ADX_PRECISION = 2;

const ADX_TITLE = 'ADX';
const PLUS_DI_TITLE = '+DI';
const MINUS_DI_TITLE = '-DI';
const PLOT_WIDTH = 1;
const NO_VALUES = [null, null, null] as const;
/** Each mean leans on its own seed, so this many windows of its input smooth that seed's bias away. */
const SEED_WARMUP_WINDOWS = 3;

/** The two lengths the settings name, which `warmupBars` and `reset` both read. */
interface AdxLengths {
  readonly di: number;
  readonly smoothing: number;
}

/** The prices of the bar before, which the next bar's moves and true range measure from. */
interface BarPrices {
  readonly high: number;
  readonly low: number;
  readonly close: number;
}

/** The directional parts of one bar and the true range it travelled. */
interface DirectionalMoves {
  readonly plus: number;
  readonly minus: number;
  readonly trueRange: number;
}

/** The two directional indicators of a bar and the DX measured between them. */
interface DirectionalValues {
  readonly plusDi: number;
  readonly minusDi: number;
  readonly dx: number;
}

function adxLengthsOf(settings: SettingValues): AdxLengths {
  return {
    di: numberSetting(settings, DI_LENGTH_INPUT, DEFAULT_DI_LENGTH),
    smoothing: numberSetting(settings, ADX_SMOOTHING_INPUT, DEFAULT_ADX_SMOOTHING),
  };
}

function pricesOf(bar: RenderBar): BarPrices {
  return { high: bar.high, low: bar.low, close: bar.close };
}

/**
 * Wilder's directional moves of a bar: the larger of the rise off the high before it and the fall off the low
 * before it counts, and neither counts when it is no move at all.
 */
function movesOf(bar: RenderBar, previous: BarPrices): DirectionalMoves {
  const upMove = bar.high - previous.high;
  const downMove = previous.low - bar.low;
  return {
    plus: upMove > downMove && upMove > 0 ? upMove : 0,
    minus: downMove > upMove && downMove > 0 ? downMove : 0,
    trueRange: trueRangeOf(bar, previous.close),
  };
}

/** The two directional indicators of the smoothed moves, and the DX between them, once all three have a value. */
function directionalOf(trueRange: number, plus: number, minus: number): DirectionalValues {
  const plusDi = trueRange === 0 ? 0 : (100 * plus) / trueRange;
  const minusDi = trueRange === 0 ? 0 : (100 * minus) / trueRange;
  const sum = plusDi + minusDi;
  return { plusDi, minusDi, dx: sum === 0 ? 0 : (100 * Math.abs(plusDi - minusDi)) / sum };
}

/** One of the three lines the ADX draws, titled the way the legend names it. */
function directionPlot(settings: SettingValues, style: string, title: string, color: string): IndicatorPlot {
  return linePlotSetting(settings, style, { title, color, width: PLOT_WIDTH });
}

/**
 * Wilder's Average Directional Index: the true range and the two directional moves are averaged apart, those
 * averages give the two directional indicators, and the ADX smooths how far apart they sit. The state stays
 * as of the last closed bar, so a tick reads its own bar without moving any of the four means on.
 */
export class AdxIndicator extends BarByBarIndicator {
  private trueRangeAverage = new WilderClosedAverage(DEFAULT_DI_LENGTH);
  private plusAverage = new WilderClosedAverage(DEFAULT_DI_LENGTH);
  private minusAverage = new WilderClosedAverage(DEFAULT_DI_LENGTH);
  private dxAverage = new WilderClosedAverage(DEFAULT_ADX_SMOOTHING);
  private previousBar: BarPrices | null = null;

  /** The bars of its own timeframe the chain of means needs: the directional seed, then the DX and the ADX. */
  warmupBars(settings: SettingValues): number {
    const lengths = adxLengthsOf(settings);
    return (lengths.di + lengths.smoothing) * SEED_WARMUP_WINDOWS;
  }

  protected reset(settings: SettingValues): void {
    const lengths = adxLengthsOf(settings);
    this.trueRangeAverage = new WilderClosedAverage(lengths.di);
    this.plusAverage = new WilderClosedAverage(lengths.di);
    this.minusAverage = new WilderClosedAverage(lengths.di);
    this.dxAverage = new WilderClosedAverage(lengths.smoothing);
    this.previousBar = null;
  }

  protected valuesAt(bar: RenderBar): readonly (number | null)[] {
    const direction = this.directionOf(bar);
    if (direction === null) {
      return NO_VALUES;
    }
    return [this.dxAverage.valueWith(direction.dx), direction.plusDi, direction.minusDi];
  }

  /** The four means move on to a bar that closed, whose prices the next bar's moves measure from. */
  protected commit(bar: RenderBar): void {
    const moves = this.movesAt(bar);
    if (moves === null) {
      this.previousBar = pricesOf(bar);
      return;
    }
    // The DX reads the three directional means before they take this bar in.
    const direction = this.directionalAt(moves);
    this.trueRangeAverage.commit(moves.trueRange);
    this.plusAverage.commit(moves.plus);
    this.minusAverage.commit(moves.minus);
    if (direction !== null) {
      this.dxAverage.commit(direction.dx);
    }
    this.previousBar = pricesOf(bar);
  }

  protected frameStyle(settings: SettingValues): Omit<IndicatorFrame, 'bars'> {
    return {
      plots: [
        directionPlot(settings, ADX_STYLE, ADX_TITLE, DEFAULT_ADX_COLOR),
        directionPlot(settings, PLUS_DI_STYLE, PLUS_DI_TITLE, DEFAULT_PLUS_DI_COLOR),
        directionPlot(settings, MINUS_DI_STYLE, MINUS_DI_TITLE, DEFAULT_MINUS_DI_COLOR),
      ],
      precision: ADX_PRECISION,
    };
  }

  /** The directional indicators of a bar and the DX between them, or nothing while the three means fill. */
  private directionOf(bar: RenderBar): DirectionalValues | null {
    const moves = this.movesAt(bar);
    return moves === null ? null : this.directionalAt(moves);
  }

  /** The directional moves of a bar against the one before it, or nothing for the bar that opens the series. */
  private movesAt(bar: RenderBar): DirectionalMoves | null {
    return this.previousBar === null ? null : movesOf(bar, this.previousBar);
  }

  /** The directional indicators the moves give once the three means have a value. */
  private directionalAt(moves: DirectionalMoves): DirectionalValues | null {
    const trueRange = this.trueRangeAverage.valueWith(moves.trueRange);
    const plus = this.plusAverage.valueWith(moves.plus);
    const minus = this.minusAverage.valueWith(moves.minus);
    if (trueRange === null || plus === null || minus === null) {
      return null;
    }
    return directionalOf(trueRange, plus, minus);
  }
}
