// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { ChartBridge } from '../src/features/bridge/chartBridge';
import { createBridgeSession, type BridgeSession } from '../src/features/bridge/bridgeSession';
import { createBridgeStartup, type BridgeStartup } from '../src/features/bridge/bridgeStartup';
import { createSharedBridgeStores } from '../src/features/bridge/bridgeSessionStores';
import type { SelectionStorage } from '../src/features/bridge/lastChartSelection/chartSelectionRecord';
import type { LastChartSelection } from '../src/features/bridge/lastChartSelection/lastChartSelection';
import type { BridgeMarketResources } from '../src/features/bridge/market/bridgeMarketRuntime';
import { useChartBridgeEffects } from '../src/features/bridge/useChartBridgeEffects';
import type { Mt5DataAdapter, Mt5HistoryError } from '../src/features/chart/engine/bars/mt5DataAdapter';
import type { ChartController } from '../src/features/chart/engine/surface/chartController';
import { createChartWorkspace } from '../src/features/chart/workspace/chartWorkspace';
import type {
  AccountSnapshot,
  BarUpdate,
  BridgeStatus,
  Candle,
  HistoryPage,
  MarketSnapshot,
  QuoteSnapshot,
} from '../src/shared/bridge/types';
import { stubChartBridge } from './helpers/chartBridgeStub';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';
import {
  accountOf,
  brokerSymbolOf,
  candleOf,
  connectedStatusOf,
  marketSnapshotOf,
  quoteOf,
} from './helpers/tradingData';

const INITIAL_BARS = 300;
const HISTORY_PAGE_BARS = 1000;
const OLDER_BEFORE_MS = 1_700_000_000_000;
const ACCOUNT_KEY = '50123456@Broker-Demo';

const FIRST_BAR: Candle = candleOf({ timeMs: OLDER_BEFORE_MS, tickVolume: 10, spread: 0, realVolume: 0 });

const NEWER_BAR: Candle = candleOf({
  timeMs: 1_700_000_060_000,
  open: '1.08550',
  high: '1.08700',
  low: '1.08500',
  close: '1.08650',
  tickVolume: 12,
  spread: 0,
  realVolume: 0,
});

const OLDER_BAR: Candle = candleOf({
  timeMs: 1_699_999_940_000,
  open: '1.08400',
  high: '1.08500',
  low: '1.08350',
  close: '1.08450',
  tickVolume: 8,
  spread: 0,
  realVolume: 0,
});

const MARKET_SNAPSHOT: MarketSnapshot = marketSnapshotOf({ timeframe: 'M1', candles: [FIRST_BAR] });

const QUOTE: QuoteSnapshot = quoteOf('EURUSD', '1.08510', '1.08530', {
  last: '1.08520',
  timeMs: 1_700_000_010_000,
  volume: 4,
  volumeReal: '4',
});

const SYMBOL_INFO = brokerSymbolOf({
  volumeMax: '1000',
  fillingMode: 0,
  orderMode: 0,
  tradeExecution: 0,
  tickValueProfit: undefined,
  tickValueLoss: undefined,
  tickValueCurrency: undefined,
});

const ACCOUNT = accountOf({
  accountLogin: '50123456',
  brokerServer: 'Broker-Demo',
  currencyDigits: undefined,
});

const CONNECTED_STATUS: BridgeStatus = connectedStatusOf({
  marketSession: undefined,
  terminal: 'TC-1',
  account: '50123456',
  server: 'Broker-Demo',
  supportedTimeframes: ['M1', 'M5'],
  historyReaderConnected: true,
});

const DISCONNECTED_STATUS: BridgeStatus = {
  ...CONNECTED_STATUS,
  state: 'disconnected',
  message: 'Bridge disconnected.',
};

const BAR_UPDATE: BarUpdate = {
  symbol: 'EURUSD',
  timeframe: 'M1',
  candle: NEWER_BAR,
};

interface ChartProbe {
  readonly chart: ChartController;
  readonly symbols: string[];
  readonly histories: ReadonlyArray<readonly Candle[]>;
  readonly olderPages: Array<{ candles: readonly Candle[]; complete: boolean }>;
  readonly updatedCandles: Candle[];
  readonly toolResets: string[];
  readonly prefetches: { count: number };
}

function createChartProbe(): ChartProbe {
  let olderHandler: ((beforeMs: number) => void) | undefined;
  let data: readonly Candle[] = [];
  const symbols: string[] = [];
  const histories: Array<readonly Candle[]> = [];
  const olderPages: Array<{ candles: readonly Candle[]; complete: boolean }> = [];
  const updatedCandles: Candle[] = [];
  const toolResets: string[] = [];
  const prefetches = { count: 0 };
  const chart = {
    getData: () => data,
    setSymbol: (symbol: string) => {
      symbols.push(symbol);
    },
    replaceHistory: (candles: readonly Candle[]) => {
      histories.push(candles);
      data = candles;
      return true;
    },
    resetView: () => undefined,
    resetTools: (reason: string) => {
      toolResets.push(reason);
    },
    updateCandle: (candle: Candle) => {
      updatedCandles.push(candle);
    },
    appendOlderHistory: (candles: readonly Candle[], complete: boolean) => {
      olderPages.push({ candles, complete });
    },
    prefetchOlderHistory: () => {
      prefetches.count += 1;
    },
    requestOlderIfNeeded: () => undefined,
    olderBarsMissing: () => 0,
    baseBarsFor: (bars: number) => bars,
    initialHistoryBars: () => INITIAL_BARS,
    afterBarsDrawn: (callback: () => void) => callback(),
    get onOlderHistoryNeeded() {
      return olderHandler;
    },
    set onOlderHistoryNeeded(next: ((beforeMs: number) => void) | undefined) {
      olderHandler = next;
    },
  } as unknown as ChartController;
  return { chart, symbols, histories, olderPages, updatedCandles, toolResets, prefetches };
}

interface AdapterProbe {
  readonly adapter: Mt5DataAdapter;
  readonly readerBounds: boolean[];
  readonly requests: Array<{ symbol: string; timeframe: string; bars: number }>;
  readonly pageRequests: Array<{ symbol: string; timeframe: string; bars: number; beforeMs: number }>;
  readonly snapshots: MarketSnapshot[];
  readonly unavailable: Array<{ symbol: string; timeframe: string }>;
  readonly acceptedPages: Array<{ symbol: string; timeframe: string }>;
  readonly resetRequests: { count: number };
  readonly errorListeners: Set<(failure: Mt5HistoryError) => void>;
  readonly onErrorCalls: { count: number };
  emitError(failure: Mt5HistoryError): void;
}

function createAdapterProbe(): AdapterProbe {
  const readerBounds: boolean[] = [];
  const requests: Array<{ symbol: string; timeframe: string; bars: number }> = [];
  const pageRequests: Array<{ symbol: string; timeframe: string; bars: number; beforeMs: number }> = [];
  const snapshots: MarketSnapshot[] = [];
  const unavailable: Array<{ symbol: string; timeframe: string }> = [];
  const acceptedPages: Array<{ symbol: string; timeframe: string }> = [];
  const resetRequests = { count: 0 };
  const errorListeners = new Set<(failure: Mt5HistoryError) => void>();
  const onErrorCalls = { count: 0 };
  const adapter = {
    setHistoryReaderBound: (bound: boolean) => {
      readerBounds.push(bound);
    },
    resetRequests: () => {
      resetRequests.count += 1;
    },
    onError: (listener: (failure: Mt5HistoryError) => void) => {
      onErrorCalls.count += 1;
      errorListeners.add(listener);
      return () => {
        errorListeners.delete(listener);
      };
    },
    acceptSnapshot: (snapshot: MarketSnapshot) => {
      snapshots.push(snapshot);
    },
    acceptHistoryUnavailable: (symbol: string, timeframe: string) => {
      unavailable.push({ symbol, timeframe });
    },
    acceptHistoryPage: (symbol: string, timeframe: string) => {
      acceptedPages.push({ symbol, timeframe });
    },
    requestHistory: (symbol: string, timeframe: string, bars = HISTORY_PAGE_BARS) => {
      requests.push({ symbol, timeframe, bars });
      return Promise.resolve();
    },
    requestHistoryPage: (symbol: string, timeframe: string, bars: number, beforeMs: number) => {
      pageRequests.push({ symbol, timeframe, bars, beforeMs });
      return Promise.resolve();
    },
  } as unknown as Mt5DataAdapter;
  return {
    adapter,
    readerBounds,
    requests,
    pageRequests,
    snapshots,
    unavailable,
    acceptedPages,
    resetRequests,
    errorListeners,
    onErrorCalls,
    emitError: (failure: Mt5HistoryError) => {
      for (const listener of [...errorListeners]) {
        listener(failure);
      }
    },
  };
}

function createSelectionStorage(saved?: { accountKey: string; selection: LastChartSelection }): SelectionStorage {
  const selections = new Map<string, LastChartSelection>();
  if (saved) {
    selections.set(saved.accountKey, saved.selection);
  }
  return {
    load: (accountKey) => (accountKey === undefined ? undefined : selections.get(accountKey)),
    save: (accountKey, selection) => {
      selections.set(accountKey, selection);
    },
  };
}

interface CountingStartup {
  readonly startup: BridgeStartup;
  readonly settledReads: { count: number };
}

function createCountingStartup(): CountingStartup {
  const base = createBridgeStartup();
  const settledReads = { count: 0 };
  const startup: BridgeStartup = {
    get settled() {
      settledReads.count += 1;
      return base.settled;
    },
    join<State>(read: Promise<State>, onReady: (state: State) => void): () => void {
      return base.join(read, onReady);
    },
    joinedReads: () => base.joinedReads(),
    settle: (runtimeAvailable: boolean) => base.settle(runtimeAvailable),
  };
  return { startup, settledReads };
}

interface DeferredStartup {
  readonly startup: BridgeStartup;
  hasRead(): boolean;
  handOver(): void;
}

function createDeferredStartup(): DeferredStartup {
  let readReady = false;
  let handOverCallback: (() => void) | undefined;
  const startup: BridgeStartup = {
    settled: Promise.resolve(true),
    join<State>(read: Promise<State>, onReady: (state: State) => void): () => void {
      void read.then(
        (state) => {
          readReady = true;
          handOverCallback = () => onReady(state);
        },
        () => undefined,
      );
      return () => undefined;
    },
    joinedReads: () => Promise.resolve(),
    settle: () => undefined,
  };
  return {
    startup,
    hasRead: () => readReady,
    handOver: () => {
      handOverCallback?.();
    },
  };
}

interface FrameQueue {
  readonly callbacks: Map<number, FrameRequestCallback>;
  nextId: number;
}

let frameQueue: FrameQueue = { callbacks: new Map(), nextId: 1 };

function installFrameClock(): void {
  frameQueue = { callbacks: new Map(), nextId: 1 };
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback): number => {
    const id = frameQueue.nextId;
    frameQueue.nextId += 1;
    frameQueue.callbacks.set(id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number): void => {
    frameQueue.callbacks.delete(id);
  });
}

function pendingFrames(): number {
  return frameQueue.callbacks.size;
}

function flushFrames(): void {
  const callbacks = [...frameQueue.callbacks.values()];
  frameQueue.callbacks.clear();
  for (const callback of callbacks) {
    callback(0);
  }
}

interface RigOptions {
  readonly status?: BridgeStatus;
  readonly account?: AccountSnapshot | null;
  readonly market?: MarketSnapshot;
  readonly quote?: QuoteSnapshot | null;
  readonly chartAttached?: boolean;
  readonly adapterAttached?: boolean;
  readonly chartBridge?: ChartBridge;
  readonly savedSelection?: { accountKey: string; selection: LastChartSelection };
  readonly startup?: BridgeStartup;
  readonly settleStartup?: boolean;
  readonly startupAvailable?: boolean;
  readonly failMarketRead?: boolean;
}

interface EffectProps {
  readonly session: BridgeSession;
  readonly chart: BridgeMarketResources['chart'];
  readonly adapterRef: BridgeMarketResources['adapterRef'];
  readonly chartBridge: ChartBridge;
  readonly startup: BridgeStartup;
}

interface BridgeRig {
  readonly session: BridgeSession;
  readonly chart: ChartProbe;
  readonly adapter: AdapterProbe;
  readonly workspace: ReturnType<typeof createChartWorkspace>;
  readonly startup: BridgeStartup;
  unmount(): void;
  rerender(overrides: Partial<EffectProps>): void;
}

let host: TauriHost;

beforeEach(() => {
  host = createTauriHost();
  installFrameClock();
});

afterEach(() => {
  cleanup();
  host.restore();
  vi.unstubAllGlobals();
  frameQueue = { callbacks: new Map(), nextId: 1 };
});

async function flush(turns = 64): Promise<void> {
  await act(async () => {
    for (let turn = 0; turn < turns; turn += 1) {
      await Promise.resolve();
    }
  });
}

async function emitEvent(event: string, payload?: unknown): Promise<void> {
  await act(async () => {
    await host.emit(event, payload);
  });
  await flush();
}

function mountRig(options: RigOptions = {}): BridgeRig {
  const startup = options.startup ?? createBridgeStartup();
  const sharedStores = createSharedBridgeStores();
  const workspace = createChartWorkspace();
  const chartProbe = createChartProbe();
  const adapterProbe = createAdapterProbe();
  workspace.chart.current = options.chartAttached === false ? null : chartProbe.chart;
  workspace.adapterRef.current = options.adapterAttached === false ? null : adapterProbe.adapter;
  const chartBridge = options.chartBridge ?? workspace.chartBridge;
  if (options.chartBridge !== undefined) {
    workspace.chartBridge = chartBridge;
  }
  const session = createBridgeSession({
    shared: { stores: sharedStores, startup },
    workspace,
    selectionStorage: createSelectionStorage(options.savedSelection),
  });
  session.setStatus(options.status ?? CONNECTED_STATUS);
  if (options.account !== null) {
    session.setAccount(options.account ?? ACCOUNT);
  }
  host.replies.get_market_snapshot = () => {
    if (options.failMarketRead) {
      throw new Error('Market snapshot read failed.');
    }
    return options.market ?? MARKET_SNAPSHOT;
  };
  host.replies.get_quote_snapshot = () => options.quote ?? null;
  host.replies.load_cached_bars = () => [];
  host.replies.stop_chart_tick_bars = () => undefined;
  if (options.settleStartup !== false) {
    startup.settle(options.startupAvailable ?? true);
  }
  let props: EffectProps = {
    session,
    chart: workspace.chart,
    adapterRef: workspace.adapterRef,
    chartBridge,
    startup,
  };
  const hook = renderHook(
    (current: EffectProps) =>
      useChartBridgeEffects(current.session, {
        chart: current.chart,
        adapterRef: current.adapterRef,
        chartBridge: current.chartBridge,
        startup: current.startup,
      }),
    { initialProps: props },
  );
  return {
    session,
    chart: chartProbe,
    adapter: adapterProbe,
    workspace,
    startup,
    unmount: () => hook.unmount(),
    rerender: (overrides) => {
      props = { ...props, ...overrides };
      hook.rerender(props);
    },
  };
}

/** Settles the startup the held events wait on, then lets the effect take them. */
async function settleStartupAndFlush(rig: BridgeRig): Promise<void> {
  act(() => {
    rig.startup.settle(true);
  });
  await flush();
}

/** Asks the chart for the page before `OLDER_BEFORE_MS`, as the chart does when the user scrolls back. */
function requestOlderHistory(request: ((beforeMs: number) => void) | undefined): void {
  act(() => {
    request?.(OLDER_BEFORE_MS);
  });
}

/** Mounts the effect over a startup the case hands over later, and checks its read is waiting for that hand-over. */
async function mountAwaitingHandover(): Promise<{ deferred: DeferredStartup; rig: BridgeRig }> {
  const deferred = createDeferredStartup();
  const rig = mountRig({ startup: deferred.startup, settleStartup: false });
  await flush();
  expect(deferred.hasRead()).toBe(true);
  return { deferred, rig };
}

/** Emits a quote while the startup is unsettled and expects the chart to hold it, then settles the startup. */
async function holdQuoteThenSettle(rig: BridgeRig): Promise<void> {
  await emitEvent('quote-update', QUOTE);
  expect(rig.session.stores.quote.getState().quote).toBeUndefined();
  await settleStartupAndFlush(rig);
}

/** Mounts the effect over an unsettled startup, then holds a quote until the startup settles. */
async function mountAndHoldQuote(options: RigOptions): Promise<BridgeRig> {
  const rig = mountRig(options);
  await flush();
  await holdQuoteThenSettle(rig);
  return rig;
}

function expectConnectedStatus(rig: BridgeRig): void {
  expect(rig.session.stores.connection.getState().status).toStrictEqual(CONNECTED_STATUS);
}

test('applies the fetched chart state and starts the shown window', async () => {
  const rig = mountRig();
  await flush();

  expect(rig.session.stores.market.getState().snapshot).toStrictEqual(MARKET_SNAPSHOT);
  expect(rig.session.stores.market.getState().latestCandle).toStrictEqual(FIRST_BAR);
  expect(rig.session.currentSymbol.current).toBe('EURUSD');
  expect(rig.session.currentTimeframe.current).toBe('M1');
  expect(rig.chart.symbols).toStrictEqual(['EURUSD']);
  expect(rig.chart.histories).toStrictEqual([[FIRST_BAR]]);
  expect(rig.adapter.readerBounds).toStrictEqual([true]);
  expect(rig.adapter.snapshots).toStrictEqual([MARKET_SNAPSHOT]);
  expect(rig.adapter.requests).toStrictEqual([{ symbol: 'EURUSD', timeframe: 'M1', bars: INITIAL_BARS }]);
  expect(rig.adapter.onErrorCalls.count).toBe(1);
  expect(rig.adapter.errorListeners.size).toBe(1);
  expect(typeof rig.chart.chart.onOlderHistoryNeeded).toBe('function');
  expect(rig.session.tickBarsRef.current).not.toBeNull();
  expectConnectedStatus(rig);
});

test('starts without a chart and still requests the shown window', async () => {
  const rig = mountRig({ chartAttached: false });
  await flush();

  expect(rig.chart.chart.onOlderHistoryNeeded).toBeUndefined();
  expect(rig.adapter.requests).toStrictEqual([{ symbol: 'EURUSD', timeframe: 'M1', bars: INITIAL_BARS }]);
  expectConnectedStatus(rig);
});

test('resets the chart when a bridge status event disconnects', async () => {
  const rig = mountRig();
  await flush();

  await emitEvent('bridge-status', DISCONNECTED_STATUS);

  expect(rig.session.currentSymbol.current).toBeUndefined();
  expect(rig.session.currentTimeframe.current).toBeUndefined();
  expect(rig.session.stores.market.getState().latestCandle).toBeUndefined();
  expect(rig.chart.toolResets).toStrictEqual(['session']);
  expect(rig.adapter.resetRequests.count).toBe(1);
});

test('replaces the snapshot when a market snapshot event arrives', async () => {
  const rig = mountRig();
  await flush();

  await emitEvent('market-snapshot', { ...MARKET_SNAPSHOT, candles: [NEWER_BAR] });

  expect(rig.session.stores.market.getState().snapshot).toStrictEqual({
    symbol: 'EURUSD',
    timeframe: 'M1',
    complete: true,
    candles: [NEWER_BAR],
  });
  expect(rig.session.stores.market.getState().latestCandle).toStrictEqual(NEWER_BAR);
  expect(rig.chart.histories.at(-1)).toStrictEqual([NEWER_BAR]);
});

test('appends a matching older history page', async () => {
  const rig = mountRig();
  await flush();
  const olderHistoryRequest = rig.chart.chart.onOlderHistoryNeeded;
  expect(typeof olderHistoryRequest).toBe('function');

  requestOlderHistory(olderHistoryRequest);
  expect(rig.adapter.pageRequests).toStrictEqual([
    { symbol: 'EURUSD', timeframe: 'M1', bars: HISTORY_PAGE_BARS, beforeMs: OLDER_BEFORE_MS },
  ]);

  const page: HistoryPage = {
    symbol: 'EURUSD',
    timeframe: 'M1',
    complete: false,
    beforeMs: OLDER_BEFORE_MS,
    candles: [OLDER_BAR],
  };
  await emitEvent('history-page', page);

  expect(rig.adapter.acceptedPages).toStrictEqual([{ symbol: 'EURUSD', timeframe: 'M1' }]);
  expect(rig.chart.olderPages).toStrictEqual([{ candles: [OLDER_BAR], complete: false }]);
});

test('records a history unavailable event for the current selection', async () => {
  const rig = mountRig();
  await flush();

  await emitEvent('history-unavailable', { symbol: 'EURUSD', timeframe: 'M1' });

  expect(rig.session.stores.market.getState().historyUnavailable).toStrictEqual({
    symbol: 'EURUSD',
    timeframe: 'M1',
  });
  expect(rig.adapter.unavailable).toStrictEqual([{ symbol: 'EURUSD', timeframe: 'M1' }]);
});

test('shows the selection fallback message', async () => {
  const rig = mountRig();
  await flush();

  await emitEvent('selection-fallback', { symbol: 'GBPUSD', shownSymbol: 'EURUSD' });

  expect(rig.session.stores.market.getState().chartError).toBe(
    'GBPUSD is not available on this account — showing EURUSD',
  );
});

test('publishes symbol info from its event', async () => {
  const rig = mountRig();
  await flush();

  await emitEvent('symbol-info', SYMBOL_INFO);

  expect(rig.session.stores.market.getState().instrument).toStrictEqual(SYMBOL_INFO);
});

test('publishes a quote update from its event', async () => {
  const rig = mountRig();
  await flush();

  await emitEvent('quote-update', QUOTE);

  expect(rig.session.stores.quote.getState().quote).toStrictEqual(QUOTE);
});

test('restores the saved selection account from an account snapshot event', async () => {
  const rig = mountRig({
    status: { ...CONNECTED_STATUS, supportedTimeframes: ['M1'] },
    account: null,
    savedSelection: { accountKey: ACCOUNT_KEY, selection: { symbol: 'GBPUSD', timeframe: 'M5' } },
  });
  await flush();
  expect(rig.adapter.requests).toStrictEqual([{ symbol: 'EURUSD', timeframe: 'M1', bars: INITIAL_BARS }]);

  await emitEvent('account-snapshot', ACCOUNT);

  expect(rig.session.stores.market.getState().unservedSavedChart).toStrictEqual({
    symbol: 'GBPUSD',
    timeframe: 'M5',
  });
  expect(rig.session.targetSymbol.current).toBe('GBPUSD');
  expect(rig.session.loadingTimeframeRef.current).toBe('M5');
  expect(rig.session.stores.market.getState().snapshot).toStrictEqual({ complete: false, candles: [] });
  expect(rig.chart.symbols.at(-1)).toBe('');
});

test('redraws a live bar after the next frame', async () => {
  const rig = mountRig();
  await flush();
  expect(pendingFrames()).toBe(0);

  await emitEvent('bar-update', BAR_UPDATE);
  expect(pendingFrames()).toBe(1);

  act(() => {
    flushFrames();
  });
  expect(rig.chart.updatedCandles).toStrictEqual([NEWER_BAR]);
  expect(rig.session.stores.market.getState().latestCandle).toStrictEqual(NEWER_BAR);
});

test('waits for listener registration before reading the chart state', async () => {
  const listens: Array<{ event: string; resolve: () => void }> = [];
  const invokes: string[] = [];
  const bridge: ChartBridge = {
    invoke<Answer>(command: string): Promise<Answer> {
      invokes.push(command);
      if (command === 'get_market_snapshot') {
        return Promise.resolve(MARKET_SNAPSHOT as unknown as Answer);
      }
      return Promise.resolve(null as unknown as Answer);
    },
    listen<_Payload>(eventName: string): Promise<() => void> {
      return new Promise((resolve) => {
        listens.push({ event: eventName, resolve: () => resolve(() => undefined) });
      });
    },
  };
  const rig = mountRig({ chartBridge: bridge });
  await flush();

  expect(invokes).toStrictEqual([]);
  expect(listens.map((entry) => entry.event)).toContain('market-snapshot');

  await act(async () => {
    for (const entry of listens) {
      entry.resolve();
    }
    await Promise.resolve();
  });
  await flush();

  expect(invokes).toStrictEqual(['get_market_snapshot', 'get_quote_snapshot']);
  expect(rig.session.currentSymbol.current).toBe('EURUSD');
});

test('reports a failure when the chart state read fails', async () => {
  const rig = mountRig({ failMarketRead: true });
  await flush();

  expect(rig.session.stores.connection.getState().status).toStrictEqual({
    state: 'disconnected',
    message: 'Bridge event listeners could not be initialized.',
  });
  expect(rig.session.stores.market.getState().snapshot).toStrictEqual({ complete: false, candles: [] });
  expect(rig.adapter.requests).toStrictEqual([]);
});

test('keeps the status when startup reports no shared runtime', async () => {
  const rig = mountRig({ failMarketRead: true, startupAvailable: false });
  await flush();

  expectConnectedStatus(rig);
});

test('stops waiting for a failure report when disposed before startup settles', async () => {
  const counting = createCountingStartup();
  const rig = mountRig({ failMarketRead: true, startup: counting.startup, settleStartup: false });
  await flush();
  expect(counting.settledReads.count).toBe(1);
  expectConnectedStatus(rig);

  act(() => {
    rig.unmount();
  });
  act(() => {
    counting.startup.settle(true);
  });
  await flush();

  expectConnectedStatus(rig);
});

test('does not read startup when a failure arrives after disposal', async () => {
  let rejectMarket: (error: Error) => void = () => undefined;
  const marketRead = new Promise<MarketSnapshot>((_, reject) => {
    rejectMarket = reject;
  });
  const bridge = stubChartBridge({
    invoke<Answer>(command: string): Promise<Answer> {
      if (command === 'get_market_snapshot') {
        return marketRead as unknown as Promise<Answer>;
      }
      return Promise.resolve(null as unknown as Answer);
    },
  });
  const counting = createCountingStartup();
  const rig = mountRig({ chartBridge: bridge, startup: counting.startup, settleStartup: false });
  await flush();

  act(() => {
    rig.unmount();
  });
  rejectMarket(new Error('Late chart state failure.'));
  await flush();

  expect(counting.settledReads.count).toBe(0);
  expectConnectedStatus(rig);
  expect(rig.session.stores.market.getState().snapshot).toStrictEqual({ complete: false, candles: [] });
});

test('releases held events after installing the adapter listener', async () => {
  const rig = await mountAndHoldQuote({ settleStartup: false });

  expect(rig.session.stores.quote.getState().quote).toStrictEqual(QUOTE);
  expect(rig.adapter.errorListeners.size).toBe(1);
  expectConnectedStatus(rig);
});

test('releases held events without an adapter and reports no failure', async () => {
  const rig = await mountAndHoldQuote({ adapterAttached: false, settleStartup: false });

  expect(rig.session.stores.quote.getState().quote).toStrictEqual(QUOTE);
  expect(rig.session.stores.market.getState().snapshot).toStrictEqual(MARKET_SNAPSHOT);
  expect(rig.chart.chart.onOlderHistoryNeeded).toBeUndefined();
  expectConnectedStatus(rig);
});

test('forwards adapter errors to the chart error', async () => {
  const rig = mountRig();
  await flush();
  expect(rig.adapter.errorListeners.size).toBe(1);

  act(() => {
    rig.adapter.emitError({
      kind: 'dispatch',
      message: 'History request failed.',
      symbol: 'EURUSD',
      timeframe: 'M1',
    });
  });

  expect(rig.session.stores.market.getState().chartError).toBe('History request could not be sent.');
});

test('installs the older history request on the chart and clears it on unmount', async () => {
  const rig = mountRig();
  await flush();
  const installed = rig.chart.chart.onOlderHistoryNeeded;
  expect(typeof installed).toBe('function');

  requestOlderHistory(installed);
  expect(rig.adapter.pageRequests).toStrictEqual([
    { symbol: 'EURUSD', timeframe: 'M1', bars: HISTORY_PAGE_BARS, beforeMs: OLDER_BEFORE_MS },
  ]);

  rig.unmount();
  expect(rig.chart.chart.onOlderHistoryNeeded).toBeUndefined();
});

test('leaves a replaced older history callback alone on unmount', async () => {
  const rig = mountRig();
  await flush();
  const replacement = (): void => undefined;
  rig.chart.chart.onOlderHistoryNeeded = replacement;

  rig.unmount();

  expect(rig.chart.chart.onOlderHistoryNeeded).toBe(replacement);
});

test('reports a failure when listener registration rejects', async () => {
  const bridge: ChartBridge = {
    invoke<Answer>(command: string): Promise<Answer> {
      if (command === 'get_market_snapshot') {
        return Promise.resolve(MARKET_SNAPSHOT as unknown as Answer);
      }
      return Promise.resolve(null as unknown as Answer);
    },
    listen<_Payload>(): Promise<() => void> {
      return Promise.reject(new Error('Listener registration failed.'));
    },
  };
  const rig = mountRig({ chartBridge: bridge });
  await flush();

  expect(rig.session.stores.market.getState().snapshot).toStrictEqual(MARKET_SNAPSHOT);
  expect(rig.session.stores.connection.getState().status).toStrictEqual({
    state: 'disconnected',
    message: 'Bridge event listeners could not be initialized.',
  });
});

test('stops the start after unmount while awaiting registration', async () => {
  const { deferred, rig } = await mountAwaitingHandover();

  act(() => {
    deferred.handOver();
    rig.unmount();
  });
  await flush();

  expect(rig.adapter.onErrorCalls.count).toBe(0);
  expect(rig.adapter.requests).toStrictEqual([]);
  expect(rig.chart.chart.onOlderHistoryNeeded).toBeUndefined();
  expect(rig.session.tickBarsRef.current).toBeNull();
});

test('ignores a late startup handover after unmount', async () => {
  const { deferred, rig } = await mountAwaitingHandover();

  rig.unmount();
  act(() => {
    deferred.handOver();
  });
  await flush();

  expect(rig.session.stores.market.getState().snapshot).toStrictEqual({ complete: false, candles: [] });
  expect(rig.adapter.snapshots).toStrictEqual([]);
  expect(rig.chart.symbols).toStrictEqual([]);
});

test('clears the restore state, tick bars and subscriptions on unmount', async () => {
  const rig = mountRig();
  await flush();
  act(() => {
    rig.session.setRetriedSavedSymbol('EURUSD');
  });
  expect(rig.session.stores.market.getState().retriedSavedSymbol).toBe('EURUSD');
  expect(rig.session.tickBarsRef.current).not.toBeNull();
  expect(typeof rig.chart.chart.onOlderHistoryNeeded).toBe('function');
  expect(rig.adapter.errorListeners.size).toBe(1);

  rig.unmount();

  expect(rig.session.stores.market.getState().retriedSavedSymbol).toBeUndefined();
  expect(rig.session.tickBarsRef.current).toBeNull();
  expect(rig.chart.chart.onOlderHistoryNeeded).toBeUndefined();
  expect(rig.adapter.errorListeners.size).toBe(0);
});

async function expectFrameCancelledOnUnmount(stage: () => Promise<void>): Promise<void> {
  const rig = mountRig();
  await flush();
  await stage();
  expect(pendingFrames()).toBe(1);

  rig.unmount();

  expect(pendingFrames()).toBe(0);
}

test('unmount cancels the candle frame queued by a live bar', async () => {
  await expectFrameCancelledOnUnmount(async () => {
    await emitEvent('bar-update', BAR_UPDATE);
  });
});

test('unmount cancels the prefetch frame queued by a new snapshot', async () => {
  await expectFrameCancelledOnUnmount(async () => {
    await emitEvent('market-snapshot', { ...MARKET_SNAPSHOT, candles: [NEWER_BAR] });
  });
});

test('re-runs the effect when a dependency changes', async () => {
  const rig = mountRig();
  await flush();
  expect(typeof rig.chart.chart.onOlderHistoryNeeded).toBe('function');
  const next = createChartProbe();

  rig.rerender({ chart: { current: next.chart } });
  await flush();

  expect(rig.chart.chart.onOlderHistoryNeeded).toBeUndefined();
  expect(typeof next.chart.onOlderHistoryNeeded).toBe('function');
  expect(next.symbols).toStrictEqual(['EURUSD']);
});
