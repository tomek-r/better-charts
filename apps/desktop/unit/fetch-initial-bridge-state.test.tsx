// @vitest-environment jsdom
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { createChartBridge } from '../src/features/bridge/chartBridge';
import { fetchChartBridgeState, fetchSharedBridgeState } from '../src/features/bridge/fetchInitialBridgeState';
import type { AccountSnapshot, PendingOrder, PortfolioSnapshot, QuoteSnapshot } from '../src/shared/bridge/types';
import { createTauriHost, type TauriCall, type TauriHost } from './helpers/tauriHost';
import { TRADED_ACCOUNT } from './helpers/tradedAccount';
import { candleOf, connectedStatusOf, marketSnapshotOf, portfolioOf, positionOf, quoteOf } from './helpers/tradingData';

/** The chart the scoped bridge under test speaks for. */
const CHART_ID = 'chart-1';

/** The status the host reports once the EA is connected. */
const BRIDGE_STATUS = connectedStatusOf({
  state: 'connected',
  marketSession: undefined,
  protocolVersion: '1.0.17',
  terminal: 'MetaTrader 5',
  account: '50123456',
  server: 'Broker-Demo',
  lastHeartbeat: 1_700_000_000_000,
  tradingEnabled: true,
});

/** The one position the host's portfolio holds at startup. */
const OPEN_POSITION = positionOf({
  ticket: '9001',
  positionId: '9001',
  symbol: 'EURUSD',
  timeMs: 1_700_000_000_000,
  magic: '0',
  side: 'buy',
  volume: '0.50',
  priceOpen: '1.08400',
  priceCurrent: '1.08500',
  profit: '50.00',
  swap: '0.00',
  volumeMin: undefined,
  volumeStep: undefined,
});

/** The one pending order the host's portfolio holds at startup. */
const PENDING_ORDER: PendingOrder = {
  orderId: '9002',
  symbol: 'EURUSD',
  timeSetupMs: 1_700_000_060_000,
  magic: '0',
  orderType: 'ORDER_TYPE_BUY_LIMIT',
  state: 'ORDER_STATE_PLACED',
  volumeInitial: '0.30',
  volumeCurrent: '0.30',
  priceOpen: '1.08000',
  priceCurrent: '1.08500',
};

/** The portfolio snapshot the host already holds at startup. */
const PORTFOLIO: PortfolioSnapshot = portfolioOf({
  accountLogin: '50123456',
  brokerServer: 'Broker-Demo',
  capturedAtMs: 1_700_000_120_000,
  positions: [OPEN_POSITION],
  orders: [PENDING_ORDER],
});

/** The one bar of the chart's market snapshot. */
const MARKET_CANDLE = candleOf({
  timeMs: 1_700_000_000_000,
  open: '1.08400',
  high: '1.08520',
  low: '1.08380',
  close: '1.08500',
  tickVolume: 42,
  spread: 12,
  realVolume: 3,
});

/** The market snapshot the chart's bridge already holds at startup. */
const MARKET = marketSnapshotOf({
  chartId: CHART_ID,
  symbol: 'EURUSD',
  timeframe: 'M1',
  complete: true,
  candles: [MARKET_CANDLE],
});

/** The quote of the symbol the chart shows, as the chart's bridge already holds it. */
const QUOTE: QuoteSnapshot = quoteOf('EURUSD', '1.08490', '1.08510', {
  timeMs: 1_700_000_120_000,
  last: '1.08500',
  volume: 7,
  volumeReal: '3.50',
  flags: 6,
});

/** The commands the shared startup sends, oldest first, each carrying no arguments. */
const SHARED_STARTUP_CALLS: readonly TauriCall[] = [
  { command: 'get_bridge_status', payload: {} },
  { command: 'get_account_snapshot', payload: {} },
  { command: 'get_portfolio_snapshot', payload: {} },
];

/** The snapshots the shared startup may be answered with: reported, and not held yet. */
const SHARED_ANSWERS: readonly {
  name: string;
  account: AccountSnapshot | null;
  portfolio: PortfolioSnapshot | null;
}[] = [
  { name: 'a host holding an account and a portfolio', account: TRADED_ACCOUNT, portfolio: PORTFOLIO },
  { name: 'a host holding neither snapshot', account: null, portfolio: null },
];

/** The quote the chart startup may be answered with: reported, and not held yet. */
const CHART_ANSWERS: readonly { name: string; quote: QuoteSnapshot | null }[] = [
  { name: 'a host holding the quote of the symbol the chart shows', quote: QUOTE },
  { name: 'a host holding no quote for the chart', quote: null },
];

/** The charts a startup runs under: one that knows its id, and the unscoped chart the app starts with. */
const CHART_SCOPES: readonly {
  name: string;
  chartId: string | undefined;
  payload: Record<string, unknown>;
}[] = [
  { name: 'a chart that knows its id', chartId: CHART_ID, payload: { chartId: CHART_ID } },
  { name: 'the unscoped chart', chartId: undefined, payload: {} },
];

/** The host each case talks to; its audit trail holds every command the startup sent. */
let host: TauriHost;

beforeEach(() => {
  host = createTauriHost();
});

afterEach(() => {
  cleanup();
  host.restore();
});

/** Arms the host with the three answers the shared startup asks for; null where it holds no snapshot. */
function armSharedStartup(account: AccountSnapshot | null, portfolio: PortfolioSnapshot | null): void {
  host.replies.get_bridge_status = () => BRIDGE_STATUS;
  host.replies.get_account_snapshot = () => account;
  host.replies.get_portfolio_snapshot = () => portfolio;
}

/** Arms the host with the market snapshot and the quote a chart startup reads through a chart's bridge. */
function armChartStartup(quote: QuoteSnapshot | null): void {
  host.replies.get_market_snapshot = () => MARKET;
  host.replies.get_quote_snapshot = () => quote;
}

for (const answers of SHARED_ANSWERS) {
  test(`given ${answers.name}, the shared startup resolves with what it answered`, async () => {
    armSharedStartup(answers.account, answers.portfolio);

    expect(await fetchSharedBridgeState()).toStrictEqual({
      status: BRIDGE_STATUS,
      account: answers.account,
      portfolio: answers.portfolio,
    });
  });
}

test('the shared startup sends the status, the account and the portfolio commands in order', async () => {
  armSharedStartup(TRADED_ACCOUNT, PORTFOLIO);

  await fetchSharedBridgeState();

  expect(host.calls).toEqual(SHARED_STARTUP_CALLS);
});

for (const answers of CHART_ANSWERS) {
  test(`given ${answers.name}, the chart startup resolves with the market snapshot and the quote`, async () => {
    armChartStartup(answers.quote);

    expect(await fetchChartBridgeState(createChartBridge(CHART_ID))).toStrictEqual({
      market: MARKET,
      quote: answers.quote,
    });
  });
}

for (const scope of CHART_SCOPES) {
  test(`${scope.name} sends the market snapshot and then the quote snapshot command`, async () => {
    armChartStartup(QUOTE);

    await fetchChartBridgeState(createChartBridge(scope.chartId));

    expect(host.calls).toEqual([
      { command: 'get_market_snapshot', payload: scope.payload },
      { command: 'get_quote_snapshot', payload: scope.payload },
    ]);
  });
}
