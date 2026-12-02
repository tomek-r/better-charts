import { withMinusSign } from '../../../shared/format';
import { formatAngleDegrees, formatDuration } from '../geometry/lineGeometry';
import type { PanePoint } from './linePluginFactory';

/**
 * The measures a two-point line hands the info line's card: the price change with its percentage and its
 * pips, the distance and the angle between the line's ends, and the time the line spans, each written the
 * way the card's rows show it.
 */

/** The quote decimals whose pip spans ten price steps, which is MT5's convention for 3- and 5-decimal quotes. */
const TEN_STEP_PIP_DIGITS: readonly number[] = [3, 5];

/** The price steps one pip spans on those quotes, and on every other one. */
const STEPS_PER_PIP = 10;
const SINGLE_STEP = 1;

/** The decimals a pip text carries: a tenth of a pip shows where a pip spans ten steps, and nowhere else. */
const TEN_STEP_PIP_DECIMALS = 1;
const SINGLE_STEP_PIP_DECIMALS = 0;

/** One whole as a percentage, and the decimals a percentage reads with. */
const PERCENT = 100;
const PERCENT_DECIMALS = 2;

/** The price distance of one pip: ten price steps on a 3- or 5-decimal quote, one step on every other. */
export function pipSizeOf(digits: number): number {
  return stepsPerPipOf(digits) * 10 ** -digits;
}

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

/** The change counted in pips, signed, and nothing while the pane cannot measure it. */
export function pipsText(change: number, digits: number): string {
  if (!Number.isFinite(change)) {
    return '';
  }
  const pips = Math.abs(change) / pipSizeOf(digits);
  return signedText(change, `${pips.toFixed(pipDecimalsOf(digits))} pips`);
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

/** The price steps one pip spans: ten on a 3- or 5-decimal quote, one on every other. */
function stepsPerPipOf(digits: number): number {
  return TEN_STEP_PIP_DIGITS.includes(digits) ? STEPS_PER_PIP : SINGLE_STEP;
}

/** The decimals a pip text on a quote of these decimals carries. */
function pipDecimalsOf(digits: number): number {
  return stepsPerPipOf(digits) === STEPS_PER_PIP ? TEN_STEP_PIP_DECIMALS : SINGLE_STEP_PIP_DECIMALS;
}
