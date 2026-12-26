// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { BridgeSession } from '../src/features/bridge/bridgeSession';
import { createBridgeMarketRuntime, type BridgeEffectRun } from '../src/features/bridge/market/bridgeMarketRuntime';
import type { ChartTickBars } from '../src/features/bridge/market/chartTickBars';
import { HistoryViewportMode } from '../src/features/chart/engine/bars/historyViewportMode';
import type { Mt5DataAdapter } from '../src/features/chart/engine/bars/mt5DataAdapter';
import type { RenderBar } from '../src/features/chart/engine/bars/renderBar';
import type { ChartController } from '../src/features/chart/engine/surface/chartController';
import type { ReplaceHistoryOptions } from '../src/features/chart/engine/surface/chartHistory';
import { createChartWorkspace } from '../src/features/chart/workspace/chartWorkspace';
import { HISTORY_BARS } from '../src/shared/bridge/config';
import type { Candle, HistoryPage, MarketSnapshot } from '../src/shared/bridge/types';
import { createIsolatedBridgeSession } from './helpers/isolatedBridgeSession';
import { hostSymbolOf } from './helpers/marketRuntimeRig';

/** 2023-11-14T00:00:00Z: the midnight the aggregated blocks of the cases count from. */
const DAY_MS = 1_699_920_000_000;
const MINUTE_MS = 60_000;
const M15_MS = 900_000;
/** The anchor every older page of history is asked from. */
const ANCHOR_MS = DAY_MS - M15_MS;
const EURUSD = 'EURUSD';
const GBPUSD = 'GBPUSD';

/** What one older page asked the chart to prepend. */
interface AppendedPage {
  readonly candles: readonly Candle[];
  readonly complete: boolean;
}

/** What one replacement of the chart's series carried, as the chart received it. */
interface ReplacedSeries {
  readonly candles: readonly Candle[];
  readonly timeframe: string | undefined;
  readonly viewportMode: HistoryViewportMode | undefined;
}

/**
 * The chart controller the runtime draws through, recording every call. Only the seams the runtime
 * reads exist here: no library, no canvas and no layout.
 */
class ChartStub {
  /** The bars the chart holds, which the runtime's emptiness and viewport checks read. */
  bars: RenderBar[] = [];
  readonly symbols: string[] = [];
  readonly replaced: ReplacedSeries[] = [];
  readonly appended: AppendedPage[] = [];
  readonly updated: Candle[] = [];
  resets = 0;
  prefetches = 0;
  /** Whether `replaceHistory` reports that a requested viewport was carried over. */
  preserved = false;

  getData(): readonly RenderBar[] {
    return this.bars;
  }
  setSymbol(symbol: string): void {
    this.symbols.push(symbol);
  }
  replaceHistory(candles: readonly Candle[], options: ReplaceHistoryOptions = {}): boolean {
    this.replaced.push({ candles, timeframe: options.timeframe, viewportMode: options.viewportMode });
    return this.preserved;
  }
  resetView(): void {
    this.resets += 1;
  }
  updateCandle(candle: Candle): void {
    this.updated.push(candle);
  }
  appendOlderHistory(candles: readonly Candle[], complete: boolean): void {
    this.appended.push({ candles, complete });
  }
  prefetchOlderHistory(): void {
    this.prefetches += 1;
  }
}

/** One page of older bars the runtime asked the adapter for. */
interface PageRequest {
  readonly symbol: string;
  readonly timeframe: string;
  readonly bars: number;
  readonly beforeMs: number;
}

/** The bridge adapter the runtime reports to, recording its calls; no timers and no transport run. */
class AdapterStub {
  readonly acceptedSnapshots: MarketSnapshot[] = [];
  readonly acceptedPages: { symbol: string; timeframe: string }[] = [];
  readonly pageRequests: PageRequest[] = [];
  /** The error `acceptSnapshot` throws, so a case can watch a refused window. */
  refusal: Error | undefined;

  acceptSnapshot(snapshot: MarketSnapshot): void {
    if (this.refusal !== undefined) {
      throw this.refusal;
    }
    this.acceptedSnapshots.push(snapshot);
  }
  acceptHistoryPage(symbol: string, timeframe: string): void {
    this.acceptedPages.push({ symbol, timeframe });
  }
  requestHistoryPage(symbol: string, timeframe: string, bars: number, beforeMs: number): Promise<void> {
    this.pageRequests.push({ symbol, timeframe, bars, beforeMs });
    return Promise.resolve();
  }
}

/** The page's paint queue, which the runtime schedules its candle, quote and prefetch work on. */
interface AnimationFrames {
  readonly request: (callback: FrameRequestCallback) => number;
  readonly cancel: (handle: number) => void;
  /** Runs every frame still queued, as the next paint does. */
  paint(): void;
}

function createAnimationFrames(): AnimationFrames {
  let nextHandle = 1;
  const queued = new Map<number, FrameRequestCallback>();
  return {
    request: (callback) => {
      const handle = nextHandle;
      nextHandle += 1;
      queued.set(handle, callback);
      return handle;
    },
    cancel: (handle) => {
      queued.delete(handle);
    },
    paint: () => {
      const painted = [...queued.values()];
      queued.clear();
      for (const callback of painted) {
        callback(0);
      }
    },
  };
}

interface MarketRig {
  /** The run the runtime checks before it accepts anything. */
  readonly run: BridgeEffectRun;
  /** The real session: the refs and stores the runtime reads and writes. */
  readonly session: BridgeSession;
  /** The market runtime under test, over that session and the stubs below. */
  readonly runtime: ReturnType<typeof createBridgeMarketRuntime>;
  readonly chart: ChartStub;
  readonly adapter: AdapterStub;
  readonly frames: AnimationFrames;
  /** The windows the saved-window restore callback was told the bridge accepted. */
  readonly restoreAccepted: { symbol: string | undefined; timeframe: string | undefined }[];
}

/** A runtime over a real bridge session, with a recording chart, adapter and paint queue. */
function createMarketRig(): MarketRig {
  const frames = createAnimationFrames();
  vi.stubGlobal('requestAnimationFrame', frames.request);
  vi.stubGlobal('cancelAnimationFrame', frames.cancel);
  const chart = new ChartStub();
  const adapter = new AdapterStub();
  const workspace = createChartWorkspace();
  workspace.chart.current = chart as unknown as ChartController;
  workspace.adapterRef.current = adapter as unknown as Mt5DataAdapter;
  const session = createIsolatedBridgeSession({ workspace });
  const run: BridgeEffectRun = { disposed: false, bridgeState: 'connected' };
  const restoreAccepted: { symbol: string | undefined; timeframe: string | undefined }[] = [];
  const tickBarsRef: { current: ChartTickBars | null } = { current: null };
  const runtime = createBridgeMarketRuntime(run, session, workspace, tickBarsRef, {
    onWindowFailed: () => false,
    onWindowAccepted: (symbol, timeframe) => {
      restoreAccepted.push({ symbol, timeframe });
    },
  });
  return { run, session, runtime, chart, adapter, frames, restoreAccepted };
}

/** One valid candle of an MT5 series opening at `timeMs`, with `close` inside the bar's own range. */
function candleAt(timeMs: number, close: string): Candle {
  return {
    timeMs,
    open: '1.10000',
    high: '1.10100',
    low: '1.09900',
    close,
    tickVolume: 10,
    spread: 5,
    realVolume: 3,
  };
}

/** The live candle of the bar at `DAY_MS + 2 * M15_MS` the chart already drew, at its own close. */
const LIVE_CANDLE = candleAt(DAY_MS + 2 * M15_MS, '1.09950');
/** The three M15 candles of the window the snapshot cases bring, oldest first. */
const WINDOW_CANDLES: readonly Candle[] = [
  candleAt(DAY_MS, '1.10050'),
  candleAt(DAY_MS + M15_MS, '1.10050'),
  candleAt(DAY_MS + 2 * M15_MS, '1.10050'),
];

/** The M1 candles a M7 window groups: one whole block of seven minutes, then two of the forming block. */
const M7_BASE_CANDLES: Candle[] = [];
for (let minute = 0; minute < 9; minute += 1) {
  M7_BASE_CANDLES.push(candleAt(DAY_MS + minute * MINUTE_MS, '1.10050'));
}
/** The two M7 candles that window draws: the whole block, then the forming one from its two base candles. */
const M7_DRAWN_CANDLES: readonly Candle[] = [
  { ...candleAt(DAY_MS, '1.10050'), tickVolume: 70, realVolume: 21 },
  { ...candleAt(DAY_MS + 7 * MINUTE_MS, '1.10050'), tickVolume: 20, realVolume: 6 },
];

/** The candle the older page of every history case carries. */
const PAGE_CANDLE = candleAt(ANCHOR_MS - M15_MS, '1.10050');

/** The instrument the bridge sends ahead of a window of its own symbol. */
const SYMBOL_INFO = hostSymbolOf(EURUSD, { description: 'Euro vs US Dollar' });

/** A market window the bridge published. */
function snapshotOf(symbol: string, timeframe: string, candles: readonly Candle[], complete = true): MarketSnapshot {
  return { symbol, timeframe, complete, candles: [...candles] };
}

/** The older page the history cases deliver, overridden field by field. */
function pageOf(overrides: Partial<HistoryPage> = {}): HistoryPage {
  const asked: HistoryPage = {
    symbol: EURUSD,
    timeframe: 'M15',
    complete: true,
    beforeMs: ANCHOR_MS,
    candles: [PAGE_CANDLE],
  };
  return { ...asked, ...overrides };
}

/** Delivers a market window the way the bridge's listener hands it to the runtime. */
function deliverSnapshot(rig: MarketRig, marketWindow: MarketSnapshot): void {
  rig.runtime.onMarketSnapshot({ payload: marketWindow });
}

/** Delivers an older history page the way the bridge's listener hands it to the runtime. */
function deliverPage(rig: MarketRig, page: HistoryPage): void {
  rig.runtime.onHistoryPage({ payload: page });
}

/** Asks for the older page of `EURUSD` on `M15` at `beforeMs`, as a scroll past the oldest bar does. */
function askOlderPage(rig: MarketRig, beforeMs = ANCHOR_MS): void {
  rig.session.currentSymbol.current = EURUSD;
  rig.session.currentTimeframe.current = 'M15';
  rig.runtime.requestOlderHistory(beforeMs);
}

/** Expects the snapshot store to hold the accepted window of `candles` the runtime drew. */
function expectShownWindow(rig: MarketRig, candles: readonly Candle[], timeframe = 'M15'): void {
  expect(rig.session.stores.market.getState().snapshot).toStrictEqual({
    symbol: EURUSD,
    timeframe,
    complete: true,
    candles,
  });
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test('an accepted window replaces the chart series and lands in the snapshot store', () => {
  const rig = createMarketRig();

  deliverSnapshot(rig, snapshotOf(EURUSD, 'M15', WINDOW_CANDLES));

  const accepted = { symbol: EURUSD, timeframe: 'M15', complete: true, candles: [...WINDOW_CANDLES] };
  expect(rig.session.stores.market.getState().snapshot).toStrictEqual(accepted);
  expect(rig.adapter.acceptedSnapshots).toStrictEqual([accepted]);
  expect(rig.chart.symbols).toStrictEqual([EURUSD]);
  expect(rig.chart.replaced).toStrictEqual([
    { candles: WINDOW_CANDLES, timeframe: 'M15', viewportMode: HistoryViewportMode.Reset },
  ]);
  expect(rig.chart.resets).toBe(1);
  expect(rig.session.stores.market.getState().latestCandle).toStrictEqual(WINDOW_CANDLES[2]);
  expect(rig.session.dataKeyRef.current).toBe('EURUSD:M15');
  expect(rig.session.stores.market.getState().chartError).toBeUndefined();
  expect(rig.restoreAccepted).toStrictEqual([{ symbol: EURUSD, timeframe: 'M15' }]);
});

test('an aggregated selection draws the grouped candles of the base window it is sent', () => {
  const rig = createMarketRig();
  rig.session.currentTimeframe.current = 'M7';

  deliverSnapshot(rig, snapshotOf(EURUSD, 'M1', M7_BASE_CANDLES));

  expectShownWindow(rig, M7_DRAWN_CANDLES, 'M7');
  expect(rig.adapter.acceptedSnapshots).toStrictEqual([
    { symbol: EURUSD, timeframe: 'M1', complete: true, candles: M7_DRAWN_CANDLES },
  ]);
  expect(rig.chart.replaced).toStrictEqual([
    { candles: M7_DRAWN_CANDLES, timeframe: 'M7', viewportMode: HistoryViewportMode.Reset },
  ]);
});

test('a window older than the candle already drawn leaves the chart and the snapshot untouched', () => {
  const rig = createMarketRig();
  deliverSnapshot(rig, snapshotOf(EURUSD, 'M15', WINDOW_CANDLES));

  deliverSnapshot(rig, snapshotOf(EURUSD, 'M15', [candleAt(DAY_MS + M15_MS, '1.10050')]));

  expectShownWindow(rig, WINDOW_CANDLES);
  expect(rig.chart.replaced).toHaveLength(1);
  expect(rig.adapter.acceptedSnapshots).toHaveLength(1);
});

test('the live candle already drawn stands in for the newest candle of a window at its own instant', () => {
  const rig = createMarketRig();
  const windowWithLiveTail = [...WINDOW_CANDLES.slice(0, 2), LIVE_CANDLE];
  deliverSnapshot(rig, snapshotOf(EURUSD, 'M15', windowWithLiveTail, false));

  deliverSnapshot(rig, snapshotOf(EURUSD, 'M15', WINDOW_CANDLES));

  expect(rig.chart.replaced).toHaveLength(2);
  expectShownWindow(rig, windowWithLiveTail);
});

test('a window newer than the candle already drawn keeps its own newest candle', () => {
  const rig = createMarketRig();
  deliverSnapshot(rig, snapshotOf(EURUSD, 'M15', WINDOW_CANDLES.slice(0, 2)));

  deliverSnapshot(rig, snapshotOf(EURUSD, 'M15', WINDOW_CANDLES));

  expect(rig.chart.replaced).toHaveLength(2);
  expectShownWindow(rig, WINDOW_CANDLES);
});

test('a window of the symbol being picked never takes the candle the chart shows for the symbol left', () => {
  const rig = createMarketRig();
  rig.session.currentSymbol.current = GBPUSD;
  rig.session.currentTimeframe.current = 'M15';
  rig.session.targetSymbol.current = EURUSD;
  rig.session.latestCandleRef.current = LIVE_CANDLE;

  deliverSnapshot(rig, snapshotOf(EURUSD, 'M15', WINDOW_CANDLES));

  expect(rig.session.targetSymbol.current).toBeUndefined();
  expectShownWindow(rig, WINDOW_CANDLES);
});

test('a window with no candles clears the drawn series', () => {
  const rig = createMarketRig();
  deliverSnapshot(rig, snapshotOf(EURUSD, 'M15', WINDOW_CANDLES.slice(0, 2)));

  deliverSnapshot(rig, snapshotOf(EURUSD, 'M15', []));

  expect(rig.chart.replaced).toHaveLength(2);
  expectShownWindow(rig, []);
  expect(rig.session.stores.market.getState().chartError).toBeUndefined();
});

test('a window whose candles are all unusable reports the message the chart shows for them', () => {
  const rig = createMarketRig();
  const unusable = { ...candleAt(DAY_MS, '1.10050'), high: '0.90000' };

  deliverSnapshot(rig, snapshotOf(EURUSD, 'M15', [unusable]));

  expect(rig.session.stores.market.getState().chartError).toBe(
    'MT5 returned candles, but none of them contain valid OHLC values.',
  );
  expectShownWindow(rig, []);
});

test('a chart that refuses the window leaves the render error the pane shows', () => {
  const rig = createMarketRig();
  rig.adapter.refusal = new Error('the adapter refused the window');

  deliverSnapshot(rig, snapshotOf(EURUSD, 'M15', WINDOW_CANDLES));

  expect(rig.session.stores.market.getState().chartError).toBe('Chart data could not be rendered.');
  expect(rig.chart.replaced).toStrictEqual([]);
  expectShownWindow(rig, WINDOW_CANDLES);
});

test('a window that lands drops the live candle queued for the next paint', () => {
  const rig = createMarketRig();
  rig.session.currentSymbol.current = EURUSD;
  rig.session.currentTimeframe.current = 'M15';
  rig.runtime.onBarUpdate({ payload: { symbol: EURUSD, timeframe: 'M15', candle: LIVE_CANDLE } });

  deliverSnapshot(rig, snapshotOf(EURUSD, 'M15', WINDOW_CANDLES));
  rig.frames.paint();

  expect(rig.chart.updated).toStrictEqual([]);
  expect(rig.session.stores.market.getState().latestCandle).toStrictEqual(LIVE_CANDLE);
  expectShownWindow(rig, [...WINDOW_CANDLES.slice(0, 2), LIVE_CANDLE]);
});

test('the instrument the bridge sends ahead of a window reaches the chart once that window lands', () => {
  const rig = createMarketRig();
  rig.runtime.onSymbolInfo({ payload: SYMBOL_INFO });
  expect(rig.session.stores.market.getState().instrument).toBeUndefined();

  deliverSnapshot(rig, snapshotOf(EURUSD, 'M15', WINDOW_CANDLES));

  expect(rig.session.stores.market.getState().instrument).toStrictEqual(SYMBOL_INFO);
});

test('the instrument held ahead of a window is forgotten when another symbol window lands', () => {
  const rig = createMarketRig();
  rig.runtime.onSymbolInfo({ payload: SYMBOL_INFO });

  deliverSnapshot(rig, snapshotOf(GBPUSD, 'M15', WINDOW_CANDLES));
  rig.session.currentSymbol.current = EURUSD;
  deliverSnapshot(rig, snapshotOf(EURUSD, 'M15', WINDOW_CANDLES));

  expect(rig.session.stores.market.getState().instrument).toBeUndefined();
});

test('the window of the timeframe the session is loading ends the loading screen', () => {
  const rig = createMarketRig();
  rig.session.loadingTimeframeRef.current = 'M15';
  rig.session.stores.market.setters.setLoadingTimeframe('M15');

  deliverSnapshot(rig, snapshotOf(EURUSD, 'M15', WINDOW_CANDLES));

  expect(rig.session.loadingTimeframeRef.current).toBeUndefined();
  expect(rig.session.stores.market.getState().loadingTimeframe).toBeUndefined();
});

test('a window leaves a loading timeframe the session does not owe through its own ref', () => {
  const rig = createMarketRig();
  // Only the store names the loading timeframe; the ref the window compares against holds none.
  rig.session.stores.market.setters.setLoadingTimeframe('M15');

  deliverSnapshot(rig, snapshotOf(EURUSD, 'M15', WINDOW_CANDLES));

  expect(rig.session.stores.market.getState().loadingTimeframe).toBe('M15');
});

test('an older page of the series on screen is prepended and releases the adapter', () => {
  const rig = createMarketRig();
  askOlderPage(rig);

  deliverPage(rig, pageOf());

  expect(rig.adapter.pageRequests).toStrictEqual([
    { symbol: EURUSD, timeframe: 'M15', bars: HISTORY_BARS, beforeMs: ANCHOR_MS },
  ]);
  expect(rig.adapter.acceptedPages).toStrictEqual([{ symbol: EURUSD, timeframe: 'M15' }]);
  expect(rig.chart.appended).toStrictEqual([{ candles: [PAGE_CANDLE], complete: true }]);
});

/** The ways a run stops taking pages after it asked for one. */
const LOST_RUNS: readonly { name: string; lose: (run: BridgeEffectRun) => void }[] = [
  {
    name: 'disposed',
    lose: (run) => {
      run.disposed = true;
    },
  },
  {
    name: 'not connected',
    lose: (run) => {
      run.bridgeState = 'connecting';
    },
  },
];

for (const lost of LOST_RUNS) {
  test(`a page that lands while the run is ${lost.name} is dropped`, () => {
    const rig = createMarketRig();
    askOlderPage(rig);
    lost.lose(rig.run);

    deliverPage(rig, pageOf());

    expect(rig.chart.appended).toStrictEqual([]);
    expect(rig.adapter.acceptedPages).toStrictEqual([]);
  });
}

/** The pages a case delivers that do not belong to the selection on screen and the anchor asked for. */
const REJECTED_PAGES: readonly { name: string; arrange?: (rig: MarketRig) => void; page: HistoryPage }[] = [
  { name: 'another symbol', page: pageOf({ symbol: GBPUSD }) },
  { name: 'another timeframe', page: pageOf({ timeframe: 'M30' }) },
  { name: 'another anchor', page: pageOf({ beforeMs: ANCHOR_MS + M15_MS }) },
  {
    name: 'a selection that has moved on',
    arrange: (rig) => {
      rig.session.currentTimeframe.current = 'M30';
    },
    page: pageOf({ timeframe: 'M30' }),
  },
];

for (const rejected of REJECTED_PAGES) {
  test(`a page of ${rejected.name} is not drawn`, () => {
    const rig = createMarketRig();
    askOlderPage(rig);
    rejected.arrange?.(rig);

    deliverPage(rig, rejected.page);

    expect(rig.chart.appended).toStrictEqual([]);
    expect(rig.adapter.acceptedPages).toStrictEqual([]);
  });
}
