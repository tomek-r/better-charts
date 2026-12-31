import { withMinusSign } from '../../../shared/format';
import { PERCENT } from '../../../shared/percent';
import { formatAngleDegrees, formatDuration } from '../geometry/lineGeometry';
import type { PanePoint } from './linePluginFactory';

/**
 * The measures a two-point line hands the info line's card: the price change with its percentage and its
 * ticks, the distance and the angle between the line's ends, and the time the line spans, each written the
 * way the card's rows show it.
 */

/** The decimals a percentage reads with. */
const PERCENT_DECIMALS = 2;

/** The price change as the card's first row shows it: its magnitude in the quote's decimals, signed. */
export function priceChangeText(change: number, digits: number): string {
  if (!Number.isFinite(change)) {
    return '';
  }
  return signedText(change, Math.abs(change).toFixed(digits));
}

/** The change as a percentage of the price it started from, signed, and nothing while it cannot divide by it. */
export function percentText(change: number, fromPrice: number): string {
  if (!Number.isFinite(change) || !Number.isFinite(fromPrice) || fromPrice === 0) {
    return '';
  }
  const percent = (change / fromPrice) * PERCENT;
  return signedText(percent, `${Math.abs(percent).toFixed(PERCENT_DECIMALS)}%`);
}

/**
 * The change counted in the symbol's ticks, signed, and nothing while the change is unknown. The count is
 * rounded to whole ticks, so a change too small to fill one tick reads as none and carries no minus.
 */
export function ticksText(change: number, tickSize: number): string {
  if (!Number.isFinite(change)) {
    return '';
  }
  const ticks = Math.round(Math.abs(change) / tickSize);
  const signedTicks = change < 0 && ticks > 0 ? -ticks : ticks;
  return signedText(signedTicks, `${ticks} ticks`);
}

/** How far apart two pane points are, in whole CSS px. */
export function distanceText(p1: PanePoint, p2: PanePoint): string {
  return `distance: ${Math.round(Math.hypot(p2.x - p1.x, p2.y - p1.y))} px`;
}

/** The angle the segment from the first point to the second rises at, in the degrees the pane shows. */
export function angleText(p1: PanePoint, p2: PanePoint): string {
  return formatAngleDegrees(p1.x, p1.y, p2.x, p2.y);
}

/** How long a span lasts, in the duration text the chart's own labels use. */
export function durationText(ms: number): string {
  return formatDuration(Math.abs(ms));
}

/** Two texts as one row: the second in parentheses when both are there, and the one that is otherwise. */
export function pairText(first: string, second: string): string {
  if (first === '') {
    return second;
  }
  return second === '' ? first : `${first} (${second})`;
}

/** The parts that carry text as one row, separated by commas. */
export function joinText(parts: readonly string[]): string {
  return parts.filter((part) => part !== '').join(', ');
}

/** A number as the user reads it: the magnitude in its own text and the typographic minus when negative. */
export function signedText(value: number, text: string): string {
  return value < 0 ? withMinusSign(`-${text}`) : text;
}
