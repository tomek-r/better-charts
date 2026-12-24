// Bridge listeners are the sole source of accepted history and live candles.
// Selection refs reject stale events; the coordinator owns request dedupe and timeout.
import { useCallback, useMemo, useRef } from 'react';
import type { Candle, BrokerSymbol } from '../../shared/bridge/types';
import { windowBarsFor } from '../chart/engine/bars/initialHistoryWindow';
import { DEFAULT_TIMEFRAME } from '../../shared/bridge/timeframes';
import { isTickBuiltInterval, seriesRequestOf } from '../../shared/bridge/chartIntervals';
import { useFieldSetterSelector } from '../../shared/store/fieldStore';
import type { BridgeSessionStores } from './bridgeSessionStores';
import { accountIdentityKey, recordUserPickForAccount } from './lastChartSelection/lastChartSelection';
import type { BridgeMarketResources } from './market/bridgeMarketRuntime';
import type { ChartTickBars } from './market/chartTickBars';
import type { ChartTickPriceBasis } from './market/chartTickBarsTransport';
import { beginHistoryWait, endHistoryWait } from './market/historyWait';
import type { MarketDataConnection } from './marketDataPort';

type BridgeSessionParams = Pick<BridgeMarketResources, 'chart' | 'adapterRef'> & {
  stores: BridgeSessionStores;
  marketData: MarketDataConnection;
};
export function useBridgeSession({ stores, marketData, chart, adapterRef }: BridgeSessionParams) {
  const pendingMetadata = useRef<BrokerSymbol | undefined>(undefined);
  const dataKeyRef = useRef('');
  const latestCandleRef = useRef<Candle | undefined>(undefined);
  const currentSymbol = useRef<string | undefined>(undefined);
  const currentTimeframe = useRef<string | undefined>(undefined);
  const requestGeneration = useRef(0);
  const loadingTimeframeRef = useRef<string | undefined>(undefined);
  const mounted = useRef(false);
  const targetSymbol = useRef<string | undefined>(undefined);
  /** The tick interval shown or owed; null while the chart draws MT5 bars. */
  const requestedTickIntervalRef = useRef<string | null>(null);
  /** The MT5 timeframe shown last: what a symbol switch requests while a tick interval is shown. */
  const mt5TimeframeRef = useRef<string>(DEFAULT_TIMEFRAME);
  /** The bridge run's tick bar source, installed while its listeners are alive. */
  const tickBarsRef = useRef<ChartTickBars | null>(null);
  /**
   * The price the chart builds a tick read's bars from; `null` follows the symbol's MT5 chart mode. It lives in the
   * session rather than in a run's source, because the chart may choose before that source exists, and every read
   * the source starts afterwards reads the choice here.
   */
  const chartPriceBasisRef = useRef<ChartTickPriceBasis>(null);
  const { setStatus, setTauriAvailable } = useFieldSetterSelector(stores.connection, (setters) => setters);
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
  } = useFieldSetterSelector(stores.market, (setters) => setters);
  const historyWaitSetters = useMemo(
    () => ({ setHistoryWaitStartedAtMs, setHistoryUnavailable, setHistoryWaitSymbol }),
    [setHistoryWaitStartedAtMs, setHistoryUnavailable, setHistoryWaitSymbol],
  );
  const { setQuote } = useFieldSetterSelector(stores.quote, (setters) => setters);
  const { setAccount } = useFieldSetterSelector(stores.account, (setters) => setters);
  const { setPortfolio } = useFieldSetterSelector(stores.portfolio, (setters) => setters);
  // Throws synchronously when there is no adapter, so each caller's catch runs
  // in the same turn it did before this was shared.
  const sendInitialHistory = useCallback(
    (symbol: string, timeframe: string): Promise<void> => {
      const adapter = adapterRef.current;
      if (!adapter) {
        throw new Error('chart adapter unavailable');
      }
      // An aggregated interval is asked for through its base series, one base bar for every block; a
      // tick interval shown or owed here asks for its one-bar window on the MT5 timeframe beside it.
      const request = seriesRequestOf(
        timeframe,
        windowBarsFor(chart.current, requestedTickIntervalRef.current ?? timeframe),
      );
      return adapter.requestHistory(symbol, request.timeframe, request.bars);
    },
    [adapterRef, chart],
  );
  // A user pick is the only thing that may replace a saved window or stop its restore from asking again.
  const noteUserPick = useCallback(
    (symbol: string): void => {
      const account = stores.account.getState().account;
      recordUserPickForAccount(accountIdentityKey(account?.accountLogin, account?.brokerServer), symbol);
    },
    [stores],
  );
  const requestInterval = useCallback(
    async (wire: string) => {
      const symbol = targetSymbol.current ?? stores.market.getState().snapshot.symbol;
      if (!symbol || stores.connection.getState().status.state !== 'connected') {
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
      try {
        await sendInitialHistory(symbol, wire);
      } catch {
        if (generation === requestGeneration.current) {
          loadingTimeframeRef.current = undefined;
          setLoadingTimeframe(undefined);
          endHistoryWait(historyWaitSetters);
          setChartError('History request could not be sent.');
        }
      }
    },
    [historyWaitSetters, noteUserPick, sendInitialHistory, setChartError, setLoadingTimeframe, stores],
  );
  const requestSymbolSelection = useCallback(
    async (symbol: string, metadata?: BrokerSymbol) => {
      if (stores.connection.getState().status.state !== 'connected') {
        return;
      }
      noteUserPick(symbol);
      pendingMetadata.current = metadata;
      targetSymbol.current = symbol;
      setInstrument(metadata);
      setQuote(undefined);
      setSymbolLoading(true);
      // A tick interval owes this pick's bars to its own tick read, so the chart puts the bars of the symbol
      // left behind away and waits like it does at startup until the picked symbol's own bars land.
      setTickPickPending(requestedTickIntervalRef.current !== null);
      setChartError(undefined);
      beginHistoryWait(historyWaitSetters, symbol);
      const generation = ++requestGeneration.current;
      // A tick interval is owed by the chart, so the read of the symbol left behind must go with the pick:
      // its late opening draw would otherwise put that symbol's bars — and its selection — back on the chart
      // before the new symbol's own read starts.
      if (requestedTickIntervalRef.current !== null) {
        tickBarsRef.current?.stop();
      }
      // A tick-built interval shows no MT5 series, so the window that moves the bridge to the
      // new symbol is requested on the last MT5 timeframe and its candles are dropped.
      const shown = loadingTimeframeRef.current ?? stores.market.getState().snapshot.timeframe;
      const timeframe = isTickBuiltInterval(shown) ? mt5TimeframeRef.current : (shown ?? DEFAULT_TIMEFRAME);
      try {
        await sendInitialHistory(symbol, timeframe);
      } catch {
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
        setChartError('History request could not be sent.');
      }
    },
    [
      historyWaitSetters,
      noteUserPick,
      sendInitialHistory,
      setChartError,
      setInstrument,
      setQuote,
      setSymbolLoading,
      setTickPickPending,
      stores,
    ],
  );
  const chooseSymbol = useCallback(
    (item: BrokerSymbol) => requestSymbolSelection(item.symbol, item),
    [requestSymbolSelection],
  );
  // Position rows have only a symbol name; metadata arrives from the bridge
  // during its history request, so this path clears instrument state meanwhile.
  const chooseSymbolByName = useCallback(
    async (rawSymbol: string) => {
      const symbol = rawSymbol.trim();
      const snapshot = stores.market.getState().snapshot;
      if (stores.connection.getState().status.state !== 'connected' || !symbol) {
        return;
      }
      // An unserved saved chart asked for nothing, so the symbol it holds is the user's to pick.
      const holdingEmptyChart = stores.market.getState().unservedSavedChart !== undefined;
      if (symbol === snapshot.symbol || (!holdingEmptyChart && symbol === targetSymbol.current)) {
        return;
      }
      await requestSymbolSelection(symbol);
    },
    [requestSymbolSelection, stores],
  );
  return {
    stores,
    marketData,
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
    requestInterval,
    chooseSymbol,
    chooseSymbolByName,
  };
}

type StoreState<Store extends { getState: () => unknown }> = ReturnType<Store['getState']>;

/**
 * Everything a bridge effect may read: the session's setters and refs (from
 * `useBridgeSession`) plus the store fields. The actions are exposed apart, as
 * `BridgeActions`. The provider supplies the store fields reactively, so the
 * hook itself never reads them at render.
 */
export type BridgeSessionState = Omit<
  ReturnType<typeof useBridgeSession>,
  'requestInterval' | 'chooseSymbol' | 'chooseSymbolByName'
> &
  StoreState<BridgeSessionStores['connection']> &
  StoreState<BridgeSessionStores['market']> &
  StoreState<BridgeSessionStores['quote']> &
  StoreState<BridgeSessionStores['account']> &
  StoreState<BridgeSessionStores['portfolio']>;
