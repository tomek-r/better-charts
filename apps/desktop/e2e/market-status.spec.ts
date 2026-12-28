import { expect, test } from '@playwright/test';
import type { BridgeState, MarketSessionStatus } from '../src/shared/bridge/types';
import {
  isStaleMarketQuote,
  marketStatusLabel,
  marketStatusOf,
  STALE_MARKET_QUOTE_MS,
} from '../src/features/chart/engine/legend/marketStatus';

/** The verdict and wording of the legend's market dot. Pure Node. */

const SERVER_TIME_MS = 1_770_000_000_000;

/** A session report for EURUSD, as the EA's heartbeat carries it; `overrides` adjusts one field. */
function report(overrides: Partial<MarketSessionStatus> = {}): MarketSessionStatus {
  return { symbol: 'EURUSD', isOpen: true, tradeMode: 4, serverTimeMs: SERVER_TIME_MS, ...overrides };
}

test('an open report for the shown symbol reads as open', () => {
  const status = marketStatusOf({ bridgeState: 'connected', session: report(), shownSymbol: 'EURUSD' });
  expect(status).toBe('open');
});

test('a closed report for the shown symbol reads as closed', () => {
  const status = marketStatusOf({
    bridgeState: 'connected',
    session: report({ isOpen: false }),
    shownSymbol: 'EURUSD',
  });
  expect(status).toBe('closed');
});

test('a disconnected bridge leaves the status unknown, whatever it last reported', () => {
  const status = marketStatusOf({ bridgeState: 'disconnected', session: report(), shownSymbol: 'EURUSD' });
  expect(status).toBe('unknown');
});

test('a connecting bridge leaves the status unknown', () => {
  const status = marketStatusOf({ bridgeState: 'connecting', session: report(), shownSymbol: 'EURUSD' });
  expect(status).toBe('unknown');
});

test('a protocol error leaves the status unknown', () => {
  const status = marketStatusOf({ bridgeState: 'protocol_error', session: report(), shownSymbol: 'EURUSD' });
  expect(status).toBe('unknown');
});

test('a report for another symbol says nothing about the shown one', () => {
  const status = marketStatusOf({
    bridgeState: 'connected',
    session: report({ symbol: 'NAS100' }),
    shownSymbol: 'EURUSD',
  });
  expect(status).toBe('unknown');
});

test('without a session report the shown symbol has no status', () => {
  const status = marketStatusOf({ bridgeState: 'connected', session: undefined, shownSymbol: 'EURUSD' });
  expect(status).toBe('unknown');
});

test('before the chart knows its symbol there is no status', () => {
  const status = marketStatusOf({ bridgeState: 'connected', session: report(), shownSymbol: undefined });
  expect(status).toBe('unknown');
});

test('an open market reads as Market open', () => {
  expect(marketStatusLabel({ status: 'open', bridgeState: 'connected' })).toBe('Market open');
});

test('a closed market reads as Market closed', () => {
  expect(marketStatusLabel({ status: 'closed', bridgeState: 'connected' })).toBe('Market closed');
});

const UNKNOWN_LABELS: ReadonlyArray<[BridgeState, string]> = [
  ['connected', 'Market status unknown'],
  ['disconnected', 'Market status unknown: MT5 disconnected'],
  ['connecting', 'Market status unknown: MT5 connecting'],
  ['protocol_error', 'Market status unknown: MT5 connection error'],
];

for (const [bridgeState, label] of UNKNOWN_LABELS) {
  test(`an unknown status on a ${bridgeState} bridge reads as ${label}`, () => {
    expect(marketStatusLabel({ status: 'unknown', bridgeState })).toBe(label);
  });
}

test('an open session with a stale quote reads as closed with the no-recent-quotes label', () => {
  const session = report();
  const atThreshold = SERVER_TIME_MS - STALE_MARKET_QUOTE_MS;
  const daysOld = SERVER_TIME_MS - 4 * 24 * 60 * 60 * 1_000;

  expect(isStaleMarketQuote(session, atThreshold)).toBe(true);
  expect(isStaleMarketQuote(session, daysOld)).toBe(true);
  expect(marketStatusOf({ bridgeState: 'connected', session, shownSymbol: 'EURUSD', lastQuoteMs: atThreshold })).toBe(
    'closed',
  );
  expect(marketStatusOf({ bridgeState: 'connected', session, shownSymbol: 'EURUSD', lastQuoteMs: daysOld })).toBe(
    'closed',
  );
  expect(marketStatusLabel({ status: 'closed', bridgeState: 'connected', staleQuote: true })).toBe(
    'Market closed (no recent quotes)',
  );
});

test('an open session with a fresh or leading quote stays open', () => {
  const session = report();
  const fresh = SERVER_TIME_MS - STALE_MARKET_QUOTE_MS + 1;
  const leading = SERVER_TIME_MS + 5_000;

  expect(isStaleMarketQuote(session, fresh)).toBe(false);
  expect(isStaleMarketQuote(session, leading)).toBe(false);
  expect(marketStatusOf({ bridgeState: 'connected', session, shownSymbol: 'EURUSD', lastQuoteMs: fresh })).toBe('open');
  expect(marketStatusOf({ bridgeState: 'connected', session, shownSymbol: 'EURUSD', lastQuoteMs: leading })).toBe(
    'open',
  );
});

test('an open session without a quote timestamp stays open', () => {
  const session = report();

  expect(isStaleMarketQuote(session, undefined)).toBe(false);
  expect(isStaleMarketQuote(session, 0)).toBe(false);
  expect(marketStatusOf({ bridgeState: 'connected', session, shownSymbol: 'EURUSD', lastQuoteMs: undefined })).toBe(
    'open',
  );
  expect(marketStatusOf({ bridgeState: 'connected', session, shownSymbol: 'EURUSD', lastQuoteMs: 0 })).toBe('open');
});

test('a closed session is not marked stale and keeps the Market closed label', () => {
  const closedSession = report({ isOpen: false });
  const daysOld = SERVER_TIME_MS - 4 * 24 * 60 * 60 * 1_000;

  expect(isStaleMarketQuote(closedSession, daysOld)).toBe(false);
  expect(marketStatusLabel({ status: 'closed', bridgeState: 'connected', staleQuote: false })).toBe('Market closed');
});

test('the stale quote threshold is thirty minutes', () => {
  expect(STALE_MARKET_QUOTE_MS).toBe(1_800_000);
});

test('a stale check without a session report is never stale', () => {
  expect(isStaleMarketQuote(undefined, SERVER_TIME_MS - STALE_MARKET_QUOTE_MS)).toBe(false);
});

test('a stale check with a non-positive or non-finite quote time is never stale', () => {
  const session = report();

  for (const lastQuoteMs of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
    expect(isStaleMarketQuote(session, lastQuoteMs)).toBe(false);
  }
});

test('a stale check with an unreadable server time is never stale', () => {
  const lastQuoteMs = SERVER_TIME_MS - STALE_MARKET_QUOTE_MS;

  for (const serverTimeMs of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    expect(isStaleMarketQuote(report({ serverTimeMs }), lastQuoteMs)).toBe(false);
  }
});

test('a stale quote never relabels an open or an unknown market', () => {
  expect(marketStatusLabel({ status: 'open', bridgeState: 'connected', staleQuote: true })).toBe('Market open');
  expect(marketStatusLabel({ status: 'unknown', bridgeState: 'connected', staleQuote: true })).toBe(
    'Market status unknown',
  );
});
