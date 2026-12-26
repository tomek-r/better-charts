// @vitest-environment jsdom
import { cleanup } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { createBridgeStartup } from '../src/features/bridge/bridgeStartup';
import { createBridgeSession } from '../src/features/bridge/bridgeSession';
import { createSharedBridgeStores } from '../src/features/bridge/bridgeSessionStores';
import { createBridgeMarketRuntime } from '../src/features/bridge/market/bridgeMarketRuntime';
import type { Mt5DataAdapter } from '../src/features/chart/engine/bars/mt5DataAdapter';
import type { ChartController } from '../src/features/chart/engine/surface/chartController';
import { createChartWorkspace } from '../src/features/chart/workspace/chartWorkspace';
import type { Candle, QuoteSnapshot } from '../src/shared/bridge/types';

const frameCallbacks = new Map<number, FrameRequestCallback>();
let nextFrameId = 0;

/** Captures animation frames so a case can run the paint the run queued. */
function installAnimationFrames(): void {
  frameCallbacks.clear();
  nextFrameId = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback): number => {
    nextFrameId += 1;
    frameCallbacks.set(nextFrameId, callback);
    return nextFrameId;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number): void => {
    frameCallbacks.delete(id);
  });
}

/** Runs the oldest queued frame, as the page does before painting it. */
function runQueuedFrame(): void {
  const queued = frameCallbacks.entries().next().value;
  if (queued === undefined) {
    throw new Error('No animation frame is queued.');
  }
  const [id, callback] = queued;
  frameCallbacks.delete(id);
  callback(0);
}

afterEach(() => {
  cleanup();
  frameCallbacks.clear();
  vi.unstubAllGlobals();
});

/** One valid price candle of the test chart symbol at `timeMs`, with the given block extremes and volume. */
function candleAt(timeMs: number, tickVolume: number, high = '1.1050', low = '1.0900'): Candle {
  return {
    timeMs,
    open: '1.0950',
    high,
    low,
    close: '1.0980',
    tickVolume,
    spread: 0,
    realVolume: 0,
  };
}

/** A connected run on real session stores with a chart and adapter that record the calls the run makes. */
function createRuntimeRig() {
  installAnimationFrames();
  const workspace = createChartWorkspace();
  const updateCandle = vi.fn<(candle: Candle) => void>();
  const appendOlderHistory = vi.fn<(candles: readonly Candle[], complete: boolean) => void>();
  const replaceHistory = vi.fn<(candles: readonly Candle[], options?: unknown) => boolean>(() => true);
  const chart = {
    getData: () => [],
    updateCandle,
    appendOlderHistory,
    replaceHistory,
    setSymbol: () => undefined,
    resetView: () => undefined,
    prefetchOlderHistory: () => undefined,
  } as unknown as ChartController;
  const requestHistoryPage = vi.fn<
    (symbol: string, timeframe: string, bars: number, beforeMs: number) => Promise<void>
  >(() => Promise.resolve());
  const acceptHistoryPage = vi.fn<(symbol: string, timeframe: string) => void>();
  const adapter = {
    requestHistoryPage,
    acceptHistoryPage,
    acceptSnapshot: () => undefined,
  } as unknown as Mt5DataAdapter;
  workspace.chart.current = chart;
  workspace.adapterRef.current = adapter;
  const session = createBridgeSession({
    shared: { stores: createSharedBridgeStores(), startup: createBridgeStartup() },
    workspace,
  });
  const runtime = createBridgeMarketRuntime(
    { disposed: false, bridgeState: 'connected' },
    session,
    { chart: workspace.chart, adapterRef: workspace.adapterRef, chartBridge: workspace.chartBridge },
    session.tickBarsRef,
    { onWindowFailed: () => false, onWindowAccepted: () => undefined },
  );
  return {
    session,
    runtime,
    updateCandle,
    appendOlderHistory,
    replaceHistory,
    requestHistoryPage,
    acceptHistoryPage,
  };
}

test('a quote of the shown symbol lands when the stored quote holds the same tick under another symbol', () => {
  const rig = createRuntimeRig();
  rig.session.currentSymbol.current = 'EURUSD';
  const storedQuote: QuoteSnapshot = {
    symbol: 'GBPUSD',
    timeMs: 1_700_000_000_000,
    bid: '1.0950',
    ask: '1.0960',
    last: '1.0955',
    volume: 4,
    volumeReal: '0',
    flags: 0,
  };
  rig.session.setQuote(storedQuote);
  const nextQuote: QuoteSnapshot = { ...storedQuote, symbol: 'EURUSD' };

  rig.runtime.onQuoteUpdate({ payload: nextQuote });

  expect(rig.session.stores.quote.getState().quote).toStrictEqual(nextQuote);
});

test('a history page is ignored while the shown symbol is empty even when its key and anchor match', () => {
  const rig = createRuntimeRig();
  rig.session.currentSymbol.current = '|';
  rig.session.currentTimeframe.current = 'X';
  rig.runtime.requestOlderHistory(100);
  expect(rig.requestHistoryPage).toHaveBeenCalledTimes(1);
  rig.session.currentSymbol.current = '';
  rig.session.currentTimeframe.current = '|X';

  rig.runtime.onHistoryPage({
    payload: {
      symbol: '',
      timeframe: '|X',
      complete: true,
      beforeMs: 100,
      candles: [candleAt(540_000, 1)],
    },
  });

  expect(rig.acceptHistoryPage).not.toHaveBeenCalled();
  expect(rig.appendOlderHistory).not.toHaveBeenCalled();
});

test('live base candles of an aggregated interval fold into one block and flush to the chart', () => {
  const rig = createRuntimeRig();
  rig.session.currentSymbol.current = 'EURUSD';
  rig.session.currentTimeframe.current = 'M7';

  rig.runtime.onBarUpdate({ payload: candleAt(420_000, 10, '1.1010', '1.0910') });
  rig.runtime.onBarUpdate({ payload: candleAt(480_000, 5, '1.1060', '1.0890') });

  const blockCandle = candleAt(420_000, 15, '1.1060', '1.0890');
  expect(rig.session.latestCandleRef.current).toStrictEqual(blockCandle);
  runQueuedFrame();
  expect(rig.updateCandle).toHaveBeenCalledTimes(1);
  expect(rig.updateCandle).toHaveBeenCalledWith(blockCandle);
  expect(rig.session.stores.market.getState().latestCandle).toStrictEqual(blockCandle);
});

interface WindowCase {
  readonly name: string;
  readonly timeframe: string;
  readonly wireTimeframe: string;
  readonly latestTimeMs: number;
  readonly candleTimesMs: readonly number[];
  readonly stale: boolean;
}

const WINDOW_CASES: readonly WindowCase[] = [
  {
    name: 'an older native window',
    timeframe: 'M1',
    wireTimeframe: 'M1',
    latestTimeMs: 600_000,
    candleTimesMs: [540_000],
    stale: true,
  },
  {
    name: 'a native window at the newest drawn instant',
    timeframe: 'M1',
    wireTimeframe: 'M1',
    latestTimeMs: 540_000,
    candleTimesMs: [540_000],
    stale: false,
  },
  {
    name: 'a newer native window',
    timeframe: 'M1',
    wireTimeframe: 'M1',
    latestTimeMs: 540_000,
    candleTimesMs: [600_000],
    stale: false,
  },
  {
    name: 'an empty native window',
    timeframe: 'M1',
    wireTimeframe: 'M1',
    latestTimeMs: 540_000,
    candleTimesMs: [],
    stale: false,
  },
  {
    name: 'an older aggregated window',
    timeframe: 'M7',
    wireTimeframe: 'M1',
    latestTimeMs: 480_000,
    candleTimesMs: [480_000],
    stale: true,
  },
];

for (const windowCase of WINDOW_CASES) {
  test(`a market snapshot is ${windowCase.stale ? 'dropped' : 'applied'} for ${windowCase.name}`, () => {
    const rig = createRuntimeRig();
    rig.session.currentSymbol.current = 'EURUSD';
    rig.session.currentTimeframe.current = windowCase.timeframe;
    rig.session.latestCandleRef.current = candleAt(windowCase.latestTimeMs, 1);
    const snapshotBefore = rig.session.stores.market.getState().snapshot;

    rig.runtime.onMarketSnapshot({
      payload: {
        symbol: 'EURUSD',
        timeframe: windowCase.wireTimeframe,
        complete: true,
        candles: windowCase.candleTimesMs.map((timeMs) => candleAt(timeMs, 1)),
      },
    });

    if (windowCase.stale) {
      expect(rig.replaceHistory).not.toHaveBeenCalled();
      expect(rig.session.stores.market.getState().snapshot).toBe(snapshotBefore);
    } else {
      expect(rig.replaceHistory).toHaveBeenCalledTimes(1);
      expect(rig.session.stores.market.getState().snapshot.candles).toHaveLength(windowCase.candleTimesMs.length);
    }
  });
}
