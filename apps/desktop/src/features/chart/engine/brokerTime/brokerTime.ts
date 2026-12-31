import type { BridgeState } from '../../../../shared/bridge/types';
import { MS_PER_MINUTE } from '../../../../shared/time/units';

/** A broker tick timestamp for one symbol. */
export interface BrokerQuote {
  symbol: string;
  timeMs: number;
}

/** Broker time for one symbol, counted on from its last live tick or its open market's server time. */
export interface BrokerTimeReading {
  /** Symbol whose feed or market report anchored the clock. */
  symbol: string;
  /** Broker time now: the anchor timestamp plus monotonic elapsed time. */
  nowMs: number;
  /** Age of the anchor: the newest accepted tick or the open market server-time report. */
  ageMs: number;
}

/** A timestamp for one symbol with when it arrived. */
interface ClockAnchor {
  symbol: string;
  timeMs: number;
  /** `performance.now()` at arrival, so elapsed time never depends on the desktop clock. */
  receivedAt: number;
}

/** The tick broker time is counted on from, with when it arrived. */
interface StoredQuote extends ClockAnchor {
  /** Whether this tick is new enough to trust as a live broker clock. */
  live: boolean;
}

function hasUsableTimeMs(quote: BrokerQuote): boolean {
  return Number.isFinite(quote.timeMs) && quote.timeMs > 0;
}

/** The broker time `anchor` has counted to by `now`. */
function countedNowMs(anchor: ClockAnchor, now: number): number {
  return anchor.timeMs + Math.max(0, now - anchor.receivedAt);
}

/**
 * Broker time for the chart, from the last live tick or the open market's server
 * time plus monotonic elapsed time. MT5 candle and tick timestamps share broker
 * time, which can differ from desktop UTC by hours, so the desktop clock is
 * never used here.
 */
export class BrokerTime {
  private connected = false;
  private connectionIdentity = '';
  private quote?: StoredQuote;
  private openMarket?: ClockAnchor;

  /** A dropped connection or a new session invalidates the anchors it was counted on. */
  setConnection(state: BridgeState, identity: string): void {
    if (state !== 'connected' || identity !== this.connectionIdentity) {
      this.clear();
    }
    this.connected = state === 'connected';
    this.connectionIdentity = identity;
  }

  /** Newest tick for a symbol; only a newer timestamp for the same symbol makes broker time live. */
  acceptQuote(quote: BrokerQuote): void {
    // A tick seen while disconnected may be arbitrarily old, so the clock
    // restarts without an anchor; the quote is stored, but not as a live one.
    if (!this.connected) {
      this.clear();
    }
    if (!hasUsableTimeMs(quote)) {
      // An unusable timestamp drops the stored tick, but leaves the open market's clock counting.
      this.quote = undefined;
      return;
    }
    // Repeated cached quotes must not restart the clock. Older ticks cannot
    // extend a candle that has already expired.
    if (this.quote?.symbol === quote.symbol && quote.timeMs <= this.quote.timeMs) {
      return;
    }
    // The initial snapshot may contain a closed market's cached last tick.
    // Only a newer tick for this symbol establishes a live broker clock.
    const live = this.quote?.symbol === quote.symbol;
    this.quote = { symbol: quote.symbol, timeMs: quote.timeMs, receivedAt: performance.now(), live };
  }

  /**
   * The broker's server time for a symbol whose market is open, or undefined when it is not open.
   * Whole-second reports only move the clock forward: one at or before the time already counted to
   * would pull it back.
   */
  setOpenMarketClock(clock: BrokerQuote | undefined): void {
    if (!this.connected) {
      return;
    }
    if (clock === undefined || !hasUsableTimeMs(clock)) {
      this.openMarket = undefined;
      return;
    }
    const now = performance.now();
    if (this.openMarket?.symbol === clock.symbol && clock.timeMs <= countedNowMs(this.openMarket, now)) {
      return;
    }
    this.openMarket = { symbol: clock.symbol, timeMs: clock.timeMs, receivedAt: now };
  }

  /** Whether the open market clock is this symbol's. */
  marketOpen(symbol: string): boolean {
    return this.openMarket?.symbol === symbol;
  }

  /** Broker time now, or null until a live tick anchors it. */
  read(): BrokerTimeReading | null {
    const quote = this.quote;
    if (!quote?.live) {
      return null;
    }
    return this.readingOf(quote);
  }

  /** Broker time for `symbol`: its live tick when it has one, else its open market clock, else null. */
  readFor(symbol: string): BrokerTimeReading | null {
    const live = this.read();
    if (live?.symbol === symbol) {
      return live;
    }
    const openMarket = this.openMarket;
    if (openMarket?.symbol !== symbol) {
      return null;
    }
    return this.readingOf(openMarket);
  }

  clear(): void {
    this.quote = undefined;
    this.openMarket = undefined;
  }

  /** Broker time as UTC now, or null while no live tick makes broker time known. */
  utcNowMs(brokerUtcOffsetMinutes: number): number | null {
    const reading = this.read();
    if (!reading) {
      return null;
    }
    return reading.nowMs - brokerUtcOffsetMinutes * MS_PER_MINUTE;
  }

  private readingOf(anchor: ClockAnchor): BrokerTimeReading {
    const ageMs = Math.max(0, performance.now() - anchor.receivedAt);
    return { symbol: anchor.symbol, nowMs: anchor.timeMs + ageMs, ageMs };
  }
}
