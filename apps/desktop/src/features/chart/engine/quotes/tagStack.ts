import type { QuoteSide } from './drawnQuote';

/**
 * Vertical placement of the price-axis tag stack: Ask, Bid, the countdown directly
 * under the Bid, and the chart's symbol under the countdown.
 *
 * Both primitives paint their own box, so each used to round its own centre. A
 * fractional spacing next to a whole-pixel box height left a one pixel gap or
 * overlap between neighbours that came and went as the price moved. The tops are
 * therefore derived here, once, from whole-pixel heights: a tag that touches its
 * neighbour starts exactly where the neighbour ends.
 */

/** Height of a primitive price-axis label, per 12px of font, in whole pixels. */
export const priceTagHeight = (fontSize: number) => Math.round(fontSize * (1 + 2 * ((2.5 + 2) / 12)));

/**
 * Half the shortfall when two tags would sit closer than one tag height, so
 * each moves away by the same amount. Zero once they are far enough apart,
 * which leaves a wide spread looking exactly like the native labels.
 */
export const priceTagOffset = (gap: number, height: number) => Math.max(0, height - Math.abs(gap)) / 2;

export interface TagStackTops {
  /** Whole-pixel top of each box; NaN while its price has no coordinate. */
  ask: number;
  bid: number;
  countdown: number;
  /** The symbol name tag, one whole box under the countdown; NaN while there is no Bid to follow. */
  symbol: number;
}

/**
 * Tops of the four tags from the axis coordinates of the Ask and Bid prices.
 * A tag stays on its own price unless it would overlap its neighbour; tags that
 * touch share one edge, so they are flush at any price and any pixel ratio.
 */
export function tagStackTops(askY: number | null, bidY: number | null, height: number): TagStackTops {
  const half = height / 2;
  const tops: TagStackTops = { ask: NaN, bid: NaN, countdown: NaN, symbol: NaN };
  if (bidY === null) {
    if (askY !== null) {
      tops.ask = Math.round(askY - half);
    }
    return tops;
  }
  if (askY === null) {
    tops.bid = Math.round(bidY - half);
  } else {
    const gap = bidY - askY;
    const offset = priceTagOffset(gap, height);
    tops.ask = Math.round(askY - offset - half);
    // Ask above Bid and within one tag height: the pair is restacked outwards, so
    // the Bid box starts where the Ask box ends.
    tops.bid = gap >= 0 && gap <= height ? tops.ask + height : Math.round(bidY + offset - half);
  }
  tops.countdown = tops.bid + height;
  tops.symbol = tops.countdown + height;
  return tops;
}

/** Axis coordinates of the three quote prices, and which of the Bid and the Last Price the countdown sits under. */
export interface QuoteTagCentres {
  readonly askY: number | null;
  readonly bidY: number | null;
  readonly lastY: number | null;
  readonly countdownUnder: QuoteSide;
}

/** Tops of the quote's price tags, the countdown and the symbol, with the Last Price tag among them. */
export interface QuoteTagTops extends TagStackTops {
  readonly last: number;
}

/** The three prices a quote tag stands for. */
type QuoteTag = 'ask' | QuoteSide;

/** A quote tag whose price has an axis coordinate, so it needs a box of its own. */
interface LocatedTag {
  readonly tag: QuoteTag;
  readonly y: number;
}

/** Whole-pixel top of each quote price tag. */
interface PriceTagTops {
  ask: number;
  bid: number;
  last: number;
}

/** Which of two tags sharing a coordinate ends up further out: the Last Price innermost, the Ask outermost. */
const TAG_OUTER_ORDER: Readonly<Record<QuoteTag, number>> = { last: 0, bid: 1, ask: 2 };

/**
 * Tops of the quote's tags from the axis coordinates of the Ask, the Bid and the Last Price.
 *
 * The tag the countdown hangs under — the Bid while it is drawn and asked for, otherwise the Last
 * Price — never moves: the newest candle ends on its price, so a box sliding off that price would
 * point at a price the market never traded. Its box stays on its price, the countdown hangs directly
 * under it, and every other tag is stacked flush against the box between it and the anchor.
 */
export function quoteTagTops(centres: QuoteTagCentres, height: number): QuoteTagTops {
  const lastY = centres.lastY;
  if (lastY === null) {
    return { ...tagStackTops(centres.askY, centres.bidY, height), last: NaN };
  }
  const anchor = quoteTagAnchor(centres, lastY);
  const anchorTop = tagTopOn(anchor.y, height);
  const countdown = anchorTop + height;
  const tops = stackPriceTags(quoteTagsOnAxis(centres), anchor, anchorTop, height);
  return {
    ask: tops.ask,
    bid: tops.bid,
    last: tops.last,
    countdown,
    symbol: symbolTagTop(countdown + height, tops, height),
  };
}

/** Whole-pixel top of a box centred on its price. */
function tagTopOn(y: number, height: number): number {
  return Math.round(y - height / 2);
}

/** The tag the countdown hangs under: the Bid while it is drawn and asked for, otherwise the Last Price. */
function quoteTagAnchor(centres: QuoteTagCentres, lastY: number): LocatedTag {
  if (centres.countdownUnder === 'bid' && centres.bidY !== null) {
    return { tag: 'bid', y: centres.bidY };
  }
  return { tag: 'last', y: lastY };
}

/** The quote tags whose price has an axis coordinate; a price with no coordinate gets no box. */
function quoteTagsOnAxis(centres: QuoteTagCentres): LocatedTag[] {
  const located: LocatedTag[] = [];
  if (centres.askY !== null) {
    located.push({ tag: 'ask', y: centres.askY });
  }
  if (centres.bidY !== null) {
    located.push({ tag: 'bid', y: centres.bidY });
  }
  if (centres.lastY !== null) {
    located.push({ tag: 'last', y: centres.lastY });
  }
  return located;
}

/** A tag sits above the anchor on a higher price; on the anchor's own coordinate the Last Price and the Ask do. */
function sitsAboveAnchor(tag: LocatedTag, anchor: LocatedTag): boolean {
  if (tag.y < anchor.y) {
    return true;
  }
  return tag.y === anchor.y && tag.tag !== 'bid';
}

/** Nearest to the anchor first, so every tag is stacked against the box it most crowds. */
function nearestToAnchor(anchor: LocatedTag, first: LocatedTag, second: LocatedTag): number {
  const distance = Math.abs(first.y - anchor.y) - Math.abs(second.y - anchor.y);
  return distance || TAG_OUTER_ORDER[first.tag] - TAG_OUTER_ORDER[second.tag];
}

/**
 * Tops of the three price tags: the anchor on its own price, and every other tag stacked flush
 * against the boxes between it and the anchor.
 */
function stackPriceTags(
  tags: readonly LocatedTag[],
  anchor: LocatedTag,
  anchorTop: number,
  height: number,
): PriceTagTops {
  const tops: PriceTagTops = { ask: NaN, bid: NaN, last: NaN };
  tops[anchor.tag] = anchorTop;
  const others = tags
    .filter((tag) => tag.tag !== anchor.tag)
    .sort((first, second) => nearestToAnchor(anchor, first, second));
  let ceiling = anchorTop;
  for (const tag of others.filter((tag) => sitsAboveAnchor(tag, anchor))) {
    ceiling = Math.min(tagTopOn(tag.y, height), ceiling - height);
    tops[tag.tag] = ceiling;
  }
  // The countdown box fills the space directly under the anchor, so nothing below it may enter that space.
  let floor = anchorTop + 2 * height;
  for (const tag of others.filter((tag) => !sitsAboveAnchor(tag, anchor))) {
    floor = Math.max(tagTopOn(tag.y, height), floor);
    tops[tag.tag] = floor;
    floor += height;
  }
  return tops;
}

/** The symbol tag sits one box under the countdown, pushed down past every price tag it would overlap. */
function symbolTagTop(underCountdown: number, priceTops: PriceTagTops, height: number): number {
  const boxTops = [priceTops.ask, priceTops.bid, priceTops.last]
    .filter(Number.isFinite)
    .sort((first, second) => first - second);
  let top = underCountdown;
  for (const boxTop of boxTops) {
    if (boxTop < top + height && boxTop + height > top) {
      top = boxTop + height;
    }
  }
  return top;
}
