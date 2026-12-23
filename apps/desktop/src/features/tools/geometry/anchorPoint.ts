import { fractionalSlotOf, slotToTimeMs } from '../../chart/engine/bars/barSlotTime';
import type { TimeModel } from '../../chart/engine/bars/timeModel';
import { formatPointPrice, parsePointPrice, type ChartDrawingPoint } from '../../chart/engine/drawings/drawingRecord';
import type { ChartDrawingAnchor } from '../../chart/engine/drawings/toolDrawings';
import { anchorAtX } from '../../chart/engine/tools/barAnchor';
import type { ChartToolGeometry, ChartToolHost } from '../../chart/engine/tools/toolContract';

/**
 * The anchors of the line drawings, in the pane's own terms: the slot and price under the pointer, the
 * stored point an anchor becomes, the pane point it reads back as, and the anchors a drag moves. A
 * drawing holds only the parts its anchor kind names (`ChartDrawingAnchor`), so the three shapes stay
 * apart here: a missing time or price is never padded with a placeholder that a save would store.
 */

/** An anchor holding both a time and a price: the two pane coordinates of a point. */
export interface TimePriceAnchor {
  timeMs: number;
  price: number;
}

/** An anchor holding only a time, e.g. the edge of a vertical line. */
export interface TimeOnlyAnchor {
  timeMs: number;
}

/** An anchor holding only a price, e.g. a horizontal line. */
export interface PriceOnlyAnchor {
  price: number;
}

/**
 * The instants a pointer may name: only the loaded bars and the future past them, or also the slots
 * before the oldest loaded bar, continued at the timeframe's step.
 */
export type PointerTimeReach = 'loadedBars' | 'beforeHistory';

/** One anchor in its own terms: the parts the drawing's anchor kind says it holds. */
export type GeometricAnchor = TimePriceAnchor | TimeOnlyAnchor | PriceOnlyAnchor;

/**
 * The anchor a pointer at (x, y) names for a drawing of this anchor kind: the instant under x, through
 * `timeUnderX`, and the price under y, keeping the parts the kind holds. Null when the chart cannot
 * place what the kind needs, e.g. a point left of the loaded history while `timeReach` is
 * 'loadedBars', or a scale with no price range.
 */
export function anchorFromPointer(
  host: ChartToolHost,
  x: number,
  y: number,
  kind: ChartDrawingAnchor,
  timeReach: PointerTimeReach = 'loadedBars',
): GeometricAnchor | null {
  return pointerAnchor(host, x, y, kind, (price) => price, timeReach);
}

/**
 * The anchor a pointer at (x, y) names with its price snapped by the drawing magnet, the time part
 * staying the pointer's own. The same as `anchorFromPointer` while the host has no magnet, the magnet is
 * off, the call runs on another pane or no bar lies under x.
 */
export function magnetAnchorFromPointer(
  host: ChartToolHost,
  x: number,
  y: number,
  kind: ChartDrawingAnchor,
  timeReach: PointerTimeReach,
): GeometricAnchor | null {
  return pointerAnchor(host, x, y, kind, (price) => host.magnetPriceAt?.(x, price) ?? price, timeReach);
}

/**
 * The anchor a pointer names, its price passed through `priceFor`, which a time-only anchor skips, and
 * its time read under `timeReach`, which says whether a slot before the loaded history may be named.
 */
function pointerAnchor(
  host: ChartToolHost,
  x: number,
  y: number,
  kind: ChartDrawingAnchor,
  priceFor: (price: number) => number,
  timeReach: PointerTimeReach,
): GeometricAnchor | null {
  if (kind === 'price') {
    const price = priceUnder(host, y);
    return price === undefined ? null : { price: priceFor(price) };
  }
  const timeMs = timeUnderX(host, x, timeReach);
  if (timeMs === undefined) {
    return null;
  }
  if (kind === 'time') {
    return { timeMs };
  }
  const price = priceUnder(host, y);
  return price === undefined ? null : { timeMs, price: priceFor(price) };
}

/**
 * The stored point of an anchor: whole milliseconds and decimal price text, as a record holds them. A
 * price precision rounds the text to the digits the chart shows its prices with.
 */
export function toDrawingPoint(
  anchor: GeometricAnchor,
  kind: ChartDrawingAnchor,
  pricePrecision?: number,
): ChartDrawingPoint {
  const timeMs = kind === 'price' ? undefined : anchorTimeMs(anchor);
  const price = kind === 'time' ? undefined : anchorPrice(anchor);
  return {
    timeMs: timeMs === undefined ? null : Math.round(timeMs),
    price: price === undefined ? null : formatPointPrice(price, pricePrecision),
  };
}

/**
 * The anchor a stored point holds for a drawing of this kind, or undefined while the point does not
 * carry every part the kind needs. Price text that names no number is refused, never read as zero.
 */
export function fromDrawingPoint(point: ChartDrawingPoint, kind: ChartDrawingAnchor): GeometricAnchor | undefined {
  if (kind === 'price') {
    const price = priceOf(point.price);
    return price === undefined ? undefined : { price };
  }
  const { timeMs } = point;
  if (timeMs === null) {
    return undefined;
  }
  if (kind === 'time') {
    return { timeMs };
  }
  const price = priceOf(point.price);
  return price === undefined ? undefined : { timeMs, price };
}

/**
 * The pane point of an anchor, or null while the anchor names no point: the point needs both
 * coordinates, and a time the chart cannot place or a price off the scale has no pixel.
 */
export function screenPointOf(
  geometry: ChartToolGeometry,
  anchor: GeometricAnchor,
  kind: ChartDrawingAnchor,
): { x: number; y: number } | null {
  const timeMs = kind === 'price' ? undefined : anchorTimeMs(anchor);
  const price = kind === 'time' ? undefined : anchorPrice(anchor);
  if (timeMs === undefined || price === undefined) {
    return null;
  }
  const x = geometry.timeToX(timeMs);
  const y = geometry.priceToY(price);
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

/** The fractional bar slot of an instant, 0 while the loaded bars cannot place it. */
export function slotOrZeroOf(barSeries: TimeModel, timeMs: number): number {
  const slot = fractionalSlotOf(barSeries, timeMs);
  return Number.isFinite(slot) ? slot : 0;
}

/**
 * The time and price an anchor holds, or undefined while it holds no pair: a price-only or a time-only
 * anchor. Every drawing whose anchors are placed as points reads them through this one check.
 */
export function timePriceOf(anchor: GeometricAnchor | undefined): TimePriceAnchor | undefined {
  if (anchor === undefined || !('timeMs' in anchor) || !('price' in anchor)) {
    return undefined;
  }
  return anchor;
}

// The slot conversions belong to the bar cache, where the pane reads them too; the anchors re-export
// them so every drawing keeps reading a time through its own module.
export { fractionalSlotOf, slotToTimeMs };

/**
 * The anchors moved by a drag: whole slots along the time scale and a price difference, each part
 * moved only when the anchor kind carries it. A slot is the pane's unit, so a moved time follows the
 * bars rather than the clock, and with no bars loaded a time anchor stays where it is.
 */
export function translateAnchors(
  startAnchors: readonly GeometricAnchor[],
  kind: ChartDrawingAnchor,
  deltaSlots: number,
  deltaPrice: number,
  barSeries: TimeModel,
): GeometricAnchor[] {
  return startAnchors.map((anchor) => translateAnchor(anchor, kind, deltaSlots, deltaPrice, barSeries));
}

/** The time an anchor holds, or undefined for a price-only one. */
function anchorTimeMs(anchor: GeometricAnchor): number | undefined {
  return 'timeMs' in anchor ? anchor.timeMs : undefined;
}

/** The price an anchor holds, or undefined for a time-only one. */
function anchorPrice(anchor: GeometricAnchor): number | undefined {
  return 'price' in anchor ? anchor.price : undefined;
}

/** The price under a pane y, or undefined while the scale cannot place it. */
function priceUnder(host: ChartToolHost, y: number): number | undefined {
  const price = host.geometry.yToPrice(y);
  return Number.isFinite(price) ? price : undefined;
}

/**
 * The instant a pane x names: the fractional slot under x read back as a time, so a press between two
 * bars anchors between them instead of snapping to the nearer one. A chart that exposes no fractional
 * slot falls back to the whole-slot anchor `anchorAtX` names. Undefined when the x is before the loaded
 * history and `timeReach` is 'loadedBars', no bars are loaded, or the chart cannot place the slot.
 */
function timeUnderX(host: ChartToolHost, x: number, timeReach: PointerTimeReach): number | undefined {
  if (host.geometry.fractionalSlotAt === undefined) {
    return anchorAtX(host, x)?.timeMs;
  }
  const slot = host.geometry.fractionalSlotAt(x);
  if (slot === null || host.barSeries.bars.length === 0 || (slot < 0 && timeReach === 'loadedBars')) {
    return undefined;
  }
  const timeMs = slotToTimeMs(host.barSeries, slot);
  return Number.isFinite(timeMs) ? Math.round(timeMs) : undefined;
}

/** The price decimal text names, or undefined while it names none. */
function priceOf(text: string | null): number | undefined {
  if (text === null) {
    return undefined;
  }
  const price = parsePointPrice(text);
  return Number.isFinite(price) ? price : undefined;
}

/** One anchor moved on the parts of the kind it holds. */
function translateAnchor(
  anchor: GeometricAnchor,
  kind: ChartDrawingAnchor,
  deltaSlots: number,
  deltaPrice: number,
  barSeries: TimeModel,
): GeometricAnchor {
  const timeMs = kind === 'price' ? undefined : anchorTimeMs(anchor);
  const price = kind === 'time' ? undefined : anchorPrice(anchor);
  const movedTimeMs = timeMs === undefined ? undefined : slotMovedTimeMs(barSeries, timeMs, deltaSlots);
  const movedPrice = price === undefined ? undefined : priceMovedBy(price, deltaPrice);
  return anchorHolding(movedTimeMs, movedPrice, anchor);
}

/** The instant `deltaSlots` slots away from `timeMs`, on the whole millisecond a record stores. */
function slotMovedTimeMs(barSeries: TimeModel, timeMs: number, deltaSlots: number): number {
  if (barSeries.bars.length === 0 || deltaSlots === 0) {
    return timeMs;
  }
  const movedMs = Math.round(slotToTimeMs(barSeries, fractionalSlotOf(barSeries, timeMs) + deltaSlots));
  return Number.isFinite(movedMs) ? movedMs : timeMs;
}

/** The price moved by a drag, kept where it was when the difference cannot be applied. */
function priceMovedBy(price: number, deltaPrice: number): number {
  const moved = price + deltaPrice;
  return Number.isFinite(moved) ? moved : price;
}

/**
 * An anchor holding the parts that are there. A well-formed anchor always holds the ones its kind
 * names, so the fallback only answers a caller that paired anchors with another kind.
 */
function anchorHolding(
  timeMs: number | undefined,
  price: number | undefined,
  fallback: GeometricAnchor,
): GeometricAnchor {
  if (timeMs !== undefined && price !== undefined) {
    return { timeMs, price };
  }
  if (timeMs !== undefined) {
    return { timeMs };
  }
  if (price !== undefined) {
    return { price };
  }
  return fallback;
}
