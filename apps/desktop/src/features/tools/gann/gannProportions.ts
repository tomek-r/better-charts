import type { TimeModel } from '../../chart/engine/bars/timeModel';
import type { ChartToolHost } from '../../chart/engine/tools/toolContract';
import { slotOrZeroOf, slotToTimeMs, timePriceOf, type GeometricAnchor } from '../geometry/anchorPoint';

/**
 * Gann's proportions: the bar distance and the price distance a Gann box snaps to while Shift is held, and
 * the anchor it keeps for a placement or handle drag then. Both series are Gann's own figures — 4.5, 9,
 * 11.25, 18, 22.5, 36 and 45 scaled by a power of ten — and each decade is computed rather than listed, so
 * neither series has an upper end.
 */

/** The lowest value one decade of the Gann series holds. */
const GANN_SERIES_LOW = 4.5;

/** The highest value one decade of the Gann series holds, which the next decade opens with. */
const GANN_SERIES_TOP = 45;

/** The values one decade of the Gann series holds, lowest first. */
const GANN_SERIES_BASE = [GANN_SERIES_LOW, 9, 11.25, 18, 22.5, 36, GANN_SERIES_TOP] as const;

/** How far under a series value a distance may sit and still count as that value: a rounding error's slack. */
const GANN_SERIES_SLACK = 1e-9;

/** The lowest decade the bar series counts in: bars are whole, so no bar distance is below one bar. */
const GANN_BAR_LOWEST_DECADE = 0;

/** The lowest decade the price series counts in: prices run down through every negative power of ten. */
const GANN_PRICE_LOWEST_DECADE = Number.NEGATIVE_INFINITY;

/**
 * The bar distance a Gann drawing keeps for `distance`: the distance grown to the smallest value of the
 * Gann bar series, 4.5, 9, 11.25, 18, 22.5, 36 and 45 times any power of ten from one up, each rounded to a
 * whole bar, that is at least it. The distance keeps its sign, and a distance of zero stays zero.
 */
export function gannSnappedBarDistance(distance: number): number {
  return gannSnappedDistance(distance, GANN_BAR_LOWEST_DECADE, Math.round);
}

/**
 * The price distance a Gann drawing keeps for `distance`: the distance grown to the smallest value of the
 * Gann series, 4.5, 9, 11.25, 18, 22.5, 36 and 45 times any power of ten, that is at least it. The distance
 * keeps its sign, and a distance of zero stays zero.
 */
export function gannSnappedPriceDistance(distance: number): number {
  return gannSnappedDistance(distance, GANN_PRICE_LOWEST_DECADE, (value) => value);
}

/**
 * The anchor a Gann box keeps for `anchor` while Shift is held, snapped against the fixed `corner`: measured
 * from that corner, the bar distance and the price distance each grow to the next value of their series, so
 * the box keeps Gann's proportions. Null while either anchor holds no time and price.
 */
export function gannBoxSnappedAnchor(
  anchor: GeometricAnchor,
  corner: GeometricAnchor,
  host: ChartToolHost,
): GeometricAnchor | null {
  const moved = timePriceOf(anchor);
  const fixed = timePriceOf(corner);
  if (moved === undefined || fixed === undefined) {
    return null;
  }
  const barSeries = host.barSeries;
  const cornerSlot = slotOrZeroOf(barSeries, fixed.timeMs);
  const bars = gannSnappedBarDistance(slotOrZeroOf(barSeries, moved.timeMs) - cornerSlot);
  const price = gannSnappedPriceDistance(moved.price - fixed.price);
  return {
    timeMs: timeAtSlotOf(barSeries, cornerSlot + bars, moved.timeMs),
    price: fixed.price + price,
  };
}

/**
 * The distance in `distance` grown to the smallest value of the Gann series at least it, keeping its sign:
 * the series counts decades from `lowestDecade` up, and `round` writes each of its values as that series
 * does.
 */
function gannSnappedDistance(distance: number, lowestDecade: number, round: (value: number) => number): number {
  if (distance === 0) {
    return 0;
  }
  const magnitude = Math.abs(distance);
  const decade = Math.max(lowestDecade, Math.floor(Math.log10(magnitude / GANN_SERIES_LOW)));
  return Math.sign(distance) * leastGannValueAtLeast(magnitude, 10 ** decade, round);
}

/**
 * The smallest Gann value at least `magnitude` within the decade `scale`: one of the seven bases scaled and
 * rounded, or the decade's top, which the next decade opens with, while the magnitude sits on the decade's
 * edge.
 */
function leastGannValueAtLeast(magnitude: number, scale: number, round: (value: number) => number): number {
  const base = GANN_SERIES_BASE.find((candidate) => round(candidate * scale) >= magnitude * (1 - GANN_SERIES_SLACK));
  return round((base ?? GANN_SERIES_TOP) * scale);
}

/** The instant at a slot of the chart's bars, kept at the anchor's own `timeMs` while the chart cannot place it. */
function timeAtSlotOf(barSeries: TimeModel, slot: number, timeMs: number): number {
  const placed = Math.round(slotToTimeMs(barSeries, slot));
  return Number.isFinite(placed) ? placed : timeMs;
}
