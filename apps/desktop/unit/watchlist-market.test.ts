import { expect, test } from 'vitest';
import { STALE_MARKET_QUOTE_MS } from '../src/features/chart/engine/legend/marketStatus';
import { watchedMarket, type WatchedMarket } from '../src/features/watchlist/watchlistMarket';
import type { WatchQuote } from '../src/shared/bridge/types';

const SERVER_TIME_MS = 1_700_000_000_000;

/** A quote of EURUSD that arrived at the broker's clock, open unless a case changes it. */
function quote(overrides: Partial<WatchQuote> = {}): WatchQuote {
  return {
    symbol: 'EURUSD',
    lastPrice: '1.2345',
    timeMs: SERVER_TIME_MS,
    isOpen: true,
    change: '0.0012',
    changePercent: '0.10',
    ...overrides,
  };
}

/** The market of `quote` under a connected bridge at `serverTimeMs`, the broker's clock. */
function connectedMarket(quoteValue: WatchQuote | undefined, serverTimeMs: number | undefined): WatchedMarket {
  return watchedMarket({ quote: quoteValue, bridgeState: 'connected', serverTimeMs, isUnavailable: false });
}

test('an open quote on a connected bridge reads open', () => {
  expect(connectedMarket(quote(), SERVER_TIME_MS)).toEqual({ status: 'open', label: 'Market open' });
});

test('a quote of a closed market reads closed', () => {
  expect(connectedMarket(quote({ isOpen: false }), SERVER_TIME_MS)).toEqual({
    status: 'closed',
    label: 'Market closed',
  });
});

test('a quote 30 minutes behind the broker clock reads closed as stale as it does on the chart', () => {
  const staleQuote = quote({ timeMs: SERVER_TIME_MS - STALE_MARKET_QUOTE_MS });

  expect(connectedMarket(staleQuote, SERVER_TIME_MS)).toEqual({
    status: 'closed',
    label: 'Market closed (no recent quotes)',
  });
});

test('without a broker clock no quote is stale', () => {
  const oldQuote = quote({ timeMs: SERVER_TIME_MS - STALE_MARKET_QUOTE_MS });

  expect(connectedMarket(oldQuote, undefined)).toEqual({ status: 'open', label: 'Market open' });
});

test('a symbol without a quote reads unknown', () => {
  expect(connectedMarket(undefined, SERVER_TIME_MS)).toEqual({
    status: 'unknown',
    label: 'Market status unknown',
  });
});

test('a symbol the broker does not offer reads unknown and names the broker', () => {
  const market = watchedMarket({
    quote: undefined,
    bridgeState: 'connected',
    serverTimeMs: SERVER_TIME_MS,
    isUnavailable: true,
  });

  expect(market).toEqual({ status: 'unknown', label: 'Not offered by this broker' });
});

test('a quote on a disconnected bridge reads unknown and names the disconnection', () => {
  const market = watchedMarket({
    quote: quote(),
    bridgeState: 'disconnected',
    serverTimeMs: SERVER_TIME_MS,
    isUnavailable: false,
  });

  expect(market).toEqual({ status: 'unknown', label: 'Market status unknown: MT5 disconnected' });
});
