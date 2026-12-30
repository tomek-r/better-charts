import { isTickBuiltInterval } from '../../../shared/bridge/chartIntervals';

/**
 * Which price a chart's tick-built intervals come from: tick, seconds and range bars, and the footprints drawn
 * from them, are each built from one price, so two charts of the same symbol can show different bars when one
 * reads the bid and the other the last trade.
 */
export type ChartPrice = 'mt5' | 'bid' | 'last';

/**
 * Following the symbol's chart mode is the default, because that is what MT5 itself does: a chart that pinned a
 * price would draw different bars from the same symbol in the terminal.
 */
export const DEFAULT_CHART_PRICE: ChartPrice = 'mt5';

/** The prices the Symbol tab offers, in the order it lists them. */
export const CHART_PRICE_OPTIONS: readonly { value: ChartPrice; label: string }[] = [
  { value: 'mt5', label: 'Follow MT5' },
  { value: 'bid', label: 'Bid' },
  { value: 'last', label: 'Last' },
];

/** Whether a stored or chosen value is a price this build can build bars from. */
export function isChartPrice(raw: unknown): raw is ChartPrice {
  return CHART_PRICE_OPTIONS.some((option) => option.value === raw);
}

/**
 * The price basis the host's tick read asks for, or `null` when the chart follows MT5: the host then reads the
 * symbol's chart mode and builds from whichever price that mode names, so the choice is not pinned here.
 */
export function priceBasisOf(price: ChartPrice): 'bid' | 'last' | null {
  if (price === 'mt5') {
    return null;
  }
  return price;
}

/**
 * Whether the chart's candles are built from the last traded price: a price the user pinned counts only on the
 * tick-built intervals this app builds itself, because a regular timeframe comes from MT5 already built from
 * the symbol's own chart mode.
 */
export function candlesFollowLast(
  price: ChartPrice,
  timeframe: string | undefined,
  symbolBasis: 'bid' | 'last' | null | undefined,
): boolean {
  const pinned = isTickBuiltInterval(timeframe) ? priceBasisOf(price) : null;
  return (pinned ?? symbolBasis) === 'last';
}
