// @vitest-environment jsdom
import { cleanup } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { applyChartBridgeState, applySharedBridgeState } from '../src/features/bridge/applyInitialBridgeState';
import { createBridgeSession, type BridgeSession } from '../src/features/bridge/bridgeSession';
import { createSharedBridgeStores } from '../src/features/bridge/bridgeSessionStores';
import { createBridgeStartup } from '../src/features/bridge/bridgeStartup';
import type { LastChartSelection } from '../src/features/bridge/lastChartSelection/lastChartSelection';
import {
  createSavedWindowRestoreState,
  type SavedWindowRestoreState,
} from '../src/features/bridge/lastChartSelection/savedWindowRestore';
import type { BridgeEffectRun } from '../src/features/bridge/market/bridgeMarketRuntime';
import type { SharedBridgeRun } from '../src/features/bridge/sharedBridgeHandlers';
import { Mt5DataAdapter } from '../src/features/chart/engine/bars/mt5DataAdapter';
import { createChartWorkspace, type ChartWorkspace } from '../src/features/chart/workspace/chartWorkspace';
import type {
  AccountSnapshot,
  BridgeStatus,
  Candle,
  MarketSnapshot,
  PortfolioSnapshot,
  QuoteSnapshot,
} from '../src/shared/bridge/types';
import { installChartPage, mountChartController, type ChartPage } from './helpers/chartPage';

type SharedStartupState = Parameters<typeof applySharedBridgeState>[1];
type ChartStartupState = Parameters<typeof applyChartBridgeState>[2];
type ChartStartupOutcome = ReturnType<typeof applyChartBridgeState>;

const chartPages: ChartPage[] = [];

afterEach(() => {
  cleanup();
  for (const page of chartPages.splice(0)) {
    page.restore();
  }
});

const CONNECTED_STATUS: BridgeStatus = {
  state: 'connected',
  terminal: 'MetaTrader 5',
  historyReaderConnected: true,
  supportedTimeframes: ['M1', 'M5'],
};

const DISCONNECTED_STATUS: BridgeStatus = {
  state: 'disconnected',
  message: 'Waiting for the local bridge to start.',
  supportedTimeframes: ['M5'],
};

function statusOf(overrides: Partial<BridgeStatus>): BridgeStatus {
  return { ...CONNECTED_STATUS, ...overrides };
}

const RAW_ACCOUNT = {
  account_login: '123456',
  broker_server: 'Demo-Server',
  currency: 'USD',
  balance: '10000.00',
  equity: '10050.00',
  margin: '100.00',
  free_margin: '9950.00',
  margin_level: '10050.00',
  leverage: 100,
  margin_mode: 2,
  trade_allowed: true,
  expert_allowed: false,
} as unknown as AccountSnapshot;

const NORMALIZED_ACCOUNT: AccountSnapshot = {
  accountLogin: '123456',
  brokerServer: 'Demo-Server',
  currency: 'USD',
  currencyDigits: 2,
  balance: '10000.00',
  equity: '10050.00',
  margin: '100.00',
  freeMargin: '9950.00',
  marginLevel: '10050.00',
  leverage: 100,
  marginMode: 2,
  tradeAllowed: true,
  expertAllowed: false,
  accountTradeMode: undefined,
  accountTradeModeName: undefined,
  marginCallLevel: null,
  stopOutLevel: null,
  marginLevelsMode: null,
  marginLevelsUnit: 'unknown',
  accountCompany: null,
  accountName: null,
};

const PREVIOUS_ACCOUNT: AccountSnapshot = { ...NORMALIZED_ACCOUNT, accountLogin: '999999' };

const POSITION_FIELDS = {
  ticket: '9001',
  positionId: '1001',
  symbol: 'EURUSD',
  timeMs: 1_700_000_000_000,
  magic: '0',
  side: 'buy',
  volume: '0.10',
  priceOpen: '1.0850',
  priceCurrent: '1.0860',
  profit: '1.00',
  swap: '0.00',
};

const RAW_PORTFOLIO = {
  accountLogin: '123456',
  brokerServer: 'Demo-Server',
  capturedAtMs: 1_700_000_000_000,
  positions: [{ ...POSITION_FIELDS, volume_min: '0.01', volume_step: '0.01' }],
  orders: [],
} as unknown as PortfolioSnapshot;

const NORMALIZED_PORTFOLIO: PortfolioSnapshot = {
  accountLogin: '123456',
  brokerServer: 'Demo-Server',
  capturedAtMs: 1_700_000_000_000,
  positions: [
    {
      ...POSITION_FIELDS,
      stopLoss: undefined,
      takeProfit: undefined,
      volumeMin: '0.01',
      volumeStep: '0.01',
    },
  ],
  orders: [],
};

const CANDLE_ONE: Candle = {
  timeMs: 1_700_000_000_000,
  open: '100.0',
  high: '102.0',
  low: '99.0',
  close: '101.0',
  tickVolume: 10,
  spread: 1,
  realVolume: 5,
};

const CANDLE_TWO: Candle = {
  timeMs: 1_700_000_060_000,
  open: '101.0',
  high: '103.0',
  low: '100.0',
  close: '102.0',
  tickVolume: 12,
  spread: 1,
  realVolume: 6,
};

const INVALID_CANDLE: Candle = {
  timeMs: 0,
  open: '100.0',
  high: '102.0',
  low: '99.0',
  close: '101.0',
  tickVolume: 10,
  spread: 1,
  realVolume: 5,
};

const MARKET: MarketSnapshot = {
  symbol: 'EURUSD',
  timeframe: 'M5',
  complete: true,
  candles: [CANDLE_ONE, CANDLE_TWO],
};

function rawCandleOf(candle: Candle) {
  return {
    time_ms: candle.timeMs,
    open: candle.open,
    high: candle.high,
    low: candle.low,
    close: candle.close,
    tick_volume: candle.tickVolume,
    spread: candle.spread,
    real_volume: candle.realVolume,
  };
}

const RAW_MARKET = {
  symbol: 'EURUSD',
  timeframe: 'M5',
  complete: true,
  candles: [rawCandleOf(CANDLE_ONE), rawCandleOf(CANDLE_TWO)],
} as unknown as MarketSnapshot;

const RAW_QUOTE = {
  symbol: 'EURUSD',
  time_ms: 1_700_000_000_000,
  bid: '1.0850',
  ask: '1.0852',
  last: '1.0851',
  volume: 7,
  volume_real: '7.00',
  flags: 0,
} as unknown as QuoteSnapshot;

const NORMALIZED_QUOTE: QuoteSnapshot = {
  symbol: 'EURUSD',
  timeMs: 1_700_000_000_000,
  bid: '1.0850',
  ask: '1.0852',
  last: '1.0851',
  volume: 7,
  volumeReal: '7.00',
  flags: 0,
};

const OTHER_QUOTE: QuoteSnapshot = { ...NORMALIZED_QUOTE, symbol: 'GBPUSD' };

function marketOf(overrides: Partial<MarketSnapshot>): MarketSnapshot {
  return { ...MARKET, ...overrides };
}

class RecordingMt5Adapter extends Mt5DataAdapter {
  readonly bounds: boolean[] = [];
  readonly snapshots: MarketSnapshot[] = [];
  resetCount = 0;

  constructor(private readonly events: string[]) {
    super({
      requestHistory: async () => undefined,
      requestHistoryPage: async () => undefined,
    });
  }

  override setHistoryReaderBound(bound: boolean): void {
    this.bounds.push(bound);
    this.events.push(`bound:${String(bound)}`);
    super.setHistoryReaderBound(bound);
  }

  override resetRequests(): void {
    this.resetCount += 1;
    this.events.push('resetRequests');
    super.resetRequests();
  }

  override acceptSnapshot(snapshot: MarketSnapshot): void {
    this.snapshots.push(snapshot);
    this.events.push(`acceptSnapshot:${snapshot.symbol}:${snapshot.timeframe}:${snapshot.candles.length}`);
    super.acceptSnapshot(snapshot);
  }
}

interface ChartRig {
  readonly workspace: ChartWorkspace;
  readonly session: BridgeSession;
  readonly restoreState: SavedWindowRestoreState;
  readonly run: BridgeEffectRun;
  readonly adapter: RecordingMt5Adapter;
  readonly remembered: BridgeStatus[];
  readonly events: string[];
  applyChart(target: Mt5DataAdapter | null, state: ChartStartupState): ChartStartupOutcome;
}

function createChartRig(): ChartRig {
  const events: string[] = [];
  const adapter = new RecordingMt5Adapter(events);
  const workspace = createChartWorkspace();
  workspace.adapterRef.current = adapter;
  const session = createBridgeSession({
    shared: { stores: createSharedBridgeStores(), startup: createBridgeStartup() },
    workspace,
  });
  const restoreState = createSavedWindowRestoreState();
  const run: BridgeEffectRun = { disposed: false, bridgeState: 'connecting' };
  const remembered: BridgeStatus[] = [];
  const rememberBridgeIdentity = (status: BridgeStatus): void => {
    remembered.push(status);
    events.push('remember');
  };
  const applyChart = (target: Mt5DataAdapter | null, state: ChartStartupState): ChartStartupOutcome =>
    applyChartBridgeState({ run, session, resources: workspace, restoreState, rememberBridgeIdentity }, target, state);
  return { workspace, session, restoreState, run, adapter, remembered, events, applyChart };
}

function chartState(overrides: Partial<ChartStartupState> = {}): ChartStartupState {
  return {
    market: MARKET,
    quote: NORMALIZED_QUOTE,
    status: CONNECTED_STATUS,
    account: NORMALIZED_ACCOUNT,
    ...overrides,
  };
}

interface SharedRig {
  readonly stores: ReturnType<typeof createSharedBridgeStores>;
  readonly run: SharedBridgeRun;
  readonly remembered: BridgeStatus[];
  applyShared(initial: SharedStartupState): void;
}

function createSharedRig(): SharedRig {
  const stores = createSharedBridgeStores();
  const run: SharedBridgeRun = { disposed: false, bridgeState: 'connecting' };
  const remembered: BridgeStatus[] = [];
  return {
    stores,
    run,
    remembered,
    applyShared(initial: SharedStartupState): void {
      applySharedBridgeState(
        {
          run,
          stores,
          rememberBridgeIdentity: (status: BridgeStatus): void => {
            remembered.push(status);
          },
        },
        initial,
      );
    },
  };
}

test('writes the shared status, normalized account and portfolio, and remembers the bridge', () => {
  const rig = createSharedRig();
  rig.applyShared({ status: CONNECTED_STATUS, account: RAW_ACCOUNT, portfolio: RAW_PORTFOLIO });
  expect(rig.stores.connection.getState().status).toBe(CONNECTED_STATUS);
  expect(rig.run.bridgeState).toBe('connected');
  expect(rig.remembered).toStrictEqual([CONNECTED_STATUS]);
  expect(rig.stores.account.getState().account).toStrictEqual(NORMALIZED_ACCOUNT);
  expect(rig.stores.portfolio.getState().portfolio).toStrictEqual(NORMALIZED_PORTFOLIO);
});

test('leaves the account and portfolio unset when startup reports neither', () => {
  const rig = createSharedRig();
  rig.applyShared({ status: DISCONNECTED_STATUS, account: null, portfolio: null });
  expect(rig.stores.connection.getState().status).toBe(DISCONNECTED_STATUS);
  expect(rig.run.bridgeState).toBe('disconnected');
  expect(rig.remembered).toStrictEqual([DISCONNECTED_STATUS]);
  expect(rig.stores.account.getState().account).toBeUndefined();
  expect(rig.stores.portfolio.getState().portfolio).toBeUndefined();
});

test('applies the startup chart state in listener order and returns the shown window and account', () => {
  const rig = createChartRig();
  rig.session.stores.market.setters.setSavedBarsShown(true);
  const applied = rig.applyChart(rig.adapter, chartState({ market: RAW_MARKET, quote: RAW_QUOTE }));
  expect(rig.events).toStrictEqual(['bound:true', 'remember', 'acceptSnapshot:EURUSD:M5:2']);
  expect(rig.run.bridgeState).toBe('connected');
  expect(rig.remembered).toStrictEqual([CONNECTED_STATUS]);
  expect(rig.adapter.bounds).toStrictEqual([true]);
  expect(rig.adapter.resetCount).toBe(0);
  expect(rig.adapter.snapshots).toStrictEqual([MARKET]);
  expect(rig.session.stores.market.getState().snapshot).toStrictEqual(MARKET);
  expect(rig.session.stores.market.getState().latestCandle).toStrictEqual(CANDLE_TWO);
  expect(rig.session.stores.market.getState().savedBarsShown).toBe(false);
  expect(rig.session.stores.quote.getState().quote).toStrictEqual(NORMALIZED_QUOTE);
  expect(rig.session.dataKeyRef.current).toBe('EURUSD:M5');
  expect(rig.session.currentSymbol.current).toBe('EURUSD');
  expect(rig.session.currentTimeframe.current).toBe('M5');
  expect(rig.session.mt5TimeframeRef.current).toBe('M5');
  expect(rig.session.latestCandleRef.current).toStrictEqual(CANDLE_TWO);
  expect(rig.restoreState.supportedTimeframes).toBe(CONNECTED_STATUS.supportedTimeframes);
  expect(rig.restoreState.connectedAccount).toBe(NORMALIZED_ACCOUNT);
  expect(applied).toStrictEqual({
    shownWindow: { symbol: 'EURUSD', timeframe: 'M5' },
    account: NORMALIZED_ACCOUNT,
  });
});

test('shows the accepted startup candles on the mounted chart', () => {
  const rig = createChartRig();
  const page = installChartPage();
  chartPages.push(page);
  const chart = mountChartController(page);
  rig.workspace.chart.current = chart;
  rig.applyChart(rig.adapter, chartState());
  expect(chart.getData()).toStrictEqual([
    { time: 1_700_000_000, open: 100, high: 102, low: 99, close: 101, volume: 10 },
    { time: 1_700_000_060, open: 101, high: 103, low: 100, close: 102, volume: 12 },
  ]);
});

const READER_BOUND_CASES: readonly {
  readonly name: string;
  readonly historyReaderConnected: boolean | undefined;
  readonly expected: boolean;
}[] = [
  { name: 'reported connected', historyReaderConnected: true, expected: true },
  { name: 'reported disconnected', historyReaderConnected: false, expected: false },
  { name: 'not reported', historyReaderConnected: undefined, expected: true },
];

for (const boundCase of READER_BOUND_CASES) {
  test(`binds the history reader when ${boundCase.name}`, () => {
    const rig = createChartRig();
    rig.applyChart(
      rig.adapter,
      chartState({ status: statusOf({ historyReaderConnected: boundCase.historyReaderConnected }) }),
    );
    expect(rig.adapter.bounds).toStrictEqual([boundCase.expected]);
  });
}

const NO_ADAPTER_CASES: readonly { readonly name: string; readonly status: BridgeStatus }[] = [
  { name: 'while connected', status: CONNECTED_STATUS },
  { name: 'while disconnected', status: DISCONNECTED_STATUS },
];

for (const noAdapter of NO_ADAPTER_CASES) {
  test(`applies the snapshot with no adapter ${noAdapter.name}`, () => {
    const rig = createChartRig();
    const applied = rig.applyChart(null, chartState({ status: noAdapter.status }));
    expect(rig.session.stores.market.getState().snapshot).toStrictEqual(MARKET);
    expect(applied.shownWindow).toStrictEqual({ symbol: 'EURUSD', timeframe: 'M5' });
  });
}

const ADAPTER_STATUS_CASES: readonly {
  readonly state: BridgeStatus['state'];
  readonly resetCount: number;
  readonly expectedEvents: readonly string[];
}[] = [
  {
    state: 'connected',
    resetCount: 0,
    expectedEvents: ['bound:true', 'remember', 'acceptSnapshot:EURUSD:M5:2'],
  },
  {
    state: 'disconnected',
    resetCount: 1,
    expectedEvents: ['bound:true', 'remember', 'resetRequests'],
  },
  {
    state: 'connecting',
    resetCount: 1,
    expectedEvents: ['bound:true', 'remember', 'resetRequests'],
  },
  {
    state: 'protocol_error',
    resetCount: 1,
    expectedEvents: ['bound:true', 'remember', 'resetRequests'],
  },
];

for (const statusCase of ADAPTER_STATUS_CASES) {
  test(`handles pending adapter requests for a ${statusCase.state} bridge`, () => {
    const rig = createChartRig();
    rig.applyChart(rig.adapter, chartState({ status: statusOf({ state: statusCase.state }) }));
    expect(rig.adapter.resetCount).toBe(statusCase.resetCount);
    expect(rig.adapter.bounds).toStrictEqual([true]);
    expect(rig.events).toStrictEqual(statusCase.expectedEvents);
    expect(rig.run.bridgeState).toBe(statusCase.state);
  });
}

interface ApplyCase {
  readonly name: string;
  readonly state: BridgeStatus['state'];
  readonly symbol: string | undefined;
  readonly timeframe: string | undefined;
  readonly applied: boolean;
}

function applyCaseOf(
  name: string,
  state: BridgeStatus['state'],
  symbol: string | undefined,
  timeframe: string | undefined,
  applied: boolean,
): ApplyCase {
  return { name, state, symbol, timeframe, applied };
}

const APPLY_CASES: readonly ApplyCase[] = [
  applyCaseOf('connected with symbol and timeframe', 'connected', 'EURUSD', 'M5', true),
  applyCaseOf('disconnected with symbol and timeframe', 'disconnected', 'EURUSD', 'M5', false),
  applyCaseOf('connected without a symbol', 'connected', undefined, 'M5', false),
  applyCaseOf('connected without a timeframe', 'connected', 'EURUSD', undefined, false),
  applyCaseOf('disconnected without a symbol', 'disconnected', undefined, 'M5', false),
];

for (const applyCase of APPLY_CASES) {
  test(`decides whether to render the startup snapshot for ${applyCase.name}`, () => {
    const rig = createChartRig();
    const status = statusOf({ state: applyCase.state });
    rig.applyChart(
      rig.adapter,
      chartState({
        market: marketOf({ symbol: applyCase.symbol, timeframe: applyCase.timeframe }),
        status,
      }),
    );
    expect(rig.adapter.snapshots).toStrictEqual(applyCase.applied ? [MARKET] : []);
    expect(rig.run.bridgeState).toBe(applyCase.state);
    expect(rig.remembered).toStrictEqual([status]);
  });
}

interface QuoteCase {
  readonly name: string;
  readonly marketSymbol: string | undefined;
  readonly quote: QuoteSnapshot | null;
  readonly expected: QuoteSnapshot | undefined;
}

function quoteCaseOf(
  name: string,
  marketSymbol: string | undefined,
  quote: QuoteSnapshot | null,
  expected: QuoteSnapshot | undefined,
): QuoteCase {
  return { name, marketSymbol, quote, expected };
}

const QUOTE_CASES: readonly QuoteCase[] = [
  quoteCaseOf('a matching symbol', 'EURUSD', RAW_QUOTE, NORMALIZED_QUOTE),
  quoteCaseOf('another symbol', 'EURUSD', OTHER_QUOTE, undefined),
  quoteCaseOf('no market symbol', undefined, NORMALIZED_QUOTE, NORMALIZED_QUOTE),
  quoteCaseOf('an empty market symbol', '', OTHER_QUOTE, OTHER_QUOTE),
  quoteCaseOf('no startup quote', 'EURUSD', null, undefined),
];

for (const quoteCase of QUOTE_CASES) {
  test(`handles the startup quote with ${quoteCase.name}`, () => {
    const rig = createChartRig();
    rig.applyChart(
      rig.adapter,
      chartState({
        market: marketOf({ symbol: quoteCase.marketSymbol }),
        quote: quoteCase.quote,
      }),
    );
    expect(rig.session.stores.quote.getState().quote).toStrictEqual(quoteCase.expected);
  });
}

test('drops invalid startup candles and reports that none are valid', () => {
  const rig = createChartRig();
  rig.session.stores.market.setters.setLatestCandle(CANDLE_ONE);
  const accepted: MarketSnapshot = { symbol: 'EURUSD', timeframe: 'M5', complete: true, candles: [] };
  const applied = rig.applyChart(
    rig.adapter,
    chartState({ market: marketOf({ candles: [INVALID_CANDLE] }), quote: null }),
  );
  expect(rig.adapter.snapshots).toStrictEqual([accepted]);
  expect(rig.session.stores.market.getState().snapshot).toStrictEqual(accepted);
  expect(rig.session.stores.market.getState().chartError).toBe(
    'MT5 returned candles, but none of them contain valid OHLC values.',
  );
  expect(rig.session.stores.market.getState().latestCandle).toBeUndefined();
  expect(rig.session.latestCandleRef.current).toBeUndefined();
  expect(rig.session.stores.quote.getState().quote).toBeUndefined();
  expect(applied.shownWindow).toStrictEqual({ symbol: 'EURUSD', timeframe: 'M5' });
});

interface AccountRestoreCase {
  readonly name: string;
  readonly state: BridgeStatus['state'];
  readonly account: AccountSnapshot | undefined;
  readonly initial: AccountSnapshot | undefined;
  readonly expected: AccountSnapshot | undefined;
}

function accountRestoreCaseOf(
  name: string,
  state: BridgeStatus['state'],
  account: AccountSnapshot | undefined,
  initial: AccountSnapshot | undefined,
  expected: AccountSnapshot | undefined,
): AccountRestoreCase {
  return { name, state, account, initial, expected };
}

const ACCOUNT_RESTORE_CASES: readonly AccountRestoreCase[] = [
  accountRestoreCaseOf('connected account', 'connected', NORMALIZED_ACCOUNT, undefined, NORMALIZED_ACCOUNT),
  accountRestoreCaseOf('connected absence', 'connected', undefined, PREVIOUS_ACCOUNT, PREVIOUS_ACCOUNT),
  accountRestoreCaseOf('disconnected account', 'disconnected', NORMALIZED_ACCOUNT, undefined, undefined),
  accountRestoreCaseOf(
    'disconnected over previous',
    'disconnected',
    NORMALIZED_ACCOUNT,
    PREVIOUS_ACCOUNT,
    PREVIOUS_ACCOUNT,
  ),
];

for (const accountCase of ACCOUNT_RESTORE_CASES) {
  test(`restores the connected account for ${accountCase.name}`, () => {
    const rig = createChartRig();
    rig.restoreState.connectedAccount = accountCase.initial;
    const applied = rig.applyChart(
      rig.adapter,
      chartState({
        status: statusOf({ state: accountCase.state }),
        account: accountCase.account,
      }),
    );
    expect(rig.restoreState.connectedAccount).toBe(accountCase.expected);
    expect(applied.account).toBe(accountCase.account);
  });
}

interface ShownWindowCase {
  readonly name: string;
  readonly symbol: string | undefined;
  readonly timeframe: string | undefined;
  readonly expected: LastChartSelection | undefined;
}

function shownWindowCaseOf(
  name: string,
  symbol: string | undefined,
  timeframe: string | undefined,
  expected: LastChartSelection | undefined,
): ShownWindowCase {
  return { name, symbol, timeframe, expected };
}

const SHOWN_WINDOW_CASES: readonly ShownWindowCase[] = [
  shownWindowCaseOf('a complete selection', 'EURUSD', 'M5', { symbol: 'EURUSD', timeframe: 'M5' }),
  shownWindowCaseOf('a missing timeframe', 'EURUSD', undefined, undefined),
  shownWindowCaseOf('a missing symbol', undefined, 'M5', undefined),
  shownWindowCaseOf('an empty symbol', '', 'M5', undefined),
  shownWindowCaseOf('an empty timeframe', 'EURUSD', '', undefined),
];

for (const shownCase of SHOWN_WINDOW_CASES) {
  test(`returns the shown window for ${shownCase.name}`, () => {
    const rig = createChartRig();
    const applied = rig.applyChart(
      rig.adapter,
      chartState({ market: marketOf({ symbol: shownCase.symbol, timeframe: shownCase.timeframe }) }),
    );
    expect(applied).toStrictEqual({
      shownWindow: shownCase.expected,
      account: NORMALIZED_ACCOUNT,
    });
  });
}

test('records the supported timeframes even while disconnected', () => {
  const rig = createChartRig();
  rig.restoreState.supportedTimeframes = ['H1'];
  rig.applyChart(
    rig.adapter,
    chartState({ status: statusOf({ state: 'disconnected', supportedTimeframes: undefined }) }),
  );
  expect(rig.restoreState.supportedTimeframes).toBeUndefined();
});
