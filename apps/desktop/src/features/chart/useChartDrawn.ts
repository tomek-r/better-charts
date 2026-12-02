import { useHasCandles, useTauriAvailable, useTickPickPending } from '../bridge/bridgeSelectors';

/** Candles on screen are the chart; a pick whose bars a tick interval reads is not one until its bars land. */
export function useChartDrawn(): boolean {
  const tauriAvailable = useTauriAvailable();
  const hasCandles = useHasCandles();
  const tickPickPending = useTickPickPending();
  return tauriAvailable && hasCandles && !tickPickPending;
}
