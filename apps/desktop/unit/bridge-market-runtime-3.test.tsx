// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import {
  createBridgeSessionStores,
  createSharedBridgeStores,
  type BridgeSessionStores,
} from '../src/features/bridge/bridgeSessionStores';
import type { ChartBridge } from '../src/features/bridge/chartBridge';
import type { BridgeEffectRun } from '../src/features/bridge/market/bridgeMarketRuntime';
import { createBridgeMarketRuntime } from '../src/features/bridge/market/bridgeMarketRuntime';
import type { ChartTickBars } from '../src/features/bridge/market/chartTickBars';
import { createMarketDataConnection } from '../src/features/bridge/marketDataPort';
import type { Mt5DataAdapter } from '../src/features/chart/engine/bars/mt5DataAdapter';
import type { ChartController } from '../src/features/chart/engine/surface/chartController';
import type { Candle, MarketSnapshot } from '../src/shared/bridge/types';
import { DEFAULT_TIMEFRAME } from '../src/shared/bridge/timeframes';
import { hostSymbolOf } from './helpers/marketRuntimeRig';

/** One whole OHLC candle of EURUSD, valid for the chart library so the runtime draws it. */
const CANDLE: Candle = {
  timeMs: 1_700_000_060_000,
  open: '1.08500',
  high: '1.08600',
  low: '1.08400',
  close: '1.08550',
  tickVolume: 120,
  spread: 12,
  realVolume: 0,
};

/** One bar of the host's tick read of EURUSD's ten-tick interval. */
const TICK_BAR = {
  timeMs: 1_700_000_060_000,
  open: '1.08500',
  high: '1.08600',
  low: '1.08400',
  close: '1.08550',
  tickVolume: 10,
};

/** The metadata the host sends for a window request. */
const EURUSD = hostSymbolOf('EURUSD', { description: 'Euro vs US Dollar' });

/** The anchor the chart asks its older page from. */
const ANCHOR_MS = 1_700_000_000_000;

/** The session the runtime reads, as the bridge's lifecycle effect hands it over. */
type MarketSession = Parameters<typeof createBridgeMarketRuntime>[1];

/** What the chart of one case recorded. */
interface ChartRecorder {
  /** How many times the idle prefetch asked the chart for an older page. */
  prefetches: number;
  /** The series the chart replaced its bars with, oldest call first. */
  readonly replaced: { candles: readonly Candle[]; timeframe: string | undefined }[];
  /** The older pages prepended to the chart, oldest call first. */
  readonly prepended: { candles: readonly Candle[]; complete: boolean }[];
}

/** One older page the runtime asked the broker for. */
interface PageRequest {
  readonly symbol: string;
  readonly timeframe: string;
  readonly bars: number;
  readonly beforeMs: number;
}

/** What the adapter of one case recorded. */
interface AdapterRecorder {
  readonly pageRequests: PageRequest[];
  readonly acceptedPages: { symbol: string; timeframe: string }[];
}

/** One command the runtime sent through its chart bridge, with the arguments it carried. */
interface RecordedCall {
  readonly command: string;
  readonly args: Record<string, unknown> | undefined;
}

/** The chart's door to the host, in memory: the events a case publishes and the commands the runtime sent. */
interface BridgeDoor {
  readonly bridge: ChartBridge;
  /** Every command the runtime sent, oldest first. */
  readonly calls: RecordedCall[];
  /** Publishes one event to the listeners the runtime registered for it. */
  publish(eventName: string, payload: unknown): void;
}

/** Builds a bridge door that answers every command and delivers events synchronously. */
function bridgeDoor(): BridgeDoor {
  const listeners = new Map<string, ((payload: unknown) => void)[]>();
  const calls: RecordedCall[] = [];
  const bridge = {
    invoke: (command: string, args?: Record<string, unknown>) => {
      calls.push({ command, args });
      return Promise.resolve(undefined);
    },
    listen: (eventName: string, onPayload: (payload: unknown) => void) => {
      const registered = listeners.get(eventName) ?? [];
      registered.push(onPayload);
      listeners.set(eventName, registered);
      return Promise.resolve(() => undefined);
    },
  } as unknown as ChartBridge;
  return {
    bridge,
    calls,
    publish(eventName: string, payload: unknown): void {
      for (const listener of listeners.get(eventName) ?? []) {
        listener(payload);
      }
    },
  };
}

/** The chart the runtime drives: the reads and writes these cases observe, each recorded. */
function chartOf(recorder: ChartRecorder): ChartController {
  return {
    getData: () => [],
    setSymbol: () => undefined,
    replaceHistory: (candles: readonly Candle[], options: { timeframe?: string }) => {
      recorder.replaced.push({ candles, timeframe: options.timeframe });
      return true;
    },
    resetView: () => undefined,
    appendOlderHistory: (candles: readonly Candle[], complete: boolean) => {
      recorder.prepended.push({ candles, complete });
    },
    prefetchOlderHistory: () => {
      recorder.prefetches += 1;
    },
    updateCandle: () => undefined,
    initialHistoryBars: () => 300,
    olderBarsMissing: () => 0,
    baseBarsFor: (bars: number) => bars,
    afterBarsDrawn: (drawn: () => void) => drawn(),
    requestOlderIfNeeded: () => undefined,
  } as unknown as ChartController;
}

/** The adapter the runtime drives: the pages it asks for and the ones it is told were accepted. */
function adapterOf(recorder: AdapterRecorder): Mt5DataAdapter {
  return {
    requestHistoryPage: (symbol: string, timeframe: string, bars: number, beforeMs: number) => {
      recorder.pageRequests.push({ symbol, timeframe, bars, beforeMs });
      return Promise.resolve();
    },
    acceptHistoryPage: (symbol: string, timeframe: string) => {
      recorder.acceptedPages.push({ symbol, timeframe });
    },
    acceptSnapshot: () => undefined,
    acceptHistoryUnavailable: () => undefined,
  } as unknown as Mt5DataAdapter;
}

/** One mounted runtime with everything it drives, so a case reads the outcome of its own input. */
interface RuntimeRig {
  readonly runtime: ReturnType<typeof createBridgeMarketRuntime>;
  readonly session: MarketSession;
  readonly run: BridgeEffectRun;
  readonly stores: BridgeSessionStores;
  readonly chart: ChartRecorder;
  readonly chartRef: { current: ChartController | null };
  readonly adapter: AdapterRecorder;
  readonly adapterRef: { current: Mt5DataAdapter | null };
}

/** Mounts one still-connected run over real bridge stores and the chart and adapter of this case. */
function mountRuntime(door: BridgeDoor = bridgeDoor()): RuntimeRig {
  const stores = createBridgeSessionStores(createSharedBridgeStores());
  const chart: ChartRecorder = { prefetches: 0, replaced: [], prepended: [] };
  const adapter: AdapterRecorder = { pageRequests: [], acceptedPages: [] };
  const chartRef: { current: ChartController | null } = { current: chartOf(chart) };
  const adapterRef: { current: Mt5DataAdapter | null } = { current: adapterOf(adapter) };
  const tickBarsRef: { current: ChartTickBars | null } = { current: null };
  const run: BridgeEffectRun = { disposed: false, bridgeState: 'connected' };
  const marketSetters = stores.market.setters;
  const session: MarketSession = {
    loadingTimeframeRef: { current: undefined },
    setLoadingTimeframe: marketSetters.setLoadingTimeframe,
    setChartError: marketSetters.setChartError,
    setSavedBarsShown: marketSetters.setSavedBarsShown,
    setSnapshot: marketSetters.setSnapshot,
    setLatestCandle: marketSetters.setLatestCandle,
    setQuote: stores.quote.setters.setQuote,
    setInstrument: marketSetters.setInstrument,
    setLastSymbolSelection: marketSetters.setLastSymbolSelection,
    setSymbolLoading: marketSetters.setSymbolLoading,
    setTickPickPending: marketSetters.setTickPickPending,
    setOlderBarsProgress: marketSetters.setOlderBarsProgress,
    setHistoryWaitStartedAtMs: marketSetters.setHistoryWaitStartedAtMs,
    setHistoryUnavailable: marketSetters.setHistoryUnavailable,
    targetSymbol: { current: undefined },
    pendingMetadata: { current: undefined },
    currentSymbol: { current: undefined },
    currentTimeframe: { current: undefined },
    mt5TimeframeRef: { current: DEFAULT_TIMEFRAME },
    requestedTickIntervalRef: { current: null },
    latestCandleRef: { current: undefined },
    chartPriceBasisRef: { current: null },
    dataKeyRef: { current: '' },
    marketData: createMarketDataConnection(door.bridge),
    stores,
  };
  const runtime = createBridgeMarketRuntime(
    run,
    session,
    { chart: chartRef, adapterRef, chartBridge: door.bridge },
    tickBarsRef,
    { onWindowFailed: () => false, onWindowAccepted: () => undefined },
  );
  return { runtime, session, run, stores, chart, chartRef, adapter, adapterRef };
}

/** A run whose chart already shows `symbol` on `timeframe`. */
function mountShowing(symbol: string, timeframe: string, door: BridgeDoor = bridgeDoor()): RuntimeRig {
  const rig = mountRuntime(door);
  rig.session.currentSymbol.current = symbol;
  rig.session.currentTimeframe.current = timeframe;
  return rig;
}

/** The whole M1 window the bridge sends for `symbol`. */
function windowOf(symbol: string): MarketSnapshot {
  return { symbol, timeframe: 'M1', complete: true, candles: [CANDLE] };
}

/** Takes the bridge's M1 window of `symbol` the way the app's snapshot listener does. */
function acceptWindow(rig: RuntimeRig, symbol: string): void {
  rig.runtime.onMarketSnapshot({ payload: windowOf(symbol) });
}

/**
 * The browser's frame and idle schedulers, which this page has no idle one of: the test runs the callbacks
 * the runtime queued when it says, so the idle prefetch is observed without waiting for a clock.
 */
interface PageScheduler {
  /** Runs every callback queued for the next frame, then every idle callback queued meanwhile. */
  runIdlePrefetch(): void;
}

/** Gives the page the two schedulers the idle prefetch reads, run by the test. */
function installScheduler(): PageScheduler {
  const frames: (() => void)[] = [];
  const idles: (() => void)[] = [];
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => frames.push(callback));
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  vi.stubGlobal('requestIdleCallback', (callback: () => void) => idles.push(callback));
  vi.stubGlobal('cancelIdleCallback', () => undefined);
  return {
    runIdlePrefetch(): void {
      for (const frame of frames.splice(0)) {
        frame();
      }
      for (const idle of idles.splice(0)) {
        idle();
      }
    },
  };
}

/** Lets the bridge's promises settle: the listener registration and the invokes land on the microtask queue. */
async function settleBridge(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) {
    await Promise.resolve();
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
});

test('an MT5 timeframe asks the adapter for one page of the series on screen', () => {
  const rig = mountShowing('EURUSD', 'M1');

  rig.runtime.requestOlderHistory(ANCHOR_MS);

  const [pageRequest] = rig.adapter.pageRequests;
  // The 1000 bars of config/bridge.json: an interval that groups nothing asks one bar per bar.
  expect(pageRequest).toEqual({ symbol: 'EURUSD', timeframe: 'M1', bars: 1000, beforeMs: ANCHOR_MS });
});

test('a chart with no adapter yet asks the host for nothing', () => {
  const rig = mountShowing('EURUSD', 'M1');
  rig.adapterRef.current = null;

  expect(() => rig.runtime.requestOlderHistory(ANCHOR_MS)).not.toThrow();

  expect(rig.stores.market.getState().chartError).toBeUndefined();
});

test('a second page request while one is in flight is not sent', () => {
  const rig = mountShowing('EURUSD', 'M1');

  rig.runtime.requestOlderHistory(ANCHOR_MS);
  rig.runtime.requestOlderHistory(ANCHOR_MS - 60_000);

  expect(rig.adapter.pageRequests.map((request) => request.beforeMs)).toEqual([ANCHOR_MS]);
});

test('a page request for another symbol opens a page of its own', () => {
  const rig = mountShowing('EURUSD', 'M1');
  rig.runtime.requestOlderHistory(ANCHOR_MS);

  rig.session.currentSymbol.current = 'GBPUSD';
  rig.runtime.requestOlderHistory(ANCHOR_MS);

  expect(rig.adapter.pageRequests.map((request) => request.symbol)).toEqual(['EURUSD', 'GBPUSD']);
});

test('the page the chart asked for is prepended to the series on screen', () => {
  const rig = mountShowing('EURUSD', 'M1');
  rig.runtime.requestOlderHistory(ANCHOR_MS);

  rig.runtime.onHistoryPage({
    payload: { symbol: 'EURUSD', timeframe: 'M1', complete: true, beforeMs: ANCHOR_MS, candles: [CANDLE] },
  });

  expect(rig.chart.prepended).toEqual([{ candles: [CANDLE], complete: true }]);
  expect(rig.adapter.acceptedPages).toEqual([{ symbol: 'EURUSD', timeframe: 'M1' }]);
});

test('resetting the page state lets the next request ask for another anchor', () => {
  const rig = mountShowing('EURUSD', 'M1');
  rig.runtime.requestOlderHistory(ANCHOR_MS);

  rig.runtime.resetPageState();
  rig.runtime.requestOlderHistory(ANCHOR_MS - 60_000);

  expect(rig.adapter.pageRequests.map((request) => request.beforeMs)).toEqual([ANCHOR_MS, ANCHOR_MS - 60_000]);
});

test('a tick-built interval reads older ticks instead of asking the broker for a page', async () => {
  const door = bridgeDoor();
  const rig = mountShowing('EURUSD', 'T10', door);
  rig.session.targetSymbol.current = 'EURUSD';
  rig.session.requestedTickIntervalRef.current = 'T10';

  // The window that answers the pick starts the tick read, and the read's opening draw is the bars on screen.
  rig.runtime.onMarketSnapshot({ payload: windowOf('EURUSD') });
  await settleBridge();
  door.publish('chart-tick-bars', {
    symbol: 'EURUSD',
    interval: 'T10',
    phase: 'opening',
    bars: [TICK_BAR],
    more: true,
  });
  rig.runtime.requestOlderHistory(ANCHOR_MS);
  await settleBridge();

  const olderAsks = door.calls.filter((call) => call.command === 'request_older_chart_tick_bars');
  expect(olderAsks.map((call) => call.args)).toEqual([{ olderBars: 50 }]);
  expect(rig.adapter.pageRequests).toEqual([]);
});

test('the idle prefetch asks the chart for an older page once the window has painted', () => {
  const scheduler = installScheduler();
  const rig = mountShowing('EURUSD', 'M1');

  acceptWindow(rig, 'EURUSD');
  scheduler.runIdlePrefetch();

  expect(rig.chart.prefetches).toBe(1);
});

/** What changes after the window lands, so the prefetch it scheduled is no longer wanted. */
const PREFETCH_CANCELLED_BY: readonly { readonly name: string; readonly change: (rig: RuntimeRig) => void }[] = [
  {
    name: 'another symbol was picked',
    change: (rig) => {
      rig.session.targetSymbol.current = 'GBPUSD';
    },
  },
  {
    name: 'a timeframe is loading',
    change: (rig) => {
      rig.session.loadingTimeframeRef.current = 'M5';
    },
  },
  {
    name: 'a newer window replaced it',
    change: (rig) => {
      rig.session.dataKeyRef.current = 'EURUSD:M5';
    },
  },
  {
    name: 'the run was disposed',
    change: (rig) => {
      rig.run.disposed = true;
    },
  },
];

for (const cancelled of PREFETCH_CANCELLED_BY) {
  test(`the idle prefetch does not run when ${cancelled.name}`, () => {
    const scheduler = installScheduler();
    const rig = mountShowing('EURUSD', 'M1');
    acceptWindow(rig, 'EURUSD');

    cancelled.change(rig);
    scheduler.runIdlePrefetch();

    expect(rig.chart.prefetches).toBe(0);
  });
}

test('a prefetch whose chart was put away does nothing', () => {
  const scheduler = installScheduler();
  const rig = mountShowing('EURUSD', 'M1');
  acceptWindow(rig, 'EURUSD');
  rig.chartRef.current = null;

  expect(() => scheduler.runIdlePrefetch()).not.toThrow();

  expect(rig.chart.prefetches).toBe(0);
});

test('the metadata the host sends ahead of its window becomes the instrument on screen', () => {
  const rig = mountRuntime();
  rig.runtime.onSymbolInfo({ payload: EURUSD });

  acceptWindow(rig, 'EURUSD');

  expect(rig.stores.market.getState().instrument).toStrictEqual(EURUSD);
});

test('metadata of another symbol is not applied to the window that lands', () => {
  const rig = mountRuntime();
  rig.runtime.onSymbolInfo({ payload: EURUSD });

  acceptWindow(rig, 'GBPUSD');

  expect(rig.stores.market.getState().instrument).toBeUndefined();
});

test('a window with no metadata waiting leaves the instrument it found in place', () => {
  const rig = mountShowing('EURUSD', 'M1');
  rig.stores.market.setters.setInstrument(EURUSD);

  expect(() => acceptWindow(rig, 'EURUSD')).not.toThrow();

  expect(rig.stores.market.getState().instrument).toStrictEqual(EURUSD);
});

test('forgetting the held metadata keeps it off the chart', () => {
  const rig = mountRuntime();
  rig.runtime.onSymbolInfo({ payload: EURUSD });

  rig.runtime.forgetAwaitingInstrument();
  acceptWindow(rig, 'EURUSD');

  expect(rig.stores.market.getState().instrument).toBeUndefined();
});

test('the metadata applied to a window is forgotten, so the next window does not reapply it', () => {
  const rig = mountRuntime();
  rig.runtime.onSymbolInfo({ payload: EURUSD });
  acceptWindow(rig, 'EURUSD');
  rig.stores.market.setters.setInstrument(undefined);

  acceptWindow(rig, 'EURUSD');

  expect(rig.stores.market.getState().instrument).toBeUndefined();
});

test('the window of the selection on screen is accepted and drawn', () => {
  const rig = mountShowing('EURUSD', 'M1');

  acceptWindow(rig, 'EURUSD');

  expect(rig.stores.market.getState().snapshot).toStrictEqual({
    symbol: 'EURUSD',
    timeframe: 'M1',
    complete: true,
    candles: [CANDLE],
  });
  expect(rig.chart.replaced).toEqual([{ candles: [CANDLE], timeframe: 'M1' }]);
});

test('an unset selection matches whatever window the bridge sends', () => {
  const rig = mountRuntime();

  acceptWindow(rig, 'EURUSD');

  expect(rig.stores.market.getState().snapshot.symbol).toBe('EURUSD');
});

test('a window of the symbol left behind is ignored while a pick is in flight', () => {
  const rig = mountShowing('GBPUSD', 'M1');
  rig.session.targetSymbol.current = 'EURUSD';

  acceptWindow(rig, 'GBPUSD');

  expect(rig.stores.market.getState().snapshot).toStrictEqual({ complete: false, candles: [] });
});

test('a window of a timeframe that is not the one loading is ignored', () => {
  const rig = mountShowing('EURUSD', 'M1');
  rig.session.loadingTimeframeRef.current = 'M5';

  acceptWindow(rig, 'EURUSD');

  expect(rig.stores.market.getState().snapshot).toStrictEqual({ complete: false, candles: [] });
});
