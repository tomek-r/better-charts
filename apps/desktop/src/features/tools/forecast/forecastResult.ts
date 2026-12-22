import type { BarAt, PriceBar } from '../positions/positionOutcome';

/**
 * Whether a position forecast came true, read from the chart's bars by index and never stored: the bar at the
 * forecast's own slot reaches the forecast price with its high when the forecast calls the price up, and with
 * its low when it calls it down. A slot before the loaded history is unknown, a slot the bars have not reached
 * yet is waiting, and a slot that reached nothing stays waiting while it is the newest bar and else failed.
 */

/** Whether a forecast calls the price up or down from its source to its forecast price. */
export type ForecastDirection = 'up' | 'down';

/** How a forecast stands against the bars that have printed since its source. */
export type ForecastOutcome = 'success' | 'failure' | 'waiting' | 'unknown';

/** A forecast as the bars read it: the bar slot it targets, its price and the way it calls the price. */
export interface ForecastTarget {
  readonly barIndex: number;
  readonly price: number;
  readonly direction: ForecastDirection;
}

/** The direction a forecast calls: up when its forecast price sits above its source price, else down. */
export function forecastDirectionOf(sourcePrice: number, forecastPrice: number): ForecastDirection {
  return forecastPrice > sourcePrice ? 'up' : 'down';
}

/** Whether a forecast came true, waiting, failed or cannot be known yet, read from the bars by chart index. */
export function forecastOutcomeOf(target: ForecastTarget, newestBarIndex: number, barAt: BarAt): ForecastOutcome {
  if (target.barIndex < 0) {
    return 'unknown';
  }
  const bar = barAt(target.barIndex);
  if (bar === undefined) {
    return 'waiting';
  }
  if (reachesForecastPrice(bar, target)) {
    return 'success';
  }
  return target.barIndex < newestBarIndex ? 'failure' : 'waiting';
}

/** Whether a bar's range reaches the forecast price in the direction the forecast calls. */
function reachesForecastPrice(bar: PriceBar, target: ForecastTarget): boolean {
  return target.direction === 'up' ? bar.high >= target.price : bar.low <= target.price;
}

/** The bar reader a forecast's outcome reads the chart's bars through, by chart index. */
export function barAtOf(bars: readonly PriceBar[]): BarAt {
  return (index) => bars[index];
}
