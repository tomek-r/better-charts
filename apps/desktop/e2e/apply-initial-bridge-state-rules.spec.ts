import { expect, test } from '@playwright/test';
import type { SetStateAction } from 'react';

import { applyChartBridgeState, applySharedBridgeState } from '../src/features/bridge/applyInitialBridgeState';
import { createSharedBridgeStores } from '../src/features/bridge/bridgeSessionStores';
import type { ChartBridge } from '../src/features/bridge/chartBridge';
import type { LastChartSelection } from '../src/features/bridge/lastChartSelection/lastChartSelection';
import type { SavedWindowRestoreState } from '../src/features/bridge/lastChartSelection/savedWindowRestore';
import type { BridgeEffectRun, BridgeMarketResources } from '../src/features/bridge/market/bridgeMarketRuntime';
import type { SharedBridgeRun } from '../src/features/bridge/sharedBridgeHandlers';
import { HistoryViewportMode } from '../src/features/chart/engine/bars/historyViewportMode';
import { Mt5DataAdapter } from '../src/features/chart/engine/bars/mt5DataAdapter';
import type { ChartController } from '../src/features/chart/engine/surface/chartController';
import type {
  AccountSnapshot,
  BridgeState,
  BridgeStatus,
  Candle,
  MarketSnapshot,
  PortfolioSnapshot,
  QuoteSnapshot,
} from '../src/shared/bridge/types';

type SharedBridgeState = Parameters<typeof applySharedBridgeState>[1];
type ChartSession = Parameters<typeof applyChartBridgeState>[0]['session'];
type ChartOutcome = ReturnType<typeof applyChartBridgeState>;
type ReplaceOptions = Parameters<ChartController['replaceHistory']>[1];

interface RecordedSetter<Value> {
  /** What the rules receive; it resolves the action the way the store does. */
  set: (action: SetStateAction<Value>) => void;
  /** Every value the setter resolved, in call order. */
  applied: Value[];
}

function createActionRecorder<Value>(initial: Value): RecordedSetter<Value> {
  const applied: Value[] = [];
  let current = initial;
  const set = (action: SetStateAction<Value>): void => {
    const resolved = typeof action === 'function' ? (action as (previous: Value) => Value)(current) : action;
    current = resolved as Value;
    applied.push(current);
  };
  return { set, applied };
}

const payloadAccount: AccountSnapshot = {
  accountLogin: '5001',
  brokerServer: 'Broker-Demo',
  currency: 'USD',
  balance: '1000.00',
  equity: '1010.50',
  margin: '25.00',
  freeMargin: '985.50',
  marginLevel: '4042.00',
  leverage: 100,
  marginMode: 0,
  tradeAllowed: true,
  expertAllowed: false,
  accountTradeMode: 2,
  accountTradeModeName: 'real',
};

/** What `normalizeAccount` makes of `payloadAccount`: the same values plus every default it fills in. */
const normalizedAccount: AccountSnapshot = {
  ...payloadAccount,
  currencyDigits: 2,
  marginCallLevel: null,
  stopOutLevel: null,
  marginLevelsMode: null,
  marginLevelsUnit: 'unknown',
  accountCompany: null,
  accountName: null,
};

const payloadPortfolio: PortfolioSnapshot = {
  accountLogin: '5001',
  brokerServer: 'Broker-Demo',
  capturedAtMs: 1_700_000_000_000,
  positions: [],
  orders: [],
};

const validCandle: Candle = {
  timeMs: 1_700_000_000_000,
  open: '1.10000',
  high: '1.10200',
  low: '1.09900',
  close: '1.10100',
  tickVolume: 12,
  spread: 10,
  realVolume: 0,
};

/** Zero open time: the render bar refuses it, so `validCandlesOf` drops it. */
const unusableCandle: Candle = { ...validCandle, timeMs: 0 };

function quoteOf(symbol: string): QuoteSnapshot {
  return {
    symbol,
    timeMs: 1_700_000_000_000,
    bid: '1.10000',
    ask: '1.10020',
    last: '1.10010',
    volume: 3,
    volumeReal: '0.30',
    flags: 6,
  };
}

function marketOf(symbol: string | undefined, timeframe: string | undefined, candles: Candle[]): MarketSnapshot {
  return {
    ...(symbol === undefined ? {} : { symbol }),
    ...(timeframe === undefined ? {} : { timeframe }),
    complete: true,
    candles,
  };
}

function statusWithReader(historyReaderConnected: boolean | undefined): BridgeStatus {
  return historyReaderConnected === undefined
    ? { state: 'disconnected' }
    : { state: 'disconnected', historyReaderConnected };
}

/** The chart bridge the startup rules never reach; only its place in the resources is required. */
const silentChartBridge: ChartBridge = {
  invoke: () => Promise.reject(new Error('applyInitialBridgeState never calls the chart bridge')),
  listen: () => Promise.reject(new Error('applyInitialBridgeState never listens to the chart bridge')),
};

class RecordingAdapter extends Mt5DataAdapter {
  readonly historyReaderBounds: boolean[] = [];
  resetCalls = 0;

  constructor() {
    super({
      requestHistory: () => Promise.reject(new Error('no history window is requested here')),
      requestHistoryPage: () => Promise.reject(new Error('no history page is requested here')),
    });
  }

  override setHistoryReaderBound(bound: boolean): void {
    this.historyReaderBounds.push(bound);
  }

  override resetRequests(): void {
    this.resetCalls += 1;
  }
}

interface ChartSessionProbe {
  /** The session the rules receive: setters record what they are handed, the refs stay readable. */
  fake: ChartSession;
  snapshots: RecordedSetter<MarketSnapshot>;
  quotes: RecordedSetter<QuoteSnapshot | undefined>;
  chartErrors: RecordedSetter<string | undefined>;
  latestCandles: RecordedSetter<Candle | undefined>;
  savedBars: RecordedSetter<boolean>;
  dataKeyRef: { current: string };
}

function createChartSession(): ChartSessionProbe {
  const snapshots = createActionRecorder<MarketSnapshot>({ complete: false, candles: [] });
  const quotes = createActionRecorder<QuoteSnapshot | undefined>(undefined);
  const chartErrors = createActionRecorder<string | undefined>(undefined);
  const latestCandles = createActionRecorder<Candle | undefined>(undefined);
  const savedBars = createActionRecorder<boolean>(false);
  const dataKeyRef = { current: '' };
  const currentSymbol = { current: undefined as string | undefined };
  const fake: ChartSession = {
    setSnapshot: snapshots.set,
    setQuote: quotes.set,
    setLatestCandle: latestCandles.set,
    setChartError: chartErrors.set,
    setSavedBarsShown: savedBars.set,
    dataKeyRef,
    currentSymbol,
    currentTimeframe: { current: undefined as string | undefined },
    mt5TimeframeRef: { current: 'H1' },
    latestCandleRef: { current: undefined as Candle | undefined },
  };
  return { fake, snapshots, quotes, chartErrors, latestCandles, savedBars, dataKeyRef };
}

interface ChartRecorder {
  controller: ChartController;
  symbols: string[];
  replacements: Array<{ candles: readonly Candle[]; options: ReplaceOptions }>;
  view: { resets: number };
}

function createChartRecorder(): ChartRecorder {
  const symbols: string[] = [];
  const replacements: Array<{ candles: readonly Candle[]; options: ReplaceOptions }> = [];
  const view = { resets: 0 };
  const controller = {
    setSymbol: (symbol: string) => {
      symbols.push(symbol);
    },
    replaceHistory: (candles: readonly Candle[], options: ReplaceOptions): boolean => {
      replacements.push({ candles, options });
      return false;
    },
    resetView: () => {
      view.resets += 1;
    },
    getData: () => [],
  } as unknown as ChartController;
  return { controller, symbols, replacements, view };
}

interface ChartBridgeInput {
  bridge: BridgeStatus;
  market: MarketSnapshot;
  quote?: QuoteSnapshot | null;
  account?: AccountSnapshot | undefined;
  /** True for a chart whose MT5 adapter is not built yet. */
  withoutAdapter?: boolean;
  restoreState?: SavedWindowRestoreState;
}

function runChartBridgeState(input: ChartBridgeInput) {
  const adapter = input.withoutAdapter ? null : new RecordingAdapter();
  const chart = createChartRecorder();
  const session = createChartSession();
  const run: BridgeEffectRun = { disposed: false, bridgeState: 'disconnected' };
  const restoreState: SavedWindowRestoreState = input.restoreState ?? {
    connectedAccount: undefined,
    supportedTimeframes: undefined,
  };
  const resources: BridgeMarketResources = {
    chart: { current: chart.controller },
    adapterRef: { current: adapter },
    chartBridge: silentChartBridge,
  };
  const remembered: BridgeStatus[] = [];
  const outcome: ChartOutcome = applyChartBridgeState(
    {
      run,
      session: session.fake,
      resources,
      restoreState,
      rememberBridgeIdentity: (status: BridgeStatus) => {
        remembered.push(status);
      },
    },
    adapter,
    {
      market: input.market,
      quote: input.quote ?? null,
      status: input.bridge,
      account: input.account,
    },
  );
  return { outcome, adapter, chart, session, run, restoreState, remembered };
}

function runSharedBridgeState(initial: SharedBridgeState) {
  const stores = createSharedBridgeStores();
  const run: SharedBridgeRun = { disposed: false, bridgeState: 'disconnected' };
  const remembered: BridgeStatus[] = [];
  applySharedBridgeState(
    {
      run,
      stores,
      rememberBridgeIdentity: (status: BridgeStatus) => {
        remembered.push(status);
      },
    },
    initial,
  );
  return { stores, run, remembered };
}

test('applySharedBridgeState publishes the status, account and portfolio the bridge read', () => {
  const status: BridgeStatus = { state: 'connected', account: '5001', server: 'Broker-Demo' };
  const calls = runSharedBridgeState({ status, account: payloadAccount, portfolio: payloadPortfolio });

  expect(calls.stores.connection.getState().status).toBe(status);
  expect(calls.stores.account.getState().account).toEqual(normalizedAccount);
  expect(calls.stores.portfolio.getState().portfolio).toEqual(payloadPortfolio);
  expect(calls.remembered).toEqual([status]);
  expect(calls.run.bridgeState).toBe('connected');
});

test('applySharedBridgeState leaves the account and portfolio stores empty when the bridge read none', () => {
  const status: BridgeStatus = { state: 'disconnected' };
  const calls = runSharedBridgeState({ status, account: null, portfolio: null });

  expect(calls.stores.account.getState().account).toBeUndefined();
  expect(calls.stores.portfolio.getState().portfolio).toBeUndefined();
  expect(calls.remembered).toEqual([status]);
  expect(calls.run.bridgeState).toBe('disconnected');
});

type ReaderCase = { name: string; historyReaderConnected: boolean | undefined; bound: boolean };

const readerCases: ReaderCase[] = [
  { name: 'reader connected', historyReaderConnected: true, bound: true },
  { name: 'reader disconnected', historyReaderConnected: false, bound: false },
  { name: 'reader not reported', historyReaderConnected: undefined, bound: true },
];

test('applyChartBridgeState binds the history reader to what the bridge reported', () => {
  for (const readerCase of readerCases) {
    const calls = runChartBridgeState({
      bridge: statusWithReader(readerCase.historyReaderConnected),
      market: marketOf('EURUSD', 'H1', []),
    });
    expect(calls.adapter?.historyReaderBounds, readerCase.name).toEqual([readerCase.bound]);
  }
});

type ResetCase = { name: string; state: BridgeState; resetCalls: number };

const resetCases: ResetCase[] = [
  { name: 'connected', state: 'connected', resetCalls: 0 },
  { name: 'connecting', state: 'connecting', resetCalls: 1 },
  { name: 'disconnected', state: 'disconnected', resetCalls: 1 },
  { name: 'protocol error', state: 'protocol_error', resetCalls: 1 },
];

test('applyChartBridgeState resets pending requests only while the bridge is not connected', () => {
  for (const resetCase of resetCases) {
    const status: BridgeStatus = { state: resetCase.state };
    const calls = runChartBridgeState({ bridge: status, market: marketOf('EURUSD', 'H1', []) });
    expect(calls.adapter?.resetCalls, resetCase.name).toBe(resetCase.resetCalls);
    expect(calls.remembered, resetCase.name).toEqual([status]);
    expect(calls.run.bridgeState, resetCase.name).toBe(resetCase.state);
  }
});

test('applyChartBridgeState runs without an adapter and still remembers the bridge identity', () => {
  const status: BridgeStatus = { state: 'disconnected' };
  const calls = runChartBridgeState({
    bridge: status,
    market: marketOf('EURUSD', 'H1', []),
    withoutAdapter: true,
  });
  expect(calls.adapter).toBeNull();
  expect(calls.remembered).toEqual([status]);
  expect(calls.session.dataKeyRef.current).toBe('');
});

interface SnapshotCase {
  name: string;
  state: BridgeState;
  symbol: string | undefined;
  timeframe: string | undefined;
  shown: boolean;
}

const snapshotCases: SnapshotCase[] = [
  { name: 'connected, symbol and timeframe', state: 'connected', symbol: 'EURUSD', timeframe: 'H1', shown: true },
  { name: 'connected, symbol only', state: 'connected', symbol: 'EURUSD', timeframe: undefined, shown: false },
  { name: 'connected, timeframe only', state: 'connected', symbol: undefined, timeframe: 'H1', shown: false },
  { name: 'disconnected, both parts', state: 'disconnected', symbol: 'EURUSD', timeframe: 'H1', shown: false },
];

test('applyChartBridgeState puts the snapshot on screen only when connected with a symbol and a timeframe', () => {
  for (const snapshotCase of snapshotCases) {
    const calls = runChartBridgeState({
      bridge: { state: snapshotCase.state },
      market: marketOf(snapshotCase.symbol, snapshotCase.timeframe, [validCandle]),
    });
    const snapshots = calls.session.snapshots.applied;
    expect(snapshots.length, snapshotCase.name).toBe(1);
    expect(snapshots[0]?.complete, snapshotCase.name).toBe(true);
    expect(snapshots[0]?.symbol, snapshotCase.name).toBe(snapshotCase.symbol);
    expect(snapshots[0]?.timeframe, snapshotCase.name).toBe(snapshotCase.timeframe);
    expect(snapshots[0]?.candles, snapshotCase.name).toEqual([validCandle]);
    expect(calls.chart.symbols, snapshotCase.name).toEqual(snapshotCase.shown ? ['EURUSD'] : []);
    expect(calls.session.dataKeyRef.current, snapshotCase.name).toBe(snapshotCase.shown ? 'EURUSD:H1' : '');
  }
});

test('applyChartBridgeState reports unusable candles and resets the viewport of the window it shows', () => {
  const calls = runChartBridgeState({
    bridge: { state: 'connected' },
    market: marketOf('EURUSD', 'H1', [unusableCandle]),
  });
  expect(calls.session.chartErrors.applied).toEqual([
    'MT5 returned candles, but none of them contain valid OHLC values.',
  ]);
  expect(calls.session.latestCandles.applied).toEqual([undefined]);
  expect(calls.chart.replacements).toEqual([
    { candles: [], options: { timeframe: 'H1', viewportMode: HistoryViewportMode.Reset } },
  ]);
  expect(calls.chart.view.resets).toBe(1);
});

type QuoteCase = { name: string; marketSymbol: string | undefined; quoteSymbol: string; shown: boolean };

const quoteCases: QuoteCase[] = [
  { name: 'the quote of the market symbol', marketSymbol: 'EURUSD', quoteSymbol: 'EURUSD', shown: true },
  { name: 'a quote of another symbol', marketSymbol: 'EURUSD', quoteSymbol: 'GBPUSD', shown: false },
  { name: 'a quote without a market symbol', marketSymbol: undefined, quoteSymbol: 'GBPUSD', shown: true },
];

test('applyChartBridgeState sets the quote only when it belongs to the market symbol', () => {
  for (const quoteCase of quoteCases) {
    const calls = runChartBridgeState({
      bridge: { state: 'disconnected' },
      market: marketOf(quoteCase.marketSymbol, 'H1', []),
      quote: quoteOf(quoteCase.quoteSymbol),
    });
    const expectedQuotes = quoteCase.shown ? [quoteOf(quoteCase.quoteSymbol)] : [];
    expect(calls.session.quotes.applied, quoteCase.name).toEqual(expectedQuotes);
  }
});

test('applyChartBridgeState sets no quote when the bridge sent none', () => {
  const calls = runChartBridgeState({
    bridge: { state: 'disconnected' },
    market: marketOf('EURUSD', 'H1', []),
    quote: null,
  });
  expect(calls.session.quotes.applied).toEqual([]);
});

test('applyChartBridgeState hands a connected account and its timeframes to the saved-window restore', () => {
  const supportedTimeframes = ['M1', 'H1'];
  const calls = runChartBridgeState({
    bridge: { state: 'connected', supportedTimeframes },
    market: marketOf('EURUSD', 'H1', []),
    account: payloadAccount,
  });
  expect(calls.restoreState.connectedAccount).toBe(payloadAccount);
  expect(calls.restoreState.supportedTimeframes).toBe(supportedTimeframes);
});

type RestoreCase = { name: string; bridge: BridgeStatus; account: AccountSnapshot | undefined };

const restoreCases: RestoreCase[] = [
  { name: 'a disconnected bridge with an account', bridge: { state: 'disconnected' }, account: payloadAccount },
  { name: 'a connected bridge without an account', bridge: { state: 'connected' }, account: undefined },
];

test('applyChartBridgeState keeps the account the restore held unless the bridge is connected with one', () => {
  for (const restoreCase of restoreCases) {
    const keptAccount: AccountSnapshot = { ...payloadAccount, accountLogin: '7002' };
    const calls = runChartBridgeState({
      bridge: restoreCase.bridge,
      market: marketOf('EURUSD', 'H1', []),
      account: restoreCase.account,
      restoreState: { connectedAccount: keptAccount, supportedTimeframes: undefined },
    });
    expect(calls.restoreState.connectedAccount, restoreCase.name).toBe(keptAccount);
  }
});

const eurusdHourly: LastChartSelection = { symbol: 'EURUSD', timeframe: 'H1' };

interface WindowCase {
  name: string;
  symbol: string | undefined;
  timeframe: string | undefined;
  shown: LastChartSelection | undefined;
}

const windowCases: WindowCase[] = [
  { name: 'a symbol and a timeframe', symbol: 'EURUSD', timeframe: 'H1', shown: eurusdHourly },
  { name: 'a symbol alone', symbol: 'EURUSD', timeframe: undefined, shown: undefined },
  { name: 'a timeframe alone', symbol: undefined, timeframe: 'H1', shown: undefined },
];

test('applyChartBridgeState returns the window it shows and the account it was given', () => {
  for (const windowCase of windowCases) {
    const calls = runChartBridgeState({
      bridge: { state: 'disconnected' },
      market: marketOf(windowCase.symbol, windowCase.timeframe, []),
      account: payloadAccount,
    });
    expect(calls.outcome, windowCase.name).toEqual({ shownWindow: windowCase.shown, account: payloadAccount });
  }
});
