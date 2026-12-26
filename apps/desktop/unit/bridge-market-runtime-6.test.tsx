// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import type { ChartBridge } from '../src/features/bridge/chartBridge';
import {
  createBridgeSessionStores,
  createSharedBridgeStores,
  type BridgeSessionStores,
} from '../src/features/bridge/bridgeSessionStores';
import { createBridgeMarketRuntime, type BridgeEffectRun } from '../src/features/bridge/market/bridgeMarketRuntime';
import type { ChartTickBars } from '../src/features/bridge/market/chartTickBars';
import type { ChartTickPriceBasis } from '../src/features/bridge/market/chartTickBarsTransport';
import { createMarketDataConnection } from '../src/features/bridge/marketDataPort';
import type { Mt5DataAdapter } from '../src/features/chart/engine/bars/mt5DataAdapter';
import type { ChartController } from '../src/features/chart/engine/surface/chartController';
import type { BrokerSymbol, Candle, MarketSnapshot } from '../src/shared/bridge/types';
import { hostSymbolOf } from './helpers/marketRuntimeRig';

/** One broker day's midnight: the minute and hour aggregation grids restart there. */
const MIDNIGHT_MS = Date.UTC(2024, 0, 1);
const MINUTE_MS = 60_000;

/** The MT5 series the session last showed, which recording another one changes. */
const SHOWN_MT5_TIMEFRAME = 'M15';

/** The market store's snapshot before any window is accepted. */
const EMPTY_WINDOW: MarketSnapshot = { complete: false, candles: [] };

/** The metadata the host sends for the symbol a pick awaits. */
const PICK_METADATA: BrokerSymbol = hostSymbolOf('EURUSD', { description: 'Euro vs US Dollar' });

/** One candle the bridge sent, valid for the chart, its prices as the wire strings. */
function candleAt(timeMs: number, shape: Partial<Candle> = {}): Candle {
  return {
    timeMs,
    open: '1.10000',
    high: '1.10200',
    low: '1.09900',
    close: '1.10100',
    tickVolume: 5,
    spread: 10,
    realVolume: 0,
    ...shape,
  };
}

/** One complete window the bridge published for `symbol` on `timeframe`. */
function windowOf(symbol: string | undefined, timeframe: string | undefined, candles: Candle[]): MarketSnapshot {
  return { symbol, timeframe, complete: true, candles };
}

/** One chart command the runtime sent, in the order the chart took it. */
interface ChartCommand {
  readonly name: string;
  readonly detail?: unknown;
}

/** The chart the runtime draws through, recording every command it sends. */
function createChartRecorder(): { chart: ChartController; commands: ChartCommand[] } {
  const commands: ChartCommand[] = [];
  const chart = {
    getData: () => [],
    initialHistoryBars: () => 100,
    setSymbol: (symbol: string) => {
      commands.push({ name: 'setSymbol', detail: symbol });
    },
    replaceHistory: (candles: readonly Candle[], options: { timeframe?: string; viewportMode?: string } = {}) => {
      commands.push({ name: 'replaceHistory', detail: { count: candles.length, ...options } });
      return false;
    },
    resetView: () => {
      commands.push({ name: 'resetView' });
    },
    updateCandle: (candle: Candle) => {
      commands.push({ name: 'updateCandle', detail: candle.timeMs });
    },
    prefetchOlderHistory: () => undefined,
  } as unknown as ChartController;
  return { chart, commands };
}

/** The commands an accepted window of `symbol` sends to a pane that holds no bar yet. */
function seriesReplacement(symbol: string, count: number, timeframe: string): ChartCommand[] {
  return [
    { name: 'setSymbol', detail: symbol },
    { name: 'replaceHistory', detail: { count, timeframe, viewportMode: 'reset' } },
    { name: 'resetView' },
  ];
}

/** The MT5 history adapter the runtime dispatches accepted windows to, keeping each one it took. */
function createAdapterRecorder(): { adapter: Mt5DataAdapter; snapshots: MarketSnapshot[] } {
  const snapshots: MarketSnapshot[] = [];
  const adapter = {
    acceptSnapshot: (snapshot: MarketSnapshot) => {
      snapshots.push(snapshot);
    },
  } as unknown as Mt5DataAdapter;
  return { adapter, snapshots };
}

/** One command the runtime sent through the chart bridge. */
interface BridgeCommand {
  readonly command: string;
  readonly args: Record<string, unknown>;
}

/** The chart bridge: it records every command and answers none. */
function createBridgeRecorder(): { bridge: ChartBridge; commands: BridgeCommand[] } {
  const commands: BridgeCommand[] = [];
  const bridge: ChartBridge = {
    invoke: async (command, args) => {
      commands.push({ command, args: args ?? {} });
      return undefined as never;
    },
    listen: async () => () => undefined,
  };
  return { bridge, commands };
}

/** The session refs a runtime reads its selection and its frame state from. */
interface MarketRefs {
  readonly targetSymbol: { current: string | undefined };
  readonly pendingMetadata: { current: BrokerSymbol | undefined };
  readonly currentSymbol: { current: string | undefined };
  readonly currentTimeframe: { current: string | undefined };
  readonly loadingTimeframeRef: { current: string | undefined };
  readonly mt5TimeframeRef: { current: string };
  readonly requestedTickIntervalRef: { current: string | null };
  readonly latestCandleRef: { current: Candle | undefined };
  readonly chartPriceBasisRef: { current: ChartTickPriceBasis };
  readonly dataKeyRef: { current: string };
}

/** What one case arranges in the session before it hands the runtime an event. */
interface MarketState {
  readonly symbol?: string;
  readonly timeframe?: string;
  readonly pickSymbol?: string;
  readonly loading?: string;
  readonly requestedTick?: string;
  readonly latestCandle?: Candle;
  readonly disposed?: boolean;
  readonly bridgeState?: BridgeEffectRun['bridgeState'];
  readonly withoutAdapter?: boolean;
}

/** One window the runtime handed the saved window restore. */
interface AcceptedWindow {
  readonly symbol: string | undefined;
  readonly timeframe: string | undefined;
}

/** One runtime under test, with the state it reads and every port it writes through. */
interface MarketRig {
  readonly runtime: ReturnType<typeof createBridgeMarketRuntime>;
  readonly stores: BridgeSessionStores;
  readonly refs: MarketRefs;
  readonly chartCommands: ChartCommand[];
  readonly adapterSnapshots: MarketSnapshot[];
  readonly acceptedWindows: AcceptedWindow[];
  readonly bridgeCommands: BridgeCommand[];
  readonly tickBarsRef: { current: ChartTickBars | null };
}

/** Builds one runtime over real stores, over a session arranged as `state` says. */
function createMarketRig(state: MarketState = {}): MarketRig {
  const stores = createBridgeSessionStores(createSharedBridgeStores());
  const refs: MarketRefs = {
    targetSymbol: { current: state.pickSymbol },
    pendingMetadata: { current: undefined },
    currentSymbol: { current: state.symbol },
    currentTimeframe: { current: state.timeframe },
    loadingTimeframeRef: { current: state.loading },
    mt5TimeframeRef: { current: SHOWN_MT5_TIMEFRAME },
    requestedTickIntervalRef: { current: state.requestedTick ?? null },
    latestCandleRef: { current: state.latestCandle },
    chartPriceBasisRef: { current: null },
    dataKeyRef: { current: '' },
  };
  stores.market.setters.setLoadingTimeframe(state.loading);
  const chart = createChartRecorder();
  const adapter = createAdapterRecorder();
  const bridge = createBridgeRecorder();
  const acceptedWindows: AcceptedWindow[] = [];
  const run: BridgeEffectRun = { disposed: state.disposed ?? false, bridgeState: state.bridgeState ?? 'connected' };
  const tickBarsRef: { current: ChartTickBars | null } = { current: null };
  const runtime = createBridgeMarketRuntime(
    run,
    {
      loadingTimeframeRef: refs.loadingTimeframeRef,
      setLoadingTimeframe: stores.market.setters.setLoadingTimeframe,
      setChartError: stores.market.setters.setChartError,
      setSavedBarsShown: stores.market.setters.setSavedBarsShown,
      setSnapshot: stores.market.setters.setSnapshot,
      setLatestCandle: stores.market.setters.setLatestCandle,
      setQuote: stores.quote.setters.setQuote,
      setInstrument: stores.market.setters.setInstrument,
      setLastSymbolSelection: stores.market.setters.setLastSymbolSelection,
      setSymbolLoading: stores.market.setters.setSymbolLoading,
      setTickPickPending: stores.market.setters.setTickPickPending,
      setOlderBarsProgress: stores.market.setters.setOlderBarsProgress,
      setHistoryWaitStartedAtMs: stores.market.setters.setHistoryWaitStartedAtMs,
      setHistoryUnavailable: stores.market.setters.setHistoryUnavailable,
      targetSymbol: refs.targetSymbol,
      pendingMetadata: refs.pendingMetadata,
      currentSymbol: refs.currentSymbol,
      currentTimeframe: refs.currentTimeframe,
      mt5TimeframeRef: refs.mt5TimeframeRef,
      requestedTickIntervalRef: refs.requestedTickIntervalRef,
      latestCandleRef: refs.latestCandleRef,
      chartPriceBasisRef: refs.chartPriceBasisRef,
      dataKeyRef: refs.dataKeyRef,
      marketData: createMarketDataConnection(bridge.bridge),
      stores,
    },
    {
      chart: { current: chart.chart },
      adapterRef: { current: state.withoutAdapter === true ? null : adapter.adapter },
      chartBridge: bridge.bridge,
    },
    tickBarsRef,
    {
      onWindowFailed: () => false,
      onWindowAccepted: (symbol, timeframe) => {
        acceptedWindows.push({ symbol, timeframe });
      },
    },
  );
  return {
    runtime,
    stores,
    refs,
    chartCommands: chart.commands,
    adapterSnapshots: adapter.snapshots,
    acceptedWindows,
    bridgeCommands: bridge.commands,
    tickBarsRef,
  };
}

/** Puts the session in the state of a pick whose window the bridge still owes. */
function awaitPickedWindow(rig: MarketRig, symbol: string): void {
  rig.refs.pendingMetadata.current = { ...PICK_METADATA, symbol };
  rig.stores.market.setters.setSymbolLoading(true);
  rig.stores.market.setters.setTickPickPending(true);
  rig.stores.market.setters.setHistoryWaitStartedAtMs(MIDNIGHT_MS);
  rig.stores.market.setters.setHistoryUnavailable({ symbol, timeframe: 'M5' });
}

/** What a window the runtime drew nothing of leaves behind: no store write and no chart work. */
function expectNothingDrawn(rig: MarketRig): void {
  expect(rig.stores.market.getState().snapshot).toStrictEqual(EMPTY_WINDOW);
  expect(rig.stores.market.getState().latestCandle).toBeUndefined();
  expect(rig.chartCommands).toEqual([]);
  expect(rig.adapterSnapshots).toEqual([]);
}

/** What a runtime that ignored a window leaves behind: nothing drawn and no recorded answer. */
function expectNoWindowAccepted(rig: MarketRig): void {
  expectNothingDrawn(rig);
  expect(rig.acceptedWindows).toEqual([]);
}

/**
 * A window older than the bars on screen still answers the request its selection made, so the request
 * is settled and recorded; only its bars are dropped rather than step the pane back.
 */
function expectStaleWindowSettled(rig: MarketRig, symbol: string, timeframe: string): void {
  expectNothingDrawn(rig);
  expect(rig.acceptedWindows).toStrictEqual([{ symbol, timeframe }]);
}

/** Lets the tick read the runtime opened reach the bridge door. */
async function settleBridge(): Promise<void> {
  for (let turn = 0; turn < 8; turn += 1) {
    await Promise.resolve();
  }
}

/** The frames the runtime asked the browser to paint, run only when a case decides to paint. */
interface FrameQueue {
  /** How many frames are waiting to be painted. */
  pending(): number;
  /** Runs every frame the runtime queued, as the browser would on its next paint. */
  paint(): void;
}

/** One callback the runtime queued for the next paint. */
type FrameCallback = (timeMs: number) => void;

/** Replaces the browser frame queue, so a case decides when a queued frame runs. */
function installFrameQueue(): FrameQueue {
  const frames = new Map<number, FrameCallback>();
  let nextHandle = 1;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameCallback) => {
    const handle = nextHandle;
    nextHandle += 1;
    frames.set(handle, callback);
    return handle;
  });
  vi.stubGlobal('cancelAnimationFrame', (handle: number) => {
    frames.delete(handle);
  });
  return {
    pending: () => frames.size,
    paint: () => {
      const callbacks = [...frames.values()];
      frames.clear();
      for (const callback of callbacks) {
        callback(0);
      }
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test('a tick window of the pick settles the request and clears the wait it owed', () => {
  const rig = tickPickRig('T10');
  const published = windowOf('EURUSD', 'M5', [candleAt(MINUTE_MS)]);

  rig.runtime.onMarketSnapshot({ payload: published });

  expect(rig.adapterSnapshots).toStrictEqual([published]);
  expect(rig.acceptedWindows).toStrictEqual([{ symbol: 'EURUSD', timeframe: 'M5' }]);
  expect(rig.stores.market.getState()).toMatchObject({
    historyWaitStartedAtMs: undefined,
    historyUnavailable: undefined,
    loadingTimeframe: undefined,
    symbolLoading: true,
    tickPickPending: true,
    lastSymbolSelection: PICK_METADATA,
  });
  expect(rig.refs.loadingTimeframeRef.current).toBeUndefined();
  expect(rig.refs.pendingMetadata.current).toBeUndefined();
  expect(rig.refs.targetSymbol.current).toBeUndefined();
});

test('a tick window empties the chart for the symbol the pick moved to and opens its read', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(MIDNIGHT_MS);
  const rig = tickPickRig('T10');

  rig.runtime.onMarketSnapshot({ payload: windowOf('EURUSD', 'M5', []) });
  await settleBridge();

  expect(rig.stores.market.getState().snapshot).toStrictEqual(windowOf('EURUSD', 'T10', []));
  expect(rig.refs.currentSymbol.current).toBe('EURUSD');
  expect(rig.refs.currentTimeframe.current).toBe('T10');
  expect(rig.refs.mt5TimeframeRef.current).toBe('M5');
  expect(rig.refs.dataKeyRef.current).toBe('EURUSD:T10');
  expect(rig.chartCommands).toStrictEqual(seriesReplacement('EURUSD', 0, 'T10'));
  expect(rig.bridgeCommands).toStrictEqual([
    {
      command: 'show_chart_tick_bars',
      args: {
        symbol: 'EURUSD',
        interval: 'T10',
        grouping: { kind: 'ticks', count: 10 },
        priceBasis: null,
        paneBars: 100,
        newestMs: MIDNIGHT_MS,
      },
    },
  ]);
});

test('a tick window with no adapter still clears the wait and opens the read', async () => {
  const rig = tickPickRig('T10', { withoutAdapter: true });

  expect(() => rig.runtime.onMarketSnapshot({ payload: windowOf('EURUSD', 'M5', []) })).not.toThrow();
  await settleBridge();

  expect(rig.adapterSnapshots).toEqual([]);
  expect(rig.acceptedWindows).toStrictEqual([{ symbol: 'EURUSD', timeframe: 'M5' }]);
  expect(rig.stores.market.getState().historyWaitStartedAtMs).toBeUndefined();
  expect(rig.stores.market.getState().snapshot.symbol).toBe('EURUSD');
  expect(rig.bridgeCommands.map((sent) => sent.command)).toStrictEqual(['show_chart_tick_bars']);
});

/** A tick pick of EURUSD awaiting its M5 window, on a GBPUSD M5 chart, owing `requestedTick`. */
function tickPickRig(requestedTick: string, state: Partial<MarketState> = {}): MarketRig {
  const rig = createMarketRig({
    symbol: 'GBPUSD',
    timeframe: 'M5',
    pickSymbol: 'EURUSD',
    loading: 'M5',
    requestedTick,
    ...state,
  });
  awaitPickedWindow(rig, 'EURUSD');
  return rig;
}

/** A tick window that names no pick of its own: the session and its read stay as they were. */
const UNPICKED_WINDOWS: readonly { name: string; symbol: string | undefined; pick: string | undefined }[] = [
  { name: 'another symbol than the pick', symbol: 'GBPUSD', pick: 'EURUSD' },
  { name: 'a pick of another symbol', symbol: 'EURUSD', pick: 'GBPUSD' },
  { name: 'no pick in flight', symbol: 'EURUSD', pick: undefined },
  { name: 'a window with no symbol', symbol: undefined, pick: 'EURUSD' },
];

for (const rejection of UNPICKED_WINDOWS) {
  test(`a tick window of ${rejection.name} leaves the pick and its read untouched`, async () => {
    const rig = createMarketRig({
      symbol: 'EURUSD',
      timeframe: 'M5',
      pickSymbol: rejection.pick,
      loading: 'M5',
      requestedTick: 'T10',
    });
    awaitPickedWindow(rig, 'EURUSD');

    rig.runtime.onMarketSnapshot({ payload: windowOf(rejection.symbol, 'M5', [candleAt(MINUTE_MS)]) });
    await settleBridge();

    expect(rig.adapterSnapshots).toHaveLength(1);
    expect(rig.acceptedWindows).toStrictEqual([{ symbol: rejection.symbol, timeframe: 'M5' }]);
    expect(rig.stores.market.getState().historyWaitStartedAtMs).toBeUndefined();
    expect(rig.refs.mt5TimeframeRef.current).toBe(SHOWN_MT5_TIMEFRAME);
    expect(rig.refs.currentSymbol.current).toBe('EURUSD');
    expect(rig.refs.currentTimeframe.current).toBe('M5');
    expect(rig.chartCommands).toEqual([]);
    expect(rig.bridgeCommands).toEqual([]);
    expect(rig.tickBarsRef.current?.isShowing('EURUSD', 'T10')).toBe(false);
    expect(rig.stores.market.getState().snapshot).toStrictEqual(EMPTY_WINDOW);
  });
}

test('a requested interval no tick read draws settles the pick without opening a read', async () => {
  const rig = tickPickRig('M15');

  rig.runtime.onMarketSnapshot({ payload: windowOf('EURUSD', 'M5', []) });
  await settleBridge();

  expect(rig.stores.market.getState()).toMatchObject({
    symbolLoading: false,
    tickPickPending: false,
    lastSymbolSelection: PICK_METADATA,
  });
  expect(rig.refs.targetSymbol.current).toBeUndefined();
  expect(rig.refs.mt5TimeframeRef.current).toBe('M5');
  expect(rig.chartCommands).toEqual([]);
  expect(rig.bridgeCommands).toEqual([]);
  expect(rig.stores.market.getState().snapshot).toStrictEqual(EMPTY_WINDOW);
});

test('a tick window cancels the candles queued for the frame it replaces', () => {
  const frames = installFrameQueue();
  const rig = createMarketRig({ symbol: 'EURUSD', timeframe: 'M5', pickSymbol: 'EURUSD', loading: 'M5' });

  rig.runtime.onBarUpdate({ payload: candleAt(MINUTE_MS) });
  expect(frames.pending()).toBe(1);
  rig.refs.requestedTickIntervalRef.current = 'T10';
  rig.runtime.onMarketSnapshot({ payload: windowOf('EURUSD', 'M5', []) });

  expect(rig.tickBarsRef.current?.isShowing('EURUSD', 'T10')).toBe(true);
  expect(frames.pending()).toBe(0);
  frames.paint();
  expect(rig.chartCommands).toEqual([]);
  expect(rig.stores.market.getState().latestCandle).toBeUndefined();
});

test('a window of the expected selection replaces the series and records the selection', () => {
  const rig = createMarketRig({ symbol: 'EURUSD', timeframe: 'M5', latestCandle: candleAt(MINUTE_MS) });
  rig.stores.market.setters.setHistoryWaitStartedAtMs(MIDNIGHT_MS);
  rig.stores.market.setters.setHistoryUnavailable({ symbol: 'EURUSD', timeframe: 'M5' });
  const candles = [candleAt(2 * MINUTE_MS), candleAt(3 * MINUTE_MS)];

  rig.runtime.onMarketSnapshot({ payload: windowOf('EURUSD', 'M5', candles) });

  expect(rig.stores.market.getState().snapshot).toStrictEqual(windowOf('EURUSD', 'M5', candles));
  expect(rig.stores.market.getState().latestCandle).toStrictEqual(candles[1]);
  expect(rig.stores.market.getState()).toMatchObject({
    historyWaitStartedAtMs: undefined,
    historyUnavailable: undefined,
    chartError: undefined,
  });
  expect(rig.adapterSnapshots).toStrictEqual([windowOf('EURUSD', 'M5', candles)]);
  expect(rig.acceptedWindows).toStrictEqual([{ symbol: 'EURUSD', timeframe: 'M5' }]);
  expect(rig.refs.currentTimeframe.current).toBe('M5');
  expect(rig.refs.dataKeyRef.current).toBe('EURUSD:M5');
  expect(rig.refs.latestCandleRef.current).toStrictEqual(candles[1]);
  expect(rig.chartCommands).toStrictEqual(seriesReplacement('EURUSD', 2, 'M5'));
});

test('a window older than the latest candle drawn is ignored', () => {
  const drawn = candleAt(3 * MINUTE_MS);
  const rig = createMarketRig({ symbol: 'EURUSD', timeframe: 'M5', latestCandle: drawn });

  rig.runtime.onMarketSnapshot({ payload: windowOf('EURUSD', 'M5', [candleAt(2 * MINUTE_MS)]) });

  expectStaleWindowSettled(rig, 'EURUSD', 'M5');
  expect(rig.refs.latestCandleRef.current).toStrictEqual(drawn);
});

test('a window of another symbol is drawn even when its bars are older', () => {
  const rig = createMarketRig({
    symbol: 'GBPUSD',
    timeframe: 'M5',
    pickSymbol: 'EURUSD',
    latestCandle: candleAt(3 * MINUTE_MS),
  });
  rig.stores.market.setters.setSymbolLoading(true);
  rig.stores.market.setters.setTickPickPending(true);
  const candles = [candleAt(2 * MINUTE_MS)];

  rig.runtime.onMarketSnapshot({ payload: windowOf('EURUSD', 'M5', candles) });

  expect(rig.stores.market.getState().snapshot).toStrictEqual(windowOf('EURUSD', 'M5', candles));
  expect(rig.refs.latestCandleRef.current).toStrictEqual(candles[0]);
  expect(rig.stores.market.getState().symbolLoading).toBe(false);
  expect(rig.stores.market.getState().tickPickPending).toBe(false);
  expect(rig.refs.targetSymbol.current).toBeUndefined();
  expect(rig.chartCommands).toStrictEqual(seriesReplacement('EURUSD', 1, 'M5'));
});

test('a window of the same symbol for another timeframe is drawn even when its bars are older', () => {
  const rig = createMarketRig({
    symbol: 'EURUSD',
    timeframe: 'M5',
    loading: 'M15',
    latestCandle: candleAt(3 * MINUTE_MS),
  });
  const candles = [candleAt(2 * MINUTE_MS)];

  rig.runtime.onMarketSnapshot({ payload: windowOf('EURUSD', 'M15', candles) });

  expect(rig.stores.market.getState().snapshot).toStrictEqual(windowOf('EURUSD', 'M15', candles));
  expect(rig.refs.currentTimeframe.current).toBe('M15');
  expect(rig.stores.market.getState().loadingTimeframe).toBeUndefined();
  expect(rig.chartCommands).toStrictEqual(seriesReplacement('EURUSD', 1, 'M15'));
});

test('a window with no candle at all is still drawn over the series on screen', () => {
  const rig = createMarketRig({ symbol: 'EURUSD', timeframe: 'M7', latestCandle: candleAt(MIDNIGHT_MS) });

  rig.runtime.onMarketSnapshot({ payload: windowOf('EURUSD', 'M1', []) });

  expect(rig.stores.market.getState().snapshot).toStrictEqual(windowOf('EURUSD', 'M7', []));
  expect(rig.adapterSnapshots).toStrictEqual([windowOf('EURUSD', 'M1', [])]);
  expect(rig.refs.latestCandleRef.current).toBeUndefined();
  expect(rig.stores.market.getState().chartError).toBeUndefined();
});

test('a window is compared only with a candle the chart already drew', () => {
  const rig = createMarketRig({ symbol: 'EURUSD', timeframe: 'M5' });
  const candles = [candleAt(2 * MINUTE_MS)];

  rig.runtime.onMarketSnapshot({ payload: windowOf('EURUSD', 'M5', candles) });

  expect(rig.refs.latestCandleRef.current).toStrictEqual(candles[0]);
  expect(rig.chartCommands).toStrictEqual(seriesReplacement('EURUSD', 1, 'M5'));
});

test('a grouped selection measures its newest candle from the block its bars opened', () => {
  const drawn = candleAt(MIDNIGHT_MS + 2 * MINUTE_MS);
  const rig = createMarketRig({ symbol: 'EURUSD', timeframe: 'M7', latestCandle: drawn });

  rig.runtime.onMarketSnapshot({ payload: windowOf('EURUSD', 'M1', [candleAt(MIDNIGHT_MS + 4 * MINUTE_MS)]) });

  expectStaleWindowSettled(rig, 'EURUSD', 'M1');
  expect(rig.refs.latestCandleRef.current).toStrictEqual(drawn);
});

test('a grouped selection is shown as its own code over the blocks of its base window', () => {
  const rig = createMarketRig({ symbol: 'EURUSD', timeframe: 'M7' });
  const base = [
    candleAt(MIDNIGHT_MS, { open: '1.10000', high: '1.10100', low: '1.09900', close: '1.10050', tickVolume: 3 }),
    candleAt(MIDNIGHT_MS + MINUTE_MS, {
      open: '1.10050',
      high: '1.10200',
      low: '1.10000',
      close: '1.10150',
      tickVolume: 4,
      spread: 12,
      realVolume: 1,
    }),
  ];

  rig.runtime.onMarketSnapshot({ payload: windowOf('EURUSD', 'M1', base) });

  const aggregated: Candle = {
    timeMs: MIDNIGHT_MS,
    open: '1.10000',
    high: '1.10200',
    low: '1.09900',
    close: '1.10150',
    tickVolume: 7,
    spread: 12,
    realVolume: 1,
  };
  expect(rig.stores.market.getState().snapshot).toStrictEqual(windowOf('EURUSD', 'M7', [aggregated]));
  expect(rig.adapterSnapshots).toStrictEqual([windowOf('EURUSD', 'M1', [aggregated])]);
  expect(rig.refs.currentTimeframe.current).toBe('M7');
  expect(rig.refs.dataKeyRef.current).toBe('EURUSD:M7');
});

test('a window of an unset selection keeps the timeframe the bridge sent', () => {
  const rig = createMarketRig({ symbol: 'EURUSD' });
  const candles = [candleAt(MINUTE_MS)];

  rig.runtime.onMarketSnapshot({ payload: windowOf('EURUSD', 'M5', candles) });

  expect(rig.stores.market.getState().snapshot).toStrictEqual(windowOf('EURUSD', 'M5', candles));
  expect(rig.refs.currentTimeframe.current).toBe('M5');
  expect(rig.refs.dataKeyRef.current).toBe('EURUSD:M5');
});

/** A window the runtime must never draw or record, and the state that makes it ignore one. */
const IGNORED_WINDOWS: readonly { name: string; state: MarketState; window: MarketSnapshot }[] = [
  {
    name: 'a window of another symbol',
    state: { symbol: 'EURUSD', timeframe: 'M5' },
    window: windowOf('GBPUSD', 'M5', [candleAt(MINUTE_MS)]),
  },
  {
    name: 'a window of another timeframe',
    state: { symbol: 'EURUSD', timeframe: 'M5' },
    window: windowOf('EURUSD', 'M15', [candleAt(MINUTE_MS)]),
  },
  {
    name: 'a window of another series of a grouped selection',
    state: { symbol: 'EURUSD', timeframe: 'M7' },
    window: windowOf('EURUSD', 'M5', [candleAt(MINUTE_MS)]),
  },
  {
    name: 'a window of a disposed run',
    state: { symbol: 'EURUSD', timeframe: 'M5', disposed: true },
    window: windowOf('EURUSD', 'M5', [candleAt(MINUTE_MS)]),
  },
  {
    name: 'a window of a disconnected bridge',
    state: { symbol: 'EURUSD', timeframe: 'M5', bridgeState: 'disconnected' },
    window: windowOf('EURUSD', 'M5', [candleAt(MINUTE_MS)]),
  },
  {
    name: 'a window of a disposed run of a disconnected bridge',
    state: { symbol: 'EURUSD', timeframe: 'M5', disposed: true, bridgeState: 'disconnected' },
    window: windowOf('EURUSD', 'M5', [candleAt(MINUTE_MS)]),
  },
];

for (const ignored of IGNORED_WINDOWS) {
  test(`${ignored.name} is never drawn or recorded`, () => {
    const rig = createMarketRig(ignored.state);
    rig.stores.market.setters.setHistoryWaitStartedAtMs(MIDNIGHT_MS);

    rig.runtime.onMarketSnapshot({ payload: ignored.window });

    expectNoWindowAccepted(rig);
    expect(rig.stores.market.getState().historyWaitStartedAtMs).toBe(MIDNIGHT_MS);
  });
}
