import type { AccountSnapshot } from '../../../shared/bridge/types';
import { initialHistoryBarsFor } from '../../chart/engine/bars/initialHistoryWindow';
import { isTickBuiltInterval, seriesRequestOf } from '../../../shared/bridge/chartIntervals';
import type { BridgeSessionState } from '../useBridgeSession';
import { brokerListsSymbol } from '../market/brokerSymbolList';
import type { BridgeEffectRun, BridgeMarketResources } from '../market/bridgeMarketRuntime';
import { beginHistoryWait } from '../market/historyWait';
import {
  accountIdentityKey,
  isSameChartSelection,
  loadLastChartSelection,
  restorableSelection,
  settleAccountRestore,
  type LastChartSelection,
} from './lastChartSelection';

type MarketAdapter = NonNullable<BridgeMarketResources['adapterRef']['current']>;
type AccountIdentity = Pick<AccountSnapshot, 'accountLogin' | 'brokerServer'>;

type SavedWindowSession = Pick<
  BridgeSessionState,
  | 'targetSymbol'
  | 'loadingTimeframeRef'
  | 'currentSymbol'
  | 'currentTimeframe'
  | 'mt5TimeframeRef'
  | 'requestedTickIntervalRef'
  | 'setLoadingTimeframe'
  | 'setSymbolLoading'
  | 'setTickPickPending'
  | 'setInstrument'
  | 'setQuote'
  | 'historyWaitSetters'
>;

/**
 * What one bootstrap run knows about the connection while it decides whether to
 * reopen the saved window. The start path and the bridge listeners both write it,
 * because the account may arrive before or after the connected status.
 */
export interface SavedWindowRestoreState {
  /**
   * The account this app run has already decided about: each account is restored
   * once, so a reconnect never overrides the user's own picks while another
   * account still gets its own saved window back.
   */
  restoredAccountKey: string | undefined;
  connectedAccount: AccountIdentity | undefined;
  supportedTimeframes: readonly string[] | undefined;
}

export const createSavedWindowRestoreState = (): SavedWindowRestoreState => ({
  restoredAccountKey: undefined,
  connectedAccount: undefined,
  supportedTimeframes: undefined,
});

/**
 * The chart window saved for this account, when the broker still lists its
 * symbol and serves its timeframe. The window the session already opened needs
 * no check: it is on screen, so there is nothing to reopen.
 */
async function savedSelectionFor(
  account: AccountIdentity | undefined,
  supportedTimeframes: readonly string[] | undefined,
  shownWindow: LastChartSelection | undefined,
): Promise<LastChartSelection | undefined> {
  const accountKey = accountIdentityKey(account?.accountLogin, account?.brokerServer);
  const saved = restorableSelection(loadLastChartSelection(accountKey), supportedTimeframes);
  if (!saved || isSameChartSelection(saved, shownWindow) || !(await brokerListsSymbol(saved.symbol))) {
    return undefined;
  }
  return saved;
}

export function createSavedWindowRestore(
  run: BridgeEffectRun,
  session: SavedWindowSession,
  resources: BridgeMarketResources,
  state: SavedWindowRestoreState,
) {
  const {
    targetSymbol,
    loadingTimeframeRef,
    currentSymbol,
    currentTimeframe,
    mt5TimeframeRef,
    requestedTickIntervalRef,
    historyWaitSetters,
    setLoadingTimeframe,
    setSymbolLoading,
    setTickPickPending,
    setInstrument,
    setQuote,
  } = session;

  /**
   * A saved tick-built interval has no series to request, so the bridge is moved
   * to its symbol with a window of the MT5 timeframe shown last; the runtime then
   * reads that symbol's ticks and draws them in place of the window's candles.
   * An aggregated interval is asked for through its base series.
   */
  const requestWindow = (adapter: MarketAdapter, selection: LastChartSelection) => {
    const shown = isTickBuiltInterval(selection.timeframe) ? mt5TimeframeRef.current : selection.timeframe;
    const request = seriesRequestOf(shown, initialHistoryBarsFor(resources.chart.current));
    beginHistoryWait(historyWaitSetters);
    void adapter.requestHistory(selection.symbol, request.timeframe, request.bars).catch(() => undefined);
  };

  // Reopens the saved window exactly like a user pick, so a refusal leaves the
  // session's own window on screen instead of an empty chart.
  const openSavedWindow = (adapter: MarketAdapter, saved: LastChartSelection) => {
    const tickInterval = isTickBuiltInterval(saved.timeframe);
    targetSymbol.current = saved.symbol;
    loadingTimeframeRef.current = tickInterval ? undefined : saved.timeframe;
    requestedTickIntervalRef.current = tickInterval ? saved.timeframe : null;
    setLoadingTimeframe(tickInterval ? undefined : saved.timeframe);
    setSymbolLoading(true);
    setTickPickPending(tickInterval);
    setInstrument(undefined);
    setQuote(undefined);
    requestWindow(adapter, saved);
  };

  const currentShownWindow = (): LastChartSelection | undefined =>
    currentSymbol.current && currentTimeframe.current
      ? { symbol: currentSymbol.current, timeframe: currentTimeframe.current }
      : undefined;

  // Applied once per account: on the first connected session that account owns.
  const restoreForAccount = async () => {
    const adapter = resources.adapterRef.current;
    const account = state.connectedAccount;
    if (run.disposed || run.bridgeState !== 'connected' || !adapter || !account) {
      return;
    }
    const accountKey = accountIdentityKey(account.accountLogin, account.brokerServer);
    if (!accountKey || state.restoredAccountKey === accountKey) {
      return;
    }
    state.restoredAccountKey = accountKey;
    const saved = await savedSelectionFor(account, state.supportedTimeframes, currentShownWindow());
    if (run.disposed || state.restoredAccountKey !== accountKey) {
      return;
    }
    if (run.bridgeState !== 'connected') {
      state.restoredAccountKey = undefined;
      return;
    }
    if (saved && !isSameChartSelection(saved, currentShownWindow())) {
      openSavedWindow(adapter, saved);
    }
    settleAccountRestore(accountKey);
  };

  // The cached market snapshot has no instrument metadata. The existing
  // history command also requests symbol-info; dispatch once after the bridge
  // listeners are ready so a reopened workspace restores SL/TP amounts.
  const openStartWindow = async (
    adapter: MarketAdapter,
    start: {
      shownWindow: LastChartSelection | undefined;
      account: AccountIdentity | undefined;
      supportedTimeframes: readonly string[] | undefined;
    },
  ) => {
    const { shownWindow } = start;
    const accountKey = accountIdentityKey(start.account?.accountLogin, start.account?.brokerServer);
    const savedSelection =
      run.bridgeState === 'connected'
        ? await savedSelectionFor(start.account, start.supportedTimeframes, shownWindow)
        : undefined;
    if (run.disposed) {
      return;
    }
    if (accountKey && state.restoredAccountKey !== accountKey) {
      return;
    }
    if (run.bridgeState === 'connected' && savedSelection) {
      openSavedWindow(adapter, savedSelection);
    } else if (run.bridgeState === 'connected' && shownWindow) {
      requestWindow(adapter, shownWindow);
    }
    if (accountKey && state.restoredAccountKey === accountKey) {
      settleAccountRestore(accountKey);
    }
  };

  return { restoreForAccount, openStartWindow };
}
