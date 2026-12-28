import type { Candle } from '../../../shared/bridge/types';
import { HistoryViewportMode } from '../../chart/engine/bars/historyViewportMode';
import type { ChartController } from '../../chart/engine/surface/chartController';
import type { ChartBridge } from '../chartBridge';
import { isSameChartSelection, type LastChartSelection } from '../lastChartSelection/lastChartSelection';
import { loadChartBars } from './savedBarsTransport';

/** Saved bars fetched ahead of a chart mounting so the picture paints synchronously on its first layout. */
export interface PreloadedSavedBars {
  readonly accountKey: string;
  readonly selection: LastChartSelection;
  readonly bars: readonly Candle[];
}

/** Where the picture draws: the chart, the bridge serving its saved bars and the flag the market reads. */
interface SavedBarsPictureTarget {
  chart: { current: ChartController | null };
  chartBridge: ChartBridge;
  /** True exactly while the picture is what the chart draws, which the accepted window turns off. */
  savedBarsShown: () => boolean;
  setSavedBarsShown: (shown: boolean) => void;
  /** Optional bars preloaded before the chart mounted, consumed once by the matching restore. */
  preloadedSavedBarsRef?: { current: PreloadedSavedBars | undefined };
}

/**
 * The saved bars of `window`, undefined when this host's cache cannot be read: the picture is only a
 * first draw, so the chart is then left to the live bars and the failure is reported once.
 */
export async function loadSavedBarsForWindow(
  chartBridge: ChartBridge,
  accountKey: string,
  window: LastChartSelection,
): Promise<readonly Candle[] | undefined> {
  try {
    const target = { accountKey, symbol: window.symbol, interval: window.timeframe };
    return await loadChartBars(chartBridge, target);
  } catch (error) {
    console.warn('Saved chart bars could not be loaded.', error);
    return undefined;
  }
}

/** Paints `bars` onto `controller` as a saved-bars picture and turns `savedBarsShown` on. */
export function paintSavedBarsPicture(
  controller: ChartController,
  window: LastChartSelection,
  bars: readonly Candle[],
  setSavedBarsShown: (shown: boolean) => void,
): void {
  controller.setSymbol(window.symbol);
  controller.setPricePrecision(savedPriceDecimals(bars));
  controller.replaceHistory(bars, { timeframe: window.timeframe, viewportMode: HistoryViewportMode.Reset });
  controller.resetView();
  setSavedBarsShown(true);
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
  preloadedSavedBarsRef,
}: SavedBarsPictureTarget) {
  /** Draws the saved bars as the picture while they are still wanted and the chart draws nothing yet. */
  const show = async (accountKey: string, window: LastChartSelection, isStillWanted: () => boolean): Promise<void> => {
    const preloaded = preloadedSavedBarsRef?.current;
    if (
      preloadedSavedBarsRef !== undefined &&
      preloaded !== undefined &&
      preloaded.accountKey === accountKey &&
      isSameChartSelection(preloaded.selection, window)
    ) {
      preloadedSavedBarsRef.current = undefined;
      const controller = chart.current;
      if (savedBarsShown() && controller !== null && controller.getData().length > 0) {
        return;
      }
      if (preloaded.bars.length > 0 && isStillWanted() && controller !== null && controller.getData().length === 0) {
        paintSavedBarsPicture(controller, window, preloaded.bars, setSavedBarsShown);
      }
      return;
    }
    const bars = await loadSavedBarsForWindow(chartBridge, accountKey, window);
    const controller = chart.current;
    if (!bars || bars.length === 0 || !isStillWanted() || !controller || controller.getData().length > 0) {
      return;
    }
    paintSavedBarsPicture(controller, window, bars, setSavedBarsShown);
  };

  /**
   * Empties the chart of the picture, as long as the picture is still what the chart draws: the window's live
   * bars turn the flag off as they replace it, so a picture they replaced is no longer this one's to clear.
   */
  const clear = (): void => {
    if (preloadedSavedBarsRef) {
      preloadedSavedBarsRef.current = undefined;
    }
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
