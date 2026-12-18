import type { AccountSnapshot, BridgeStatus } from '../../../shared/bridge/types';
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
  unsettleAccountRestore,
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

export interface SavedWindowRestoreAttempt {
  /** The window asked for; unset while the broker's symbol list is still being read. */
  window: LastChartSelection | undefined;
}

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
  /**
   * The restore the current session has not yet handed over to the next one: it
   * stays until that session ends, and only a window still being opened when it
   * does is reopened again.
   */
  attempt: SavedWindowRestoreAttempt | undefined;
  connectedAccount: AccountIdentity | undefined;
  supportedTimeframes: readonly string[] | undefined;
}

export const createSavedWindowRestoreState = (): SavedWindowRestoreState => ({
  restoredAccountKey: undefined,
  attempt: undefined,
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

  /** Claims `accountKey` and stores the attempt its restore is about to make. */
  const claimAttempt = (accountKey: string): SavedWindowRestoreAttempt => {
    state.restoredAccountKey = accountKey;
    const attempt: SavedWindowRestoreAttempt = { window: undefined };
    state.attempt = attempt;
    return attempt;
  };

  // A session that ended meanwhile took its attempt with it, so its restore is no longer ours to finish.
  const attemptEnded = (attempt: SavedWindowRestoreAttempt | undefined): boolean =>
    run.disposed || (attempt !== undefined && state.attempt !== attempt);

  /** Records how the attempt ended: the window it reopened, or none the next session should retry. */
  const finishAttempt = (attempt: SavedWindowRestoreAttempt | undefined, reopened: LastChartSelection | undefined) => {
    if (!attempt) {
      return;
    }
    if (reopened) {
      attempt.window = reopened;
      return;
    }
    state.attempt = undefined;
  };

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
    const attempt = claimAttempt(accountKey);
    const saved = await savedSelectionFor(account, state.supportedTimeframes, currentShownWindow());
    if (attemptEnded(attempt)) {
      return;
    }
    const reopened = saved && !isSameChartSelection(saved, currentShownWindow()) ? saved : undefined;
    if (reopened) {
      openSavedWindow(adapter, reopened);
    }
    finishAttempt(attempt, reopened);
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
    // Another account's restore owns the app run; the start window must not reopen over it.
    if (accountKey && state.restoredAccountKey !== accountKey) {
      return;
    }
    const attempt = accountKey ? claimAttempt(accountKey) : undefined;
    const savedSelection =
      run.bridgeState === 'connected'
        ? await savedSelectionFor(start.account, start.supportedTimeframes, shownWindow)
        : undefined;
    if (attemptEnded(attempt)) {
      return;
    }
    const reopened = run.bridgeState === 'connected' ? savedSelection : undefined;
    if (reopened) {
      openSavedWindow(adapter, reopened);
    } else if (run.bridgeState === 'connected' && shownWindow) {
      requestWindow(adapter, shownWindow);
    }
    finishAttempt(attempt, reopened);
    if (accountKey && state.restoredAccountKey === accountKey) {
      settleAccountRestore(accountKey);
    }
  };

  /** True while the bridge is still answering the pick for `window`, not a later one. */
  const windowInFlight = (window: LastChartSelection): boolean =>
    targetSymbol.current === window.symbol &&
    (requestedTickIntervalRef.current ?? loadingTimeframeRef.current) === window.timeframe;

  /**
   * Whether the next session owes the saved window this one was still opening. A
   * plain drop says nothing about the window, so it is tried again; a session ended
   * by a protocol error may have been ended by that window, so it is not, exactly as
   * the Rust host treats its own reopened selection. A pick made after the window
   * was accepted or refused is no longer that window, so it is not reopened over it.
   */
  const reopenInNextSession = (nextState: BridgeStatus['state']): boolean => {
    const attempt = state.attempt;
    state.attempt = undefined;
    if (!attempt) {
      return false;
    }
    const window = attempt.window;
    if (window && (nextState === 'protocol_error' || !windowInFlight(window))) {
      return false;
    }
    state.restoredAccountKey = undefined;
    unsettleAccountRestore();
    return true;
  };

  return { restoreForAccount, openStartWindow, reopenInNextSession };
}
