import type { Candle } from '../../../../shared/bridge/types';
import { INITIAL_HISTORY_SYNC_TIMEOUT_MS } from '../../../../shared/bridge/config';
import { MS_PER_SECOND } from '../../../../shared/time/units';
import { toRenderBar } from '../bars/renderBar';
import type { IndicatorSeriesAnswer, IndicatorSeriesSource } from '../indicators/indicatorSeriesSource';
import { brokerDayStartSeconds } from './legendValues';

const DAILY_TIMEFRAME = 'D1';
const DAILY_BARS = 1;

/** Keys are 1–64 characters of `[A-Za-z0-9_:-]` and carry no symbol, so one counter serves every read. */
const KEY_PREFIX = 'previousdayclose:';

interface HeldRead {
  readonly symbol: string;
  readonly dayStartSeconds: number;
  readonly close: number | null;
}

const NOTHING_HELD: HeldRead = {
  symbol: '',
  dayStartSeconds: Number.NaN,
  close: null,
};

/**
 * The close of the last finished daily candle before a broker day, read from the host for charts whose own
 * bars rarely reach back to the previous day. Kept per symbol and day; every ask retries after the sync
 * timeout, so a refused or unanswered read asks again until it is answered.
 */
export class PreviousDailyClose {
  private held: HeldRead = NOTHING_HELD;
  private activeKey = '';
  private nextReadId = 0;
  private unsubscribe: (() => void) | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private destroyed = false;

  constructor(
    private readonly source: IndicatorSeriesSource,
    private readonly changed: () => void,
  ) {}

  /** The held close for `symbol`'s broker day of `barTimeSeconds`, or null while it is being read. */
  closeBefore(symbol: string, barTimeSeconds: number): number | null {
    if (this.destroyed) {
      return null;
    }
    const dayStartSeconds = brokerDayStartSeconds(barTimeSeconds);
    if (symbol !== this.held.symbol || dayStartSeconds !== this.held.dayStartSeconds) {
      this.startRead(symbol, dayStartSeconds);
    }
    return this.held.close;
  }

  /** Stops the read in flight and forgets what was held. */
  release(): void {
    this.stopRead();
    this.held = NOTHING_HELD;
  }

  /** Releases the read for good: later bars no longer start another. */
  destroy(): void {
    this.release();
    this.destroyed = true;
  }

  private startRead(symbol: string, dayStartSeconds: number): void {
    this.stopRead();
    this.held = { symbol, dayStartSeconds, close: null };
    const key = `${KEY_PREFIX}${(this.nextReadId += 1)}`;
    const beforeMs = dayStartSeconds * MS_PER_SECOND;
    this.activeKey = key;
    // Subscribed before the request, so an answer the host hands back inside it is heard.
    this.unsubscribe = this.source.subscribe(key, (answer) => this.onAnswer(key, beforeMs, answer));
    this.ask(key, symbol, beforeMs);
  }

  /** Schedules the next ask before asking, so an answer inside the request cancels it. */
  private ask(key: string, symbol: string, beforeMs: number): void {
    this.scheduleRetry(key, symbol, beforeMs);
    this.source.request({ key, symbol, timeframe: DAILY_TIMEFRAME, bars: DAILY_BARS, beforeMs });
  }

  private onAnswer(key: string, beforeMs: number, answer: IndicatorSeriesAnswer): void {
    // An answer for a read no longer owed is stale.
    if (key !== this.activeKey) {
      return;
    }
    // A refused or mis-anchored answer changes nothing; the retry scheduled at the ask asks again.
    if (answer.kind !== 'page' || answer.beforeMs !== beforeMs) {
      return;
    }
    this.settle(previousCloseOf(answer.candles));
    if (this.held.close !== null) {
      this.changed();
    }
  }

  /** Holds `close`, which is null when the day before has no valid candle; either way the asking stops. */
  private settle(close: number | null): void {
    this.stopRead();
    this.held = { ...this.held, close };
  }

  private scheduleRetry(key: string, symbol: string, beforeMs: number): void {
    this.clearRetry();
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (key !== this.activeKey) {
        return;
      }
      this.ask(key, symbol, beforeMs);
    }, INITIAL_HISTORY_SYNC_TIMEOUT_MS);
  }

  private stopRead(): void {
    this.clearRetry();
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.activeKey = '';
  }

  private clearRetry(): void {
    if (this.retryTimer === null) {
      return;
    }
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }
}

/** The newest candle's close through the render barrier, or null when there is no valid one. */
function previousCloseOf(candles: readonly Candle[]): number | null {
  const newest = candles[candles.length - 1];
  if (newest === undefined) {
    return null;
  }
  const bar = toRenderBar(newest);
  return bar === null ? null : bar.close;
}
