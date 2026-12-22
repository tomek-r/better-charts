import {
  useBridgeConnectionSelector,
  useBridgeMarketSelector,
  useHasCandles,
  useSavedChartNamed,
} from './bridgeSelectors';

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
 * Whether the workspace has no chart to draw: without Tauri the bridge is unreachable, and without candles on a
 * bridge that has not connected there is nothing to draw yet.
 */
export function useChartCannotBeDrawn(): boolean {
  const { tauriAvailable, connected } = useConnectionReach();
  const hasCandles = useHasCandles();
  if (!tauriAvailable) {
    return true;
  }
  return !hasCandles && !connected;
}

/**
 * Whether the workspace is waiting for the chart's own market data: a pick or a restore in flight, or a connected
 * bridge whose first candles have not landed. Each part is its own primitive subscription, so a candle tick that
 * leaves the answer unchanged reaches no screen.
 */
export function useChartLoadingMarketData(): boolean {
  const { tauriAvailable, connected } = useConnectionReach();
  const symbolLoading = useBridgeMarketSelector((market) => market.symbolLoading);
  const savedChartNamed = useSavedChartNamed();
  const hasCandles = useHasCandles();
  // The opaque screen would cover the symbol search, so it leaves while the notice names the saved chart: the
  // user can then reach another symbol, whether its restore keeps asking or its timeframe is not offered.
  if (savedChartNamed) {
    return false;
  }
  return symbolLoading || (tauriAvailable && connected && !hasCandles);
}
