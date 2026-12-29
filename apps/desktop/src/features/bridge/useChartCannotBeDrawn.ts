import {
  marketHasCandles,
  useBridgeConnectionSelector,
  useBridgeMarketSelector,
  useHasCandles,
  useSavedBarsShown,
  useSavedChartNamed,
} from './bridgeSelectors';
import { useEveryOpenChart, type ChartMarketState } from '../open-charts/OpenChartsProvider';

/**
 * What both waits below read from the connection: without Tauri the bridge is unreachable, and only a connected
 * bridge has candles on the way. Its own primitive subscription, so a heartbeat — which replaces the status object
 * every time — reaches no screen.
 */
function useConnectionReach(): { tauriAvailable: boolean; connected: boolean } {
  return useBridgeConnectionSelector(({ status, tauriAvailable }) => ({
    tauriAvailable,
    connected: status.state === 'connected',
  }));
}

/**
 * Whether the workspace has no chart to draw: without Tauri the bridge is unreachable, and while no open chart has
 * candles on a bridge that has not connected there is nothing to draw yet. The window's own answer, so one chart
 * that draws leaves the window uncovered while another still waits.
 */
export function useChartCannotBeDrawn(): boolean {
  const { tauriAvailable, connected } = useConnectionReach();
  const everyChartEmpty = useEveryOpenChart((market) => !marketHasCandles(market));
  if (!tauriAvailable) {
    return true;
  }
  return everyChartEmpty && !connected;
}

/**
 * Whether the workspace is waiting for the chart's own market data: a pick or a restore in flight, or a connected
 * bridge whose first candles have not landed. Each part is its own primitive subscription, so a candle tick that
 * leaves the answer unchanged reaches no screen.
 */
export function useChartLoadingMarketData(): boolean {
  const { tauriAvailable, connected } = useConnectionReach();
  const symbolLoading = useBridgeMarketSelector((market) => market.symbolLoading);
  const savedBarsShown = useSavedBarsShown();
  const savedChartNamed = useSavedChartNamed();
  const hasCandles = useHasCandles();
  const chartError = useBridgeMarketSelector((market) => market.chartError);
  // The opaque screen would cover the symbol search, so it leaves while the notice names the saved chart: the
  // user can then reach another symbol, whether its restore keeps asking or its timeframe is not offered.
  // Saved bars are a picture, so a chart that shows them waits for no live data.
  if (savedChartNamed || savedBarsShown) {
    return false;
  }
  return symbolLoading || (tauriAvailable && connected && !hasCandles && chartError === undefined);
}

/** Whether one chart still waits for its market data, read from that chart's own market state. */
function marketWaitsForData(market: ChartMarketState, connectedBridge: boolean): boolean {
  // The opaque screen leaves while the notice names the saved chart, so its symbol search stays reachable,
  // and a chart showing saved bars waits for no live data.
  if (market.savedBarsShown || market.retriedSavedSymbol !== undefined || market.unservedSavedChart !== undefined) {
    return false;
  }
  return market.symbolLoading || (connectedBridge && !marketHasCandles(market) && market.chartError === undefined);
}

/**
 * Whether every open chart still waits for its own market data: the full-window loading screen covers the window
 * only while no open chart has anything to draw, so one chart that landed leaves the wait to the panes.
 */
export function useEveryChartLoadingMarketData(): boolean {
  const { tauriAvailable, connected } = useConnectionReach();
  const connectedBridge = tauriAvailable && connected;
  return useEveryOpenChart((market) => marketWaitsForData(market, connectedBridge));
}

/** One chart's own load, and whether that chart's pane has to say it. */
export interface ChartLoadWait {
  /** Whether this chart still waits for its market data. */
  readonly loading: boolean;
  /** Whether this chart says that wait itself, the full-window screens saying nothing of it. */
  readonly saidByPane: boolean;
}

/**
 * This chart's own wait, read inside its own scope: the full-window screens say a load while no open chart has
 * anything to draw, so only a chart that still waits while those screens stand elsewhere says its wait itself,
 * and a window with one chart leaves every wait to the screens exactly as before.
 */
export function useChartLoadWait(): ChartLoadWait {
  const loading = useChartLoadingMarketData();
  const noChartToDraw = useChartCannotBeDrawn();
  const everyChartLoading = useEveryChartLoadingMarketData();
  return { loading, saidByPane: loading && !noChartToDraw && !everyChartLoading };
}
