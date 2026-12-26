// @vitest-environment jsdom
import { cleanup } from '@testing-library/react';
import { afterEach, expect, test, vi, type Mock } from 'vitest';
import type { PayloadEvent } from '../src/features/bridge/bridgeEventTypes';
import type { BridgeSession } from '../src/features/bridge/bridgeSession';
import { createBridgeMarketRuntime, type BridgeEffectRun } from '../src/features/bridge/market/bridgeMarketRuntime';
import type { Mt5DataAdapter, Mt5HistoryError } from '../src/features/chart/engine/bars/mt5DataAdapter';
import type { ChartController } from '../src/features/chart/engine/surface/chartController';
import { createChartWorkspace } from '../src/features/chart/workspace/chartWorkspace';
import { HISTORY_BARS } from '../src/shared/bridge/config';
import type { BrokerSymbol, Candle, HistoryPage, HistoryUnavailable, MarketSnapshot } from '../src/shared/bridge/types';
import { createIsolatedBridgeSession } from './helpers/isolatedBridgeSession';
import { hostSymbolOf } from './helpers/marketRuntimeRig';

/** The symbol the chart shows, and the one an event of another chart names. */
const EURUSD = 'EURUSD';
const GBPUSD = 'GBPUSD';
/** The timeframe the chart shows, and the one an event of another selection names. */
const M15 = 'M15';
const H1 = 'H1';

/** A standard five-digit instrument, so the metadata a pick carries names a real symbol. */
function instrumentOf(symbol: string): BrokerSymbol {
  return hostSymbolOf(symbol, { fillingMode: 0, orderMode: 0, expirationMode: 0, tradeExecution: 0 });
}

const EURUSD_INSTRUMENT = instrumentOf(EURUSD);
const GBPUSD_INSTRUMENT = instrumentOf(GBPUSD);
/** The selection the chart already remembered before the pick a case settles. */
const SELECTION_BEFORE_PICK = instrumentOf('USDJPY');

/** When the awaited history request started, which the history wait notice counts from. */
const WAIT_STARTED_AT_MS = 1_700_000_000_000;
/** The series the bridge reported it could not synchronize before its deadline. */
const WAIT_NOTICE: HistoryUnavailable = { symbol: EURUSD, timeframe: M15 };
/** The anchor the first older page is asked from, and the one the retry after it asks. */
const FIRST_ANCHOR_MS = 1_700_000_400_000;
const RETRY_ANCHOR_MS = 1_700_000_100_000;

/** One older page the runtime asked the adapter for. */
interface PageRequest {
  readonly symbol: string;
  readonly timeframe: string;
  readonly bars: number;
  readonly beforeMs: number;
}

/** One older page the runtime handed the chart to prepend. */
interface PrependedPage {
  readonly candles: readonly Candle[];
  readonly complete: boolean;
}

/** What a history failure left of the loading timeframe, the history wait and the chart error. */
interface WaitOutcome {
  readonly chartError: string | undefined;
  readonly loadingTimeframe: string | undefined;
  readonly loadingTimeframeRef: string | undefined;
  readonly historyWaitStartedAtMs: number | undefined;
  readonly historyUnavailable: HistoryUnavailable | undefined;
}

/** What a history failure left of the pick in flight and of the selection remembered before it. */
interface PickOutcome {
  readonly targetSymbol: string | undefined;
  readonly pendingMetadata: BrokerSymbol | undefined;
  readonly symbolLoading: boolean;
  readonly tickPickPending: boolean;
  readonly lastSymbolSelection: BrokerSymbol | undefined;
}

/** Nothing pending and nothing reported, as a cleared wait and a drawn window leave the session. */
const NOTHING_LOADING: WaitOutcome = {
  chartError: undefined,
  loadingTimeframe: undefined,
  loadingTimeframeRef: undefined,
  historyWaitStartedAtMs: undefined,
  historyUnavailable: undefined,
};

/** The wait a pick in flight leaves in the session: its loading timeframe, its notice and no error. */
const WAIT_OF_PICK: WaitOutcome = {
  chartError: undefined,
  loadingTimeframe: M15,
  loadingTimeframeRef: M15,
  historyWaitStartedAtMs: WAIT_STARTED_AT_MS,
  historyUnavailable: WAIT_NOTICE,
};

/** A pick in flight as `startPick` leaves it: its target, its metadata and both loading flags. */
const PICK_IN_FLIGHT: PickOutcome = {
  targetSymbol: EURUSD,
  pendingMetadata: EURUSD_INSTRUMENT,
  symbolLoading: true,
  tickPickPending: true,
  lastSymbolSelection: undefined,
};

/** A pick a failure or a drawn window left behind: no target, no metadata and neither loading flag. */
const PICK_FINISHED: PickOutcome = {
  targetSymbol: undefined,
  pendingMetadata: undefined,
  symbolLoading: false,
  tickPickPending: false,
  lastSymbolSelection: undefined,
};

/** The saved-window restore the run reports every window failure and every accepted window to. */
interface SavedWindowRestore {
  readonly onWindowFailed: Mock<(symbol: string, timeframe: string) => boolean>;
  readonly onWindowAccepted: Mock<(symbol: string | undefined, timeframe: string | undefined) => void>;
}

interface RuntimeRig {
  readonly run: BridgeEffectRun;
  readonly session: BridgeSession;
  readonly runtime: ReturnType<typeof createBridgeMarketRuntime>;
  readonly savedWindowRestore: SavedWindowRestore;
  readonly pages: PageRequest[];
  readonly prepended: PrependedPage[];
  readonly symbols: string[];
}

/** The spies the run reports the saved window's failures and acceptances to. */
function savedWindowSpies(): SavedWindowRestore {
  return {
    onWindowFailed: vi.fn<(symbol: string, timeframe: string) => boolean>().mockReturnValue(false),
    onWindowAccepted: vi.fn<(symbol: string | undefined, timeframe: string | undefined) => void>(),
  };
}

/** An adapter that records the older pages asked of it and answers every other call with nothing. */
function pageRequestingAdapter(asked: PageRequest[]): Mt5DataAdapter {
  return {
    requestHistoryPage: (symbol: string, timeframe: string, bars: number, beforeMs: number) => {
      asked.push({ symbol, timeframe, bars, beforeMs });
      return Promise.resolve();
    },
    acceptSnapshot: () => undefined,
    acceptHistoryPage: () => undefined,
    acceptHistoryUnavailable: () => undefined,
  } as unknown as Mt5DataAdapter;
}

/** A chart holding no bars that records the older pages it is handed and the symbol it was set to. */
function recordingChart(prepended: PrependedPage[], symbols: string[]): ChartController {
  return {
    getData: () => [],
    setSymbol: (symbol: string) => {
      symbols.push(symbol);
    },
    replaceHistory: () => false,
    resetView: () => undefined,
    // The accepted window's idle prefetch runs on a frame of its own, which may land after its case.
    prefetchOlderHistory: () => undefined,
    appendOlderHistory: (candles: readonly Candle[], complete: boolean) => {
      prepended.push({ candles, complete });
    },
  } as unknown as ChartController;
}

/** One market runtime effect run over a real bridge session, with a chart and an adapter of its own. */
function runtimeRig(): RuntimeRig {
  const workspace = createChartWorkspace();
  const pages: PageRequest[] = [];
  const prepended: PrependedPage[] = [];
  const symbols: string[] = [];
  workspace.adapterRef.current = pageRequestingAdapter(pages);
  workspace.chart.current = recordingChart(prepended, symbols);
  const session = createIsolatedBridgeSession({ workspace });
  const run: BridgeEffectRun = { disposed: false, bridgeState: 'connected' };
  const savedWindowRestore = savedWindowSpies();
  const resources = { chart: workspace.chart, adapterRef: workspace.adapterRef, chartBridge: workspace.chartBridge };
  const runtime = createBridgeMarketRuntime(run, session, resources, session.tickBarsRef, savedWindowRestore);
  return { run, session, runtime, savedWindowRestore, pages, prepended, symbols };
}

/** Puts the chart on `symbol`'s `timeframe` series, as an accepted window leaves the selection refs. */
function showSelection(rig: RuntimeRig, symbol: string, timeframe: string): void {
  rig.session.currentSymbol.current = symbol;
  rig.session.currentTimeframe.current = timeframe;
}

/** Starts a pick of `symbol`'s `timeframe` bars: its target, its metadata, its loading flags and its wait. */
function startPick(rig: RuntimeRig, symbol: string, timeframe: string): void {
  showSelection(rig, symbol, timeframe);
  rig.session.targetSymbol.current = symbol;
  rig.session.pendingMetadata.current = instrumentOf(symbol);
  rig.session.loadingTimeframeRef.current = timeframe;
  rig.session.setLoadingTimeframe(timeframe);
  rig.session.setHistoryWaitStartedAtMs(WAIT_STARTED_AT_MS);
  rig.session.setHistoryUnavailable(WAIT_NOTICE);
  rig.session.setSymbolLoading(true);
  rig.session.setTickPickPending(true);
}

/** What the session holds of the loading timeframe, the history wait and the chart error. */
function waitOutcome(rig: RuntimeRig): WaitOutcome {
  const market = rig.session.stores.market.getState();
  return {
    chartError: market.chartError,
    loadingTimeframe: market.loadingTimeframe,
    loadingTimeframeRef: rig.session.loadingTimeframeRef.current,
    historyWaitStartedAtMs: market.historyWaitStartedAtMs,
    historyUnavailable: market.historyUnavailable,
  };
}

/** What the session holds of the pick in flight and of the selection remembered before it. */
function pickOutcome(rig: RuntimeRig): PickOutcome {
  const market = rig.session.stores.market.getState();
  return {
    targetSymbol: rig.session.targetSymbol.current,
    pendingMetadata: rig.session.pendingMetadata.current,
    symbolLoading: market.symbolLoading,
    tickPickPending: market.tickPickPending,
    lastSymbolSelection: market.lastSymbolSelection,
  };
}

/** The older page the runtime asks for the series `EURUSD` draws at `M15`, paging back from `beforeMs`. */
function pageRequestOf(beforeMs: number): PageRequest {
  return { symbol: EURUSD, timeframe: M15, bars: HISTORY_BARS, beforeMs };
}

/** A window failure of `symbol`'s `timeframe`: the request the bridge never answered in time. */
function windowFailureOf(kind: 'dispatch' | 'timeout', symbol: string, timeframe: string): Mt5HistoryError {
  return { kind, message: 'the window never arrived', symbol, timeframe };
}

/** A lazy page failure of `symbol`'s `timeframe` series. */
function pageFailureOf(symbol: string, timeframe: string): Mt5HistoryError {
  return { kind: 'page', message: 'the older page never arrived', symbol, timeframe };
}

/** A market snapshot of `symbol`'s `timeframe` series carrying no candles at all. */
function snapshotOf(symbol: string, timeframe: string): PayloadEvent<MarketSnapshot> {
  return { payload: { symbol, timeframe, complete: true, candles: [] } };
}

/** A history page answering the ask made from `beforeMs`, with no older candles left. */
function olderPageEchoing(beforeMs: number): PayloadEvent<HistoryPage> {
  return { payload: { symbol: EURUSD, timeframe: M15, complete: false, beforeMs, candles: [] } };
}

interface PageFailureCase {
  readonly name: string;
  readonly symbol: string;
  readonly timeframe: string;
  /** Whether the failed page is the one this chart asked for, so the next pan may ask again. */
  readonly asksAgain: boolean;
}

const PAGE_FAILURES: readonly PageFailureCase[] = [
  { name: 'the series on screen', symbol: EURUSD, timeframe: M15, asksAgain: true },
  { name: 'another symbol', symbol: GBPUSD, timeframe: M15, asksAgain: false },
  { name: 'another timeframe', symbol: EURUSD, timeframe: H1, asksAgain: false },
  { name: 'another symbol and timeframe', symbol: GBPUSD, timeframe: H1, asksAgain: false },
];

interface WindowFailureCase {
  readonly name: string;
  readonly kind: 'dispatch' | 'timeout';
  /** Whether the saved chart that failed is asked for again, which keeps its wait notice up. */
  readonly askedAgain: boolean;
  readonly chartError: string | undefined;
}

const WINDOW_FAILURES: readonly WindowFailureCase[] = [
  {
    name: 'a dispatch failure',
    kind: 'dispatch',
    askedAgain: false,
    chartError: 'History request could not be sent.',
  },
  { name: 'a timeout', kind: 'timeout', askedAgain: false, chartError: 'History request timed out.' },
  { name: 'a timeout of a saved chart asked for again', kind: 'timeout', askedAgain: true, chartError: undefined },
];

interface MismatchedFailure {
  readonly name: string;
  readonly kind: 'dispatch' | 'timeout';
  readonly symbol: string;
  readonly timeframe: string;
}

const MISMATCHED_FAILURES: readonly MismatchedFailure[] = [
  { name: 'another symbol', kind: 'dispatch', symbol: GBPUSD, timeframe: M15 },
  { name: 'another timeframe', kind: 'timeout', symbol: EURUSD, timeframe: H1 },
];

interface PickMetadataCase {
  readonly name: string;
  readonly metadata: BrokerSymbol | undefined;
  /** Which event settles the pick: its window landing, or its request failing. */
  readonly settles: 'snapshot' | 'failure';
  readonly lastSelection: BrokerSymbol | undefined;
}

const PICK_METADATA_CASES: readonly PickMetadataCase[] = [
  {
    name: 'a settled pick remembers the metadata naming its symbol',
    metadata: EURUSD_INSTRUMENT,
    settles: 'snapshot',
    lastSelection: EURUSD_INSTRUMENT,
  },
  {
    name: 'a settled pick remembers no metadata naming another symbol',
    metadata: GBPUSD_INSTRUMENT,
    settles: 'snapshot',
    lastSelection: SELECTION_BEFORE_PICK,
  },
  {
    name: 'a settled pick remembers nothing when it brought no metadata',
    metadata: undefined,
    settles: 'snapshot',
    lastSelection: SELECTION_BEFORE_PICK,
  },
  {
    name: 'a failed pick remembers no metadata at all',
    metadata: EURUSD_INSTRUMENT,
    settles: 'failure',
    lastSelection: SELECTION_BEFORE_PICK,
  },
];

afterEach(cleanup);

test('a disposed run ignores a history failure', () => {
  const rig = runtimeRig();
  startPick(rig, EURUSD, M15);
  rig.run.disposed = true;

  rig.runtime.onAdapterHistoryError(windowFailureOf('timeout', EURUSD, M15));

  expect(rig.savedWindowRestore.onWindowFailed).not.toHaveBeenCalled();
  expect(waitOutcome(rig)).toStrictEqual(WAIT_OF_PICK);
  expect(pickOutcome(rig)).toStrictEqual(PICK_IN_FLIGHT);
});

for (const failure of PAGE_FAILURES) {
  test(`a page failure of ${failure.name} ${failure.asksAgain ? 'releases' : 'keeps'} the guard`, () => {
    const rig = runtimeRig();
    showSelection(rig, EURUSD, M15);
    rig.runtime.requestOlderHistory(FIRST_ANCHOR_MS);

    rig.runtime.onAdapterHistoryError(pageFailureOf(failure.symbol, failure.timeframe));
    rig.runtime.requestOlderHistory(RETRY_ANCHOR_MS);

    expect(rig.savedWindowRestore.onWindowFailed).not.toHaveBeenCalled();
    expect(rig.session.stores.market.getState().chartError).toBeUndefined();
    const anchors = failure.asksAgain ? [FIRST_ANCHOR_MS, RETRY_ANCHOR_MS] : [FIRST_ANCHOR_MS];
    expect(rig.pages).toStrictEqual(anchors.map(pageRequestOf));
  });
}

test('a failed page request forgets its anchor, so the page answering it is ignored', () => {
  const rig = runtimeRig();
  showSelection(rig, EURUSD, M15);
  rig.runtime.requestOlderHistory(FIRST_ANCHOR_MS);
  rig.runtime.onAdapterHistoryError(pageFailureOf(EURUSD, M15));
  rig.runtime.onHistoryPage(olderPageEchoing(FIRST_ANCHOR_MS));

  expect(rig.prepended).toStrictEqual([]);

  rig.runtime.requestOlderHistory(RETRY_ANCHOR_MS);
  rig.runtime.onHistoryPage(olderPageEchoing(RETRY_ANCHOR_MS));

  expect(rig.pages).toStrictEqual([pageRequestOf(FIRST_ANCHOR_MS), pageRequestOf(RETRY_ANCHOR_MS)]);
  expect(rig.prepended).toStrictEqual([{ candles: [], complete: false }]);
});

for (const failure of WINDOW_FAILURES) {
  test(`${failure.name} of the awaited window clears the loading timeframe and ends the wait`, () => {
    const rig = runtimeRig();
    rig.savedWindowRestore.onWindowFailed.mockReturnValue(failure.askedAgain);
    startPick(rig, EURUSD, M15);

    rig.runtime.onAdapterHistoryError(windowFailureOf(failure.kind, EURUSD, M15));

    expect(rig.savedWindowRestore.onWindowFailed).toHaveBeenCalledWith(EURUSD, M15);
    expect(waitOutcome(rig)).toStrictEqual({ ...NOTHING_LOADING, chartError: failure.chartError });
    expect(pickOutcome(rig)).toStrictEqual(PICK_FINISHED);
  });
}

for (const failure of MISMATCHED_FAILURES) {
  test(`a window failure of ${failure.name} leaves the pick in flight alone`, () => {
    const rig = runtimeRig();
    startPick(rig, EURUSD, M15);

    rig.runtime.onAdapterHistoryError(windowFailureOf(failure.kind, failure.symbol, failure.timeframe));

    expect(rig.savedWindowRestore.onWindowFailed).toHaveBeenCalledWith(failure.symbol, failure.timeframe);
    expect(waitOutcome(rig)).toStrictEqual(WAIT_OF_PICK);
    expect(pickOutcome(rig)).toStrictEqual(PICK_IN_FLIGHT);
  });
}

for (const expected of PICK_METADATA_CASES) {
  test(expected.name, () => {
    const rig = runtimeRig();
    startPick(rig, EURUSD, M15);
    rig.session.setLastSymbolSelection(SELECTION_BEFORE_PICK);
    rig.session.pendingMetadata.current = expected.metadata;

    if (expected.settles === 'snapshot') {
      rig.runtime.onMarketSnapshot(snapshotOf(EURUSD, M15));
    } else {
      rig.runtime.onAdapterHistoryError(windowFailureOf('dispatch', EURUSD, M15));
    }

    expect(pickOutcome(rig)).toStrictEqual({ ...PICK_FINISHED, lastSymbolSelection: expected.lastSelection });
    if (expected.settles === 'snapshot') {
      expect(rig.session.dataKeyRef.current).toBe(`${EURUSD}:${M15}`);
      expect(waitOutcome(rig)).toStrictEqual(NOTHING_LOADING);
    }
  });
}

test('a snapshot settles no pick when none is in flight', () => {
  const rig = runtimeRig();
  showSelection(rig, EURUSD, M15);
  // A window awaiting its snapshot: the loading screen is up and its metadata arrived, but no pick is in flight.
  rig.session.loadingTimeframeRef.current = M15;
  rig.session.setLoadingTimeframe(M15);
  rig.session.setSymbolLoading(true);
  rig.session.setTickPickPending(true);
  rig.session.pendingMetadata.current = EURUSD_INSTRUMENT;

  rig.runtime.onMarketSnapshot(snapshotOf(EURUSD, M15));

  expect(rig.symbols).toStrictEqual([EURUSD]);
  expect(waitOutcome(rig)).toStrictEqual(NOTHING_LOADING);
  expect(pickOutcome(rig)).toStrictEqual({ ...PICK_IN_FLIGHT, targetSymbol: undefined });
});
