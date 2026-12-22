import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { useDelayedReveal } from '../../../shared/ui/animation/useDelayedReveal';
import { BridgeRefusal } from '../../../shared/bridge/bridgeRefusal';
import { timeframeLabel } from '../../../shared/bridge/timeframes';
import { useBridgeSessionStores } from '../../bridge/BridgeSessionProvider';
import type { LastChartSelection } from '../../bridge/lastChartSelection/lastChartSelection';
import { useBridgeRefusal } from '../../bridge/useBridgeRefusal';

/** The notice shown once no history reader has stayed bound to the live session, so no history can reach the chart. */
export const HISTORY_READER_MISSING_TEXT =
  'Chart history cannot load yet. Better Charts usually sets this up in MetaTrader 5 on its own. If this ' +
  'message stays, add BetterChartsHistoryReader to any chart in MetaTrader 5.';

/** The message shown while MT5 still owes a tick-built chart the raw ticks its bars are built from. */
const TICK_WAIT_TEXT =
  'MetaTrader 5 is still loading ticks for this chart. After MetaTrader 5 starts, this can take a minute or two.';

/** A tick read silent for this long is named in the notice; a read that settles at once never shows it. */
const TICK_WAIT_NOTICE_DELAY_MS = 5_000;

/**
 * How long a missing history reader must stay missing before the notice names it: longer than the reader's
 * longest reconnect delay of 10 s, so a reader that is only between two connection attempts is never named.
 */
const READER_MISSING_NOTICE_DELAY_MS = 15_000;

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

/** A wait's own words, unless the missing reader has been named already and its message takes their place. */
function waitNoticeText(reason: string, readerMissingRevealed: boolean): string {
  return readerMissingRevealed ? HISTORY_READER_MISSING_TEXT : reason;
}

/**
 * Tells the user why the chart is still empty while MT5 synchronizes the requested series, and when it gave
 * up. One live region reports the wait at a time: the chart frame reads it over the chart, from a window-sized
 * pointer-transparent layer, and the full-window screen carries it inside its own content, where that layer's
 * blur would hide it. Either way the top bar, symbol search and timeframe buttons stay usable. A wait stays
 * silent while a history reader is bound; a reader missing for fifteen seconds — longer than its longest
 * reconnect delay, so a reader between two attempts is never named — is named as the missing piece while a wait
 * runs, because without one no candle can reach the chart. A tick-built chart waits on after its first window
 * lands, because MT5 still owes it raw ticks: a tick read silent for five seconds is named in the notice, unless
 * the reader is missing and not yet named — the loading screen already says it waits for the reader — and once
 * the reader is named its message stands in for that one too. A saved chart whose timeframe MetaTrader 5
 * does not offer is named ahead of every other wait, while the chart stays empty until the user picks a symbol.
 * While the saved window's restore keeps asking for its symbol, the notice names that symbol ahead of every
 * other wait, so it stays steady between the asks; once the reader is named, its message stands in for that
 * symbol too. An outdated history reader's refusal keeps the notice empty: its update notice names the cause,
 * and telling the user to add the reader would be wrong.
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
  const readerMissingRevealed = useDelayedReveal(readerMissing, READER_MISSING_NOTICE_DELAY_MS);
  const tickWaitRevealed = useDelayedReveal(tickPickPending, TICK_WAIT_NOTICE_DELAY_MS);
  // No history wait is running once its window landed, so only the tick read still holds the chart empty.
  const tickWaitNoticeDue =
    tickWaitRevealed && connected && startedAtMs === undefined && (!readerMissing || readerMissingRevealed);
  let text: string | undefined;
  if (refusal !== BridgeRefusal.ComponentOutdated) {
    if (unservedSavedChart !== undefined) {
      text = unservedSavedChartText(unservedSavedChart);
    } else if (retriedSavedSymbol !== undefined) {
      text = waitNoticeText(savedSymbolRetryText(retriedSavedSymbol), readerMissingRevealed);
    } else if (unavailable) {
      text = `No data received for ${unavailable.symbol} ${timeframeLabel(unavailable.timeframe)}. Switch to another symbol or try again later.`;
    } else if (readerMissingRevealed && startedAtMs !== undefined) {
      text = HISTORY_READER_MISSING_TEXT;
    } else if (tickWaitNoticeDue) {
      text = waitNoticeText(TICK_WAIT_TEXT, readerMissingRevealed);
    }
  }
  return (
    <div className="chart-wait-notice" role="status" aria-live="polite">
      {text}
    </div>
  );
}
