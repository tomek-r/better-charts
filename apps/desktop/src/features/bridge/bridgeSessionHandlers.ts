import type { AccountSnapshot, BridgeStatus, PortfolioSnapshot } from '../../shared/bridge/types';
import { bridgeIdentityKey } from '../../shared/bridge/bridgeIdentity';
import { normalizeAccount, normalizePortfolio } from './bridgePayloadNormalizers';
import type { AccountRefs, PayloadEvent } from './bridgeEventTypes';
import type { SavedWindowRestoreState } from './lastChartSelection/savedWindowRestore';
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
  | 'stores'
>;

interface BridgeSessionHandlersDependencies {
  run: BridgeEffectRun;
  session: BridgeSessionHandlersSession;
  resources: BridgeMarketResources;
  accountRefs: AccountRefs;
  marketRuntime: Pick<
    ReturnType<typeof createBridgeMarketRuntime>,
    'cancelCandles' | 'cancelPrefetch' | 'resetPageState' | 'resetTickBars'
  >;
  restore: { restoreForAccount: () => Promise<void> };
  restoreState: SavedWindowRestoreState;
}

/** Every field of an `AccountSnapshot`, listed so a republished account is compared as a whole. */
const ACCOUNT_SNAPSHOT_FIELD_MAP: Record<keyof AccountSnapshot, true> = {
  accountLogin: true,
  brokerServer: true,
  currency: true,
  currencyDigits: true,
  balance: true,
  equity: true,
  margin: true,
  freeMargin: true,
  marginLevel: true,
  leverage: true,
  marginMode: true,
  tradeAllowed: true,
  expertAllowed: true,
  accountTradeMode: true,
  accountTradeModeName: true,
  marginCallLevel: true,
  stopOutLevel: true,
  marginLevelsMode: true,
  marginLevelsUnit: true,
  accountCompany: true,
};
const ACCOUNT_SNAPSHOT_FIELDS = Object.keys(ACCOUNT_SNAPSHOT_FIELD_MAP) as (keyof AccountSnapshot)[];

/** True when the bridge republished the account unchanged, so the store has nothing new to render. */
export function sameAccountSnapshot(current: AccountSnapshot | undefined, next: AccountSnapshot): boolean {
  if (!current) {
    return false;
  }
  return ACCOUNT_SNAPSHOT_FIELDS.every((field) => Object.is(current[field], next[field]));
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
    stores,
  } = session;
  let bridgeIdentity = '';

  const rememberBridgeIdentity = (status: BridgeStatus) => {
    bridgeIdentity = bridgeIdentityKey(status);
  };

  const resetForNewSession = (nextState: BridgeStatus['state']) => {
    marketRuntime.cancelCandles();
    marketRuntime.cancelPrefetch();
    marketRuntime.resetTickBars();
    resources.adapterRef.current?.resetRequests();
    marketRuntime.resetPageState();
    loadingTimeframeRef.current = undefined;
    setLoadingTimeframe(undefined);
    // A pick that never got its window belongs to the old session; left set,
    // it would reject the new session's first window as a stale answer.
    targetSymbol.current = undefined;
    pendingMetadata.current = undefined;
    setSymbolLoading(false);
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
      beginHistoryWait(historyWaitSetters);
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
      resetForNewSession(next.state);
    }
    bridgeIdentity = identity;
    run.bridgeState = next.state;
    restoreState.supportedTimeframes = next.supportedTimeframes;
    setStatus(next);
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
