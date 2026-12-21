import { useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { useDelayedReveal } from '../../../shared/ui/animation/useDelayedReveal';
import { INITIAL_HISTORY_SYNC_TIMEOUT_MS } from '../../../shared/bridge/config';
import { timeframeLabel } from '../../../shared/bridge/timeframes';
import { useBridgeSessionStores } from '../../bridge/BridgeSessionProvider';

/** The notice shown while no history reader is bound to the live session, so no history can reach the chart. */
export const HISTORY_READER_MISSING_TEXT =
  'Chart history cannot load yet. Better Charts usually sets this up in MetaTrader 5 on its own. If this ' +
  'message stays, add BetterChartsHistoryReader to any chart in MetaTrader 5.';

/** The message shown while MT5 still owes a tick-built chart the raw ticks its bars are built from. */
const TICK_WAIT_TEXT =
  'MetaTrader 5 is still loading ticks for this chart. After MetaTrader 5 starts, this can take a minute or two.';

/** A tick read silent for this long is named in the notice; a read that settles at once never shows it. */
const TICK_WAIT_NOTICE_DELAY_MS = 5_000;

/** The wait notice appears this long before the EA's synchronization deadline. */
const WAIT_NOTICE_LEAD_MS = 5_000;

/** How long into a wait the notice stays quiet: the deadline minus the lead it shows from. */
const HISTORY_WAIT_NOTICE_DELAY_MS = INITIAL_HISTORY_SYNC_TIMEOUT_MS - WAIT_NOTICE_LEAD_MS;

/** The message shown while MT5 still owes the chart the first window it asked for. */
const SLOW_WAIT_TEXT = 'Loading is taking longer than usual. You can switch to another symbol.';

/** The message shown while the saved chart's symbol is asked for again, ahead of every other wait's. */
function savedSymbolRetryText(symbol: string): string {
  return (
    `MetaTrader 5 has no data for ${symbol} yet. The chart opens as soon as the data arrives. ` +
    'You can also switch to another symbol.'
  );
}

/** A wait's own words, unless the session has no reader to answer it and the reader is then what it names. */
function waitNoticeText(reason: string, readerMissing: boolean): string {
  return readerMissing ? HISTORY_READER_MISSING_TEXT : reason;
}

/**
 * Whether the wait that started at `startedAtMs` has held for the slow-wait delay: the reveal records the
 * startedAtMs its timer fired for, so a wait that replaced another — a newly picked symbol — starts its own five
 * seconds instead of inheriting the one it replaced.
 */
function useSlowWaitRevealed(startedAtMs: number | undefined): boolean {
  const [revealedAtMs, setRevealedAtMs] = useState<number | undefined>(undefined);
  useEffect(() => {
    if (startedAtMs === undefined) {
      return;
    }
    const timer = setTimeout(() => setRevealedAtMs(startedAtMs), HISTORY_WAIT_NOTICE_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [startedAtMs]);
  return startedAtMs !== undefined && revealedAtMs === startedAtMs;
}

/**
 * Tells the user why the chart is still empty while MT5 synchronizes the requested series, and when it gave
 * up. One live region reports the wait at a time: the chart frame reads it over the chart, from a window-sized
 * pointer-transparent layer, and the full-window screen carries it inside its own content, where that layer's
 * blur would hide it. Either way the top bar, symbol search and timeframe buttons stay usable. A live session
 * whose history reader has not bound never answers the first window, so the wait's words give way to the message
 * that names the reader as the missing piece. A tick-built chart waits on after its first window lands, because
 * MT5 still owes it raw ticks: a tick read silent for five seconds is named in the notice, and the message
 * naming the reader stands in for that one too. While the saved window's restore keeps asking for its symbol,
 * the notice names that symbol ahead of every other wait, so it stays steady between the asks.
 */
export function HistoryWaitNotice() {
  const stores = useBridgeSessionStores();
  const { startedAtMs, unavailable, tickPickPending, retriedSavedSymbol } = useStore(
    stores.market,
    useShallow((state) => ({
      startedAtMs: state.historyWaitStartedAtMs,
      unavailable: state.historyUnavailable,
      tickPickPending: state.tickPickPending,
      retriedSavedSymbol: state.retriedSavedSymbol,
    })),
  );
  const { connected, readerMissing } = useStore(
    stores.connection,
    useShallow((state) => ({
      connected: state.status.state === 'connected',
      readerMissing: state.status.state === 'connected' && state.status.historyReaderConnected === false,
    })),
  );
  const slowWaitRevealed = useSlowWaitRevealed(startedAtMs);
  const tickWaitRevealed = useDelayedReveal(tickPickPending, TICK_WAIT_NOTICE_DELAY_MS);
  // No history wait is running once its window landed, so only the tick read still holds the chart empty.
  const tickWaitNoticeDue = tickWaitRevealed && connected && startedAtMs === undefined;
  let text: string | undefined;
  if (retriedSavedSymbol !== undefined) {
    text = waitNoticeText(savedSymbolRetryText(retriedSavedSymbol), readerMissing);
  } else if (unavailable) {
    text = `No data received for ${unavailable.symbol} ${timeframeLabel(unavailable.timeframe)}. Switch to another symbol or try again later.`;
  } else if (slowWaitRevealed) {
    text = waitNoticeText(SLOW_WAIT_TEXT, readerMissing);
  } else if (tickWaitNoticeDue) {
    text = waitNoticeText(TICK_WAIT_TEXT, readerMissing);
  }
  return (
    <div className="chart-wait-notice" role="status" aria-live="polite">
      {text}
    </div>
  );
}
