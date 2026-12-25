import { expect, test } from '@playwright/test';
import { sessionOfSymbol } from '../src/features/chart/engine/legend/marketStatus';
import type { MarketSessionStatus } from '../src/shared/bridge/types';

/** The broker server time every report below was evaluated at. */
const SERVER_TIME_MS = 1_700_000_000_000;

const EURUSD_OPEN: MarketSessionStatus = {
  symbol: 'EURUSD',
  isOpen: true,
  tradeMode: 4,
  serverTimeMs: SERVER_TIME_MS,
};

const NAS100_CLOSED: MarketSessionStatus = {
  symbol: 'NAS100',
  isOpen: false,
  tradeMode: 4,
  serverTimeMs: SERVER_TIME_MS,
};

test("the dot reads the shown symbol's own session out of the ones the bridge follows", () => {
  const status = { marketSession: EURUSD_OPEN, marketSessions: [EURUSD_OPEN, NAS100_CLOSED] };

  expect(sessionOfSymbol(status, 'NAS100')).toBe(NAS100_CLOSED);
  expect(sessionOfSymbol(status, 'EURUSD')).toBe(EURUSD_OPEN);
});

test('a list that holds no entry for the shown symbol falls back to the active symbol report', () => {
  const status = { marketSession: EURUSD_OPEN, marketSessions: [NAS100_CLOSED] };

  expect(sessionOfSymbol(status, 'GBPUSD')).toBe(EURUSD_OPEN);
});

test('an older backend sending no list falls back to the active symbol report', () => {
  const status = { marketSession: EURUSD_OPEN };

  expect(sessionOfSymbol(status, 'EURUSD')).toBe(EURUSD_OPEN);
  expect(sessionOfSymbol(status, 'NAS100')).toBe(EURUSD_OPEN);
});

test('a list still empty before the first heartbeat falls back to the active symbol report', () => {
  const status = { marketSession: EURUSD_OPEN, marketSessions: [] };

  expect(sessionOfSymbol(status, 'EURUSD')).toBe(EURUSD_OPEN);
});

test('a bridge that has reported no session leaves the dot with none to read', () => {
  expect(sessionOfSymbol({}, 'EURUSD')).toBeUndefined();
  expect(sessionOfSymbol({ marketSessions: [NAS100_CLOSED] }, 'EURUSD')).toBeUndefined();
});
