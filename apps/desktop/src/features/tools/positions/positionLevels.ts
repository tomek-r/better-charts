/** A drawing's side: a long position gains as the price rises, a short one as the price falls. */
export type PositionSide = 'long' | 'short';

/** A position's side and its three prices: where it opens, where it gives up and where it takes profit. */
export type PositionPrices = {
  readonly side: PositionSide;
  readonly entry: number;
  readonly stop: number;
  readonly target: number;
};

/** Which side of the entry a level must stay on: +1 above the entry, −1 below it. */
export type LevelSide = 1 | -1;

/** Share of the visible price range a new position's stop and its target sit away from its entry. */
const NEW_LEVEL_RANGE_SHARE = 0.2;

/** Share of the visible bars a new position's right edge lies right of its entry. */
const NEW_RIGHT_EDGE_BAR_SHARE = 0.15;

/** Fewest bars a new position's right edge lies right of its entry. */
const NEW_RIGHT_EDGE_MIN_BARS = 3;

/** Whether a value the position math reads is usable: finite and above zero. */
export function isPositiveNumber(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

/** Whether a value counts bars: a whole number at or above zero. */
export function isWholeCount(value: number): boolean {
  return Number.isInteger(value) && value >= 0;
}

/** How many ticks of `tickSize` a price sits on once rounded to the nearest one. */
function tickSteps(price: number, tickSize: number): number | undefined {
  if (!isPositiveNumber(price) || !isPositiveNumber(tickSize)) {
    return undefined;
  }
  const steps = Math.round(price / tickSize);
  return Number.isFinite(steps) ? steps : undefined;
}

/** The price a whole number of ticks sits at, when that is a price above zero. */
function priceAtSteps(steps: number, tickSize: number): number | undefined {
  const price = steps * tickSize;
  return isPositiveNumber(price) ? price : undefined;
}

/** A price rounded to the nearest tick. */
export function roundToTick(price: number, tickSize: number): number | undefined {
  const steps = tickSteps(price, tickSize);
  return steps === undefined ? undefined : priceAtSteps(steps, tickSize);
}

/** The side of the entry a stop lies on: below it for a long, above it for a short. */
export function stopLevelSide(side: PositionSide): LevelSide {
  return side === 'long' ? -1 : 1;
}

/** The side of the entry a target lies on: above it for a long, below it for a short. */
export function targetLevelSide(side: PositionSide): LevelSide {
  return side === 'long' ? 1 : -1;
}

/** Tick counts pushed to at least one tick from `entrySteps` on `levelSide`. */
function stepsHeldFrom(steps: number, entrySteps: number, levelSide: LevelSide): number {
  const nearestAllowed = entrySteps + levelSide;
  return levelSide > 0 ? Math.max(steps, nearestAllowed) : Math.min(steps, nearestAllowed);
}

/** A level rounded to a tick and held at least one tick from the entry on its own side of it. */
function heldLevel(entry: number, level: number, levelSide: LevelSide, tickSize: number): number | undefined {
  const entrySteps = tickSteps(entry, tickSize);
  const levelSteps = tickSteps(level, tickSize);
  if (entrySteps === undefined || levelSteps === undefined) {
    return undefined;
  }
  return priceAtSteps(stepsHeldFrom(levelSteps, entrySteps, levelSide), tickSize);
}

/** A stop rounded to a tick and held at least one tick from the entry on its own side of it. */
export function holdStop(side: PositionSide, entry: number, stop: number, tickSize: number): number | undefined {
  return heldLevel(entry, stop, stopLevelSide(side), tickSize);
}

/** A target rounded to a tick and held at least one tick from the entry on its own side of it. */
export function holdTarget(side: PositionSide, entry: number, target: number, tickSize: number): number | undefined {
  return heldLevel(entry, target, targetLevelSide(side), tickSize);
}

/** An entry rounded to a tick and held at least one tick inside the stop and the target. */
export function holdEntry(
  side: PositionSide,
  entry: number,
  stop: number,
  target: number,
  tickSize: number,
): number | undefined {
  const entrySteps = tickSteps(entry, tickSize);
  const stopSteps = tickSteps(stop, tickSize);
  const targetSteps = tickSteps(target, tickSize);
  if (entrySteps === undefined || stopSteps === undefined || targetSteps === undefined) {
    return undefined;
  }
  const lowestSteps = side === 'long' ? stopSteps : targetSteps;
  const highestSteps = side === 'long' ? targetSteps : stopSteps;
  const lowestAllowed = lowestSteps + 1;
  const highestAllowed = highestSteps - 1;
  if (lowestAllowed > highestAllowed) {
    return undefined;
  }
  return priceAtSteps(Math.min(Math.max(entrySteps, lowestAllowed), highestAllowed), tickSize);
}

/**
 * A new position's first prices: the entry on a tick, and the stop and target each 20% of the visible price
 * range away from it, never closer than one tick.
 */
export function newPositionPrices(
  side: PositionSide,
  entry: number,
  visiblePriceRange: number,
  tickSize: number,
): PositionPrices | undefined {
  const entrySteps = tickSteps(entry, tickSize);
  if (entrySteps === undefined || !isPositiveNumber(visiblePriceRange)) {
    return undefined;
  }
  const levelSteps = Math.max(1, Math.round((visiblePriceRange * NEW_LEVEL_RANGE_SHARE) / tickSize));
  const entryPrice = priceAtSteps(entrySteps, tickSize);
  const stop = priceAtSteps(entrySteps + stopLevelSide(side) * levelSteps, tickSize);
  const target = priceAtSteps(entrySteps + targetLevelSide(side) * levelSteps, tickSize);
  if (entryPrice === undefined || stop === undefined || target === undefined) {
    return undefined;
  }
  return { side, entry: entryPrice, stop, target };
}

/** The bar index a new position's right edge sits on: `max(3, round(0.15 * visible bars))` bars right of it. */
export function newPositionRightEdge(entryBarIndex: number, visibleBarCount: number): number | undefined {
  if (!isWholeCount(entryBarIndex) || !isWholeCount(visibleBarCount) || visibleBarCount < 1) {
    return undefined;
  }
  const barsRight = Math.max(NEW_RIGHT_EDGE_MIN_BARS, Math.round(visibleBarCount * NEW_RIGHT_EDGE_BAR_SHARE));
  return entryBarIndex + barsRight;
}

/** How many times over a position's target pays for its stop: |entry − target| / |entry − stop|. */
export function rewardRiskRatio(entry: number, stop: number, target: number): number | undefined {
  if (![entry, stop, target].every(isPositiveNumber)) {
    return undefined;
  }
  const risk = Math.abs(entry - stop);
  return isPositiveNumber(risk) ? Math.abs(entry - target) / risk : undefined;
}

/** How far a level lies from the entry, in percent of the entry price. */
export function levelPercent(entry: number, level: number): number | undefined {
  if (!isPositiveNumber(entry) || !isPositiveNumber(level)) {
    return undefined;
  }
  return (Math.abs(level - entry) / entry) * 100;
}
