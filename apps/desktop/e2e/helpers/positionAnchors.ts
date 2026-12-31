/**
 * The anchors of a position as the position specs write them: a position is stored as four anchors, its
 * entry, its right edge, its stop and its target, in the order one press commits them. A stored record's
 * decimal prices and a placed tool's computed prices both spell that order out here, once.
 */

/** A position's entry, stop and target prices, in the unit the case at hand writes prices in. */
export interface PositionAnchorPrices<Price> {
  readonly entry: Price;
  readonly stop: Price;
  readonly target: Price;
}

/** One anchor of a position: the time it sits at and the price it holds. */
export interface PositionAnchorPoint<Price> {
  readonly timeMs: number;
  readonly price: Price;
}

/** The four anchors a position is stored as, in the order one press commits them. */
export function positionAnchors<Price>(
  entryTimeMs: number,
  rightEdgeTimeMs: number,
  prices: PositionAnchorPrices<Price>,
): PositionAnchorPoint<Price>[] {
  const entryAnchor = { timeMs: entryTimeMs, price: prices.entry };
  const rightEdgeAnchor = { timeMs: rightEdgeTimeMs, price: prices.entry };
  const stopAnchor = { timeMs: entryTimeMs, price: prices.stop };
  const targetAnchor = { timeMs: entryTimeMs, price: prices.target };
  return [entryAnchor, rightEdgeAnchor, stopAnchor, targetAnchor];
}
