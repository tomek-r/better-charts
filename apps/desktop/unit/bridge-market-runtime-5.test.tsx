// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { BridgeSession } from '../src/features/bridge/bridgeSession';
import type { BridgeSessionStores } from '../src/features/bridge/bridgeSessionStores';
import { createBridgeMarketRuntime, type BridgeEffectRun } from '../src/features/bridge/market/bridgeMarketRuntime';
import { HistoryViewportMode } from '../src/features/chart/engine/bars/historyViewportMode';
import { Mt5DataAdapter, type Mt5HistoryError } from '../src/features/chart/engine/bars/mt5DataAdapter';
import type { RenderBar } from '../src/features/chart/engine/bars/renderBar';
import type { ChartController } from '../src/features/chart/engine/surface/chartController';
import { createChartWorkspace, type ChartWorkspace } from '../src/features/chart/workspace/chartWorkspace';
import type { BrokerSymbol, Candle, HistoryUnavailable, MarketSnapshot } from '../src/shared/bridge/types';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';
import { createIsolatedBridgeSession } from './helpers/isolatedBridgeSession';
import { hostSymbolOf, showSeriesOn } from './helpers/marketRuntimeRig';

/** The window the market store opens with: no accepted window has reached the chart yet. */
const EMPTY_SNAPSHOT: MarketSnapshot = { complete: false, candles: [] };

/** The oldest bar of the window every case accepts. */
const FIRST_CANDLE: Candle = {
  timeMs: 1_700_000_000_000,
  open: '1.085',
  high: '1.086',
  low: '1.084',
  close: '1.0855',
  tickVolume: 12,
  spread: 2,
  realVolume: 0,
};

/** The newer bar of the window every case accepts. */
const NEWEST_CANDLE: Candle = {
  timeMs: 1_700_000_060_000,
  open: '1.0855',
  high: '1.087',
  low: '1.085',
  close: '1.0865',
  tickVolume: 9,
  spread: 2,
  realVolume: 0,
};

/** The empty window a tick pick of another symbol leaves the chart showing. */
const TICK_WINDOW: MarketSnapshot = { symbol: 'EURUSD', timeframe: 'T10', complete: true, candles: [] };

/** What a fallback to the bridge's own symbol tells the user: the em dash is part of the notice. */
const FALLBACK_NOTICE = 'EURUSD is not available on this account — showing GER40';

/** One bar the chart's `getData` answers with, so a case can hold as many bars as it needs. */
const HELD_BAR: RenderBar = {
  time: 1_700_000_000,
  open: 1.085,
  high: 1.086,
  low: 1.084,
  close: 1.0855,
  volume: 12,
};

/** The metadata the host sends for `symbol` ahead of its window. */
function brokerSymbol(symbol: string): BrokerSymbol {
  return hostSymbolOf(symbol, { tradeExecution: 2 });
}

/** The window the bridge publishes for `symbol`'s `timeframe` series. */
function snapshotOf(symbol: string, timeframe: string, candles: Candle[]): MarketSnapshot {
  return { symbol, timeframe, complete: true, candles };
}

interface ReplaceCall {
  readonly candles: readonly Candle[];
  readonly timeframe: string | undefined;
  readonly viewportMode: HistoryViewportMode | undefined;
}

/** The chart a run drives: it holds `barCount` bars and records what every replacement asked for. */
interface ChartRecorder {
  readonly controller: ChartController;
  /** Every replacement of the series, oldest first. */
  readonly replaced: ReplaceCall[];
  /** The symbols the chart was headed by, oldest first. */
  readonly symbols: string[];
}

function createChartRecorder(barCount: number): ChartRecorder {
  const held = Array.from({ length: barCount }, () => ({ ...HELD_BAR }));
  const replaced: ReplaceCall[] = [];
  const symbols: string[] = [];
  const controller = {
    getData: () => held,
    initialHistoryBars: () => 300,
    setSymbol: (symbol: string) => {
      symbols.push(symbol);
    },
    replaceHistory: (
      candles: readonly Candle[],
      options: { timeframe?: string; viewportMode?: HistoryViewportMode },
    ) => {
      replaced.push({ candles, timeframe: options.timeframe, viewportMode: options.viewportMode });
      return true;
    },
    resetView: () => undefined,
    prefetchOlderHistory: () => undefined,
  } as unknown as ChartController;
  return { controller, replaced, symbols };
}

/** The saved-window restore a run asks: it records every ask and every window the run accepts. */
interface SavedWindowRecorder {
  /** Every window a failure named, oldest first. */
  readonly asked: { symbol: string; timeframe: string }[];
  /** Every window the run accepted, oldest first. */
  readonly accepted: { symbol: string | undefined; timeframe: string | undefined }[];
  readonly restore: {
    onWindowFailed: (symbol: string, timeframe: string) => boolean;
    onWindowAccepted: (symbol: string | undefined, timeframe: string | undefined) => void;
  };
}

function createSavedWindowRecorder(asksAgain: boolean): SavedWindowRecorder {
  const asked: { symbol: string; timeframe: string }[] = [];
  const accepted: { symbol: string | undefined; timeframe: string | undefined }[] = [];
  return {
    asked,
    accepted,
    restore: {
      onWindowFailed: (symbol, timeframe) => {
        asked.push({ symbol, timeframe });
        return asksAgain;
      },
      onWindowAccepted: (symbol, timeframe) => {
        accepted.push({ symbol, timeframe });
      },
    },
  };
}

interface RigOptions {
  /** Bars the chart holds; `null` leaves the chart put away, as a chart with no controller is. */
  bars?: number | null;
  /** Whether the saved-window restore is still asking the host for the window. */
  asksAgain?: boolean;
  /** Whether the bridge run is already disposed. */
  disposed?: boolean;
  /** The bridge state the run reads. */
  bridgeState?: BridgeEffectRun['bridgeState'];
}

interface RuntimeRig {
  readonly runtime: ReturnType<typeof createBridgeMarketRuntime>;
  readonly session: BridgeSession;
  readonly stores: BridgeSessionStores;
  readonly workspace: ChartWorkspace;
  readonly restore: SavedWindowRecorder;
  readonly run: BridgeEffectRun;
  readonly chart: ChartRecorder;
  /** Drops the work the run queued, so nothing it scheduled outlives the case. */
  dispose(): void;
}

/** The runs the current case created; its teardown ends every one of them. */
let liveRigs: RuntimeRig[] = [];

/** The simulated host the chart bridge of every run talks to. */
let host: TauriHost;

beforeEach(() => {
  host = createTauriHost({ show_chart_tick_bars: () => undefined, stop_chart_tick_bars: () => undefined });
});

afterEach(() => {
  for (const rig of liveRigs) {
    rig.dispose();
  }
  liveRigs = [];
  host.restore();
  vi.useRealTimers();
});

/** One run on a real session, a real workspace and a recording saved-window restore. */
function createRig(options: RigOptions = {}): RuntimeRig {
  const workspace = createChartWorkspace();
  const chart = createChartRecorder(options.bars ?? 0);
  if (options.bars !== null) {
    workspace.chart.current = chart.controller;
  }
  const session = createIsolatedBridgeSession({ workspace });
  const restore = createSavedWindowRecorder(options.asksAgain ?? false);
  const run: BridgeEffectRun = {
    disposed: options.disposed ?? false,
    bridgeState: options.bridgeState ?? 'connected',
  };
  const runtime = createBridgeMarketRuntime(
    run,
    session,
    { chart: workspace.chart, adapterRef: workspace.adapterRef, chartBridge: workspace.chartBridge },
    session.tickBarsRef,
    restore.restore,
  );
  const rig: RuntimeRig = {
    runtime,
    session,
    stores: session.stores,
    workspace,
    restore,
    run,
    chart,
    dispose: () => {
      run.disposed = true;
      runtime.cancelPrefetch();
      runtime.cancelCandles();
    },
  };
  liveRigs.push(rig);
  return rig;
}

/** Leaves `symbol` and `timeframe` on screen, as an accepted window leaves the session's refs. */
function showSelection(rig: RuntimeRig, symbol: string, timeframe: string): void {
  showSeriesOn(rig.session, symbol, timeframe);
  rig.session.dataKeyRef.current = `${symbol}:${timeframe}`;
}

/** Leaves a pick of `symbol` in flight, with the metadata the host already sent for it. */
function beginPick(rig: RuntimeRig, symbol: string): BrokerSymbol {
  const instrument = brokerSymbol(symbol);
  rig.session.targetSymbol.current = symbol;
  rig.session.pendingMetadata.current = instrument;
  rig.stores.market.setters.setSymbolLoading(true);
  rig.stores.market.setters.setTickPickPending(true);
  return instrument;
}

/** A pick of EURUSD in flight on the EURUSD M1 chart, owing the tick interval it asked for. */
function owedTickPick(rig: RuntimeRig): void {
  showSelection(rig, 'EURUSD', 'M1');
  beginPick(rig, 'EURUSD');
  rig.session.requestedTickIntervalRef.current = 'T10';
}

/** A failed pick drops the loading pair and never remembers the metadata it brought. */
function expectPickDropped(rig: RuntimeRig): void {
  const market = rig.stores.market.getState();
  expect(rig.session.targetSymbol.current, 'pending pick').toBeUndefined();
  expect(rig.session.pendingMetadata.current, 'pick metadata').toBeUndefined();
  expect(market.symbolLoading, 'symbol loading').toBe(false);
  expect(market.tickPickPending, 'tick pick pending').toBe(false);
  expect(market.lastSymbolSelection, 'remembered metadata').toBeUndefined();
}

/** Nothing was released: the pick, its metadata, its loading screen and the no-data notice stand. */
function expectStillWaiting(rig: RuntimeRig, symbol: string): void {
  const market = rig.stores.market.getState();
  expect(rig.session.targetSymbol.current, 'pending pick').toBe(symbol);
  expect(rig.session.pendingMetadata.current, 'pick metadata').toBeDefined();
  expect(market.symbolLoading, 'symbol loading').toBe(true);
  expect(market.historyUnavailable, 'no-data notice').toBeUndefined();
}

/** Accepts the single-candle EURUSD M1 window, as the run publishes it to its chart. */
function acceptWindow(rig: RuntimeRig): void {
  rig.runtime.onMarketSnapshot({ payload: snapshotOf('EURUSD', 'M1', [FIRST_CANDLE]) });
}

/** The bridge reports that the EURUSD M1 pick could only be served by the chart's GER40. */
function reportFallbackToChartSymbol(rig: RuntimeRig): void {
  rig.runtime.onSelectionFallback({ payload: { symbol: 'EURUSD', timeframe: 'M1', shownSymbol: 'GER40' } });
}

/** A fallback tells the user why the symbol on screen is not the one they picked. */
function expectFallbackNotice(rig: RuntimeRig): void {
  expect(rig.stores.market.getState().chartError, 'chart error').toBe(FALLBACK_NOTICE);
}

const HISTORY_FAILURE_CASES: readonly {
  name: string;
  kind: Mt5HistoryError['kind'];
  asksAgain: boolean;
  notice: string | undefined;
}[] = [
  { name: 'a window that timed out', kind: 'timeout', asksAgain: false, notice: 'History request timed out.' },
  {
    name: 'a window that could not be sent',
    kind: 'dispatch',
    asksAgain: false,
    notice: 'History request could not be sent.',
  },
  { name: 'a saved window asked again that timed out', kind: 'timeout', asksAgain: true, notice: undefined },
  {
    name: 'a saved window asked again that could not be sent',
    kind: 'dispatch',
    asksAgain: true,
    notice: 'History request could not be sent.',
  },
];

for (const scenario of HISTORY_FAILURE_CASES) {
  test(`the failure of ${scenario.name} leaves the notice ${scenario.notice ?? 'unset'}`, () => {
    const rig = createRig({ asksAgain: scenario.asksAgain });
    showSelection(rig, 'EURUSD', 'M1');

    rig.runtime.onAdapterHistoryError({
      message: 'the EA answered',
      symbol: 'EURUSD',
      timeframe: 'M1',
      kind: scenario.kind,
    });

    expect(rig.stores.market.getState().chartError, 'chart error').toBe(scenario.notice);
    expect(rig.restore.asked, 'saved window asks').toStrictEqual([{ symbol: 'EURUSD', timeframe: 'M1' }]);
  });
}

test('a pick the bridge could not serve drops the metadata it brought', () => {
  const rig = createRig();
  showSelection(rig, 'EURUSD', 'M1');
  beginPick(rig, 'EURUSD');

  rig.runtime.onAdapterHistoryError({ message: 'timed out', symbol: 'EURUSD', timeframe: 'M1', kind: 'timeout' });

  expectPickDropped(rig);
});

test('an unavailable series settles the pick and names the interval the user picked', () => {
  const rig = createRig();
  showSelection(rig, 'EURUSD', 'M1');
  beginPick(rig, 'EURUSD');
  // The bridge answered for the base series of the aggregated interval the user picked.
  rig.session.loadingTimeframeRef.current = 'M7';
  rig.stores.market.setters.setLoadingTimeframe('M7');
  rig.stores.market.setters.setHistoryWaitStartedAtMs(1_700_000_000_000);

  rig.runtime.onHistoryUnavailable({ payload: { symbol: 'EURUSD', timeframe: 'M1' } });

  const market = rig.stores.market.getState();
  expect(rig.restore.asked, 'saved window asks').toStrictEqual([{ symbol: 'EURUSD', timeframe: 'M1' }]);
  expect(market.historyUnavailable, 'no-data notice').toStrictEqual({ symbol: 'EURUSD', timeframe: 'M7' });
  expect(market.historyWaitStartedAtMs, 'wait start').toBeUndefined();
  expect(market.loadingTimeframe, 'loading timeframe').toBeUndefined();
  expect(rig.session.loadingTimeframeRef.current, 'loading timeframe ref').toBeUndefined();
  expectPickDropped(rig);
});

test('an unavailable series of the interval on screen names that interval', () => {
  const rig = createRig();
  showSelection(rig, 'EURUSD', 'M1');

  rig.runtime.onHistoryUnavailable({ payload: { symbol: 'EURUSD', timeframe: 'M1' } });

  expect(rig.stores.market.getState().historyUnavailable, 'no-data notice').toStrictEqual({
    symbol: 'EURUSD',
    timeframe: 'M1',
  });
});

const UNAVAILABLE_ELSEWHERE_CASES: readonly { name: string; payload: HistoryUnavailable }[] = [
  { name: 'another symbol', payload: { symbol: 'GBPUSD', timeframe: 'M1' } },
  { name: 'another timeframe', payload: { symbol: 'EURUSD', timeframe: 'M5' } },
];

for (const scenario of UNAVAILABLE_ELSEWHERE_CASES) {
  test(`an unavailable series of ${scenario.name} releases nothing`, () => {
    const rig = createRig();
    showSelection(rig, 'EURUSD', 'M1');
    beginPick(rig, 'EURUSD');

    rig.runtime.onHistoryUnavailable({ payload: scenario.payload });

    expect(rig.restore.asked, 'saved window asks').toStrictEqual([
      { symbol: scenario.payload.symbol, timeframe: scenario.payload.timeframe },
    ]);
    expectStillWaiting(rig, 'EURUSD');
  });
}

/** The two states a run hears nothing in: disposed, or the bridge not connected. */
interface SilentRunCase {
  readonly name: string;
  readonly disposed: boolean;
  readonly bridgeState: BridgeEffectRun['bridgeState'];
}

const SILENT_RUN_CASES: readonly SilentRunCase[] = [
  { name: 'a disposed run', disposed: true, bridgeState: 'connected' },
  { name: 'a disconnected bridge', disposed: false, bridgeState: 'disconnected' },
];

for (const scenario of SILENT_RUN_CASES) {
  test(`an unavailable series heard by ${scenario.name} releases nothing`, () => {
    const rig = createRig({ disposed: scenario.disposed, bridgeState: scenario.bridgeState });
    showSelection(rig, 'EURUSD', 'M1');
    beginPick(rig, 'EURUSD');
    rig.session.loadingTimeframeRef.current = 'M1';
    rig.stores.market.setters.setLoadingTimeframe('M1');

    rig.runtime.onHistoryUnavailable({ payload: { symbol: 'EURUSD', timeframe: 'M1' } });

    expect(rig.restore.asked, 'saved window asks').toStrictEqual([]);
    expect(rig.stores.market.getState().loadingTimeframe, 'loading timeframe').toBe('M1');
    expect(rig.session.loadingTimeframeRef.current, 'loading timeframe ref').toBe('M1');
    expectStillWaiting(rig, 'EURUSD');
  });
}

test('an unavailable window releases the adapter request, so its deadline reports no failure', async () => {
  vi.useFakeTimers();
  const rig = createRig();
  showSelection(rig, 'EURUSD', 'M1');
  const adapter = new Mt5DataAdapter({
    requestHistory: () => new Promise<never>(() => undefined),
    requestHistoryPage: () => new Promise<never>(() => undefined),
  });
  const failures: Mt5HistoryError[] = [];
  adapter.onError((failure) => {
    failures.push(failure);
  });
  void adapter.requestHistory('EURUSD', 'M1');
  await Promise.resolve();
  rig.workspace.adapterRef.current = adapter;

  rig.runtime.onHistoryUnavailable({ payload: { symbol: 'EURUSD', timeframe: 'M1' } });
  vi.advanceTimersByTime(24_000);

  expect(failures, 'adapter failures').toStrictEqual([]);
});

test('a fallback to the chart symbol explains the substitution and drops the tick interval it replaced', () => {
  const rig = createRig();
  owedTickPick(rig);

  reportFallbackToChartSymbol(rig);
  expectFallbackNotice(rig);

  expect(rig.session.requestedTickIntervalRef.current, 'owed tick interval').toBeNull();
  expectPickDropped(rig);
});

test('a fallback while no tick interval is owed leaves the pending pick waiting', () => {
  const rig = createRig();
  showSelection(rig, 'EURUSD', 'M1');
  beginPick(rig, 'EURUSD');

  reportFallbackToChartSymbol(rig);
  expectFallbackNotice(rig);

  expect(rig.session.targetSymbol.current, 'pending pick').toBe('EURUSD');
  expect(rig.stores.market.getState().symbolLoading, 'symbol loading').toBe(true);
});

test('a fallback of another symbol leaves the tick interval owed for the picked one', () => {
  const rig = createRig();
  showSelection(rig, 'EURUSD', 'M1');
  beginPick(rig, 'GBPUSD');
  rig.session.requestedTickIntervalRef.current = 'T10';

  reportFallbackToChartSymbol(rig);

  expect(rig.session.requestedTickIntervalRef.current, 'owed tick interval').toBe('T10');
  expect(rig.session.targetSymbol.current, 'pending pick').toBe('GBPUSD');
  expect(rig.stores.market.getState().tickPickPending, 'tick pick pending').toBe(true);
});

for (const scenario of SILENT_RUN_CASES) {
  test(`the fallback of ${scenario.name} changes nothing`, () => {
    const rig = createRig({ disposed: scenario.disposed, bridgeState: scenario.bridgeState });
    owedTickPick(rig);

    reportFallbackToChartSymbol(rig);

    expect(rig.stores.market.getState().chartError, 'chart error').toBeUndefined();
    expect(rig.session.requestedTickIntervalRef.current, 'owed tick interval').toBe('T10');
    expect(rig.session.targetSymbol.current, 'pending pick').toBe('EURUSD');
  });
}

test('a window of the symbol on screen over existing bars keeps the view it had', () => {
  const rig = createRig({ bars: 2 });
  showSelection(rig, 'EURUSD', 'M1');

  rig.runtime.onMarketSnapshot({ payload: snapshotOf('EURUSD', 'M1', [FIRST_CANDLE, NEWEST_CANDLE]) });

  expect(rig.chart.replaced, 'replacements').toStrictEqual([
    {
      candles: [FIRST_CANDLE, NEWEST_CANDLE],
      timeframe: 'M1',
      viewportMode: HistoryViewportMode.BarsFromEnd,
    },
  ]);
  expect(rig.chart.symbols, 'chart heading').toStrictEqual(['EURUSD']);
});

test('a window that replaces an empty chart resets the view', () => {
  const rig = createRig({ bars: 0 });
  showSelection(rig, 'EURUSD', 'M1');

  rig.runtime.onMarketSnapshot({ payload: snapshotOf('EURUSD', 'M1', [FIRST_CANDLE]) });

  expect(rig.chart.replaced, 'replacements').toStrictEqual([
    { candles: [FIRST_CANDLE], timeframe: 'M1', viewportMode: HistoryViewportMode.Reset },
  ]);
});

test('a window with no chart on it is still recorded as the selection shown', () => {
  const rig = createRig({ bars: null });
  showSelection(rig, 'EURUSD', 'M1');

  acceptWindow(rig);

  const market = rig.stores.market.getState();
  expect(market.chartError, 'chart error').toBeUndefined();
  expect(market.snapshot, 'shown window').toStrictEqual(snapshotOf('EURUSD', 'M1', [FIRST_CANDLE]));
});

/** One chart a tick pick's window arrives on, and whether that window empties it. */
interface TickPickCase {
  readonly name: string;
  readonly onScreenSymbol: string;
  readonly savedBarsShown: boolean;
  readonly emptied: boolean;
}

const TICK_PICK_CASES: readonly TickPickCase[] = [
  { name: 'the chart of the symbol left behind', onScreenSymbol: 'GBPUSD', savedBarsShown: false, emptied: true },
  {
    name: 'the chart of the symbol its read replaces',
    onScreenSymbol: 'EURUSD',
    savedBarsShown: false,
    emptied: false,
  },
  {
    name: 'the chart still showing the saved picture',
    onScreenSymbol: 'GBPUSD',
    savedBarsShown: true,
    emptied: false,
  },
];

for (const scenario of TICK_PICK_CASES) {
  test(`a tick pick's window leaves ${scenario.name} ${scenario.emptied ? 'emptied' : 'as it was'}`, () => {
    const rig = createRig({ bars: 3 });
    showSelection(rig, scenario.onScreenSymbol, 'M1');
    rig.stores.market.setters.setSavedBarsShown(scenario.savedBarsShown);
    const instrument = beginPick(rig, 'EURUSD');
    rig.session.requestedTickIntervalRef.current = 'T10';

    acceptWindow(rig);

    const market = rig.stores.market.getState();
    expect(market.snapshot, 'shown window').toStrictEqual(scenario.emptied ? TICK_WINDOW : EMPTY_SNAPSHOT);
    expect(market.lastSymbolSelection, 'remembered metadata').toBe(instrument);
  });
}
