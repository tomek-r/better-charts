// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { BridgeSession } from '../src/features/bridge/bridgeSession';
import { createBridgeMarketRuntime, type BridgeEffectRun } from '../src/features/bridge/market/bridgeMarketRuntime';
import type { Mt5DataAdapter } from '../src/features/chart/engine/bars/mt5DataAdapter';
import type { ChartController } from '../src/features/chart/engine/surface/chartController';
import { createChartWorkspace, type ChartWorkspace } from '../src/features/chart/workspace/chartWorkspace';
import type { Candle, QuoteSnapshot } from '../src/shared/bridge/types';
import { createIsolatedBridgeSession } from './helpers/isolatedBridgeSession';

/** The symbol on screen, another one it moves to, a plain timeframe and a tick-built interval. */
const EURUSD = 'EURUSD';
const GBPUSD = 'GBPUSD';
const M1 = 'M1';
const TICKS_10 = 'T10';

/** Three bar opens a minute apart, and two ticks inside the first of them. */
const BAR_1 = 1_700_000_040_000;
const BAR_2 = 1_700_000_100_000;
const BAR_3 = 1_700_000_160_000;
const TICK_1 = 1_700_000_041_000;
const TICK_2 = 1_700_000_042_000;

/** One bar the chart would draw: its OHLC prices are valid and its open falls on a whole second. */
function candleAt(timeMs: number, close: string): Candle {
  return { timeMs, open: '1.1000', high: '1.1010', low: '1.0990', close, tickVolume: 10, spread: 0, realVolume: 0 };
}

/** One tick of `symbol`, traded at `bid` at `timeMs`. */
function quoteAt(symbol: string, bid: string, timeMs: number): QuoteSnapshot {
  return { symbol, timeMs, bid, ask: bid, last: bid, volume: 1, volumeReal: '1', flags: 0 };
}

/** The page's animation frames, held by the test so that only its own `run` paints them. */
interface FrameQueue {
  /** How many callbacks wait for a paint; a cancelled one is no longer here. */
  queued(): number;
  /** Paints the callbacks waiting now, oldest first; a frame one of them queues waits for the next paint. */
  run(): void;
}

function installFrameQueue(): FrameQueue {
  const waiting = new Map<number, FrameRequestCallback>();
  let nextId = 1;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback): number => {
    const id = nextId++;
    waiting.set(id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (handle: number): void => {
    waiting.delete(handle);
  });
  return {
    queued: () => waiting.size,
    run() {
      for (const [id, callback] of [...waiting]) {
        waiting.delete(id);
        callback(0);
      }
    },
  };
}

let frames: FrameQueue;

beforeEach(() => {
  frames = installFrameQueue();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** The chart the runtime draws into: it records every live candle, and can refuse to draw one. */
interface ChartProbe {
  /** The live candles the chart drew, in the order the runtime handed them over. */
  readonly drawn: Candle[];
  /** Set while the chart cannot render a live candle, as a chart handed an unreadable bar reports. */
  refusesLiveBars: boolean;
}

/** One older page the runtime asked the adapter for. */
interface PageAsk {
  readonly symbol: string;
  readonly timeframe: string;
  readonly bars: number;
  readonly beforeMs: number;
}

interface MarketRig {
  readonly runtime: ReturnType<typeof createBridgeMarketRuntime>;
  readonly session: BridgeSession;
  readonly workspace: ChartWorkspace;
  readonly run: BridgeEffectRun;
  readonly chart: ChartProbe;
  /** The older pages the adapter was asked for, oldest first. */
  readonly pages: PageAsk[];
  /** Puts `symbol`'s `timeframe` on the chart, as an accepted window does. */
  showWindow(symbol: string | undefined, timeframe: string | undefined): void;
}

function chartController(probe: ChartProbe): ChartController {
  return {
    updateCandle: (candle: Candle) => {
      if (probe.refusesLiveBars) {
        throw new Error('the chart refused the live bar');
      }
      probe.drawn.push(candle);
    },
  } as unknown as ChartController;
}

function dataAdapter(pages: PageAsk[]): Mt5DataAdapter {
  return {
    requestHistoryPage: (symbol: string, timeframe: string, bars: number, beforeMs: number) => {
      pages.push({ symbol, timeframe, bars, beforeMs });
      return Promise.resolve();
    },
  } as unknown as Mt5DataAdapter;
}

/** The market runtime of one chart, wired as the app wires it, already showing `EURUSD` on `M1`. */
function createMarketRig(): MarketRig {
  const chart: ChartProbe = { drawn: [], refusesLiveBars: false };
  const pages: PageAsk[] = [];
  const workspace = createChartWorkspace();
  workspace.chart.current = chartController(chart);
  workspace.adapterRef.current = dataAdapter(pages);
  const selectionStorage = { load: () => undefined, save: () => undefined };
  const session = createIsolatedBridgeSession({ workspace, selectionStorage });
  const run: BridgeEffectRun = { disposed: false, bridgeState: 'connected' };
  const savedWindowRestore = { onWindowFailed: () => false, onWindowAccepted: () => undefined };
  const runtime = createBridgeMarketRuntime(run, session, workspace, session.tickBarsRef, savedWindowRestore);
  const showWindow = (symbol: string | undefined, timeframe: string | undefined): void => {
    session.currentSymbol.current = symbol;
    session.currentTimeframe.current = timeframe;
  };
  showWindow(EURUSD, M1);
  return { runtime, session, workspace, run, chart, pages, showWindow };
}

/** Delivers quotes to the runtime as the bridge's `quote-update` listener does, in order. */
function sendQuotes(rig: MarketRig, quotes: readonly QuoteSnapshot[]): void {
  for (const quote of quotes) {
    rig.runtime.onQuoteUpdate({ payload: quote });
  }
}

/** Delivers one live candle of the chart's own series to the runtime, as `bar-update` does. */
function sendBar(rig: MarketRig, candle: Candle): void {
  rig.runtime.onBarUpdate({ payload: { symbol: EURUSD, timeframe: M1, candle } });
}

test('the first quote of a frame lands at once and the frame it starts publishes nothing more', () => {
  const rig = createMarketRig();
  const quote = quoteAt(EURUSD, '1.1000', TICK_1);

  sendQuotes(rig, [quote]);

  expect(rig.session.stores.quote.getState().quote).toEqual(quote);
  expect(frames.queued()).toBe(1);
  frames.run();
  // The frame finds no newer quote waiting, so the store still holds the one that landed.
  expect(rig.session.stores.quote.getState().quote).toEqual(quote);
});

test('a quote that arrives during a frame lands when that frame paints', () => {
  const rig = createMarketRig();
  const first = quoteAt(EURUSD, '1.1000', TICK_1);
  const second = quoteAt(EURUSD, '1.1005', TICK_2);

  sendQuotes(rig, [first, second]);

  expect(rig.session.stores.quote.getState().quote).toEqual(first);
  frames.run();
  expect(rig.session.stores.quote.getState().quote).toEqual(second);
});

test('a queued quote the store already holds writes nothing when its frame paints', () => {
  const rig = createMarketRig();
  const quote = quoteAt(EURUSD, '1.1000', TICK_1);
  let writes = 0;
  rig.session.stores.quote.subscribe(() => {
    writes += 1;
  });

  sendQuotes(rig, [quote, quoteAt(EURUSD, '1.1000', TICK_1)]);
  frames.run();

  // Only the first of the two identical ticks reached the store.
  expect(writes).toBe(1);
  expect(rig.session.stores.quote.getState().quote).toEqual(quote);
});

/** One state that leaves the chart's queued paint, or its scroll for older bars, no longer its own. */
interface GoneState {
  readonly name: string;
  readonly gone: (rig: MarketRig) => void;
}

/** The run is over: a paint or a scroll after it changes nothing. */
const DISPOSED_RUN: GoneState = {
  name: 'the run is disposed',
  gone: (rig) => {
    rig.run.disposed = true;
  },
};

/** The bridge is disconnected: no page and no quote of it belongs to the chart. */
const NOT_CONNECTED: GoneState = {
  name: 'the bridge is not connected',
  gone: (rig) => {
    rig.run.bridgeState = 'disconnected';
  },
};

/** The chart shows no symbol: nothing that arrives can be the window it is showing. */
const NO_SYMBOL: GoneState = { name: 'the chart has no symbol', gone: (rig) => rig.showWindow(undefined, M1) };

const GONE_CHARTS: readonly GoneState[] = [
  { name: 'the chart moved to another symbol', gone: (rig) => rig.showWindow(GBPUSD, M1) },
  DISPOSED_RUN,
  NO_SYMBOL,
];

for (const goneChart of GONE_CHARTS) {
  test(`a queued quote never lands once ${goneChart.name}`, () => {
    const rig = createMarketRig();
    const first = quoteAt(EURUSD, '1.1000', TICK_1);

    sendQuotes(rig, [first, quoteAt(EURUSD, '1.1005', TICK_2)]);
    goneChart.gone(rig);
    frames.run();

    expect(rig.session.stores.quote.getState().quote).toEqual(first);
  });
}

test('cancelling the queued work leaves no frame to paint and nothing to publish', () => {
  const rig = createMarketRig();
  const quote = quoteAt(EURUSD, '1.1000', TICK_1);

  sendQuotes(rig, [quote, quoteAt(EURUSD, '1.1005', TICK_2)]);
  sendBar(rig, candleAt(BAR_1, '1.1000'));
  expect(frames.queued()).toBe(2);

  rig.runtime.cancelCandles();

  expect(frames.queued()).toBe(0);
  frames.run();
  expect(rig.session.stores.quote.getState().quote).toEqual(quote);
  expect(rig.session.stores.market.getState().latestCandle).toBeUndefined();
  expect(rig.chart.drawn).toEqual([]);
});

test('a candle queued before the work was cancelled never joins the next paint', () => {
  const rig = createMarketRig();
  const stale = candleAt(BAR_1, '1.1000');
  const fresh = candleAt(BAR_2, '1.1005');

  sendBar(rig, stale);
  rig.runtime.cancelCandles();
  sendBar(rig, fresh);
  frames.run();

  expect(rig.chart.drawn).toEqual([fresh]);
  expect(rig.session.stores.market.getState().latestCandle).toEqual(fresh);
});

test('the live candles of one frame reach the chart in order and the store keeps the newest', () => {
  const rig = createMarketRig();
  const first = candleAt(BAR_1, '1.1000');
  const second = candleAt(BAR_2, '1.1005');

  sendBar(rig, first);
  sendBar(rig, second);

  expect(rig.chart.drawn).toEqual([]);
  expect(frames.queued()).toBe(1);
  frames.run();
  expect(rig.chart.drawn).toEqual([first, second]);
  expect(rig.session.stores.market.getState().latestCandle).toEqual(second);
});

test('candles a frame already painted are not painted again in the next one', () => {
  const rig = createMarketRig();
  const first = candleAt(BAR_1, '1.1000');
  const second = candleAt(BAR_2, '1.1005');
  const third = candleAt(BAR_3, '1.1010');

  sendBar(rig, first);
  sendBar(rig, second);
  frames.run();
  sendBar(rig, third);
  frames.run();

  expect(rig.chart.drawn).toEqual([first, second, third]);
  expect(rig.session.stores.market.getState().latestCandle).toEqual(third);
});

const GONE_WINDOWS: readonly GoneState[] = [
  DISPOSED_RUN,
  NOT_CONNECTED,
  {
    name: 'the chart was put away',
    gone: (rig) => {
      rig.workspace.chart.current = null;
    },
  },
  NO_SYMBOL,
];

for (const goneWindow of GONE_WINDOWS) {
  test(`a queued live candle is dropped while ${goneWindow.name}`, () => {
    const rig = createMarketRig();
    sendBar(rig, candleAt(BAR_1, '1.1000'));

    goneWindow.gone(rig);
    frames.run();

    expect(rig.chart.drawn).toEqual([]);
    expect(rig.session.stores.market.getState().latestCandle).toBeUndefined();
    expect(rig.session.stores.market.getState().chartError).toBeUndefined();
  });
}

test('a candle queued before the chart moved to a tick-built interval is not drawn', () => {
  const rig = createMarketRig();
  sendBar(rig, candleAt(BAR_1, '1.1000'));

  rig.showWindow(EURUSD, TICKS_10);
  frames.run();

  expect(rig.chart.drawn).toEqual([]);
  expect(rig.session.stores.market.getState().latestCandle).toBeUndefined();
});

test('a chart that cannot draw the live bar reports the live bar error', () => {
  const rig = createMarketRig();
  rig.chart.refusesLiveBars = true;
  sendBar(rig, candleAt(BAR_1, '1.1000'));

  frames.run();

  expect(rig.session.stores.market.getState().chartError).toBe('Live bar could not be rendered.');
  expect(rig.chart.drawn).toEqual([]);
  expect(rig.session.stores.market.getState().latestCandle).toBeUndefined();
});

test('requesting older history asks the adapter for one page of the series on screen', () => {
  const rig = createMarketRig();

  rig.runtime.requestOlderHistory(BAR_1);

  // A plain timeframe pages its own series, and one page is HISTORY_BARS wide.
  expect(rig.pages).toEqual([{ symbol: EURUSD, timeframe: M1, bars: 1000, beforeMs: BAR_1 }]);
});

const GONE_REQUESTS: readonly GoneState[] = [
  DISPOSED_RUN,
  NOT_CONNECTED,
  NO_SYMBOL,
  { name: 'the chart has no timeframe', gone: (rig) => rig.showWindow(EURUSD, undefined) },
];

for (const goneRequest of GONE_REQUESTS) {
  test(`requesting older history asks for nothing while ${goneRequest.name}`, () => {
    const rig = createMarketRig();

    goneRequest.gone(rig);
    rig.runtime.requestOlderHistory(BAR_1);

    expect(rig.pages).toEqual([]);
  });
}
