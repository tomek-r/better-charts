import {
  marketHasCandles,
  useHasCandles,
  useSavedBarsShown,
  useTauriAvailable,
  useTickPickPending,
} from '../bridge/bridgeSelectors';
import { useEveryOpenChart } from '../open-charts/OpenChartsProvider';

export { useSavedBarsShown };

/** Candles on screen are the chart; a pick whose bars a tick interval reads is not one until its bars land. */
export function useChartDrawn(): boolean {
  const tauriAvailable = useTauriAvailable();
  const hasCandles = useHasCandles();
  const tickPickPending = useTickPickPending();
  return tauriAvailable && hasCandles && !tickPickPending;
}

/**
 * Whether no open chart is drawn: the header and the footer hide only while every open chart still waits to be
 * drawn, so one chart that draws keeps them while its neighbours load. With one chart it is this file's own
 * answer negated.
 */
export function useNoOpenChartDrawn(): boolean {
  const tauriAvailable = useTauriAvailable();
  const everyChartWaiting = useEveryOpenChart((market) => !marketHasCandles(market) || market.tickPickPending);
  return !tauriAvailable || everyChartWaiting;
}

/** Whether at least one open chart is showing its saved-bars picture while waiting for live data. */
export function useAnyOpenChartHasSavedBars(): boolean {
  const tauriAvailable = useTauriAvailable();
  const noneHasSavedBars = useEveryOpenChart((market) => !market.savedBarsShown);
  return tauriAvailable && !noneHasSavedBars;
}
