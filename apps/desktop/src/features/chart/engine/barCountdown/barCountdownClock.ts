import { timeframeBarOffset, timeframeBarTime } from '../../../../shared/bridge/timeframes';
import type { BrokerTime } from '../brokerTime/brokerTime';

/**
 * Land the wake-up just past a second boundary. Timers run at or after their
 * delay and `remaining` is float, so an exact boundary can still read as the
 * previous second and burn a wake-up rescheduling itself.
 */
const BOUNDARY_GUARD_MS = 20;

/**
 * How long the countdown may run past the newest bar's close without a new
 * tick while the market is not open. MT5 confirms a new bar with its first
 * tick, so a live feed covers this within milliseconds; outside market hours
 * a quiet feed must not keep a countdown on screen for a bar that may never
 * have opened.
 */
const ROLLOVER_GRACE_MS = 5_000;

interface BarCountdownReading {
  /** Broker time now: the anchor timestamp plus monotonic elapsed time. */
  nowMs: number;
  /** Time left in the bar being counted down; never zero. */
  remainingMs: number;
  /** True while counting a bar the broker has not confirmed with a tick yet. */
  rolling: boolean;
  /** Age of the newest accepted tick or open market server-time report. */
  ageMs: number;
}

/** The time left in the newest bar, counted on the chart's broker time. */
export class BarCountdownClock {
  constructor(private readonly brokerTime: BrokerTime) {}

  text(symbol: string, barTime: number | undefined, timeframe: string): string {
    const reading = this.read(symbol, barTime, timeframe);
    if (!reading) {
      return '';
    }
    const seconds = Math.ceil(reading.remainingMs / 1000);
    const pad = (value: number) => value.toString().padStart(2, '0');
    const minutes = pad(Math.floor((seconds % 3600) / 60));
    const tail = `${minutes}:${pad(seconds % 60)}`;
    return seconds >= 3600 ? `${pad(Math.floor(seconds / 3600))}:${tail}` : tail;
  }

  /**
   * Milliseconds until `text()` next changes, or null while it would stay
   * empty. The label flips on whole seconds of broker time, and a rolling
   * countdown may also expire, so the caller wakes at the earliest of those and
   * then asks again from the clock it reads at that moment. A repeating
   * interval carries its own scheduling error and slips out of phase with the
   * broker within minutes, which shows up as a countdown that skips or lags a
   * second.
   */
  nextTickDelayMs(symbol: string, barTime: number | undefined, timeframe: string): number | null {
    const reading = this.read(symbol, barTime, timeframe);
    if (!reading) {
      return null;
    }
    const delays = [1000 - (reading.nowMs % 1000), reading.remainingMs];
    if (reading.rolling && !this.brokerTime.marketOpen(symbol)) {
      delays.push(ROLLOVER_GRACE_MS - reading.ageMs);
    }
    return Math.min(...delays) + BOUNDARY_GUARD_MS;
  }

  private read(symbol: string, barTime: number | undefined, timeframe: string): BarCountdownReading | null {
    const reading = this.brokerTime.readFor(symbol);
    if (!reading || barTime === undefined) {
      return null;
    }
    const { nowMs, ageMs } = reading;
    const startMs = barTime * 1000;
    if (nowMs < startMs) {
      return null;
    }
    // Past the newest bar's close the countdown continues into the bar the
    // broker has not confirmed yet, so the tag rolls over instead of blinking
    // off at every bar close; an open market never expires, and otherwise the
    // grace keeps a stale feed from counting down a bar that never opened.
    const rolled = Math.floor(timeframeBarOffset(timeframe, barTime, nowMs / 1000));
    if (rolled > 0 && !this.brokerTime.marketOpen(symbol) && ageMs > ROLLOVER_GRACE_MS) {
      return null;
    }
    return {
      nowMs,
      remainingMs: timeframeBarTime(timeframe, barTime, rolled + 1) * 1000 - nowMs,
      rolling: rolled > 0,
      ageMs,
    };
  }
}
