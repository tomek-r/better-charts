import { isPositiveNumber, isWholeCount, stopLevelSide, targetLevelSide } from './positionLevels';
import type { LevelSide, PositionPrices } from './positionLevels';

/** The part of a bar an outcome reads: its high and its low. */
export type PriceBar = {
  readonly high: number;
  readonly low: number;
};

/** Reads the bar at a chart index; undefined where the chart holds no bar at that index. */
export type BarAt = (index: number) => PriceBar | undefined;

/** Where a position closes: the bar that first reaches its stop or its target, and the price it closes at. */
export type PositionClose = {
  readonly barIndex: number;
  readonly price: number;
};

/** The bars a position played out on: the bar its entry filled on and, once one is reached, its close. */
export type PositionOutcome = {
  readonly entryBarIndex: number;
  readonly close: PositionClose | undefined;
};

/** Whether a bar's range holds a price between its low and its high. */
function holdsPrice(bar: PriceBar, price: number): boolean {
  return bar.low <= price && price <= bar.high;
}

/** Whether a bar reaches a level lying on `levelSide` of the entry. */
function reachesLevel(bar: PriceBar, level: number, levelSide: LevelSide): boolean {
  return levelSide > 0 ? bar.high >= level : bar.low <= level;
}

/** The first bar whose range holds the entry price, or undefined where none does. */
function entryBarIn(prices: PositionPrices, fromBar: number, toBar: number, barAt: BarAt): number | undefined {
  for (let index = fromBar; index <= toBar; index += 1) {
    const bar = barAt(index);
    if (bar !== undefined && holdsPrice(bar, prices.entry)) {
      return index;
    }
  }
  return undefined;
}

/** The first bar reaching the stop or the target: a bar reaching both closes at the stop. */
function closeIn(prices: PositionPrices, fromBar: number, toBar: number, barAt: BarAt): PositionClose | undefined {
  const stopSide = stopLevelSide(prices.side);
  const targetSide = targetLevelSide(prices.side);
  for (let index = fromBar; index <= toBar; index += 1) {
    const bar = barAt(index);
    if (bar === undefined) {
      continue;
    }
    if (reachesLevel(bar, prices.stop, stopSide)) {
      return { barIndex: index, price: prices.stop };
    }
    if (reachesLevel(bar, prices.target, targetSide)) {
      return { barIndex: index, price: prices.target };
    }
  }
  return undefined;
}

/**
 * How a position plays out between its entry's bar and its right edge: the entry fills on the first bar whose
 * range holds the entry price, and the position closes on the first bar after it that reaches the stop or the
 * target. A position no bar fills, or whose fill leaves no room, has no outcome.
 */
export function positionOutcome(
  prices: PositionPrices,
  entryBarIndex: number,
  rightEdgeBarIndex: number,
  barAt: BarAt,
): PositionOutcome | undefined {
  if (![prices.entry, prices.stop, prices.target].every(isPositiveNumber)) {
    return undefined;
  }
  if (!isWholeCount(entryBarIndex) || !isWholeCount(rightEdgeBarIndex) || rightEdgeBarIndex <= entryBarIndex) {
    return undefined;
  }
  const filledOn = entryBarIn(prices, entryBarIndex, rightEdgeBarIndex - 1, barAt);
  if (filledOn === undefined) {
    return undefined;
  }
  return { entryBarIndex: filledOn, close: closeIn(prices, filledOn + 1, rightEdgeBarIndex, barAt) };
}
