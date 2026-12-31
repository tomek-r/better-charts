import { useBridgeChartState, useBridgeMarketSelector } from '../../bridge/bridgeSelectors';
import { candlesFollowLast } from './chartPrice';
import { useChartSettings } from './ChartSettingsProvider';

/**
 * Whether the chart's candles are built from the last traded price, which is what draws the last price line
 * while the setting follows MT5: a price the user pinned counts only on the tick-built intervals, while a
 * regular timeframe comes from MT5 already built from the symbol's chart mode.
 */
export function useCandlesFollowLast(): boolean {
  const { settings } = useChartSettings();
  const { symbol, timeframe } = useBridgeChartState();
  const symbolPriceBasis = useBridgeMarketSelector(({ instrument }) =>
    instrument?.symbol === symbol ? instrument?.priceBasis : undefined,
  );
  return candlesFollowLast(settings.chartPrice, timeframe, symbolPriceBasis);
}
