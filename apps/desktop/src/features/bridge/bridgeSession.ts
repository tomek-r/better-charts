// Bridge listeners are the sole source of accepted history and live candles.
// Selection refs reject stale events; the coordinator owns request dedupe and timeout.
import type { RefObject } from 'react';
import type { Candle, BrokerSymbol } from '../../shared/bridge/types';
import { windowBarsFor } from '../chart/engine/bars/initialHistoryWindow';
import { DEFAULT_TIMEFRAME } from '../../shared/bridge/timeframes';
import { isTickBuiltInterval, seriesRequestOf } from '../../shared/bridge/chartIntervals';
import type { ChartWorkspace } from '../chart/workspace/chartWorkspace';
import { createBridgeSessionStores, type BridgeSessionStores } from './bridgeSessionStores';
import { createChartSelectionRecord, type SelectionStorage } from './lastChartSelection/chartSelectionRecord';
import { accountIdentityKey } from './lastChartSelection/lastChartSelection';
import type { ChartTickBars } from './market/chartTickBars';
import type { ChartTickPriceBasis } from './market/chartTickBarsTransport';
import { beginHistoryWait, endHistoryWait } from './market/historyWait';
import { createMarketDataConnection } from './marketDataPort';
import type { PreloadedSavedBars } from './savedBars/savedBarsPicture';
import type { SharedBridge } from './SharedBridgeProvider';

const HISTORY_REQUEST_FAILURE_MESSAGE = 'History request could not be sent.';

interface BridgeSessionInput {
  shared: SharedBridge;
  workspace: Pick<ChartWorkspace, 'chart' | 'adapterRef' | 'chartBridge'>;
  /** Where this chart's saved selections live; the window's own storage when absent. */
  selectionStorage?: SelectionStorage | undefined;
}

export interface BridgeActions {
  /** Selects an MT5 timeframe or a tick interval whose bars are read from ticks. */
  requestInterval: (code: string) => Promise<void>;
  chooseSymbol: (brokerSymbol: BrokerSymbol) => Promise<void>;
  /** Selects a symbol by name (portfolio rows carry no BrokerSymbol). */
  chooseSymbolByName: (symbol: string) => Promise<void>;
}

export function createBridgeSession({ shared, workspace, selectionStorage }: BridgeSessionInput) {
  const stores = createBridgeSessionStores(shared.stores);
  const marketData = createMarketDataConnection(workspace.chartBridge);
  /** This chart's own saved selections and pick, so several charts never overwrite each other's. */
  const selection = createChartSelectionRecord(selectionStorage);
  const { chart, adapterRef } = workspace;
  const pendingMetadata: RefObject<BrokerSymbol | undefined> = { current: undefined };
  const dataKeyRef: RefObject<string> = { current: '' };
  const latestCandleRef: RefObject<Candle | undefined> = { current: undefined };
  const currentSymbol: RefObject<string | undefined> = { current: undefined };
  const currentTimeframe: RefObject<string | undefined> = { current: undefined };
  const requestGeneration: RefObject<number> = { current: 0 };
  const loadingTimeframeRef: RefObject<string | undefined> = { current: undefined };
  const mounted: RefObject<boolean> = { current: false };
  const targetSymbol: RefObject<string | undefined> = { current: undefined };
  /** The tick interval shown or owed; null while the chart draws MT5 bars. */
  const requestedTickIntervalRef: RefObject<string | null> = { current: null };
  /** The last MT5 timeframe shown; a symbol switch requests it while a tick interval is shown. */
  const mt5TimeframeRef: RefObject<string> = { current: DEFAULT_TIMEFRAME };
  /** The bridge run's tick bar source, installed while its listeners are alive. */
  const tickBarsRef: RefObject<ChartTickBars | null> = { current: null };
  /**
   * The price the chart builds a tick read's bars from; `null` follows the symbol's MT5 chart mode.
   * It lives in the session because the chart may choose before a run's source exists, and every
   * read that source starts afterwards reads the choice here.
   */
  const chartPriceBasisRef: RefObject<ChartTickPriceBasis> = { current: null };
  /** Saved bars fetched ahead of mount so the picture paints synchronously on layout. */
  const preloadedSavedBarsRef: RefObject<PreloadedSavedBars | undefined> = { current: undefined };
  const { setStatus, setTauriAvailable } = stores.connection.setters;
  const {
    setSnapshot,
    setLatestCandle,
    setInstrument,
    setLastSymbolSelection,
    setLoadingTimeframe,
    setSymbolLoading,
    setTickPickPending,
    setOlderBarsProgress,
    setChartError,
    setHistoryWaitStartedAtMs,
    setHistoryWaitSymbol,
    setHistoryUnavailable,
    setRetriedSavedSymbol,
    setUnservedSavedChart,
    setSavedBarsShown,
  } = stores.market.setters;
  const historyWaitSetters = { setHistoryWaitStartedAtMs, setHistoryUnavailable, setHistoryWaitSymbol };
  const { setQuote } = stores.quote.setters;
  const { setAccount } = stores.account.setters;
  const { setPortfolio } = stores.portfolio.setters;
  const isConnected = (): boolean => stores.connection.getState().status.state === 'connected';
  // The adapter check and request setup run before the first await, so a missing adapter
  // reports its failure in the same turn as before.
  const requestInitialHistory = async (symbol: string, timeframe: string, onFailure: () => void): Promise<void> => {
    const reportFailure = (): void => onFailure();
    const adapter = adapterRef.current;
    if (!adapter) {
      reportFailure();
      return;
    }
    try {
      // An aggregated interval requests one base bar per block; a tick interval shown or owed
      // requests its one-bar window on the MT5 timeframe beside it.
      const seriesRequest = seriesRequestOf(
        timeframe,
        windowBarsFor(chart.current, requestedTickIntervalRef.current ?? timeframe),
      );
      await adapter.requestHistory(symbol, seriesRequest.timeframe, seriesRequest.bars);
    } catch {
      reportFailure();
    }
  };
  // A user pick is the only thing that may replace a saved window or stop its restore from asking again.
  const noteUserPick = (symbol: string): void => {
    const account = stores.account.getState().account;
    selection.recordUserPick(accountIdentityKey(account?.accountLogin, account?.brokerServer), symbol);
  };
  const requestInterval = async (wire: string) => {
    const symbol = targetSymbol.current ?? stores.market.getState().snapshot.symbol;
    if (!symbol || !isConnected()) {
      return;
    }
    const isRepeatedPick = (): boolean => {
      if (isTickBuiltInterval(wire)) {
        return tickBarsRef.current?.isShowing(symbol, wire) ?? false;
      }
      if (loadingTimeframeRef.current !== undefined) {
        return loadingTimeframeRef.current === wire;
      }
      // MT5 bars are drawn only while no tick interval is shown or owed.
      return requestedTickIntervalRef.current === null && stores.market.getState().snapshot.timeframe === wire;
    };
    // A repeated pick would only resend the same request (the EA restarts a tick read), so it is ignored.
    if (isRepeatedPick()) {
      return;
    }
    noteUserPick(symbol);
    if (isTickBuiltInterval(wire)) {
      // A tick-built interval has no series to request: its bars are read from the chart symbol's own ticks.
      requestedTickIntervalRef.current = wire;
      tickBarsRef.current?.show(symbol, wire);
      return;
    }
    // An MT5 timeframe draws candles: a tick read still in flight must not replace them.
    requestedTickIntervalRef.current = null;
    tickBarsRef.current?.stop();
    const generation = ++requestGeneration.current;
    loadingTimeframeRef.current = wire;
    setLoadingTimeframe(wire);
    beginHistoryWait(historyWaitSetters, symbol);
    await requestInitialHistory(symbol, wire, () => {
      if (generation !== requestGeneration.current) {
        return;
      }
      loadingTimeframeRef.current = undefined;
      setLoadingTimeframe(undefined);
      endHistoryWait(historyWaitSetters);
      setChartError(HISTORY_REQUEST_FAILURE_MESSAGE);
    });
  };
  const requestSymbolSelection = async (symbol: string, metadata?: BrokerSymbol) => {
    if (!isConnected()) {
      return;
    }
    noteUserPick(symbol);
    pendingMetadata.current = metadata;
    targetSymbol.current = symbol;
    setInstrument(metadata);
    setQuote(undefined);
    setSymbolLoading(true);
    // A tick interval owes this pick's bars to its own tick read, so the chart hides the bars of
    // the symbol left behind and waits until the picked symbol's own bars land.
    setTickPickPending(requestedTickIntervalRef.current !== null);
    setChartError(undefined);
    beginHistoryWait(historyWaitSetters, symbol);
    const generation = ++requestGeneration.current;
    // The read of the symbol left behind must stop with the pick before its late draw puts that
    // symbol's bars and selection back on the chart.
    if (requestedTickIntervalRef.current !== null) {
      tickBarsRef.current?.stop();
    }
    // A tick-built interval shows no MT5 series, so the window that moves the bridge to the new
    // symbol is requested on the last MT5 timeframe and its candles are dropped.
    const shownTimeframe =
      loadingTimeframeRef.current ?? stores.market.getState().snapshot.timeframe ?? DEFAULT_TIMEFRAME;
    const timeframe = isTickBuiltInterval(shownTimeframe) ? mt5TimeframeRef.current : shownTimeframe;
    await requestInitialHistory(symbol, timeframe, () => {
      if (generation !== requestGeneration.current) {
        return;
      }
      pendingMetadata.current = undefined;
      targetSymbol.current = undefined;
      if (metadata) {
        setInstrument(undefined);
      }
      setSymbolLoading(false);
      setTickPickPending(false);
      endHistoryWait(historyWaitSetters);
      setChartError(HISTORY_REQUEST_FAILURE_MESSAGE);
    });
  };
  const chooseSymbol = (brokerSymbol: BrokerSymbol) => requestSymbolSelection(brokerSymbol.symbol, brokerSymbol);
  // Position rows carry only a symbol name; metadata arrives from the bridge's history request,
  // so this path clears the instrument state meanwhile.
  const chooseSymbolByName = async (rawSymbol: string) => {
    const symbol = rawSymbol.trim();
    const snapshot = stores.market.getState().snapshot;
    if (!isConnected() || !symbol) {
      return;
    }
    // An unserved saved chart asked for nothing, so the symbol it holds is the user's to pick.
    const holdingEmptyChart = stores.market.getState().unservedSavedChart !== undefined;
    if (symbol === snapshot.symbol || (!holdingEmptyChart && symbol === targetSymbol.current)) {
      return;
    }
    await requestSymbolSelection(symbol);
  };
  const actions: BridgeActions = { requestInterval, chooseSymbol, chooseSymbolByName };
  return {
    stores,
    marketData,
    selection,
    startup: shared.startup,
    setStatus,
    setSnapshot,
    setLatestCandle,
    setQuote,
    setInstrument,
    setLastSymbolSelection,
    setAccount,
    setPortfolio,
    setSymbolLoading,
    setTickPickPending,
    setOlderBarsProgress,
    setChartError,
    setHistoryWaitStartedAtMs,
    setHistoryWaitSymbol,
    setHistoryUnavailable,
    setRetriedSavedSymbol,
    setUnservedSavedChart,
    setSavedBarsShown,
    historyWaitSetters,
    setTauriAvailable,
    setLoadingTimeframe,
    loadingTimeframeRef,
    pendingMetadata,
    targetSymbol,
    currentSymbol,
    latestCandleRef,
    dataKeyRef,
    mounted,
    requestGeneration,
    currentTimeframe,
    requestedTickIntervalRef,
    mt5TimeframeRef,
    tickBarsRef,
    chartPriceBasisRef,
    preloadedSavedBarsRef,
    actions,
  };
}

export type BridgeSession = ReturnType<typeof createBridgeSession>;

type StoreState<Store extends { getState: () => unknown }> = ReturnType<Store['getState']>;

/**
 * Everything a bridge effect may read: the session's setters and refs plus the store fields.
 * The provider supplies the store fields reactively; the actions are exposed apart as `BridgeActions`.
 */
export type BridgeSessionState = Omit<BridgeSession, 'actions' | 'startup'> &
  StoreState<BridgeSessionStores['connection']> &
  StoreState<BridgeSessionStores['market']> &
  StoreState<BridgeSessionStores['quote']> &
  StoreState<BridgeSessionStores['account']> &
  StoreState<BridgeSessionStores['portfolio']>;
