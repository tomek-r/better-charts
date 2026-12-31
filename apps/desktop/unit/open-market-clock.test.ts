import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { BrokerTime } from '../src/features/chart/engine/brokerTime/brokerTime';
import { openMarketClockOf } from '../src/features/chart/engine/legend/marketStatus';
import type { MarketSessionStatus } from '../src/shared/bridge/types';

const SYMBOL = 'XBRUSD';
const OTHER_SYMBOL = 'EURUSD';
const SESSION = 'session-1';
const BROKER_OFFSET_MINUTES = 180;
const SERVER_MS = Date.UTC(2026, 0, 5, 12);
const LIVE_TICK_MS = SERVER_MS + 1_000;
/** Anchors arrive on a non-zero fake clock, so a zero age is never mistaken for an unanchored clock. */
const STARTUP_MS = 1_000;
const UNUSABLE_TIMES_MS = [Number.NaN, Number.POSITIVE_INFINITY, 0];

const OPEN_SESSION: MarketSessionStatus = {
  symbol: SYMBOL,
  isOpen: true,
  tradeMode: 4,
  serverTimeMs: SERVER_MS,
};

/** A connected broker time with no anchor yet. */
function connectedBrokerTime(): BrokerTime {
  const brokerTime = new BrokerTime();
  brokerTime.setConnection('connected', SESSION);
  return brokerTime;
}

/** A connected broker time whose market has just reported `SERVER_MS` as its server time. */
function openMarketBrokerTime(): BrokerTime {
  const brokerTime = connectedBrokerTime();
  brokerTime.setOpenMarketClock({ symbol: SYMBOL, timeMs: SERVER_MS });
  return brokerTime;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.advanceTimersByTime(STARTUP_MS);
});

afterEach(() => {
  vi.useRealTimers();
});

test('an open market counts on from its server time, unseen by read() and utcNowMs()', () => {
  const brokerTime = openMarketBrokerTime();
  vi.advanceTimersByTime(3_000);
  expect(brokerTime.readFor(SYMBOL)).toEqual({ symbol: SYMBOL, nowMs: SERVER_MS + 3_000, ageMs: 3_000 });
  expect(brokerTime.read()).toBeNull();
  expect(brokerTime.utcNowMs(BROKER_OFFSET_MINUTES)).toBeNull();
  expect(brokerTime.marketOpen(SYMBOL)).toBe(true);
  expect(brokerTime.marketOpen(OTHER_SYMBOL)).toBe(false);
});

test('an open market report at or behind the counted time leaves the clock where it is', () => {
  const brokerTime = openMarketBrokerTime();
  vi.advanceTimersByTime(2_500);
  const counted = { symbol: SYMBOL, nowMs: SERVER_MS + 2_500, ageMs: 2_500 };
  brokerTime.setOpenMarketClock({ symbol: SYMBOL, timeMs: SERVER_MS + 2_000 });
  expect(brokerTime.readFor(SYMBOL)).toEqual(counted);
  brokerTime.setOpenMarketClock({ symbol: SYMBOL, timeMs: SERVER_MS + 2_500 });
  expect(brokerTime.readFor(SYMBOL)).toEqual(counted);
  brokerTime.setOpenMarketClock({ symbol: SYMBOL, timeMs: SERVER_MS + 3_000 });
  expect(brokerTime.readFor(SYMBOL)).toEqual({ symbol: SYMBOL, nowMs: SERVER_MS + 3_000, ageMs: 0 });
});

test('a live tick wins over the open market clock', () => {
  const brokerTime = connectedBrokerTime();
  brokerTime.acceptQuote({ symbol: SYMBOL, timeMs: SERVER_MS });
  brokerTime.acceptQuote({ symbol: SYMBOL, timeMs: LIVE_TICK_MS });
  brokerTime.setOpenMarketClock({ symbol: SYMBOL, timeMs: LIVE_TICK_MS + 5_000 });
  vi.advanceTimersByTime(2_000);
  expect(brokerTime.readFor(SYMBOL)).toEqual({ symbol: SYMBOL, nowMs: LIVE_TICK_MS + 2_000, ageMs: 2_000 });
});

test('a report for another symbol replaces the open market clock', () => {
  const brokerTime = openMarketBrokerTime();
  brokerTime.setOpenMarketClock({ symbol: OTHER_SYMBOL, timeMs: SERVER_MS });
  expect(brokerTime.readFor(OTHER_SYMBOL)).not.toBeNull();
  expect(brokerTime.readFor(SYMBOL)).toBeNull();
  expect(brokerTime.marketOpen(SYMBOL)).toBe(false);
});

test('an unusable open market report leaves the symbol closed', () => {
  const brokerTime = connectedBrokerTime();
  for (const timeMs of UNUSABLE_TIMES_MS) {
    brokerTime.setOpenMarketClock({ symbol: SYMBOL, timeMs: SERVER_MS });
    expect(brokerTime.marketOpen(SYMBOL)).toBe(true);
    brokerTime.setOpenMarketClock({ symbol: SYMBOL, timeMs });
    expect(brokerTime.readFor(SYMBOL)).toBeNull();
    expect(brokerTime.marketOpen(SYMBOL)).toBe(false);
  }
});

test('a withdrawn open market report leaves the symbol closed', () => {
  const brokerTime = openMarketBrokerTime();
  brokerTime.setOpenMarketClock(undefined);
  expect(brokerTime.readFor(SYMBOL)).toBeNull();
  expect(brokerTime.marketOpen(SYMBOL)).toBe(false);
});

test('a dropped connection clears the open market clock', () => {
  const brokerTime = openMarketBrokerTime();
  brokerTime.setConnection('disconnected', SESSION);
  expect(brokerTime.readFor(SYMBOL)).toBeNull();
  expect(brokerTime.marketOpen(SYMBOL)).toBe(false);
});

test('an open market report while disconnected is ignored', () => {
  const brokerTime = connectedBrokerTime();
  brokerTime.setConnection('disconnected', SESSION);
  brokerTime.setOpenMarketClock({ symbol: SYMBOL, timeMs: SERVER_MS });
  expect(brokerTime.readFor(SYMBOL)).toBeNull();
  expect(brokerTime.marketOpen(SYMBOL)).toBe(false);
});

test('a quote with an unusable time leaves the open market clock counting', () => {
  const brokerTime = openMarketBrokerTime();
  vi.advanceTimersByTime(1_500);
  brokerTime.acceptQuote({ symbol: SYMBOL, timeMs: Number.NaN });
  expect(brokerTime.marketOpen(SYMBOL)).toBe(true);
  expect(brokerTime.readFor(SYMBOL)).toEqual({ symbol: SYMBOL, nowMs: SERVER_MS + 1_500, ageMs: 1_500 });
});

test('an open market status reports its session symbol and server time', () => {
  expect(openMarketClockOf('open', OPEN_SESSION)).toEqual({ symbol: SYMBOL, timeMs: SERVER_MS });
});

test('a closed or unknown market status reports no clock', () => {
  expect(openMarketClockOf('closed', OPEN_SESSION)).toBeUndefined();
  expect(openMarketClockOf('unknown', OPEN_SESSION)).toBeUndefined();
});

test('an open market status without a session reports no clock', () => {
  expect(openMarketClockOf('open', undefined)).toBeUndefined();
});
