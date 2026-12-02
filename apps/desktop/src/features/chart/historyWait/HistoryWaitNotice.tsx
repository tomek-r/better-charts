import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { timeframeLabel } from '../../../shared/bridge/timeframes';
import { useBridgeSessionStores } from '../../bridge/BridgeSessionProvider';
import { useHistoryWaitSecondsLeft } from './historyWaitCountdown';

/**
 * Tells the user why the chart is still empty while MT5 synchronizes the requested series, and when it gave
 * up. One live region reports the wait at a time: the chart frame reads it over the chart, from a window-sized
 * pointer-transparent layer, and the full-window screen carries it inside its own content, where that layer's
 * blur would hide it. Either way the top bar, symbol search and timeframe buttons stay usable.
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
  const secondsLeft = useHistoryWaitSecondsLeft(startedAtMs);
  let text: string | undefined;
  if (unavailable) {
    text = `No data received for ${unavailable.symbol} ${timeframeLabel(unavailable.timeframe)}. Switch to another symbol or try again later.`;
  } else if (secondsLeft !== undefined) {
    text = `Loading is taking longer than usual. Waiting ${secondsLeft} s. If no data arrives, switch to another symbol.`;
  }
  return (
    <div className="chart-wait-notice" role="status" aria-live="polite">
      {text}
    </div>
  );
}
