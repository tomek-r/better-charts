import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { useDelayedReveal } from '../../../shared/ui/animation/useDelayedReveal';
import { timeframeLabel } from '../../../shared/bridge/timeframes';
import { useBridgeSessionStores } from '../../bridge/BridgeSessionProvider';
import { useHistoryWaitSecondsLeft } from './historyWaitCountdown';

/** The notice shown while no history reader is bound to the live session, so no history can reach the chart. */
export const HISTORY_READER_MISSING_TEXT =
  'Chart history cannot load yet. Better Charts usually sets this up in MetaTrader 5 on its own. If this ' +
  'message stays, add BetterChartsHistoryReader to any chart in MetaTrader 5.';

/** The message shown while MT5 still owes a tick-built chart the raw ticks its bars are built from. */
const TICK_WAIT_TEXT =
  'MetaTrader 5 is still loading ticks for this chart. After MetaTrader 5 starts, this can take a minute or two.';

/** A tick read silent for this long is named in the notice; a read that settles at once never shows it. */
const TICK_WAIT_NOTICE_DELAY_MS = 5_000;

/** The countdown toward the EA's deadline while MT5 still owes the chart its first window. */
function countdownText(secondsLeft: number): string {
  return `Loading is taking longer than usual. Waiting ${secondsLeft} s. If no data arrives, switch to another symbol.`;
}

/** A wait's own words, unless the session has no reader to answer it and the reader is then what it names. */
function waitNoticeText(reason: string, readerMissing: boolean): string {
  return readerMissing ? HISTORY_READER_MISSING_TEXT : reason;
}

/**
 * Tells the user why the chart is still empty while MT5 synchronizes the requested series, and when it gave
 * up. One live region reports the wait at a time: the chart frame reads it over the chart, from a window-sized
 * pointer-transparent layer, and the full-window screen carries it inside its own content, where that layer's
 * blur would hide it. Either way the top bar, symbol search and timeframe buttons stay usable. A live session
 * whose history reader has not bound never answers the first window, so the countdown gives way to the message
 * that names the reader as the missing piece. A tick-built chart waits on after its first window lands, because
 * MT5 still owes it raw ticks: a tick read silent for five seconds is named in the notice, and the message
 * naming the reader stands in for that one too.
 */
export function HistoryWaitNotice() {
  const stores = useBridgeSessionStores();
  const { startedAtMs, unavailable, tickPickPending } = useStore(
    stores.market,
    useShallow((state) => ({
      startedAtMs: state.historyWaitStartedAtMs,
      unavailable: state.historyUnavailable,
      tickPickPending: state.tickPickPending,
    })),
  );
  const { connected, readerMissing } = useStore(
    stores.connection,
    useShallow((state) => ({
      connected: state.status.state === 'connected',
      readerMissing: state.status.state === 'connected' && state.status.historyReaderConnected === false,
    })),
  );
  const secondsLeft = useHistoryWaitSecondsLeft(startedAtMs);
  const tickWaitRevealed = useDelayedReveal(tickPickPending, TICK_WAIT_NOTICE_DELAY_MS);
  // No history wait is running once its window landed, so only the tick read still holds the chart empty.
  const tickWaitNoticeDue = tickWaitRevealed && connected && startedAtMs === undefined;
  let text: string | undefined;
  if (unavailable) {
    text = `No data received for ${unavailable.symbol} ${timeframeLabel(unavailable.timeframe)}. Switch to another symbol or try again later.`;
  } else if (secondsLeft !== undefined) {
    text = waitNoticeText(countdownText(secondsLeft), readerMissing);
  } else if (tickWaitNoticeDue) {
    text = waitNoticeText(TICK_WAIT_TEXT, readerMissing);
  }
  return (
    <div className="chart-wait-notice" role="status" aria-live="polite">
      {text}
    </div>
  );
}
