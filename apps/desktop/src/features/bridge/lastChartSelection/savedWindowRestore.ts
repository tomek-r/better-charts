import type { AccountSnapshot, BridgeStatus } from '../../../shared/bridge/types';
import { isTickBuiltInterval, seriesRequestOf } from '../../../shared/bridge/chartIntervals';
import { INITIAL_HISTORY_SYNC_TIMEOUT_MS } from '../../../shared/bridge/config';
import { windowBarsFor } from '../../chart/engine/bars/initialHistoryWindow';
import type { BridgeSessionState } from '../bridgeSession';
import type { BridgeEffectRun, BridgeMarketResources } from '../market/bridgeMarketRuntime';
import { brokerListsSymbol } from '../market/brokerSymbolList';
import { clearShownChart } from '../market/clearShownChart';
import { beginHistoryWait, endHistoryWait } from '../market/historyWait';
import { createSavedBarsPicture } from '../savedBars/savedBarsPicture';
import {
  accountIdentityKey,
  isSameChartSelection,
  restorableSelection,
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
  | 'dataKeyRef'
  | 'latestCandleRef'
  | 'mt5TimeframeRef'
  | 'requestedTickIntervalRef'
  | 'setLoadingTimeframe'
  | 'setSymbolLoading'
  | 'setTickPickPending'
  | 'setSnapshot'
  | 'setLatestCandle'
  | 'setInstrument'
  | 'setQuote'
  | 'setRetriedSavedSymbol'
  | 'setUnservedSavedChart'
  | 'setSavedBarsShown'
  | 'stores'
  | 'historyWaitSetters'
  | 'selection'
> & { preloadedSavedBarsRef?: BridgeSessionState['preloadedSavedBarsRef'] };

/** What one bootstrap run knows about the connection while it decides whether to reopen the saved window. */
export interface SavedWindowRestoreState {
  connectedAccount: AccountIdentity | undefined;
  supportedTimeframes: readonly string[] | undefined;
}

export const createSavedWindowRestoreState = (): SavedWindowRestoreState => ({
  connectedAccount: undefined,
  supportedTimeframes: undefined,
});

/**
 * What the current session's restore has done, so the saved window is decided once and no window is
 * asked for twice: `undecided` until its first restore claims the session, `asked` once it asked for
 * a window or watches one, and `waived` while it only still owes the window it starts on.
 */
type SessionRestoreStage = 'undecided' | 'asked' | 'waived';

/** The window the last live session showed, which the host reopens when the same account comes back. */
interface LiveSessionWindow {
  accountKey: string;
  window: LastChartSelection;
}

/** The saved window this session watches for the bridge's answer, and the retry a failure schedules. */
interface SavedWindowWatch {
  window: LastChartSelection;
  accountKey: string;
  epoch: symbol;
  /** The series the bridge answers the window on, set once the window is asked for; a failure names it. */
  seriesTimeframe: string | undefined;
  /** When the window was last asked for, which its next ask waits the pace from. */
  askedAtMs: number;
  /** Set once a failure scheduled the next ask, so a waiting watch ignores further failures. */
  retryTimer: ReturnType<typeof setTimeout> | undefined;
  /** True while the host is reopening the window, so another window arriving first means it will not come. */
  awaitsHostWindow: boolean;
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
    setRetriedSavedSymbol,
    setUnservedSavedChart,
    setSavedBarsShown,
    stores,
  } = session;

  /** Whether the saved bars picture is what the chart draws now. */
  const savedBarsShown = (): boolean => stores.market.getState().savedBarsShown;

  const savedBarsPicture = createSavedBarsPicture({
    chart: resources.chart,
    chartBridge: resources.chartBridge,
    savedBarsShown,
    setSavedBarsShown,
    preloadedSavedBarsRef: session.preloadedSavedBarsRef,
  });

  /** A fresh session token on each reset, user pick or dispose: an older restore never finishes in a newer session. */
  let sessionEpoch: symbol = Symbol('session');
  let restoreStage: SessionRestoreStage = 'undecided';
  let skipSavedWindow = false;
  /** Kept until the next session starts, however many states the bridge passes through before it. */
  let savedWindowRejected = false;
  let liveSessionWindow: LiveSessionWindow | undefined;
  let watch: SavedWindowWatch | undefined;
  /** True while the chart is held empty for a saved window the terminal does not offer. */
  let emptyChartHeld = false;

  /** The series the bridge answers a window on: a tick-built interval is asked through its MT5 window. */
  const windowRequestOf = (selection: LastChartSelection) => {
    const shown = isTickBuiltInterval(selection.timeframe) ? mt5TimeframeRef.current : selection.timeframe;
    return seriesRequestOf(shown, windowBarsFor(resources.chart.current, selection.timeframe));
  };

  /**
   * A saved tick-built interval has no series to request, so the bridge is moved
   * to its symbol with a window of the MT5 timeframe shown last; the runtime then
   * reads that symbol's ticks and draws them in place of the window's candles.
   * An aggregated interval is asked for through its base series.
   */
  const requestWindow = (adapter: MarketAdapter, selection: LastChartSelection): string => {
    const request = windowRequestOf(selection);
    beginHistoryWait(historyWaitSetters, selection.symbol);
    void adapter.requestHistory(selection.symbol, request.timeframe, request.bars).catch(() => undefined);
    return request.timeframe;
  };

  // Reopens the saved window exactly like a user pick, so a refusal leaves the
  // session's own window on screen instead of an empty chart.
  const openSavedWindow = (adapter: MarketAdapter, saved: LastChartSelection): string => {
    const tickInterval = isTickBuiltInterval(saved.timeframe);
    targetSymbol.current = saved.symbol;
    loadingTimeframeRef.current = tickInterval ? undefined : saved.timeframe;
    requestedTickIntervalRef.current = tickInterval ? saved.timeframe : null;
    setLoadingTimeframe(tickInterval ? undefined : saved.timeframe);
    setSymbolLoading(true);
    setTickPickPending(tickInterval);
    setInstrument(undefined);
    // The EA never repeats a quote it already sent, so the saved symbol's own quote stays.
    setQuote((shown) => (shown?.symbol === saved.symbol ? shown : undefined));
    return requestWindow(adapter, saved);
  };

  const currentShownWindow = (): LastChartSelection | undefined =>
    currentSymbol.current && currentTimeframe.current
      ? { symbol: currentSymbol.current, timeframe: currentTimeframe.current }
      : undefined;

  /** The window the live session shows: the tick interval it reads, else the window its chart draws. */
  const liveShownWindow = (): LastChartSelection | undefined => {
    const tickInterval = requestedTickIntervalRef.current;
    const symbol = currentSymbol.current;
    if (tickInterval && symbol) {
      return { symbol, timeframe: tickInterval };
    }
    return currentShownWindow();
  };

  const savedWindowFor = (
    accountKey: string | undefined,
    supportedTimeframes: readonly string[] | undefined,
  ): LastChartSelection | undefined =>
    accountKey ? restorableSelection(session.selection.load(accountKey), supportedTimeframes) : undefined;

  const isStale = (epoch: symbol): boolean => run.disposed || epoch !== sessionEpoch;

  /** Ends the notice's naming of the retried symbol once the retries it stood for are over. */
  const endRetriedSymbol = (): void => setRetriedSavedSymbol(undefined);

  /** Drops any preloaded bars and empties the chart of the saved-bars picture if shown. */
  const clearSavedBarsPicture = (): void => {
    if (session.preloadedSavedBarsRef) {
      session.preloadedSavedBarsRef.current = undefined;
    }
    savedBarsPicture.clear();
  };

  /**
   * Holds the chart empty for a saved window the terminal does not offer: nothing of the EA's own symbol
   * stays on screen, the saved window stays stored, and the notice names why the chart is empty. Asking for
   * anything would move the bridge, so the held selection refuses every window that is not the saved one.
   */
  const holdEmptyChart = (stored: LastChartSelection): void => {
    liveSessionWindow = undefined;
    clearSavedBarsPicture();
    clearShownChart(resources.chart, session);
    targetSymbol.current = stored.symbol;
    loadingTimeframeRef.current = stored.timeframe;
    endHistoryWait(historyWaitSetters);
    setUnservedSavedChart(stored);
    emptyChartHeld = true;
  };

  /** Releases the held empty chart, so the next pick reads the session's own selection. */
  const releaseEmptyChart = (): void => {
    if (!emptyChartHeld) {
      return;
    }
    emptyChartHeld = false;
    targetSymbol.current = undefined;
    loadingTimeframeRef.current = undefined;
    setUnservedSavedChart(undefined);
  };

  /** Drops the watched window and the retry it scheduled. */
  const forgetWatch = (): void => {
    if (watch?.retryTimer !== undefined) {
      clearTimeout(watch.retryTimer);
    }
    watch = undefined;
  };

  /** Watches `window` as this session's own ask, from now on the pace its next ask waits. */
  const startWatch = (
    window: LastChartSelection,
    accountKey: string,
    epoch: symbol,
    seriesTimeframe: string | undefined,
  ): SavedWindowWatch => {
    forgetWatch();
    watch = {
      window,
      accountKey,
      epoch,
      seriesTimeframe,
      askedAtMs: Date.now(),
      retryTimer: undefined,
      awaitsHostWindow: false,
    };
    return watch;
  };

  /** Schedules the next ask for the watched window on the pace counted from its last ask. */
  const scheduleRetry = (target: SavedWindowWatch): void => {
    if (target.retryTimer !== undefined) {
      return;
    }
    const delayMs = Math.max(0, target.askedAtMs + INITIAL_HISTORY_SYNC_TIMEOUT_MS - Date.now());
    target.retryTimer = setTimeout(() => {
      target.retryTimer = undefined;
      void retrySavedWindow(target);
    }, delayMs);
  };

  /** True while the bridge names the series of the window this session watches, not another window's. */
  const matchesWatchedSeries = (
    target: SavedWindowWatch,
    symbol: string | undefined,
    timeframe: string | undefined,
  ): boolean => target.window.symbol === symbol && target.seriesTimeframe === timeframe;

  /** True when the live session showed the saved window: the host then reopens it on its own. */
  const liveSessionShowed = (saved: LastChartSelection, accountKey: string): boolean =>
    liveSessionWindow?.accountKey === accountKey &&
    liveSessionWindow.window.symbol === saved.symbol &&
    liveSessionWindow.window.timeframe === saved.timeframe;

  /** False once the host opened another window; a tick-built chart shows its symbol's MT5 window first. */
  const hostMayStillReopen = (saved: LastChartSelection): boolean => {
    const shown = currentShownWindow();
    return !shown || (shown.symbol === saved.symbol && isTickBuiltInterval(saved.timeframe));
  };

  const attemptSavedWindow = async (
    adapter: MarketAdapter,
    saved: LastChartSelection,
    accountKey: string,
    epoch: symbol,
  ): Promise<boolean> => {
    const attempt = startWatch(saved, accountKey, epoch, undefined);
    const listed = await brokerListsSymbol(saved.symbol);
    if (isStale(epoch)) {
      return false;
    }
    // A false answer also covers a failed or unanswered search, so it never proves the symbol gone.
    if (!listed) {
      setRetriedSavedSymbol(saved.symbol);
      scheduleRetry(attempt);
      return false;
    }
    attempt.askedAtMs = Date.now();
    attempt.seriesTimeframe = openSavedWindow(adapter, saved);
    return true;
  };

  const retrySavedWindow = async (target: SavedWindowWatch): Promise<void> => {
    const adapter = resources.adapterRef.current;
    if (isStale(target.epoch) || !adapter || run.bridgeState !== 'connected' || !state.connectedAccount) {
      return;
    }
    if (isSameChartSelection(target.window, currentShownWindow())) {
      return;
    }
    await attemptSavedWindow(adapter, target.window, target.accountKey, target.epoch);
  };

  /** Watches the window the host reopens as this session's own ask, so its failure is asked for again. */
  const watchHostReopenedWindow = (saved: LastChartSelection, accountKey: string, epoch: symbol): void => {
    const watched = startWatch(saved, accountKey, epoch, windowRequestOf(saved).timeframe);
    watched.awaitsHostWindow = true;
  };

  /** Returns whether the failed window is the watched one, which is asked for again. */
  const onWindowFailed = (symbol: string | undefined, timeframe: string | undefined): boolean => {
    const target = watch;
    if (target === undefined || !matchesWatchedSeries(target, symbol, timeframe)) {
      return false;
    }
    // Named for as long as the retries last: the notice keeps the words between one ask and the next.
    setRetriedSavedSymbol(target.window.symbol);
    scheduleRetry(target);
    return true;
  };

  const onWindowAccepted = (symbol: string | undefined, timeframe: string | undefined): void => {
    const target = watch;
    if (target !== undefined && matchesWatchedSeries(target, symbol, timeframe)) {
      // The retries are over, so the notice names no symbol again.
      endRetriedSymbol();
      forgetWatch();
      return;
    }
    // Nothing failed here, so the saved window is asked for at once rather than on the retry pace.
    if (target !== undefined && target.awaitsHostWindow) {
      void retrySavedWindow(target);
    }
  };

  /** Asks for the window the session starts on, which a session that waived the saved window still owes. */
  const askStartWindow = (adapter: MarketAdapter, startWindow: LastChartSelection | undefined): void => {
    if (startWindow) {
      requestWindow(adapter, startWindow);
      restoreStage = 'asked';
    }
  };

  /** A stored window naming both a symbol and an interval; `null` forwarded from the bridge is none. */
  const isValidStoredSelection = (stored: LastChartSelection | undefined): stored is LastChartSelection =>
    stored !== undefined &&
    typeof stored.symbol === 'string' &&
    stored.symbol.length > 0 &&
    typeof stored.timeframe === 'string' &&
    stored.timeframe.length > 0;

  const restoreSessionWindow = async (
    adapter: MarketAdapter,
    accountKey: string,
    supportedTimeframes: readonly string[] | undefined,
    startWindow: LastChartSelection | undefined,
  ): Promise<void> => {
    // A session that already decided only still owes the window it starts on.
    if (restoreStage === 'asked') {
      return;
    }
    if (restoreStage === 'waived') {
      askStartWindow(adapter, startWindow);
      return;
    }
    const epoch = sessionEpoch;
    restoreStage = 'asked';
    // A stored window naming no symbol or interval is no stored window: it must never lock the chart.
    const loaded = session.selection.load(accountKey);
    const stored = isValidStoredSelection(loaded) ? loaded : undefined;
    const saved = restorableSelection(stored, supportedTimeframes);
    const shown = currentShownWindow() ?? startWindow;
    // A saved timeframe the terminal does not offer is never asked for: the chart stays empty and stored.
    // A window already on screen was served, so it stays.
    if (stored && saved === undefined && !isSameChartSelection(stored, shown)) {
      holdEmptyChart(stored);
      return;
    }
    const hostReopens = saved !== undefined && liveSessionShowed(saved, accountKey) && hostMayStillReopen(saved);
    // What the live session showed decides this session only: no later restore may watch it again.
    liveSessionWindow = undefined;
    if (!saved || skipSavedWindow || isSameChartSelection(saved, shown)) {
      // The session owes no saved window, so only its own start window may still be asked for.
      restoreStage = 'waived';
      askStartWindow(adapter, startWindow);
      return;
    }
    if (hostReopens) {
      watchHostReopenedWindow(saved, accountKey, epoch);
      return;
    }
    // The window opens on its saved bars at once; its live bars replace the picture whole once they land.
    void savedBarsPicture.show(accountKey, saved, () => !isStale(epoch) && currentShownWindow() === undefined);
    const opened = await attemptSavedWindow(adapter, saved, accountKey, epoch);
    // A session that ended meanwhile took its restore with it.
    if (isStale(epoch) || opened) {
      return;
    }
    askStartWindow(adapter, startWindow);
  };

  // Applied once per session: on the first connected moment that account owns.
  const restoreForAccount = async (): Promise<void> => {
    const adapter = resources.adapterRef.current;
    const account = state.connectedAccount;
    if (run.disposed || run.bridgeState !== 'connected' || !adapter || !account) {
      return;
    }
    const accountKey = accountIdentityKey(account.accountLogin, account.brokerServer);
    if (!accountKey) {
      return;
    }
    await restoreSessionWindow(adapter, accountKey, state.supportedTimeframes, undefined);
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
  ): Promise<void> => {
    if (run.disposed || run.bridgeState !== 'connected') {
      return;
    }
    const accountKey = accountIdentityKey(start.account?.accountLogin, start.account?.brokerServer);
    if (!accountKey) {
      if (start.shownWindow) {
        requestWindow(adapter, start.shownWindow);
      }
      return;
    }
    await restoreSessionWindow(adapter, accountKey, start.supportedTimeframes, start.shownWindow);
  };

  /**
   * A session reset cancels this session's restore and decides what the next session
   * owes: every new session of the account asks for a saved window it does not show,
   * unless a protocol error ended the session that was asking for it, or the host
   * reopens the window the live session showed itself. Returns
   * whether the next session owes the saved window.
   */
  const resetForSession = (nextState: BridgeStatus['state'], sameBridgeIdentity: boolean): boolean => {
    const accountKey = accountIdentityKey(state.connectedAccount?.accountLogin, state.connectedAccount?.brokerServer);
    // The reset clears what the chart shows, so the live session's window is remembered while it still holds.
    if (run.bridgeState === 'connected') {
      const shown = liveShownWindow();
      liveSessionWindow = shown && accountKey ? { accountKey, window: shown } : undefined;
    }
    const saved = savedWindowFor(accountKey, state.supportedTimeframes);
    // Only an error that ends the live session while the saved window is asked for can be about that window.
    // A refused handshake or a busy port never reached it, so neither keeps the next session from asking.
    if (nextState === 'protocol_error' && run.bridgeState === 'connected' && watch?.seriesTimeframe !== undefined) {
      savedWindowRejected = true;
    }
    const hostReopens = Boolean(
      saved && accountKey && liveSessionShowed(saved, accountKey) && (nextState !== 'connected' || sameBridgeIdentity),
    );
    forgetWatch();
    endRetriedSymbol();
    releaseEmptyChart();
    clearSavedBarsPicture();
    sessionEpoch = Symbol('session');
    restoreStage = 'undecided';
    skipSavedWindow = savedWindowRejected;
    if (nextState === 'connected') {
      savedWindowRejected = false;
    }
    return Boolean(saved && !skipSavedWindow && !hostReopens);
  };

  const onUserPick = (): void => {
    // Released before the pick reads the session's selection, so the pick asks for its own window.
    clearSavedBarsPicture();
    releaseEmptyChart();
    forgetWatch();
    endRetriedSymbol();
    // A pick takes the session over: every restore in flight is stale and no restore starts after it.
    sessionEpoch = Symbol('session');
    restoreStage = 'asked';
  };

  const unsubscribeFromPicks = session.selection.subscribeToUserPicks(onUserPick);

  /** Releases the retry timer, the pick subscription and every restore still awaiting an answer. */
  const dispose = (): void => {
    unsubscribeFromPicks();
    forgetWatch();
    endRetriedSymbol();
    releaseEmptyChart();
    clearSavedBarsPicture();
    sessionEpoch = Symbol('session');
  };

  return {
    restoreForAccount,
    openStartWindow,
    resetForSession,
    onWindowFailed,
    onWindowAccepted,
    dispose,
  };
}
