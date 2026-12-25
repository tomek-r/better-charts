import type { Candle } from '../../../shared/bridge/types';
import { HistoryViewportMode } from '../../chart/engine/bars/historyViewportMode';
import type { ChartController } from '../../chart/engine/surface/chartController';
import type { ChartBridge } from '../chartBridge';
import type { LastChartSelection } from '../lastChartSelection/lastChartSelection';
import { loadChartBars } from './savedBarsTransport';

/** Where the picture draws: the chart, the bridge serving its saved bars and the flag the market reads. */
interface SavedBarsPictureTarget {
  chart: { current: ChartController | null };
  chartBridge: ChartBridge;
  /** True exactly while the picture is what the chart draws, which the accepted window turns off. */
  savedBarsShown: () => boolean;
  setSavedBarsShown: (shown: boolean) => void;
}

/**
 * The picture an opening chart shows at once: the bars saved for the window it is about to be asked
 * for, drawn as a picture only, so nothing of the session is set from them. The window's live bars
 * replace it whole; every live reader stays away from it until they land.
 */
export function createSavedBarsPicture({
  chart,
  chartBridge,
  savedBarsShown,
  setSavedBarsShown,
}: SavedBarsPictureTarget) {
  /**
   * The saved bars of `window`, undefined when this host's cache cannot be read: the picture is only a
   * first draw, so the chart is then left to the live bars and the failure is reported once.
   */
  const loadSavedBars = async (
    accountKey: string,
    window: LastChartSelection,
  ): Promise<readonly Candle[] | undefined> => {
    try {
      const target = { accountKey, symbol: window.symbol, interval: window.timeframe };
      return await loadChartBars(chartBridge, target);
    } catch (error) {
      console.warn('Saved chart bars could not be loaded.', error);
      return undefined;
    }
  };

  /** Draws the saved bars as the picture while they are still wanted and the chart draws nothing yet. */
  const show = async (accountKey: string, window: LastChartSelection, isStillWanted: () => boolean): Promise<void> => {
    const bars = await loadSavedBars(accountKey, window);
    const controller = chart.current;
    if (!bars || bars.length === 0 || !isStillWanted() || !controller || controller.getData().length > 0) {
      return;
    }
    controller.setSymbol(window.symbol);
    controller.setPricePrecision(savedPriceDecimals(bars));
    controller.replaceHistory(bars, { timeframe: window.timeframe, viewportMode: HistoryViewportMode.Reset });
    controller.resetView();
    setSavedBarsShown(true);
  };

  /**
   * Empties the chart of the picture, as long as the picture is still what the chart draws: the window's live
   * bars turn the flag off as they replace it, so a picture they replaced is no longer this one's to clear.
   */
  const clear = (): void => {
    const controller = chart.current;
    if (!savedBarsShown() || !controller) {
      return;
    }
    controller.setSymbol('');
    controller.replaceHistory([], { viewportMode: HistoryViewportMode.Reset });
    setSavedBarsShown(false);
  };

  return { show, clear };
}

/** The most decimals any price of `bars` was saved with, so the scale and the OHLC line draw all of them. */
function savedPriceDecimals(bars: readonly Candle[]): number {
  const decimalsOf = (price: string): number => (price.split('.')[1] ?? '').length;
  return bars
    .flatMap(({ open, high, low, close }) => [open, high, low, close])
    .reduce((most, price) => Math.max(most, decimalsOf(price)), 0);
}
