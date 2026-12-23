import type { ChartToolHost } from '../../chart/engine/tools/toolContract';

/** The decimals the labels write prices at: the pane's own digits, or the price scale's. */
export function priceDigitsOf(host: ChartToolHost): number | undefined {
  return host.panes?.ownDigits() ?? host.barSeries.pricePrecision;
}
