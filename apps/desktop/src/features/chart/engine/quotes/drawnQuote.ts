/**
 * The Bid, the Ask and the Last Price as a price axis shows them: a price each, and any of them
 * missing until the bridge sends it.
 */
export interface QuotePrices {
  readonly ask?: number;
  readonly bid?: number;
  readonly last?: number;
}

/** The price of a quote the newest candle ends on, and so the price the chart draws its close at. */
export type QuoteSide = 'bid' | 'last';

/** A price carried along by the move, or still missing. */
function shiftedPrice(price: number | undefined, shift: number): number | undefined {
  return price === undefined ? undefined : price + shift;
}

/**
 * The quote moved onto the drawn close: the price of `closeSide` sits exactly on that close and every
 * other price keeps its real distance from it. Without a drawn close or a price on the close side there
 * is nothing to move onto, so the quote is left as it came.
 *
 * A Heikin Ashi chart whose real prices are off the scale keeps the Heikin Ashi close there, so the Bid
 * moves onto that close and the Ask keeps the real spread above it; the last traded price keeps its own
 * distance from whichever side the candles end on.
 */
export function quoteMovedOntoClose(
  quote: Readonly<QuotePrices>,
  drawnClose: number | undefined,
  closeSide: QuoteSide,
): QuotePrices {
  const closePrice = quote[closeSide];
  if (drawnClose === undefined || closePrice === undefined) {
    return { ask: quote.ask, bid: quote.bid, last: quote.last };
  }
  const shift = drawnClose - closePrice;
  return {
    ask: shiftedPrice(quote.ask, shift),
    // The close side is written straight from the drawn close: adding the shift back can drift off it.
    bid: closeSide === 'bid' ? drawnClose : shiftedPrice(quote.bid, shift),
    last: closeSide === 'last' ? drawnClose : shiftedPrice(quote.last, shift),
  };
}
