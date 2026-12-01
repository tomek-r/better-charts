import { timeframeBarOffset, timeframeBarTime } from '../../../shared/bridge/timeframes';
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

/** One anchor in its own terms: the parts the drawing's anchor kind says it holds. */
export type GeometricAnchor = TimePriceAnchor | TimeOnlyAnchor | PriceOnlyAnchor;

/** Bar times arrive in epoch seconds; an anchor holds epoch milliseconds. */
const MS_PER_SECOND = 1000;

/**
 * The anchor a pointer at (x, y) names for a drawing of this anchor kind: the slot under x, through
 * `anchorAtX`, and the price under y, keeping the parts the kind holds. Null when the chart cannot
 * place what the kind needs, e.g. a point left of the loaded history or a scale with no price range.
 */
export function anchorFromPointer(
  host: ChartToolHost,
  x: number,
  y: number,
  kind: ChartDrawingAnchor,
): GeometricAnchor | null {
  if (kind === 'price') {
    const price = priceUnder(host, y);
    return price === undefined ? null : { price };
  }
  const bar = anchorAtX(host, x);
  if (bar === null) {
    return null;
  }
  if (kind === 'time') {
    return { timeMs: bar.timeMs };
  }
  const price = priceUnder(host, y);
  return price === undefined ? null : { timeMs: bar.timeMs, price };
}

/** The stored point of an anchor: whole milliseconds and decimal price text, as a record holds them. */
export function toDrawingPoint(anchor: GeometricAnchor, kind: ChartDrawingAnchor): ChartDrawingPoint {
  const timeMs = kind === 'price' ? undefined : anchorTimeMs(anchor);
  const price = kind === 'time' ? undefined : anchorPrice(anchor);
  return {
    timeMs: timeMs === undefined ? null : Math.round(timeMs),
    price: price === undefined ? null : formatPointPrice(price),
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

/**
 * The fractional slot of an instant among the bars: a whole number on a bar, a fraction between the
 * two bars that hold an instant between them, and timeframe steps past the newest bar (a future time)
 * or before the oldest one. NaN while there are no bars or the time is not finite.
 *
 * A slot is the pane's own unit of x, so the fraction between two bars interpolates their open times,
 * the way the pane places a time between them: a session gap spreads over its empty slots instead of
 * collapsing them.
 */
export function fractionalSlotOf(barSeries: TimeModel, timeMs: number): number {
  const { bars, timeframe } = barSeries;
  if (bars.length === 0 || !Number.isFinite(timeMs)) {
    return Number.NaN;
  }
  const time = timeMs / MS_PER_SECOND;
  const newest = bars[bars.length - 1];
  if (time >= newest.time) {
    return bars.length - 1 + timeframeBarOffset(timeframe, newest.time, time);
  }
  const oldest = bars[0];
  if (time < oldest.time) {
    return timeframeBarOffset(timeframe, oldest.time, time);
  }
  return slotWithinBars(barSeries, time);
}

/**
 * The instant a fractional slot names: the slot's open, plus that fraction of the next slot's span, so
 * the inverse of `fractionalSlotOf` places a slot the way the pane does. NaN while no bars are loaded
 * or the slot is not a number, because a slot has no clock without the bars it counts.
 */
export function slotToTimeMs(barSeries: TimeModel, slot: number): number {
  if (barSeries.bars.length === 0 || !Number.isFinite(slot)) {
    return Number.NaN;
  }
  return timeMsOfSlot(barSeries, slot);
}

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

/** The price decimal text names, or undefined while it names none. */
function priceOf(text: string | null): number | undefined {
  if (text === null) {
    return undefined;
  }
  const price = parsePointPrice(text);
  return Number.isFinite(price) ? price : undefined;
}

/** The slot of an instant between the oldest and the newest bar, found by bisection. */
function slotWithinBars(barSeries: TimeModel, time: number): number {
  const { bars } = barSeries;
  let low = 0;
  let high = bars.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (bars[middle].time === time) {
      return middle;
    }
    if (bars[middle].time < time) {
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  // The search leaves `high` on the last bar before the instant and `low` on the first one after it.
  const before = bars[high];
  const after = bars[low];
  return high + (time - before.time) / (after.time - before.time);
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
  const movedMs = Math.round(timeMsOfSlot(barSeries, fractionalSlotOf(barSeries, timeMs) + deltaSlots));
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

/** The instant a fractional slot names: the slot's open, plus that fraction of the next slot's span. */
function timeMsOfSlot(barSeries: TimeModel, slot: number): number {
  const whole = Math.floor(slot);
  const openMs = slotOpenMs(barSeries, whole);
  const fraction = slot - whole;
  if (fraction === 0) {
    return openMs;
  }
  const nextMs = slotOpenMs(barSeries, whole + 1);
  return openMs + fraction * (nextMs - openMs);
}

/**
 * The open instant of a whole slot: a bar's own time while the bars hold the slot, and otherwise the
 * timeframe's step from the newest bar (a future slot) or from the oldest one (a slot before the
 * loaded history).
 */
function slotOpenMs(barSeries: TimeModel, slot: number): number {
  const { bars, timeframe } = barSeries;
  const newestSlot = bars.length - 1;
  if (slot >= newestSlot) {
    return timeframeBarTime(timeframe, bars[newestSlot].time, slot - newestSlot) * MS_PER_SECOND;
  }
  if (slot < 0) {
    return timeframeBarTime(timeframe, bars[0].time, slot) * MS_PER_SECOND;
  }
  return bars[slot].time * MS_PER_SECOND;
}
