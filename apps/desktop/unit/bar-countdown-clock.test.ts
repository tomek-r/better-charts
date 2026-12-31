import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { BarCountdownClock } from '../src/features/chart/engine/barCountdown/barCountdownClock';
import { BrokerTime } from '../src/features/chart/engine/brokerTime/brokerTime';

const SYMBOL = 'XBRUSD';
const SESSION = 'session-1';
const TIMEFRAME = 'M5';
const BAR_START_MS = Date.UTC(2026, 0, 5, 12);
const BAR_TIME_SECONDS = BAR_START_MS / 1000;
/** How long an M5 bar runs, in seconds, which is also the gap between two bars. */
const BAR_SPAN_SECONDS = 300;
const TICK_GAP_MS = 1_000;

/** A countdown whose market reported its server time `offsetMs` into the bar, with no live tick. */
function openMarketClockAt(offsetMs: number): BarCountdownClock {
  const brokerTime = new BrokerTime();
  brokerTime.setConnection('connected', SESSION);
  brokerTime.setOpenMarketClock({ symbol: SYMBOL, timeMs: BAR_START_MS + offsetMs });
  return new BarCountdownClock(brokerTime);
}

/** A countdown whose only anchor is a live tick `offsetMs` into the bar, its market reported closed. */
function liveTickClockAt(offsetMs: number): BarCountdownClock {
  const brokerTime = new BrokerTime();
  brokerTime.setConnection('connected', SESSION);
  // The connect-time snapshot may be a closed market's cached tick, so a live tick needs a newer one.
  brokerTime.acceptQuote({ symbol: SYMBOL, timeMs: BAR_START_MS + offsetMs - TICK_GAP_MS });
  brokerTime.acceptQuote({ symbol: SYMBOL, timeMs: BAR_START_MS + offsetMs });
  return new BarCountdownClock(brokerTime);
}

/** Asserts the countdown shows nothing for a bar starting at `barTime` and asks for no wake-up. */
function expectNoCountdown(clock: BarCountdownClock, barTime: number | undefined): void {
  expect(clock.text(SYMBOL, barTime, TIMEFRAME)).toBe('');
  expect(clock.nextTickDelayMs(SYMBOL, barTime, TIMEFRAME)).toBeNull();
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

test('an open market counts the bar down from its server time', () => {
  const clock = openMarketClockAt(60_000);
  expect(clock.text(SYMBOL, BAR_TIME_SECONDS, TIMEFRAME)).toBe('04:00');
});

test('a rolling countdown of an open market runs on into the next bar and wakes on the next second', () => {
  const clock = openMarketClockAt(299_000);
  vi.advanceTimersByTime(7_500);
  expect(clock.text(SYMBOL, BAR_TIME_SECONDS, TIMEFRAME)).toBe('04:54');
  expect(clock.nextTickDelayMs(SYMBOL, BAR_TIME_SECONDS, TIMEFRAME)).toBe(520);
});

test('a rolling countdown of a closed market stops once its tick is older than the grace', () => {
  const clock = liveTickClockAt(299_500);
  vi.advanceTimersByTime(5_000);
  expect(clock.text(SYMBOL, BAR_TIME_SECONDS, TIMEFRAME)).toBe('04:56');
  vi.advanceTimersByTime(1);
  expect(clock.text(SYMBOL, BAR_TIME_SECONDS, TIMEFRAME)).toBe('');
  expect(clock.nextTickDelayMs(SYMBOL, BAR_TIME_SECONDS, TIMEFRAME)).toBeNull();
});

test('a rolling countdown of a closed market wakes for its expiry', () => {
  const clock = liveTickClockAt(299_500);
  vi.advanceTimersByTime(4_700);
  expect(clock.nextTickDelayMs(SYMBOL, BAR_TIME_SECONDS, TIMEFRAME)).toBe(320);
});

test('a bar still running has no expiry to wake for', () => {
  const clock = liveTickClockAt(10_250);
  vi.advanceTimersByTime(4_900);
  expect(clock.nextTickDelayMs(SYMBOL, BAR_TIME_SECONDS, TIMEFRAME)).toBe(870);
});

test('a bar still running counts down from a tick older than the rollover grace', () => {
  const clock = liveTickClockAt(10_000);
  vi.advanceTimersByTime(20_000);
  expect(clock.text(SYMBOL, BAR_TIME_SECONDS, TIMEFRAME)).toBe('04:30');
});

test('an unknown broker time counts down nothing', () => {
  const brokerTime = new BrokerTime();
  brokerTime.setConnection('connected', SESSION);
  expectNoCountdown(new BarCountdownClock(brokerTime), BAR_TIME_SECONDS);
});

test('an undefined bar time counts down nothing', () => {
  expectNoCountdown(openMarketClockAt(60_000), undefined);
});

test('a bar starting after broker time counts down nothing', () => {
  expectNoCountdown(openMarketClockAt(60_000), BAR_TIME_SECONDS + BAR_SPAN_SECONDS);
});
