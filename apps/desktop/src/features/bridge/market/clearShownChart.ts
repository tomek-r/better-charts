import type { MarketSnapshot } from '../../../shared/bridge/types';
import { HistoryViewportMode } from '../../chart/engine/bars/historyViewportMode';
import type { BridgeSessionState } from '../bridgeSession';
import type { BridgeMarketResources } from './bridgeMarketRuntime';

/** The window of a chart that shows no symbol: no selection and no candle. */
const EMPTY_WINDOW: MarketSnapshot = { complete: false, candles: [] };

/** What emptying the chart reads and writes in the session. */
type ClearedChartSession = Pick<
  BridgeSessionState,
  | 'dataKeyRef'
  | 'currentSymbol'
  | 'currentTimeframe'
  | 'latestCandleRef'
  | 'setLatestCandle'
  | 'setSavedBarsShown'
  | 'setSnapshot'
  | 'setInstrument'
  | 'setQuote'
>;

/**
 * Puts the chart away, so nothing of a symbol the user did not choose stays on screen: no bars, no
 * quote, no header and no candle for a live bar to build on.
 */
export function clearShownChart(chart: BridgeMarketResources['chart'], session: ClearedChartSession): void {
  const {
    dataKeyRef,
    currentSymbol,
    currentTimeframe,
    latestCandleRef,
    setLatestCandle,
    setSavedBarsShown,
    setSnapshot,
    setInstrument,
    setQuote,
  } = session;
  dataKeyRef.current = '';
  currentSymbol.current = undefined;
  currentTimeframe.current = undefined;
  latestCandleRef.current = undefined;
  setLatestCandle(undefined);
  setSnapshot(EMPTY_WINDOW);
  setInstrument(undefined);
  setQuote(undefined);
  // An emptied chart shows no picture either, so the saved bars it drew are off the screen too.
  setSavedBarsShown(false);
  const controller = chart.current;
  if (!controller) {
    return;
  }
  controller.setSymbol('');
  controller.replaceHistory([], { viewportMode: HistoryViewportMode.Reset });
}
