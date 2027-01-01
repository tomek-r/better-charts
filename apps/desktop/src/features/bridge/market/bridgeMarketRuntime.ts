import type { ChartController } from '../../chart/engine/surface/chartController';
import type { Mt5DataAdapter, Mt5HistoryError } from '../../chart/engine/bars/mt5DataAdapter';
import { aggregatedBlockStartMs } from '../../chart/engine/bars/aggregatedBars';
import type { ChartBridge } from '../chartBridge';
import type {
  BridgeStatus,
  BarUpdate,
  Candle,
  HistoryPage,
  HistoryUnavailable,
  MarketSnapshot,
  LiveProfileResult,
  ProfileResult,
  ProfileCancelled,
  ProfileError,
  BrokerSymbol,
  QuoteSnapshot,
  SelectionFallback,
} from '../../../shared/bridge/types';
import {
  normalizeBarUpdate,
  normalizeHistoryPage,
  normalizeSnapshot,
  isValidCandle,
  normalizeQuote,
  validCandlesOf,
} from '../bridgePayloadNormalizers';
import type { PayloadEvent } from '../bridgeEventTypes';
import { HISTORY_BARS } from '../../../shared/bridge/config';
import type { AggregatedInterval } from '../../../shared/bridge/chartIntervalModel';
import {
  aggregatedIntervalOf,
  isTickBuiltInterval,
  seriesBarsOf,
  seriesTimeframeOf,
} from '../../../shared/bridge/chartIntervals';
import type { BridgeSessionState } from '../bridgeSession';
import { applyAcceptedSnapshot, recordMt5Timeframe, snapshotViewportMode } from './applyAcceptedSnapshot';
import { AggregatedSeries } from './aggregatedSeries';
import { ChartTickBars, newestKnownInstantMs, showTickBarsWindow } from './chartTickBars';
import { createChartTickBarsPort } from './chartTickBarsTransport';
import { endHistoryWait } from './historyWait';
import { createIdlePrefetch } from './idlePrefetch';
import { QuoteGate } from './quoteFrameGate';

export interface BridgeEffectRun {
  disposed: boolean;
  bridgeState: BridgeStatus['state'];
}

type BridgeMarketSession = Pick<
  BridgeSessionState,
  | 'loadingTimeframeRef'
  | 'setLoadingTimeframe'
  | 'setChartError'
  | 'setSavedBarsShown'
  | 'setSnapshot'
  | 'setLatestCandle'
  | 'setQuote'
  | 'setInstrument'
  | 'setLastSymbolSelection'
  | 'setSymbolLoading'
  | 'setTickPickPending'
  | 'setOlderBarsProgress'
  | 'setHistoryWaitStartedAtMs'
  | 'setHistoryUnavailable'
  | 'targetSymbol'
  | 'pendingMetadata'
  | 'currentSymbol'
  | 'currentTimeframe'
  | 'mt5TimeframeRef'
  | 'requestedTickIntervalRef'
  | 'latestCandleRef'
  | 'chartPriceBasisRef'
  | 'dataKeyRef'
  | 'marketData'
  | 'stores'
>;

export type BridgeMarketResources = {
  chart: { current: ChartController | null };
  adapterRef: { current: Mt5DataAdapter | null };
  /** The chart's door to the bridge: the runtime hears its live events and sends its reads through it. */
  chartBridge: ChartBridge;
};

interface PageState {
  key: string | undefined;
  symbol: string | undefined;
  timeframe: string | undefined;
  inFlight: boolean;
  anchorMs: number | undefined;
}

const emptyPageState = (): PageState => ({
  key: undefined,
  symbol: undefined,
  timeframe: undefined,
  inFlight: false,
  anchorMs: undefined,
});

/**
 * Market history, paging, profiles and live updates share one effect-run lifetime.
 * `tickBarsRef` is the slot the run publishes its tick bar source into, so the session's own
 * tick-interval commands show and stop the read this run owns. The slot belongs to the run, not to
 * the session: a session that starts over stops that read and leaves the source published for it.
 */
export function createBridgeMarketRuntime(
  run: BridgeEffectRun,
  session: BridgeMarketSession,
  resources: BridgeMarketResources,
  tickBarsRef: { current: ChartTickBars | null },
  savedWindowRestore: {
    onWindowFailed: (symbol: string, timeframe: string) => boolean;
    onWindowAccepted: (symbol: string | undefined, timeframe: string | undefined) => void;
  },
) {
  const chartRef = resources.chart;
  const marketAdapterRef = resources.adapterRef;
  const chartBridge = resources.chartBridge;
  const {
    loadingTimeframeRef,
    setLoadingTimeframe,
    setChartError,
    setSnapshot,
    setLatestCandle,
    setQuote,
    setInstrument,
    setLastSymbolSelection,
    setSymbolLoading,
    setTickPickPending,
    setOlderBarsProgress,
    setHistoryWaitStartedAtMs,
    setHistoryUnavailable,
    targetSymbol,
    pendingMetadata,
    currentSymbol: currentSymbolRef,
    currentTimeframe: currentTimeframeRef,
    mt5TimeframeRef,
    requestedTickIntervalRef,
    latestCandleRef,
    chartPriceBasisRef,
    dataKeyRef,
    marketData: { publisher },
    stores,
  } = session;
  const historyWaitSetters = { setHistoryWaitStartedAtMs, setHistoryUnavailable };
  /** The newest quote waiting for the trailing frame; a burst inside the window updates React once. */
  let pendingQuote: QuoteSnapshot | undefined;
  let quoteFrame: number | undefined;
  /** Paces the quote writes: a feed at or under the window writes through, a faster burst takes one frame. */
  const quoteGate = new QuoteGate();
  /**
   * Whether `b` is the same tick as `a`, so publishing it would change nothing. The quote React consumers
   * already hold is read from the store itself, which every writer of it updates, so no mirror of it here
   * can drift from what they were last given.
   */
  const sameQuote = (a: QuoteSnapshot | undefined, b: QuoteSnapshot): boolean =>
    a !== undefined &&
    a.symbol === b.symbol &&
    a.bid === b.bid &&
    a.ask === b.ask &&
    a.last === b.last &&
    a.timeMs === b.timeMs;
  const pendingCandles = new Map<number, Candle>();
  let candleFrame: number | undefined;
  const pageState = emptyPageState();
  /** The newest quote of the symbol a tick read is opening, heard before its bars put that symbol on screen. */
  let openingQuote: QuoteSnapshot | undefined;

  /** The newest instant the bridge reported for the feed: the chart symbol's quote, or the session's clock. */
  const brokerNowMs = () =>
    newestKnownInstantMs([
      stores.quote.getState().quote?.timeMs,
      stores.connection.getState().status.marketSession?.serverTimeMs,
    ]);
  // The chart's own bars while a tick interval is shown; the session's selection commands start its reads.
  const tickBars = new ChartTickBars({
    chart: chartRef,
    session,
    bars: createChartTickBarsPort(chartBridge),
    // The price the chart chose for its tick-built bars, which every read of this run is built from.
    priceBasis: () => chartPriceBasisRef.current,
    brokerNowMs,
    onOlderBarsProgress: setOlderBarsProgress,
    // A restored tick interval of the symbol on screen has no window of its own to settle its pick: the
    // read's opening draw is what ends the loading screen, once its bars stand in place of the stale ones.
    onOpeningSettled: () => {
      publishOpeningQuote();
      if (targetSymbol.current !== undefined) {
        return;
      }
      setSymbolLoading(false);
      setTickPickPending(false);
    },
  });
  tickBarsRef.current = tickBars;

  /** The aggregated series on screen and the interval it draws; another interval starts a new one. */
  let aggregatedSeries: AggregatedSeries | undefined;
  let aggregatedSeriesCode: string | undefined;

  /**
   * The series a shown `code` draws through, or undefined for an interval that groups nothing. An
   * interval that groups nothing forgets the aggregated one before it, so no block of that one
   * outlives the window it was built for.
   */
  const aggregatedSeriesOf = (code: string | undefined): AggregatedSeries | undefined => {
    const interval = aggregatedIntervalOf(code);
    if (interval === undefined) {
      aggregatedSeries?.reset();
      aggregatedSeries = undefined;
      aggregatedSeriesCode = undefined;
      return undefined;
    }
    if (aggregatedSeriesCode !== interval.code) {
      aggregatedSeries = new AggregatedSeries(interval);
      aggregatedSeriesCode = interval.code;
    }
    return aggregatedSeries;
  };

  /**
   * Drops the work queued for the next paint: a symbol switch, a reset or an
   * unmount must never flush a candle or a quote of the window it replaced.
   */
  const cancelCandles = () => {
    if (candleFrame !== undefined) {
      cancelAnimationFrame(candleFrame);
    }
    candleFrame = undefined;
    pendingCandles.clear();
    if (quoteFrame !== undefined) {
      cancelAnimationFrame(quoteFrame);
    }
    quoteFrame = undefined;
    pendingQuote = undefined;
    quoteGate.reset();
  };
  /** Hands the newest queued quote to React, unless the window it belonged to is gone. */
  const flushQuote = () => {
    quoteFrame = undefined;
    const next = pendingQuote;
    pendingQuote = undefined;
    // A queued frame can outlive its window: only a quote of the symbol on screen is still this chart's.
    if (
      next === undefined ||
      run.disposed ||
      !currentSymbolRef.current ||
      next.symbol !== currentSymbolRef.current ||
      sameQuote(stores.quote.getState().quote, next)
    ) {
      return;
    }
    setQuote(next);
    // The trailing write opens the window, so the next tick inside it coalesces again.
    quoteGate.wrote(performance.now());
  };
  const flushCandles = () => {
    candleFrame = undefined;
    // Only onBarUpdate queues this frame, after storing a candle; cancelCandles drops both together.
    const candles = [...pendingCandles.values()];
    pendingCandles.clear();
    if (
      run.disposed ||
      run.bridgeState !== 'connected' ||
      !chartRef.current ||
      // A chart that was put away shows no symbol, so a candle queued before it went is not its own.
      !currentSymbolRef.current
    ) {
      return;
    }
    // A tick-built interval draws quotes: a candle queued for the interval before it is not this chart's.
    if (isTickBuiltInterval(currentTimeframeRef.current)) {
      return;
    }
    try {
      for (const candle of candles) {
        chartRef.current.updateCandle(candle);
      }
      // React consumers need the raw live tail, while the chart engine owns
      // the mutable render history. Keep snapshot history stable between
      // accepted history replacements instead of copying it on every paint.
      setLatestCandle(candles[candles.length - 1]);
    } catch {
      setChartError('Live bar could not be rendered.');
    }
  };

  /** Lazy page state is scoped to the active symbol/timeframe and anchor. */
  const requestOlderHistory = (beforeMs: number) => {
    const symbol = currentSymbolRef.current;
    const timeframe = currentTimeframeRef.current;
    if (run.disposed || run.bridgeState !== 'connected' || !symbol || !timeframe) {
      return;
    }
    // A tick-built interval has no broker pages: its older bars are read from the symbol's older ticks.
    if (isTickBuiltInterval(timeframe)) {
      tickBars.requestOlderTicks();
      return;
    }
    const adapter = marketAdapterRef.current;
    if (!adapter) {
      return;
    }
    const key = `${symbol}|${timeframe}`;
    // An aggregated interval pages its base series, and the page's own failure is reported on it.
    const series = seriesTimeframeOf(timeframe);
    const bars = seriesBarsOf(timeframe, HISTORY_BARS);
    if (pageState.key !== key) {
      Object.assign(pageState, emptyPageState(), { key, symbol, timeframe: series });
    }
    if (pageState.inFlight) {
      return;
    }
    pageState.inFlight = true;
    pageState.anchorMs = beforeMs;
    void adapter.requestHistoryPage(symbol, series, bars, beforeMs).catch(() => undefined);
  };
  const idlePrefetch = createIdlePrefetch({
    isStillWanted: (dataKey) =>
      !run.disposed &&
      dataKeyRef.current === dataKey &&
      loadingTimeframeRef.current === undefined &&
      targetSymbol.current === undefined,
    prefetch: () => chartRef.current?.prefetchOlderHistory(),
  });
  const resetPageState = () => {
    Object.assign(pageState, emptyPageState());
  };
  /**
   * The metadata the host sends for the window it requested, ahead of the window on its own reader:
   * it waits here for the snapshot it names, never reaching a symbol it does not belong to.
   */
  let awaitingWindowInstrument: BrokerSymbol | undefined;
  const forgetAwaitingInstrument = () => {
    awaitingWindowInstrument = undefined;
  };
  /** Applies the held metadata to `symbol`'s chart once its window is accepted, and forgets it either way. */
  const applyAwaitingInstrument = (symbol: string | undefined) => {
    const instrument = awaitingWindowInstrument;
    forgetAwaitingInstrument();
    if (instrument !== undefined && instrument.symbol === symbol) {
      setInstrument(instrument);
    }
  };

  /** The selection a live answer must belong to: the pick in flight, else what is on screen; unset matches anything. */
  const expectedSelection = () => ({
    symbol: targetSymbol.current ?? currentSymbolRef.current,
    timeframe: loadingTimeframeRef.current ?? currentTimeframeRef.current,
  });
  /** The bridge answers on native series, so an aggregated selection is expected through its base. */
  const isExpectedSelection = (symbol: string | undefined, timeframe: string | undefined) => {
    const expected = expectedSelection();
    return (
      (!expected.symbol || expected.symbol === symbol) &&
      (!expected.timeframe || seriesTimeframeOf(expected.timeframe) === timeframe)
    );
  };

  /**
   * Finishes the pick in flight for symbol once its window — or its failure — has settled it. A settled
   * or accepted pick first remembers the metadata it brought; a failed one does not. The loading pair clears
   * for every outcome but accepted, whose tick read settles loading on its opening draw. Callers reach this
   * only for the symbol the pick names (or, for accepted, behind that same guard), so a mismatched symbol
   * changes nothing.
   */
  const finishPickedSymbol = (symbol: string | undefined, outcome?: 'failed' | 'accepted') => {
    if (targetSymbol.current !== symbol) {
      return;
    }
    const metadata = pendingMetadata.current;
    if (outcome !== 'failed' && metadata?.symbol === symbol) {
      setLastSymbolSelection(metadata);
    }
    pendingMetadata.current = undefined;
    targetSymbol.current = undefined;
    if (outcome !== 'accepted') {
      setSymbolLoading(false);
      setTickPickPending(false);
    }
  };

  /** Clears the loading timeframe: the ref the next request reads, and the store the header reads. */
  const clearLoadingTimeframe = () => {
    loadingTimeframeRef.current = undefined;
    setLoadingTimeframe(undefined);
  };

  const onAdapterHistoryError = (failure: Mt5HistoryError) => {
    if (run.disposed) {
      return;
    }
    if (failure.kind === 'page') {
      // Lazy loading is a background convenience: the chart keeps the bars it
      // already has, and the next pan retries. Release the in-flight guard so
      // that retry can happen, but do not surface a chart error.
      if (failure.symbol === pageState.symbol && failure.timeframe === pageState.timeframe) {
        pageState.inFlight = false;
        pageState.anchorMs = undefined;
      }
      return;
    }
    const askedAgain = savedWindowRestore.onWindowFailed(failure.symbol, failure.timeframe);
    if (isExpectedSelection(failure.symbol, failure.timeframe)) {
      clearLoadingTimeframe();
      endHistoryWait(historyWaitSetters);
      // The wait notice names a saved chart that is asked for again.
      if (!(askedAgain && failure.kind === 'timeout')) {
        setChartError(failure.kind === 'timeout' ? 'History request timed out.' : 'History request could not be sent.');
      }
      finishPickedSymbol(failure.symbol, 'failed');
    }
  };

  /**
   * The EA could not synchronize the awaited series before its deadline and
   * sent no candles. Only the selection being awaited is released; the notice
   * stays until a snapshot, another selection or a session reset clears it.
   */
  const onHistoryUnavailable = (event: PayloadEvent<HistoryUnavailable>) => {
    if (run.disposed || run.bridgeState !== 'connected') {
      return;
    }
    const { symbol, timeframe } = event.payload;
    savedWindowRestore.onWindowFailed(symbol, timeframe);
    if (!isExpectedSelection(symbol, timeframe)) {
      return;
    }
    marketAdapterRef.current?.acceptHistoryUnavailable(symbol, timeframe);
    // The notice names the interval the user picked, not the base series an aggregated one asks for.
    const shownTimeframe = loadingTimeframeRef.current ?? timeframe;
    clearLoadingTimeframe();
    finishPickedSymbol(symbol, 'failed');
    setHistoryWaitStartedAtMs(undefined);
    setHistoryUnavailable({ symbol, timeframe: shownTimeframe });
  };

  /**
   * A reconnect could not reopen the selection the user was viewing, and the
   * bridge has requested the EA's chart symbol instead. That window is accepted
   * like any first window of a session; this only tells the user why it differs.
   */
  const onSelectionFallback = (event: PayloadEvent<SelectionFallback>) => {
    if (run.disposed || run.bridgeState !== 'connected') {
      return;
    }
    const { symbol, shownSymbol } = event.payload;
    setChartError(`${symbol} is not available on this account — showing ${shownSymbol}`);
    if (requestedTickIntervalRef.current !== null && targetSymbol.current === symbol) {
      // A tick interval carried over a reconnect waited for this symbol; the fallback window is drawn as it comes.
      requestedTickIntervalRef.current = null;
      finishPickedSymbol(symbol, 'failed');
    }
  };

  // The same symbol always carries the view over, measured from the newest
  // bar: a timeframe change, and equally a window that replaces the series in
  // place (a fresh answer to a history request), whose newest bar may be
  // several bars later than the chart's. Pinning the old logical position
  // there left the newest bars off the right edge. Only a new symbol or a
  // fresh session (selection refs cleared) starts from the default view.
  // Auto scale is off by default, so replaceHistory fits the scale to the
  // new candles itself.
  const viewportModeFor = (symbol: string | undefined) =>
    snapshotViewportMode(currentSymbolRef.current, (chartRef.current?.getData().length ?? 0) > 0, symbol);

  /**
   * Empties the chart for a tick read of `symbol`, so the bars of the symbol left behind never stand in for
   * the ones it is about to draw — nor take its quotes. The empty window leaves the chart looking exactly
   * like its startup loading screen until those bars land.
   */
  const clearChartForTickRead = (symbol: string, tickInterval: string) => {
    // The same symbol's bars are the ones its own read replaces: they keep drawing live until it does.
    if (currentSymbolRef.current === symbol) {
      return;
    }
    // The saved picture on the chart stays until the tick read's opening draw replaces it, so the chart
    // never empties a picture the read is about to draw over.
    if (stores.market.getState().savedBarsShown) {
      return;
    }
    const accepted: MarketSnapshot = { symbol, timeframe: tickInterval, complete: true, candles: [] };
    showTickBarsWindow({ chart: chartRef, session }, accepted);
  };

  /**
   * While a tick interval is shown the chart draws ticks, not candles, so the window a snapshot brings is
   * never drawn. The request it answers is settled all the same: left pending, the adapter keeps that series
   * reserved and refuses to dispatch its next window, while a pick still waiting for it stays loading, and
   * the repeated-pick guard would then swallow every later pick of that interval. Only the window that moved
   * the bridge to a newly picked symbol has more to do: it empties the chart for that symbol, whose candles
   * belong to the symbol whose own tick read replaces them, and whose last MT5 series the next switch asks
   * its own window on. The pick itself settles on that read's opening draw: a window of the symbol already on
   * screen would otherwise end the loading screen over the very bars the read is about to replace.
   */
  const readTicksInsteadOfWindow = (snapshot: MarketSnapshot, tickInterval: string) => {
    marketAdapterRef.current?.acceptSnapshot(snapshot);
    endHistoryWait(historyWaitSetters);
    savedWindowRestore.onWindowAccepted(snapshot.symbol, snapshot.timeframe);
    clearLoadingTimeframe();
    if (!snapshot.symbol || targetSymbol.current !== snapshot.symbol) {
      return;
    }
    recordMt5Timeframe(mt5TimeframeRef, snapshot.timeframe);
    cancelCandles();
    // An interval no tick read draws settles its pick here, rather than leave it waiting for a draw.
    if (!isTickBuiltInterval(tickInterval)) {
      finishPickedSymbol(snapshot.symbol);
      return;
    }
    finishPickedSymbol(snapshot.symbol, 'accepted');
    clearChartForTickRead(snapshot.symbol, tickInterval);
    tickBars.show(snapshot.symbol, tickInterval);
  };

  /**
   * The newest candle instant the chart draws for `candles`: an aggregated candle opens at the start
   * of its block, which is at or before the newest base candle that block groups.
   */
  const newestDrawnTimeMsOf = (candles: readonly Candle[], interval: AggregatedInterval | undefined): number => {
    const newest = candles.at(-1);
    if (newest === undefined) {
      // An empty window has no drawn instant, so the stale comparison must be false.
      return Number.NaN;
    }
    return interval === undefined ? newest.timeMs : aggregatedBlockStartMs(interval, newest.timeMs);
  };

  const onMarketSnapshot = (event: PayloadEvent<MarketSnapshot>) => {
    if (run.disposed || run.bridgeState !== 'connected') {
      return;
    }
    const next = normalizeSnapshot(event.payload);
    const requestedTickInterval = requestedTickIntervalRef.current;
    if (requestedTickInterval !== null) {
      readTicksInsteadOfWindow(next, requestedTickInterval);
      return;
    }
    if (!isExpectedSelection(next.symbol, next.timeframe)) {
      return;
    }
    endHistoryWait(historyWaitSetters);
    savedWindowRestore.onWindowAccepted(next.symbol, next.timeframe);
    finishPickedSymbol(next.symbol);
    // An aggregated selection is shown as its own code, over the candles its base series brought.
    // An unset selection matches anything, so it keeps the snapshot's own timeframe, as before.
    const shownTimeframe = expectedSelection().timeframe || next.timeframe;
    const interval = aggregatedIntervalOf(shownTimeframe);
    const series = aggregatedSeriesOf(shownTimeframe);
    const baseCandles = validCandlesOf(next.candles);
    const previousLatest = latestCandleRef.current;
    const sameSelection = currentSymbolRef.current === next.symbol && currentTimeframeRef.current === shownTimeframe;
    const newestDrawnTimeMs = newestDrawnTimeMsOf(baseCandles, interval);
    // A window older than the newest candle already drawn is stale, and would step the pane back.
    if (sameSelection && previousLatest && newestDrawnTimeMs < previousLatest.timeMs) {
      return;
    }
    const drawn = series === undefined ? baseCandles : series.window(baseCandles);
    const nextLatest = drawn.at(-1);
    const candles =
      sameSelection && previousLatest && nextLatest?.timeMs === previousLatest.timeMs
        ? [...drawn.slice(0, -1), previousLatest]
        : drawn;
    const accepted = { ...next, timeframe: shownTimeframe, candles };
    cancelCandles();
    try {
      applyAcceptedSnapshot({ chart: chartRef, adapter: marketAdapterRef.current, session }, accepted, {
        receivedCandleCount: next.candles.length,
        viewportMode: viewportModeFor(accepted.symbol),
        afterReplace: idlePrefetch.schedule,
      });
    } catch {
      setChartError('Chart data could not be rendered.');
    }
    setSnapshot(accepted);
    applyAwaitingInstrument(accepted.symbol);
    if (loadingTimeframeRef.current === accepted.timeframe) {
      clearLoadingTimeframe();
    }
  };

  const onHistoryPage = (event: PayloadEvent<HistoryPage>) => {
    if (run.disposed || run.bridgeState !== 'connected') {
      return;
    }
    const page = normalizeHistoryPage(event.payload);
    const symbol = currentSymbolRef.current;
    const timeframe = currentTimeframeRef.current;
    if (!symbol || !timeframe) {
      return;
    }
    const key = `${symbol}|${timeframe}`;
    const seriesTimeframe = seriesTimeframeOf(timeframe);
    // The page must belong to the selection on screen, its series and the exact requested anchor.
    if (
      page.symbol !== symbol ||
      page.timeframe !== seriesTimeframe ||
      pageState.key !== key ||
      pageState.anchorMs !== page.beforeMs
    ) {
      return;
    }
    pageState.inFlight = false;
    pageState.anchorMs = undefined;
    marketAdapterRef.current?.acceptHistoryPage(symbol, seriesTimeframe);
    const pageCandles = validCandlesOf(page.candles);
    const series = aggregatedSeriesOf(timeframe);
    const prepended = series === undefined ? pageCandles : series.olderPage(pageCandles);
    chartRef.current?.appendOlderHistory(prepended, page.complete);
  };

  /** One `listen` per event; what this run accepts goes to the port's feed, and a disposed run forwards nothing. */
  const forward = <T>(eventName: string, publish: (payload: T) => void) =>
    chartBridge.listen<T>(eventName, (payload) => {
      if (!run.disposed) {
        publish(payload);
      }
    });

  /**
   * Chart tools read market data through the narrow `MarketDataPort`, never through
   * Tauri; this feeds that port.
   */
  const forwardMarketDataEvents = () => [
    forward<ProfileResult>('tick-profile', (payload) => publisher.publishTickProfile(payload)),
    forward<LiveProfileResult>('tick-profile-live', (payload) => publisher.publishTickProfileLive(payload)),
    forward<ProfileCancelled>('tick-profile-cancelled', (payload) => publisher.publishTickProfileCancelled(payload)),
    forward<ProfileError>('tick-profile-error', (payload) => publisher.publishTickProfileError(payload)),
  ];

  const onSymbolInfo = (event: PayloadEvent<BrokerSymbol>) => {
    if (run.disposed) {
      return;
    }
    const expected = expectedSelection().symbol;
    if (!expected) {
      // The EA's socket sends the symbol's metadata with the window request, before the window itself lands.
      awaitingWindowInstrument = event.payload;
      return;
    }
    if (expected === event.payload.symbol) {
      setInstrument(event.payload);
    }
  };

  const onQuoteUpdate = (event: PayloadEvent<QuoteSnapshot>) => {
    if (!run.disposed) {
      const nextQuote = normalizeQuote(event.payload);
      if (nextQuote.symbol !== currentSymbolRef.current && tickBars.isOpening(nextQuote.symbol)) {
        openingQuote = nextQuote;
        return;
      }
      if (currentSymbolRef.current && nextQuote.symbol === currentSymbolRef.current) {
        // The newest tick instant is noted before the frame gate, so a read started this frame does not
        // look past a tick that already arrived; React consumers take the newest quote at most once a frame.
        tickBars.noteNewestTick(nextQuote);
        if (quoteFrame === undefined) {
          const now = performance.now();
          // An identical duplicate skips both the store write and the rAF gate, so it never schedules a
          // trailing frame for a quote that changes nothing.
          if (sameQuote(stores.quote.getState().quote, nextQuote)) {
            return;
          }
          // A quote at least a window after the last write lands now, so a feed at or under the window
          // paints its price tags at once and leaves no empty trailing frame behind it.
          if (quoteGate.allowsWrite(now)) {
            quoteGate.wrote(now);
            setQuote(nextQuote);
          } else {
            // Anything arriving inside the window coalesces into the one trailing update.
            pendingQuote = nextQuote;
            quoteFrame = requestAnimationFrame(flushQuote);
          }
        } else {
          pendingQuote = nextQuote;
        }
      }
    }
  };

  /**
   * Hands the chart the quote heard while its tick read opened: the EA sends a quote only when the tick changes, so
   * in a closed market no later one would replace it. A read that settled without drawing its symbol drops it.
   */
  const publishOpeningQuote = () => {
    const quote = openingQuote;
    openingQuote = undefined;
    if (quote !== undefined) {
      onQuoteUpdate({ payload: quote });
    }
  };

  const onBarUpdate = (event: PayloadEvent<BarUpdate | Candle>) => {
    if (run.disposed || run.bridgeState !== 'connected' || !chartRef.current) {
      return;
    }
    const shownTimeframe = currentTimeframeRef.current;
    // A tick-built interval's bars are built from quotes: a candle of any MT5 series is not this chart's.
    if (!shownTimeframe || isTickBuiltInterval(shownTimeframe)) {
      return;
    }
    const seriesTimeframe = seriesTimeframeOf(shownTimeframe);
    const aggregated = aggregatedSeriesOf(shownTimeframe);
    const { candle, symbol, timeframe } = normalizeBarUpdate(event.payload, {
      symbol: currentSymbolRef.current,
      timeframe: seriesTimeframe,
    });
    if (symbol !== currentSymbolRef.current || timeframe !== seriesTimeframe) {
      return;
    }
    if (!isValidCandle(candle)) {
      return;
    }
    // A live fold always keeps a block, so the series' newest drawn candle is never absent.
    const drawn = aggregated === undefined ? candle : aggregated.live(candle)!;
    if (latestCandleRef.current && drawn.timeMs < latestCandleRef.current.timeMs) {
      return;
    }
    latestCandleRef.current = drawn;
    pendingCandles.set(drawn.timeMs, drawn);
    if (candleFrame === undefined) {
      candleFrame = requestAnimationFrame(flushCandles);
    }
  };

  /**
   * Drops the tick interval's read and bars, so a session that starts over shows the bridge's own window.
   * The published source stays: `tickBarsRef` belongs to this run, not to the session that read through it.
   */
  const resetTickBars = () => {
    tickBars.stop();
    requestedTickIntervalRef.current = null;
  };

  /** Releases the run's tick bar source, which only this run's disposal may do. */
  const disposeTickBars = () => {
    resetTickBars();
    if (tickBarsRef.current === tickBars) {
      tickBarsRef.current = null;
    }
  };

  return {
    cancelCandles,
    cancelPrefetch: idlePrefetch.cancel,
    forgetAwaitingInstrument,
    resetPageState,
    resetTickBars,
    disposeTickBars,
    requestOlderHistory,
    onAdapterHistoryError,
    onHistoryUnavailable,
    onSelectionFallback,
    onMarketSnapshot,
    onHistoryPage,
    forwardMarketDataEvents,
    onSymbolInfo,
    onQuoteUpdate,
    onBarUpdate,
  };
}
