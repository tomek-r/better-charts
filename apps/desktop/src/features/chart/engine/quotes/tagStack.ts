import type { QuoteSide } from './drawnQuote';

/**
 * Vertical placement of the price-axis tag stack: the Ask, the Bid and the Last Price, the
 * countdown one whole box under the lowest price tag drawn on the pane, and the chart's symbol
 * one whole box under the countdown. The anchor tag keeps its own price while the other price
 * tags stack around it, and a tag whose box leaves the pane takes no room in the countdown's place.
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
  /** The symbol name tag, one whole box under the countdown; NaN while there is no anchor box to follow. */
  symbol: number;
}

/** Axis coordinates of the three quote prices, the tag that keeps its own price, and the pane height. */
export interface QuoteTagCentres {
  readonly askY: number | null;
  readonly bidY: number | null;
  readonly lastY: number | null;
  /** Which of the Bid and the Last Price keeps its own price while the other tags stack around it. */
  readonly anchorSide: QuoteSide;
  /** Height of the pane in CSS pixels, so a tag whose box leaves it takes no room in its stack. */
  readonly paneHeight: number;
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

/** Whole-pixel tops of the Ask and the Bid boxes when they are stacked as a pair. */
interface PairTops {
  readonly ask: number;
  readonly bid: number;
}

/** The price tags' tops and the anchor's top the countdown falls back to when no tag is on the pane. */
interface PriceStack {
  readonly tops: PriceTagTops;
  readonly anchorTop: number;
}

/** Which of two tags sharing a coordinate ends up further out: the Last Price innermost, the Ask outermost. */
const TAG_OUTER_ORDER: Readonly<Record<QuoteTag, number>> = { last: 0, bid: 1, ask: 2 };

/**
 * Tops of the quote's tags from the axis coordinates of the Ask, the Bid and the Last Price.
 *
 * When a Last Price tag is drawn, the anchor tag — the Bid while it is drawn and asked for,
 * otherwise the Last Price — keeps its own price: the newest candle ends on its price, so a box
 * sliding off that price would point at a price the market never traded. Every other price tag is
 * stacked flush against the boxes between it and the anchor. The countdown sits one whole box
 * under the lowest price tag whose box centre is on the pane, or under the anchor's box when none
 * is, and the symbol sits one whole box under the countdown.
 *
 * Without a Last Price the Ask and the Bid are stacked as a pair, and the countdown follows the
 * lowest of their boxes on the pane.
 */
export function quoteTagTops(centres: QuoteTagCentres, height: number): QuoteTagTops {
  const { tops, anchorTop } = priceTopsOf(centres, height);
  const countdown = countdownTop(tops, anchorTop, height, centres.paneHeight);
  return {
    ask: tops.ask,
    bid: tops.bid,
    last: tops.last,
    countdown,
    symbol: countdown + height,
  };
}

/** Whole-pixel top of a box centred on its price. */
function tagTopOn(y: number, height: number): number {
  return Math.round(y - height / 2);
}

/** The prices' tops and the anchor box, using the pair stack while there is no Last Price tag. */
function priceTopsOf(centres: QuoteTagCentres, height: number): PriceStack {
  if (centres.lastY === null) {
    const pair = pairPriceTops(centres.askY, centres.bidY, height);
    return { tops: { ask: pair.ask, bid: pair.bid, last: NaN }, anchorTop: pair.bid };
  }
  const anchor = quoteTagAnchor(centres, centres.lastY);
  const anchorTop = tagTopOn(anchor.y, height);
  const tops = stackPriceTags(quoteTagsOnAxis(centres), anchor, anchorTop, height);
  return { tops, anchorTop };
}

/** The tag that keeps its own price: the Bid while it is drawn and asked for, otherwise the Last Price. */
function quoteTagAnchor(centres: QuoteTagCentres, lastY: number): LocatedTag {
  if (centres.anchorSide === 'bid' && centres.bidY !== null) {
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
  // Nothing below the anchor enters its box, so the next lower tag is flush with it.
  let floor = anchorTop + height;
  for (const tag of others.filter((tag) => !sitsAboveAnchor(tag, anchor))) {
    floor = Math.max(tagTopOn(tag.y, height), floor);
    tops[tag.tag] = floor;
    floor += height;
  }
  return tops;
}

/**
 * Tops of the Ask and the Bid boxes from their axis coordinates. A tag stays on its own price
 * unless it would overlap its neighbour; the upper one moves up and the lower one down by the
 * same amount, touching, whichever side is on top.
 */
function pairPriceTops(askY: number | null, bidY: number | null, height: number): PairTops {
  const half = height / 2;
  if (askY === null || bidY === null) {
    return {
      ask: askY === null ? NaN : Math.round(askY - half),
      bid: bidY === null ? NaN : Math.round(bidY - half),
    };
  }
  const gap = bidY - askY;
  const offset = priceTagOffset(gap, height);
  if (gap >= 0) {
    const ask = Math.round(askY - offset - half);
    const bid = gap <= height ? ask + height : Math.round(bidY + offset - half);
    return { ask, bid };
  }
  const bid = Math.round(bidY - offset - half);
  const ask = -gap <= height ? bid + height : Math.round(askY + offset - half);
  return { ask, bid };
}

/** Whole-pixel top of the countdown box: one box under the lowest price tag on the pane, else under the anchor. */
function countdownTop(priceTops: PriceTagTops, anchorTop: number, height: number, paneHeight: number): number {
  if (!Number.isFinite(anchorTop)) {
    return NaN;
  }
  const onPane = [priceTops.ask, priceTops.bid, priceTops.last].filter((top) =>
    boxCentreOnPane(top, height, paneHeight),
  );
  if (onPane.length === 0) {
    return anchorTop + height;
  }
  return Math.max(...onPane) + height;
}

/** Whether a box whose centre is `top + height / 2` lies on the pane. */
function boxCentreOnPane(top: number, height: number, paneHeight: number): boolean {
  const centre = top + height / 2;
  return Number.isFinite(centre) && centre >= 0 && centre <= paneHeight;
}
