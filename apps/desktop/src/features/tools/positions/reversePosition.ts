import type { ChartDrawingPoint, ChartDrawingRecord } from '../../chart/engine/drawings/drawingRecord';

/** Where a position keeps the anchors a reversal reads: its entry, its stop and its target. */
const ENTRY_POINT = 0;
const STOP_POINT = 2;
const TARGET_POINT = 3;

/** How many anchors a position is stored as: its entry, its right edge, its stop and its target. */
const POSITION_POINT_COUNT = 4;

/** Decimal price text: whole digits and an optional fraction, the shape a stored price has. */
const DECIMAL_PRICE_TEXT = /^(\d+)(?:\.(\d+))?$/;

/** The fewest digits decimal price text holds above its point, so a price below one reads `0.5`. */
const MIN_WHOLE_DIGITS = 1;

/** A stored price split at its point: the whole digits and the fraction digits that follow them. */
interface DecimalPrice {
  readonly whole: string;
  readonly fraction: string;
}

/** A position's three prices as whole units of the most decimal places any of them is written with. */
interface PositionUnits {
  readonly decimals: number;
  readonly entry: number;
  readonly stop: number;
  readonly target: number;
}

/** A stored price read from its text, or undefined while the text names no plain decimal price. */
function decimalPriceOf(priceText: string | null): DecimalPrice | undefined {
  if (priceText === null) {
    return undefined;
  }
  const match = DECIMAL_PRICE_TEXT.exec(priceText);
  if (match === null) {
    return undefined;
  }
  return { whole: match[1] ?? '', fraction: match[2] ?? '' };
}

/** A price as whole units of `decimals` decimal places, or undefined while they are too large to count. */
function unitsOf(price: DecimalPrice, decimals: number): number | undefined {
  const units = Number(`${price.whole}${price.fraction.padEnd(decimals, '0')}`);
  return Number.isSafeInteger(units) ? units : undefined;
}

/**
 * A position's entry, stop and target in whole units of the most decimal places any of their texts is
 * written with, so a level half a tick away subtracts as exactly as one a whole tick away. Undefined while
 * a price is missing, is no decimal price, or carries more digits than a number counts exactly.
 */
function positionUnitsOf(points: readonly ChartDrawingPoint[]): PositionUnits | undefined {
  const entry = decimalPriceOf(points[ENTRY_POINT]?.price ?? null);
  const stop = decimalPriceOf(points[STOP_POINT]?.price ?? null);
  const target = decimalPriceOf(points[TARGET_POINT]?.price ?? null);
  if (entry === undefined || stop === undefined || target === undefined) {
    return undefined;
  }
  const decimals = Math.max(entry.fraction.length, stop.fraction.length, target.fraction.length);
  const entryUnits = unitsOf(entry, decimals);
  const stopUnits = unitsOf(stop, decimals);
  const targetUnits = unitsOf(target, decimals);
  if (entryUnits === undefined || stopUnits === undefined || targetUnits === undefined) {
    return undefined;
  }
  return { decimals, entry: entryUnits, stop: stopUnits, target: targetUnits };
}

/** A level the same distance from the entry on the other side of it, or undefined at or below zero. */
function reversedLevelUnits(entryUnits: number, levelUnits: number): number | undefined {
  const distance = levelUnits - entryUnits;
  const reversed = entryUnits - distance;
  if (reversed <= 0 || !Number.isSafeInteger(reversed)) {
    return undefined;
  }
  return reversed;
}

/** Whole units of `decimals` decimal places written back as decimal price text. */
function decimalTextOf(units: number, decimals: number): string {
  const digits = String(units).padStart(decimals + MIN_WHOLE_DIGITS, '0');
  if (decimals === 0) {
    return digits;
  }
  const pointAt = digits.length - decimals;
  return `${digits.slice(0, pointAt)}.${digits.slice(pointAt)}`;
}

/** The anchors with the stop and the target replaced, the entry and the right edge held where they were. */
function pointsWithLevels(
  points: readonly ChartDrawingPoint[],
  stopPrice: string,
  targetPrice: string,
): readonly ChartDrawingPoint[] {
  return points.map((point, index) => {
    if (index === STOP_POINT) {
      return { ...point, price: stopPrice };
    }
    if (index === TARGET_POINT) {
      return { ...point, price: targetPrice };
    }
    return point;
  });
}

/**
 * The record as the opposite position, stored under `targetToolId`: the same id, flags, settings, time
 * frames and place in the paint order, its entry and its right edge where they were, and its stop and its
 * target the same distances from the entry on the other side of it. Undefined while the record holds no
 * position, or while a reversed level would fall to zero or below.
 */
export function reversedPositionRecord(
  record: ChartDrawingRecord,
  targetToolId: string,
): ChartDrawingRecord | undefined {
  if (record.points.length !== POSITION_POINT_COUNT) {
    return undefined;
  }
  const units = positionUnitsOf(record.points);
  if (units === undefined) {
    return undefined;
  }
  const stopUnits = reversedLevelUnits(units.entry, units.stop);
  const targetUnits = reversedLevelUnits(units.entry, units.target);
  if (stopUnits === undefined || targetUnits === undefined) {
    return undefined;
  }
  return {
    ...record,
    toolId: targetToolId,
    points: pointsWithLevels(
      record.points,
      decimalTextOf(stopUnits, units.decimals),
      decimalTextOf(targetUnits, units.decimals),
    ),
  };
}
