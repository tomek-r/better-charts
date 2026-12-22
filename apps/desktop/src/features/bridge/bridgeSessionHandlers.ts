import type { AccountSnapshot, BridgeStatus, PortfolioSnapshot } from '../../shared/bridge/types';
import { bridgeIdentityKey } from '../../shared/bridge/bridgeIdentity';
import { samePlainValue } from '../../shared/samePlainValue';
import { normalizeAccount, normalizePortfolio } from './bridgePayloadNormalizers';
import type { AccountRefs, PayloadEvent } from './bridgeEventTypes';
import type { SavedWindowRestoreState } from './lastChartSelection/savedWindowRestore';
import { clearUserPickAccount } from './lastChartSelection/lastChartSelection';
import type { BridgeEffectRun, BridgeMarketResources, createBridgeMarketRuntime } from './market/bridgeMarketRuntime';
import { beginHistoryWait, endHistoryWait } from './market/historyWait';
import type { BridgeSessionState } from './useBridgeSession';

type BridgeSessionHandlersSession = Pick<
  BridgeSessionState,
  | 'setStatus'
  | 'setAccount'
  | 'setPortfolio'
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
  | 'stores'
>;

/** The tick-built interval a live session showed, kept to reopen when the same identity reconnects. */
interface CarriedTickChart {
  identity: string;
  symbol: string;
  interval: string;
}

interface BridgeSessionHandlersDependencies {
  run: BridgeEffectRun;
  session: BridgeSessionHandlersSession;
  resources: BridgeMarketResources;
  accountRefs: AccountRefs;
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

/** True when the bridge republished the account unchanged, so the store has nothing new to render. */
export function sameAccountSnapshot(current: AccountSnapshot | undefined, next: AccountSnapshot): boolean {
  if (!current) {
    return false;
  }
  return samePlainValue(current, next);
}

/** Status, account and portfolio events: they decide when a session starts over and which account owns the data. */
export function createBridgeSessionHandlers({
  run,
  session,
  resources,
  accountRefs: { accountLoginRef, brokerServerRef },
  marketRuntime,
  restore,
  restoreState,
}: BridgeSessionHandlersDependencies) {
  const {
    setStatus,
    setAccount,
    setPortfolio,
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
    stores,
  } = session;
  let bridgeIdentity = '';
  /** The tick-built interval the last live session showed, reopened only when the same identity comes back. */
  let carriedTickChart: CarriedTickChart | undefined;

  const rememberBridgeIdentity = (status: BridgeStatus) => {
    bridgeIdentity = bridgeIdentityKey(status);
  };

  const tickChartShown = (): CarriedTickChart | undefined => {
    const interval = requestedTickIntervalRef.current;
    const symbol = currentSymbol.current;
    if (!interval || !symbol) {
      return undefined;
    }

    return { identity: bridgeIdentity, symbol, interval };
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

  const resetForNewSession = (nextState: BridgeStatus['state'], sameBridgeIdentity: boolean) => {
    const savedWindowOwed = restore.resetForSession(nextState, sameBridgeIdentity);
    clearUserPickAccount();
    // A reset that follows a disconnect keeps the interval the live session carried.
    if (run.bridgeState === 'connected') {
      // An owed saved window is reopened by its restore, so its tick interval is not
      // carried to the symbol shown meanwhile.
      carriedTickChart = savedWindowOwed ? undefined : tickChartShown();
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
    // The portfolio belonged to the account that published it: left set, it would render the old
    // session's positions until the new session publishes its own.
    setPortfolio(undefined);
    // These refs gate every event of the next session; its own account snapshot sets them again.
    accountLoginRef.current = undefined;
    brokerServerRef.current = undefined;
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
    const identity = bridgeIdentityKey(next);
    const sessionReset =
      next.state !== 'connected' ||
      run.bridgeState !== 'connected' ||
      Boolean(bridgeIdentity && identity !== bridgeIdentity);
    if (sessionReset) {
      resetForNewSession(next.state, identity === bridgeIdentity);
    }
    bridgeIdentity = identity;
    run.bridgeState = next.state;
    if (sessionReset && next.state === 'connected') {
      reopenCarriedTickChart(identity);
    }
    restoreState.supportedTimeframes = next.supportedTimeframes;
    setStatus(next);
    resources.adapterRef.current?.setHistoryReaderBound(next.historyReaderConnected !== false);
    void restore.restoreForAccount();
  };

  const onAccountSnapshot = (event: PayloadEvent<AccountSnapshot>) => {
    if (run.disposed) {
      return;
    }
    const nextAccount = normalizeAccount(event.payload);
    accountLoginRef.current = nextAccount.accountLogin;
    brokerServerRef.current = nextAccount.brokerServer;
    if (!sameAccountSnapshot(stores.account.getState().account, nextAccount)) {
      setAccount(nextAccount);
    }
    restoreState.connectedAccount = nextAccount;
    void restore.restoreForAccount();
  };

  const onPortfolioSnapshot = (event: PayloadEvent<PortfolioSnapshot>) => {
    if (run.disposed) {
      return;
    }
    const payload = event.payload;
    const sameAccount = payload.accountLogin === accountLoginRef.current;
    // An older bridge omits the server: the login alone then decides, as it always did.
    const sameBrokerServer = !payload.brokerServer || payload.brokerServer === brokerServerRef.current;
    if (sameAccount && sameBrokerServer) {
      setPortfolio(normalizePortfolio(payload));
    }
  };

  return { rememberBridgeIdentity, onBridgeStatus, onAccountSnapshot, onPortfolioSnapshot };
}
