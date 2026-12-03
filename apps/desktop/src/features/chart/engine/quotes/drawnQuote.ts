/** The Bid and Ask as a price axis shows them: a price each, and either one missing until the bridge sends it. */
export interface QuotePrices {
  readonly ask?: number;
  readonly bid?: number;
}

/**
 * The quote drawn on the close the price axis shows. A Heikin Ashi chart whose real prices are off the scale
 * keeps the Heikin Ashi close there, so the Bid moves onto that close and the Ask keeps the real spread above
 * it. Without a drawn close or a real Bid there is nothing to move onto, so the quote is left as it came.
 */
export function quoteOnDrawnClose(quote: Readonly<QuotePrices>, drawnClose: number | undefined): QuotePrices {
  if (drawnClose === undefined || quote.bid === undefined) {
    return { ask: quote.ask, bid: quote.bid };
  }
  const spread = quote.ask === undefined ? undefined : quote.ask - quote.bid;
  return { bid: drawnClose, ask: spread === undefined ? undefined : drawnClose + spread };
}
