import type { Candle } from '../../../shared/bridge/types';
import { validCandlesOf } from '../bridgePayloadNormalizers';
import type { ChartBridge } from '../chartBridge';

/** The account, symbol and timeframe a chart's cached bars belong to. */
export interface SavedBarsTarget {
  accountKey: string;
  symbol: string;
  interval: string;
}

/**
 * Saves a chart's bars under the target they belong to; the caller already limits how many it passes,
 * so their timestamps are only rounded to the host's whole milliseconds.
 */
export async function saveChartBars(
  chartBridge: ChartBridge,
  target: SavedBarsTarget,
  candles: readonly Candle[],
): Promise<void> {
  const bars = candles.map((candle) => ({ ...candle, timeMs: Math.round(candle.timeMs) }));
  await chartBridge.invoke('save_cached_bars', { ...target, bars });
}

/** The chart's cached bars for a target, empty when none were saved or they no longer match it. */
export async function loadChartBars(chartBridge: ChartBridge, target: SavedBarsTarget): Promise<readonly Candle[]> {
  const answer = await chartBridge.invoke<unknown>('load_cached_bars', { ...target });
  if (!Array.isArray(answer)) {
    return [];
  }
  return validCandlesOf(answer);
}
