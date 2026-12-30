import { palette } from '../../../../shared/theme/palette';
import type { QuoteSide } from '../quotes/drawnQuote';

/** Label styling; values are CSS colours resolved at draw time. */
export interface BarCountdownOptions {
  textColor: string;
  backColor: string;
  /** Whether the tag is drawn at all: a chart whose Countdown setting is off draws none, and runs no timer. */
  shown: boolean;
}

export const barCountdownDefaultOptions: BarCountdownOptions = {
  get textColor(): string {
    return palette.text;
  },
  get backColor(): string {
    return palette.down;
  },
  shown: true,
};

/**
 * Everything the countdown derives its tag from, all in chart units: broker
 * seconds and prices. The owning controller already tracks each field, so it
 * mirrors them in whenever one changes and never reads the object back. The
 * primitive copies what it needs, which lets the owner reuse one object.
 */
export interface BarCountdownState {
  /** Symbol whose bars the countdown belongs to. */
  symbol: string;
  /** MT5 timeframe code, including calendar-based MN1. */
  timeframe: string;
  /** Open time of the newest real bar, in broker seconds. */
  barTimeSeconds?: number;
  /** The ticks the newest bar groups, which an N-tick interval counts its tag down from. */
  newestBarTicks?: number;
  /** Price span (high - low) of the newest bar, which a range interval counts its tag down from. */
  newestBarSpan?: number;
  /** The symbol's strictly positive tick size in price units, used to measure a range bar's span in ticks. */
  tickSize?: number;
  /** The Bid price, whose axis tag keeps its own price unless `anchorSide` names the last price. */
  anchorPrice?: number;
  /** The other side of the spread, so the countdown knows where the Ask tag is stacked. */
  askPrice?: number;
  /** The Last Price while its tag is drawn, so the countdown knows where its tag is stacked. */
  lastPrice?: number;
  /**
   * Which axis tag keeps its own price while the others stack around it; the Bid until the owner
   * says the last price.
   */
  anchorSide?: QuoteSide;
  connected: boolean;
  /** History or timeframe load in flight: hide rather than show stale time. */
  suspended: boolean;
  /**
   * Whether the bars are a chart type's own bricks or lines. They close when the move that draws them happens,
   * not at a time on the clock, so there is nothing to count down to.
   */
  chartTypeBars: boolean;
}
