// @vitest-environment jsdom
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Mt5DataAdapter } from '../src/features/chart/engine/bars/mt5DataAdapter';
import type { ChartController } from '../src/features/chart/engine/surface/chartController';
import type { ChartBridge } from '../src/features/bridge/chartBridge';
import { createBridgeSession, type BridgeSession } from '../src/features/bridge/bridgeSession';
import { createSharedBridgeStores } from '../src/features/bridge/bridgeSessionStores';
import { createBridgeStartup } from '../src/features/bridge/bridgeStartup';
import type { BridgeEffectRun, BridgeMarketResources } from '../src/features/bridge/market/bridgeMarketRuntime';
import { createBridgeMarketRuntime } from '../src/features/bridge/market/bridgeMarketRuntime';
import type { ChartTickBars } from '../src/features/bridge/market/chartTickBars';
import { HISTORY_BARS } from '../src/shared/bridge/config';
import type { Candle, MarketSnapshot, QuoteSnapshot } from '../src/shared/bridge/types';

const MINUTE_MS = 60_000;
const DAY_START_MS = Date.UTC(2024, 0, 1);
const atMinute = (minute: number): number => DAY_START_MS + minute * MINUTE_MS;

interface CandleVolumes {
  readonly tick?: number;
  readonly spread?: number;
  readonly real?: number;
}

function candleAt(
  timeMs: number,
  open: string,
  high: string,
  low: string,
  close: string,
  volumes: CandleVolumes = {},
): Candle {
  return {
    timeMs,
    open,
    high,
    low,
    close,
    tickVolume: volumes.tick ?? 10,
    spread: volumes.spread ?? 1,
    realVolume: volumes.real ?? 2,
  };
}

function twoCandleBaseWindow(): readonly [Candle, Candle] {
  return [
    candleAt(atMinute(0), '100', '103', '99', '101', { tick: 10, spread: 1, real: 2 }),
    candleAt(atMinute(1), '101', '104', '100', '102', { tick: 20, spread: 2, real: 3 }),
  ];
}

/** A harness on EURUSD M7 that has accepted the two M1 base candles, so its window is aggregated. */
function aggregatedHarness(): Harness {
  const harness = createHarness();
  harness.session.currentSymbol.current = 'EURUSD';
  harness.session.currentTimeframe.current = 'M7';
  const [first, second] = twoCandleBaseWindow();
  harness.runtime.onMarketSnapshot(snapshotOf('EURUSD', 'M1', [first, second]));
  return harness;
}

const QUOTE: QuoteSnapshot = {
  symbol: 'EURUSD',
  timeMs: 1_000,
  bid: '1.1000',
  ask: '1.1002',
  last: '1.1001',
  volume: 5,
  volumeReal: '5',
  flags: 0,
};

const QUOTE_CASES: readonly {
  readonly name: string;
  readonly change: Partial<QuoteSnapshot>;
  /** Whose quote the store ends up holding: `next`, or the quote it already held. */
  readonly published: boolean;
}[] = [
  { name: 'the identical tick', change: {}, published: false },
  // The quote store holds the chart symbol's quote, so another symbol's never becomes it.
  { name: 'another symbol', change: { symbol: 'GBPUSD' }, published: false },
  { name: 'another bid', change: { bid: '1.2000' }, published: true },
  { name: 'another ask', change: { ask: '1.2002' }, published: true },
  { name: 'another last', change: { last: '1.2001' }, published: true },
  { name: 'another instant', change: { timeMs: 2_000 }, published: true },
];

const OPENING_CASES: readonly {
  readonly name: string;
  readonly target: string | undefined;
  readonly stillLoading: boolean;
}[] = [
  { name: 'no pick is waiting', target: undefined, stillLoading: false },
  { name: 'a pick is waiting', target: 'EURUSD', stillLoading: true },
];

interface FrameScheduler {
  readonly cancel: ReturnType<typeof vi.fn>;
  flush(): void;
}

function installFrameScheduler(): FrameScheduler {
  let nextId = 1;
  const callbacks = new Map<number, () => void>();
  const request = vi.fn((callback: () => void): number => {
    const id = nextId;
    nextId += 1;
    callbacks.set(id, callback);
    return id;
  });
  const cancel = vi.fn((id: number | undefined): void => {
    if (id !== undefined) {
      callbacks.delete(id);
    }
  });
  vi.stubGlobal('requestAnimationFrame', request);
  vi.stubGlobal('cancelAnimationFrame', cancel);
  return {
    cancel,
    flush(): void {
      const pending = [...callbacks.values()];
      callbacks.clear();
      for (const callback of pending) {
        callback();
      }
    },
  };
}

interface RecordedInvoke {
  readonly command: string;
  readonly args: Record<string, unknown> | undefined;
}

interface FakeBridge {
  readonly bridge: ChartBridge;
  readonly calls: RecordedInvoke[];
}

function createFakeBridge(): FakeBridge {
  const calls: RecordedInvoke[] = [];
  const listeners = new Map<string, Array<(payload: unknown) => void>>();
  const bridge: ChartBridge = {
    invoke<Answer>(command: string, args?: Record<string, unknown>): Promise<Answer> {
      calls.push({ command, args });
      return Promise.resolve(undefined as unknown as Answer);
    },
    listen<Payload>(eventName: string, onPayload: (payload: Payload) => void): Promise<() => void> {
      const list = listeners.get(eventName) ?? [];
      list.push((payload) => onPayload(payload as Payload));
      listeners.set(eventName, list);
      return Promise.resolve(() => undefined);
    },
  };
  return { bridge, calls };
}

interface ChartCalls {
  readonly updated: Candle[];
}

function createFakeChart(calls: ChartCalls): ChartController {
  return {
    getData: () => [],
    updateCandle: (candle: Candle) => {
      calls.updated.push(candle);
    },
    setSymbol: () => undefined,
    replaceHistory: () => false,
    resetView: () => undefined,
    appendOlderHistory: () => undefined,
    initialHistoryBars: () => 100,
    prefetchOlderHistory: () => undefined,
    afterBarsDrawn: (callback: () => void) => callback(),
    requestOlderIfNeeded: () => undefined,
    olderBarsMissing: () => 0,
    baseBarsFor: (bars: number) => bars,
  } as unknown as ChartController;
}

interface FakeAdapter {
  readonly adapter: Mt5DataAdapter;
  readonly requestHistoryPage: ReturnType<typeof vi.fn>;
  readonly acceptSnapshot: ReturnType<typeof vi.fn>;
}

function createFakeAdapter(): FakeAdapter {
  const requestHistoryPage = vi.fn(async () => undefined);
  const acceptSnapshot = vi.fn(() => undefined);
  const acceptHistoryPage = vi.fn(() => undefined);
  const acceptHistoryUnavailable = vi.fn(() => undefined);
  const adapter = {
    requestHistoryPage,
    acceptSnapshot,
    acceptHistoryPage,
    acceptHistoryUnavailable,
  } as unknown as Mt5DataAdapter;
  return { adapter, requestHistoryPage, acceptSnapshot };
}

interface Harness {
  readonly session: BridgeSession;
  readonly runtime: ReturnType<typeof createBridgeMarketRuntime>;
  readonly calls: ChartCalls;
  readonly adapter: FakeAdapter;
  readonly bridge: FakeBridge;
  readonly tickBarsRef: { current: ChartTickBars | null };
}

function createHarness(): Harness {
  const calls: ChartCalls = { updated: [] };
  const chart = createFakeChart(calls);
  const bridge = createFakeBridge();
  const adapter = createFakeAdapter();
  const resources: BridgeMarketResources = {
    chart: { current: chart },
    adapterRef: { current: adapter.adapter },
    chartBridge: bridge.bridge,
  };
  const shared = { stores: createSharedBridgeStores(), startup: createBridgeStartup() };
  const session = createBridgeSession({ shared, workspace: resources });
  const tickBarsRef: { current: ChartTickBars | null } = { current: null };
  const run: BridgeEffectRun = { disposed: false, bridgeState: 'connected' };
  const runtime = createBridgeMarketRuntime(run, session, resources, tickBarsRef, {
    onWindowFailed: vi.fn(() => false),
    onWindowAccepted: vi.fn(() => undefined),
  });
  return { session, runtime, calls, adapter, bridge, tickBarsRef };
}

function snapshotOf(symbol: string, timeframe: string, candles: readonly Candle[]): { payload: MarketSnapshot } {
  return { payload: { symbol, timeframe, complete: true, candles: [...candles] } };
}

function connectWithServerTime(harness: Harness, serverTimeMs: number): void {
  harness.session.setStatus({
    state: 'connected',
    marketSession: { symbol: 'EURUSD', isOpen: true, tradeMode: 1, serverTimeMs },
  });
}

async function showTickBars(harness: Harness): Promise<RecordedInvoke | undefined> {
  harness.tickBarsRef.current?.show('EURUSD', 'T10');
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  return harness.bridge.calls.find((call) => call.command === 'show_chart_tick_bars');
}

let frames: FrameScheduler;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000);
  frames = installFrameScheduler();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test('an older page is asked once while in flight and again after the page state resets', () => {
  const harness = createHarness();
  harness.session.currentSymbol.current = 'EURUSD';
  harness.session.currentTimeframe.current = 'M1';

  harness.runtime.requestOlderHistory(1_000_000);
  harness.runtime.requestOlderHistory(900_000);

  expect(harness.adapter.requestHistoryPage).toHaveBeenCalledTimes(1);
  expect(harness.adapter.requestHistoryPage).toHaveBeenCalledWith('EURUSD', 'M1', HISTORY_BARS, 1_000_000);

  harness.runtime.resetPageState();
  harness.runtime.requestOlderHistory(800_000);

  expect(harness.adapter.requestHistoryPage).toHaveBeenCalledTimes(2);
  expect(harness.adapter.requestHistoryPage).toHaveBeenLastCalledWith('EURUSD', 'M1', HISTORY_BARS, 800_000);
});

test('an accepted native snapshot ends the history wait and stores its candles', () => {
  const harness = createHarness();
  harness.session.currentSymbol.current = 'EURUSD';
  harness.session.currentTimeframe.current = 'M1';
  harness.session.setHistoryWaitStartedAtMs(500);
  harness.session.setHistoryUnavailable({ symbol: 'EURUSD', timeframe: 'M1' });
  const bar = candleAt(atMinute(0), '100', '102', '99', '101');

  harness.runtime.onMarketSnapshot(snapshotOf('EURUSD', 'M1', [bar]));

  const market = harness.session.stores.market.getState();
  expect(market.historyWaitStartedAtMs).toBeUndefined();
  expect(market.historyUnavailable).toBeUndefined();
  expect(market.snapshot.timeframe).toBe('M1');
  expect(market.snapshot.candles).toEqual([bar]);
});

test('an aggregated selection stores the grouped candles of its base window', () => {
  const harness = aggregatedHarness();

  const snapshot = harness.session.stores.market.getState().snapshot;
  expect(snapshot.timeframe).toBe('M7');
  expect(snapshot.candles).toEqual([
    candleAt(atMinute(0), '100', '104', '99', '102', { tick: 30, spread: 2, real: 5 }),
  ]);
});

test('a live base bar extends the aggregated forming candle of the same series', () => {
  const harness = aggregatedHarness();
  harness.runtime.cancelPrefetch();
  const live = candleAt(atMinute(2), '102', '105', '101', '104', { tick: 30, spread: 3, real: 4 });

  harness.runtime.onBarUpdate({ payload: { symbol: 'EURUSD', timeframe: 'M1', candle: live } });
  frames.flush();

  expect(harness.calls.updated).toEqual([
    candleAt(atMinute(0), '100', '105', '99', '104', { tick: 60, spread: 3, real: 9 }),
  ]);
});

test('another aggregated interval groups its window through its own interval', () => {
  const harness = createHarness();
  harness.session.currentSymbol.current = 'EURUSD';
  harness.session.currentTimeframe.current = 'M7';
  const first = candleAt(atMinute(0), '100', '101', '99', '100');
  harness.runtime.onMarketSnapshot(snapshotOf('EURUSD', 'M1', [first]));
  harness.session.currentTimeframe.current = 'M11';
  const older = candleAt(atMinute(11), '200', '204', '199', '201');
  const newer = candleAt(atMinute(15), '201', '205', '200', '204');

  harness.runtime.onMarketSnapshot(snapshotOf('EURUSD', 'M1', [older, newer]));

  expect(harness.session.stores.market.getState().snapshot.candles).toEqual([
    candleAt(atMinute(11), '200', '205', '199', '204', { tick: 20, spread: 1, real: 4 }),
  ]);
});

test('the first quote of the chart symbol is published', () => {
  const harness = createHarness();
  harness.session.currentSymbol.current = 'EURUSD';

  harness.runtime.onQuoteUpdate({ payload: QUOTE });
  frames.flush();

  expect(harness.session.stores.quote.getState().quote).toEqual(QUOTE);
});

for (const quoteCase of QUOTE_CASES) {
  const outcome = quoteCase.published ? 'published' : 'ignored';
  test(`a quote carrying ${quoteCase.name} is ${outcome}`, () => {
    const harness = createHarness();
    harness.session.currentSymbol.current = 'EURUSD';
    harness.session.setQuote(QUOTE);
    const next = { ...QUOTE, ...quoteCase.change };

    harness.runtime.onQuoteUpdate({ payload: next });
    frames.flush();

    const stored = harness.session.stores.quote.getState().quote;
    if (quoteCase.published) {
      expect(stored).toEqual(next);
    } else {
      expect(stored).toBe(QUOTE);
    }
  });
}

test('a tick read asks for the chart price basis and the newest reported instant', async () => {
  const harness = createHarness();
  harness.session.chartPriceBasisRef.current = 'bid';
  harness.session.setQuote({ ...QUOTE, timeMs: 5_000 });
  connectWithServerTime(harness, 7_000);

  const shown = await showTickBars(harness);

  expect(shown?.args?.priceBasis).toBe('bid');
  expect(shown?.args?.newestMs).toBe(7_000);
});

test('a tick read falls back to the session clock when the chart has no quote', async () => {
  const harness = createHarness();
  connectWithServerTime(harness, 7_000);

  const shown = await showTickBars(harness);

  expect(shown?.args?.newestMs).toBe(7_000);
});

test('a tick read falls back to the quote clock when the session has no server time', async () => {
  const harness = createHarness();
  harness.session.setQuote({ ...QUOTE, timeMs: 5_000 });
  harness.session.setStatus({ state: 'connected' });

  const shown = await showTickBars(harness);

  expect(shown?.args?.newestMs).toBe(5_000);
});

for (const openingCase of OPENING_CASES) {
  const loading = openingCase.stillLoading ? 'set' : 'cleared';
  test(`an opening read settling leaves loading ${loading} with ${openingCase.name}`, async () => {
    const harness = createHarness();
    harness.session.targetSymbol.current = openingCase.target;
    harness.session.setSymbolLoading(true);
    harness.session.setTickPickPending(true);

    harness.tickBarsRef.current?.show('EURUSD', 'T10');
    harness.tickBarsRef.current?.stop();
    await Promise.resolve();

    const market = harness.session.stores.market.getState();
    expect(market.symbolLoading).toBe(openingCase.stillLoading);
    expect(market.tickPickPending).toBe(openingCase.stillLoading);
  });
}

test('cancelling pending paint work drops the queued candle and its frame', () => {
  const harness = createHarness();
  harness.session.currentSymbol.current = 'EURUSD';
  harness.session.currentTimeframe.current = 'M1';
  const bar = candleAt(atMinute(0), '100', '102', '99', '101');

  harness.runtime.onBarUpdate({ payload: { symbol: 'EURUSD', timeframe: 'M1', candle: bar } });
  harness.runtime.cancelCandles();
  frames.flush();

  expect(frames.cancel).toHaveBeenCalledWith(1);
  expect(harness.calls.updated).toEqual([]);
  expect(harness.session.stores.market.getState().latestCandle).toBeUndefined();
});

test('cancelling pending paint work with nothing queued touches no frame', () => {
  const harness = createHarness();

  harness.runtime.cancelCandles();

  expect(frames.cancel).not.toHaveBeenCalled();
});
