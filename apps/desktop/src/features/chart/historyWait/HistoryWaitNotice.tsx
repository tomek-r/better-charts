import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { timeframeLabel } from '../../../shared/bridge/timeframes';
import { useBridgeSessionStores } from '../../bridge/BridgeSessionProvider';
import { useHistoryWaitSecondsLeft } from './historyWaitCountdown';

/** The notice shown while no history reader is bound to the live session, so no history can reach the chart. */
export const HISTORY_READER_MISSING_TEXT =
  'The MT5 history reader is not connected. BetterChartsBridge opens BetterChartsHistoryReader on a chart of ' +
  'its own; if that chart is missing, attach BetterChartsHistoryReader to any chart in MT5.';

/** The countdown toward the EA's deadline while MT5 still owes the chart its first window. */
function countdownText(secondsLeft: number): string {
  return `Loading is taking longer than usual. Waiting ${secondsLeft} s. If no data arrives, switch to another symbol.`;
}

/**
 * Tells the user why the chart is still empty while MT5 synchronizes the requested series, and when it gave
 * up. One live region reports the wait at a time: the chart frame reads it over the chart, from a window-sized
 * pointer-transparent layer, and the full-window screen carries it inside its own content, where that layer's
 * blur would hide it. Either way the top bar, symbol search and timeframe buttons stay usable. A live session
 * whose history reader has not bound never answers the first window, so the countdown gives way to the message
 * that names the reader as the missing piece.
 */
export function HistoryWaitNotice() {
  const stores = useBridgeSessionStores();
  const { startedAtMs, unavailable } = useStore(
    stores.market,
    useShallow((state) => ({
      startedAtMs: state.historyWaitStartedAtMs,
      unavailable: state.historyUnavailable,
    })),
  );
  const readerMissing = useStore(
    stores.connection,
    (state) => state.status.state === 'connected' && state.status.historyReaderConnected === false,
  );
  const secondsLeft = useHistoryWaitSecondsLeft(startedAtMs);
  let text: string | undefined;
  if (unavailable) {
    text = `No data received for ${unavailable.symbol} ${timeframeLabel(unavailable.timeframe)}. Switch to another symbol or try again later.`;
  } else if (secondsLeft !== undefined) {
    text = readerMissing ? HISTORY_READER_MISSING_TEXT : countdownText(secondsLeft);
  }
  return (
    <div className="chart-wait-notice" role="status" aria-live="polite">
      {text}
    </div>
  );
}
