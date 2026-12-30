import type { BridgeState } from '../../../../shared/bridge/types';
import type { BarCountdownPrimitive } from './barCountdownPrimitive';
import type { BarCountdownState } from './barCountdownOptions';
import { DEFAULT_TIMEFRAME } from '../../../../shared/bridge/timeframes';
import type { QuoteSide } from '../quotes/drawnQuote';

/**
 * The live inputs the countdown mirrors, read at each sync so the controller
 * keeps the single copy of each one.
 */
export interface CountdownInputs {
  symbol(): string;
  timeframe(): string;
  barTimeSeconds(): number | undefined;
  bid(): number | undefined;
  ask(): number | undefined;
  /** The Last Price while its tag is drawn, so the countdown knows where its tag is stacked. */
  last(): number | undefined;
  /** Which axis tag keeps its own price while the others stack around it. */
  anchorSide(): QuoteSide;
  /** The ticks the newest bar groups, which an N-tick interval counts its tag down from. */
  newestBarTicks(): number | undefined;
  /** Price span (high - low) of the newest bar, which a range interval counts its tag down from. */
  newestBarSpan(): number | undefined;
  /** The symbol's strictly positive tick size in price units, used to measure a range bar's span in ticks. */
  tickSize(): number | undefined;
  /** Whether the chart draws a chart type's bars, which close on a price move rather than at a time. */
  chartTypeBars(): boolean;
}

/**
 * Owns the countdown's state: the mirrored chart inputs, plus the primitive that
 * paints the axis tag and reads the chart's broker time.
 *
 * Every input has exactly one owner, and this object is the one place that
 * collects them, because the tag silently goes stale if any caller forgets to
 * push an update after changing one.
 *
 * `setPending` syncs itself, but `setConnection` only records. Its caller
 * writes the connection flag, then the chrome that labels it, and syncs once
 * afterwards, so the tag never repaints from a half-updated connection state.
 * Calling it without syncing leaves the state saying disconnected while the
 * chrome says connected, and the tag renders blank.
 *
 * The primitive stays with the controller for attach and detach, and is handed
 * in here only to be updated.
 */
export class CountdownController {
  private readonly state: BarCountdownState = {
    symbol: '',
    timeframe: DEFAULT_TIMEFRAME,
    connected: false,
    suspended: false,
    chartTypeBars: false,
  };

  constructor(
    private readonly primitive: BarCountdownPrimitive,
    private readonly inputs: CountdownInputs,
  ) {}

  setPending(pending: boolean): void {
    this.state.suspended = pending;
    this.sync();
  }

  /** Whether the tag is drawn: what the Countdown setting asks of the chart. */
  setShown(shown: boolean): void {
    if (shown !== this.primitive.shown()) {
      this.primitive.applyOptions({ shown });
    }
  }

  /** Whether the tag is drawn right now, which the dev test hook reads back. */
  shown(): boolean {
    return this.primitive.shown();
  }

  setConnection(state: BridgeState): void {
    this.state.connected = state === 'connected';
  }

  /** Mirrors every input into the countdown state and repaints the axis tag. */
  sync(): void {
    const state = this.state;
    state.symbol = this.inputs.symbol();
    state.timeframe = this.inputs.timeframe();
    state.barTimeSeconds = this.inputs.barTimeSeconds();
    state.anchorPrice = this.inputs.bid();
    state.askPrice = this.inputs.ask();
    state.lastPrice = this.inputs.last();
    state.anchorSide = this.inputs.anchorSide();
    state.newestBarTicks = this.inputs.newestBarTicks();
    state.newestBarSpan = this.inputs.newestBarSpan();
    state.tickSize = this.inputs.tickSize();
    state.chartTypeBars = this.inputs.chartTypeBars();
    this.primitive.update(state);
  }
}
