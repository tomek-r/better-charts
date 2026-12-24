import type { AccountSnapshot, BridgeStatus } from '../../shared/bridge/types';
import { bridgeIdentityKey } from '../../shared/bridge/bridgeIdentity';
import { normalizeAccount } from './bridgePayloadNormalizers';
import type { PayloadEvent } from './bridgeEventTypes';
import { createBridgeSessionWatch, type BridgeSessionIdentities } from './bridgeSessionWatch';
import type { SavedWindowRestoreState } from './lastChartSelection/savedWindowRestore';
import { clearUserPickAccount } from './lastChartSelection/lastChartSelection';
import type { BridgeEffectRun, BridgeMarketResources, createBridgeMarketRuntime } from './market/bridgeMarketRuntime';
import { beginHistoryWait, endHistoryWait } from './market/historyWait';
import type { BridgeSessionState } from './useBridgeSession';

type ChartSessionHandlersSession = Pick<
  BridgeSessionState,
  | 'setLoadingTimeframe'
  | 'setSymbolLoading'
  | 'setLatestCandle'
  | 'setLastSymbolSelection'
  | 'loadingTimeframeRef'
  | 'targetSymbol'
  | 'pendingMetadata'
  | 'currentSymbol'
  | 'currentTimeframe'
  | 'dataKeyRef'
  | 'latestCandleRef'
  | 'historyWaitSetters'
  | 'requestedTickIntervalRef'
  | 'setTickPickPending'
>;

/** The tick-built interval a live session showed, kept to reopen when the same identity reconnects. */
interface CarriedTickChart {
  identity: string;
  symbol: string;
  interval: string;
}

interface ChartSessionHandlersDependencies {
  run: BridgeEffectRun;
  session: ChartSessionHandlersSession;
  resources: BridgeMarketResources;
  marketRuntime: Pick<
    ReturnType<typeof createBridgeMarketRuntime>,
    'cancelCandles' | 'cancelPrefetch' | 'forgetAwaitingInstrument' | 'resetPageState' | 'resetTickBars'
  >;
  restore: {
    restoreForAccount: () => Promise<void>;
    resetForSession: (nextState: BridgeStatus['state'], sameBridgeIdentity: boolean) => boolean;
  };
  restoreState: SavedWindowRestoreState;
}

/** The chart's own status and account events: they decide when this chart's session starts over. */
export function createChartSessionHandlers({
  run,
  session,
  resources,
  marketRuntime,
  restore,
  restoreState,
}: ChartSessionHandlersDependencies) {
  const {
    setLoadingTimeframe,
    setSymbolLoading,
    setLatestCandle,
    setLastSymbolSelection,
    loadingTimeframeRef,
    targetSymbol,
    pendingMetadata,
    currentSymbol,
    currentTimeframe,
    dataKeyRef,
    latestCandleRef,
    historyWaitSetters,
    requestedTickIntervalRef,
    setTickPickPending,
  } = session;
  const sessionWatch = createBridgeSessionWatch(run);
  const { rememberBridgeIdentity } = sessionWatch;
  /** The tick-built interval the last live session showed, reopened only when the same identity comes back. */
  let carriedTickChart: CarriedTickChart | undefined;

  const tickChartShown = (identity: string): CarriedTickChart | undefined => {
    const interval = requestedTickIntervalRef.current;
    const symbol = currentSymbol.current;
    if (!interval || !symbol) {
      return undefined;
    }

    return { identity, symbol, interval };
  };

  const reopenCarriedTickChart = (identity: string): void => {
    const carried = carriedTickChart;
    carriedTickChart = undefined;
    if (carried === undefined || carried.identity !== identity) {
      return;
    }

    // The host reopens the MT5 window behind the tick chart; the chart reads ticks again in its place.
    targetSymbol.current = carried.symbol;
    // The loading screen names the symbol the reopened chart loads until a request names one of its own.
    historyWaitSetters.setHistoryWaitSymbol(carried.symbol);
    requestedTickIntervalRef.current = carried.interval;
    setSymbolLoading(true);
    setTickPickPending(true);
  };

  const resetForNewSession = (nextState: BridgeStatus['state'], identities: BridgeSessionIdentities) => {
    const sameBridgeIdentity = identities.incoming === identities.remembered;
    const savedWindowOwed = restore.resetForSession(nextState, sameBridgeIdentity);
    clearUserPickAccount();
    // A reset that follows a disconnect keeps the interval the live session carried.
    if (run.bridgeState === 'connected') {
      // An owed saved window is reopened by its restore, so its tick interval is not
      // carried to the symbol shown meanwhile.
      carriedTickChart = savedWindowOwed ? undefined : tickChartShown(identities.remembered);
    }
    marketRuntime.cancelCandles();
    marketRuntime.cancelPrefetch();
    marketRuntime.resetTickBars();
    resources.adapterRef.current?.resetRequests();
    marketRuntime.forgetAwaitingInstrument();
    marketRuntime.resetPageState();
    loadingTimeframeRef.current = undefined;
    setLoadingTimeframe(undefined);
    // A pick that never got its window belongs to the old session; left set,
    // it would reject the new session's first window as a stale answer.
    targetSymbol.current = undefined;
    pendingMetadata.current = undefined;
    setSymbolLoading(false);
    // The tick read this pick waited for went with the session; left set, it would hide the new session's chart.
    setTickPickPending(false);
    resources.chart.current?.resetTools('session');
    restoreState.connectedAccount = undefined;
    currentSymbol.current = undefined;
    currentTimeframe.current = undefined;
    dataKeyRef.current = '';
    latestCandleRef.current = undefined;
    setLatestCandle(undefined);
    // A pick belongs to the account that made it: left set, it would be recorded as a recent symbol of
    // the account this session switches to.
    setLastSymbolSelection(undefined);
    // A fresh connection makes the bridge request the initial history itself.
    if (nextState === 'connected') {
      beginHistoryWait(historyWaitSetters, undefined);
    } else {
      endHistoryWait(historyWaitSetters);
    }
  };

  const onBridgeStatus = (event: PayloadEvent<BridgeStatus>) => {
    if (run.disposed) {
      return;
    }
    const next = event.payload;
    const sessionReset = sessionWatch.applyBridgeStatus(next, (identities) => {
      resetForNewSession(next.state, identities);
    });
    if (sessionReset && next.state === 'connected') {
      reopenCarriedTickChart(bridgeIdentityKey(next));
    }
    restoreState.supportedTimeframes = next.supportedTimeframes;
    resources.adapterRef.current?.setHistoryReaderBound(next.historyReaderConnected !== false);
    void restore.restoreForAccount();
  };

  const onAccountSnapshot = (event: PayloadEvent<AccountSnapshot>) => {
    if (run.disposed) {
      return;
    }
    restoreState.connectedAccount = normalizeAccount(event.payload);
    void restore.restoreForAccount();
  };

  return { rememberBridgeIdentity, onBridgeStatus, onAccountSnapshot };
}
