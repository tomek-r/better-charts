import type { ChartToolHost } from '../../chart/engine/tools/toolContract';

/**
 * The broker's tick size of the symbol on screen, in price units, or undefined while it is unknown or is not
 * a positive finite number: no tick the broker names, so a caller falls back to a unit of the quote's last
 * decimal. The tick is what a price change counts in, and it may span more than one of those units.
 */
export function instrumentTickSizeOf(host: ChartToolHost): number | undefined {
  const tickSize = Number(host.currentMarket.instrument?.()?.tickSize);
  return Number.isFinite(tickSize) && tickSize > 0 ? tickSize : undefined;
}
