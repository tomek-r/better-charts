import { useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { useDelayedReveal } from '../../../shared/ui/animation/useDelayedReveal';
import { BridgeRefusal } from '../../../shared/bridge/bridgeRefusal';
import { INITIAL_HISTORY_SYNC_TIMEOUT_MS } from '../../../shared/bridge/config';
import { timeframeLabel } from '../../../shared/bridge/timeframes';
import { useBridgeSessionStores } from '../../bridge/BridgeSessionProvider';
import type { LastChartSelection } from '../../bridge/lastChartSelection/lastChartSelection';
import { useBridgeRefusal } from '../../bridge/useBridgeRefusal';

/** The notice shown while no history reader is bound to the live session, so no history can reach the chart. */
export const HISTORY_READER_MISSING_TEXT =
  'Chart history cannot load yet. Better Charts usually sets this up in MetaTrader 5 on its own. If this ' +
  'message stays, add BetterChartsHistoryReader to any chart in MetaTrader 5.';

/** The message shown while MT5 still owes a tick-built chart the raw ticks its bars are built from. */
const TICK_WAIT_TEXT =
  'MetaTrader 5 is still loading ticks for this chart. After MetaTrader 5 starts, this can take a minute or two.';

/** A tick read silent for this long is named in the notice; a read that settles at once never shows it. */
const TICK_WAIT_NOTICE_DELAY_MS = 5_000;

/** A wait this long before the EA's synchronization deadline starts naming the missing history reader. */
const WAIT_NOTICE_LEAD_MS = 5_000;

/** How long into a wait the notice stays quiet: the deadline minus the lead it shows from. */
const HISTORY_WAIT_NOTICE_DELAY_MS = INITIAL_HISTORY_SYNC_TIMEOUT_MS - WAIT_NOTICE_LEAD_MS;

/** The message shown while the saved chart's symbol is asked for again, ahead of every other wait's. */
function savedSymbolRetryText(symbol: string): string {
  return (
    `MetaTrader 5 has no data for ${symbol} yet. The chart opens as soon as the data arrives. ` +
    'You can also switch to another symbol.'
  );
}

/** The message shown while the saved chart's timeframe is one MetaTrader 5 does not offer. */
function unservedSavedChartText(saved: LastChartSelection): string {
  return (
    `Your last chart, ${saved.symbol} ${timeframeLabel(saved.timeframe)}, cannot be opened: ` +
    'MetaTrader 5 does not offer this timeframe. Choose a symbol to open a chart.'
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
 * blur would hide it. Either way the top bar, symbol search and timeframe buttons stay usable. A wait stays
 * silent while a history reader is bound; five seconds in, the notice speaks only when no reader has bound,
 * naming the reader as the missing piece, because without one no candle can reach the chart. A tick-built
 * chart waits on after its first window lands, because MT5 still owes it raw ticks: a tick read silent for
 * five seconds is named in the notice, and the message naming the reader stands in for that one too. A saved
 * chart whose timeframe MetaTrader 5 does not offer is named ahead of every other wait, while the chart stays
 * empty until the user picks a symbol. While the saved window's restore keeps asking for its symbol, the notice
 * names that symbol ahead of every other wait, so it stays steady between the asks. An outdated history
 * reader's refusal keeps the notice empty: its update notice names the cause, and telling the user to add the
 * reader would be wrong.
 */
export function HistoryWaitNotice() {
  const stores = useBridgeSessionStores();
  const refusal = useBridgeRefusal();
  const { startedAtMs, unavailable, tickPickPending, retriedSavedSymbol, unservedSavedChart } = useStore(
    stores.market,
    useShallow((state) => ({
      startedAtMs: state.historyWaitStartedAtMs,
      unavailable: state.historyUnavailable,
      tickPickPending: state.tickPickPending,
      retriedSavedSymbol: state.retriedSavedSymbol,
      unservedSavedChart: state.unservedSavedChart,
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
  if (refusal !== BridgeRefusal.ComponentOutdated) {
    if (unservedSavedChart !== undefined) {
      text = unservedSavedChartText(unservedSavedChart);
    } else if (retriedSavedSymbol !== undefined) {
      text = waitNoticeText(savedSymbolRetryText(retriedSavedSymbol), readerMissing);
    } else if (unavailable) {
      text = `No data received for ${unavailable.symbol} ${timeframeLabel(unavailable.timeframe)}. Switch to another symbol or try again later.`;
    } else if (slowWaitRevealed && readerMissing) {
      text = HISTORY_READER_MISSING_TEXT;
    } else if (tickWaitNoticeDue) {
      text = waitNoticeText(TICK_WAIT_TEXT, readerMissing);
    }
  }
  return (
    <div className="chart-wait-notice" role="status" aria-live="polite">
      {text}
    </div>
  );
}
