import { withOpacityPercent } from '../../../shared/theme/hexColor';
import { clipLineToRect, type PanePoint, type PaneSegment, type PaneSize } from '../geometry/lineGeometry';
import type { TextHorizontalAlign } from '../geometry/lineSettingsSchemas';

/**
 * The geometry of the Fib speed resistance fan in plain arithmetic: the price and whole bar every level
 * sits at, the direction of every level's ray from A, the bands between neighbouring rays including the
 * pane corners between them, the grid inside the box of A and B and the places the labels hang off the box.
 */

/** The direction a fan counts its levels in: from B to A, or reversed from A to B. */
export type FibFanOrder = 'forward' | 'reverse';

/** The two prices a fan measures a price level between: coefficient 0 at `zero` and coefficient 1 at `one`. */
export interface FibFanSpan {
  readonly zero: number;
  readonly one: number;
}

/** The two whole bars a fan measures a time level between: coefficient 0 at `zeroBar` and 1 at `oneBar`. */
export interface FibFanBarSpan {
  readonly zeroBar: number;
  readonly oneBar: number;
}

/** Where the two anchors of a fan sit on the pane, in pane CSS px. */
export interface FibFanAnchorPoints {
  readonly pointA: PanePoint;
  readonly pointB: PanePoint;
}

/**
 * One shown ray of a fan set: the point A it starts at, the point it points through and the colour its
 * level paints in.
 */
export interface FibFanRay {
  readonly origin: PanePoint;
  readonly through: PanePoint;
  readonly color: string;
}

/** One band between two neighbouring rays: the wedge it fills and the colour it fills it in. */
export interface FibFanBand {
  readonly polygon: readonly PanePoint[];
  readonly color: string;
}

/** The side of the box a price level's label hangs off: left of it or right of it. */
export type FibFanPriceLabelSide = 'left' | 'right';

/** The side of the box a time level's label hangs off: above it or below it. */
export type FibFanTimeLabelSide = 'top' | 'bottom';

/** Where one label is written and how its text is aligned against that point. */
export interface FibFanLabelAnchor {
  readonly x: number;
  readonly y: number;
  readonly textAlign: TextHorizontalAlign;
  readonly textBaseline: CanvasTextBaseline;
}

/** The box the two anchors make on the pane, in pane CSS px. */
export interface FibFanBox {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

/** How far a label stands clear of the box of A and B, in pane CSS px. */
const LABEL_GAP_PX = 5;

/** The divisor that halves the angle between two rays when sizing their band past the pane. */
const HALF_ANGLE_DIVISOR = 2;

/** The sine below which two unit ray directions count as parallel, sharing or opposing one direction. */
const PARALLEL_SINE_TOLERANCE = 1e-12;

/** The span a price level is measured over: B's price at 0 and A's at 1, the two swapped while reversed. */
export function fibFanPriceSpan(priceA: number, priceB: number, order: FibFanOrder): FibFanSpan {
  return order === 'reverse' ? { zero: priceA, one: priceB } : { zero: priceB, one: priceA };
}

/** The span a time level is measured over: B's bar at 0 and A's at 1, the two swapped while reversed. */
export function fibFanBarSpan(barA: number, barB: number, order: FibFanOrder): FibFanBarSpan {
  return order === 'reverse' ? { zeroBar: barA, oneBar: barB } : { zeroBar: barB, oneBar: barA };
}

/** The price of one level: from the span's zero price towards its one price by the coefficient. */
export function fibFanPriceLevel(coefficient: number, span: FibFanSpan): number {
  return span.zero + coefficient * (span.one - span.zero);
}

/** The whole bar of one time level: the rounded position between the span's zero bar and its one bar. */
export function fibFanBarLevel(coefficient: number, span: FibFanBarSpan): number {
  return Math.round(span.zeroBar + coefficient * (span.oneBar - span.zeroBar));
}

/**
 * The ray of one price level: from A through B's x at the level's y, in the level's colour. None while
 * the through point is A itself.
 */
export function fibFanPriceRay(anchors: FibFanAnchorPoints, levelY: number, color: string): FibFanRay | null {
  return rayOf(anchors.pointA, { x: anchors.pointB.x, y: levelY }, color);
}

/**
 * The ray of one time level: from A through the level's x at B's y, in the level's colour. None while
 * the through point is A itself.
 */
export function fibFanTimeRay(anchors: FibFanAnchorPoints, levelX: number, color: string): FibFanRay | null {
  return rayOf(anchors.pointA, { x: levelX, y: anchors.pointB.y }, color);
}

/** One ray when its two points lie on the chart and name a direction, and none while they coincide. */
function rayOf(origin: PanePoint, through: PanePoint, color: string): FibFanRay | null {
  if (![origin.x, origin.y, through.x, through.y].every(Number.isFinite)) {
    return null;
  }
  if (origin.x === through.x && origin.y === through.y) {
    return null;
  }
  return { origin, through, color };
}

/**
 * The stretch of the ray from `origin` through `through` inside the pane, or null while it has no length
 * there: a through point at the origin names no direction, and a ray that leaves the pane as it starts is
 * empty.
 */
export function clipRayToRect(origin: PanePoint, through: PanePoint, rect: PaneSize): PaneSegment | null {
  const reach = rayReachPoint(origin, through, rect);
  if (reach === null) {
    return null;
  }
  const clipped = clipLineToRect(origin.x, origin.y, reach.x, reach.y, rect, false, false);
  if (clipped === null || (clipped.x1 === clipped.x2 && clipped.y1 === clipped.y2)) {
    return null;
  }
  return clipped;
}

/** The point far enough along the ray to pass every pane point, or null while the ray names no direction. */
function rayReachPoint(origin: PanePoint, through: PanePoint, rect: PaneSize): PanePoint | null {
  if (![origin.x, origin.y, through.x, through.y, rect.width, rect.height].every(Number.isFinite)) {
    return null;
  }
  const dx = through.x - origin.x;
  const dy = through.y - origin.y;
  const length = Math.hypot(dx, dy);
  if (length === 0 || !Number.isFinite(length)) {
    return null;
  }
  const reach = farthestCornerDistance(origin, rect);
  return { x: origin.x + (dx / length) * reach, y: origin.y + (dy / length) * reach };
}

/**
 * The bands between neighbouring rays of one set, each filled in the later ray's colour at the given
 * opacity. A band reaches from A out along both rays far enough to hold every pane point between them, so
 * it stays whole even when A or the rays lie outside the pane. Rays with the same or the opposite
 * direction bound no band, and a hidden background shades none.
 */
export function fibFanBands(rays: readonly FibFanRay[], opacityPercent: number, rect: PaneSize): FibFanBand[] {
  if (opacityPercent <= 0) {
    return [];
  }
  const bands: FibFanBand[] = [];
  for (let index = 0; index + 1 < rays.length; index += 1) {
    const first = rays[index];
    const second = rays[index + 1];
    const polygon = wedgePolygonOf(first, second, rect);
    if (polygon !== null) {
      bands.push({ polygon, color: withOpacityPercent(second.color, opacityPercent) });
    }
  }
  return bands;
}

/**
 * The triangle from A along two neighbouring rays that holds every pane point between them: each side
 * reaches the farthest pane corner's distance from A divided by the cosine of half the angle between the
 * rays. Null while either ray names no direction or the two share a direction, same or opposite.
 */
function wedgePolygonOf(first: FibFanRay, second: FibFanRay, rect: PaneSize): readonly PanePoint[] | null {
  const origin = first.origin;
  const firstDirection = unitDirectionOf(origin, first.through);
  const secondDirection = unitDirectionOf(origin, second.through);
  if (firstDirection === null || secondDirection === null) {
    return null;
  }
  const sine = firstDirection.x * secondDirection.y - firstDirection.y * secondDirection.x;
  const cosine = firstDirection.x * secondDirection.x + firstDirection.y * secondDirection.y;
  if (Math.abs(sine) <= PARALLEL_SINE_TOLERANCE) {
    return null;
  }
  const turn = Math.atan2(Math.abs(sine), cosine);
  const reach = farthestCornerDistance(origin, rect) / Math.cos(turn / HALF_ANGLE_DIVISOR);
  return [
    origin,
    { x: origin.x + firstDirection.x * reach, y: origin.y + firstDirection.y * reach },
    { x: origin.x + secondDirection.x * reach, y: origin.y + secondDirection.y * reach },
  ];
}

/** The unit vector from `origin` to `point`, or null while the two points coincide. */
function unitDirectionOf(origin: PanePoint, point: PanePoint): PanePoint | null {
  const dx = point.x - origin.x;
  const dy = point.y - origin.y;
  const length = Math.hypot(dx, dy);
  if (length === 0 || !Number.isFinite(length)) {
    return null;
  }
  return { x: dx / length, y: dy / length };
}

/** How far the farthest pane corner lies from `origin`, in pane CSS px. */
function farthestCornerDistance(origin: PanePoint, rect: PaneSize): number {
  return Math.max(
    Math.hypot(origin.x, origin.y),
    Math.hypot(rect.width - origin.x, origin.y),
    Math.hypot(origin.x, rect.height - origin.y),
    Math.hypot(rect.width - origin.x, rect.height - origin.y),
  );
}

/** The horizontal grid line of one price level: across the box of A and B at the level's y. */
export function fibFanPriceGridLine(anchors: FibFanAnchorPoints, levelY: number): PaneSegment {
  const box = fibFanBoxOf(anchors);
  return { x1: box.left, y1: levelY, x2: box.right, y2: levelY };
}

/** The vertical grid line of one time level: up and down the box of A and B at the level's x. */
export function fibFanTimeGridLine(anchors: FibFanAnchorPoints, levelX: number): PaneSegment {
  const box = fibFanBoxOf(anchors);
  return { x1: levelX, y1: box.top, x2: levelX, y2: box.bottom };
}

/** A price level's label: left of the box or right of it, a small gap away and centred on the level. */
export function fibFanPriceLabelAnchor(
  anchors: FibFanAnchorPoints,
  levelY: number,
  side: FibFanPriceLabelSide,
): FibFanLabelAnchor {
  const box = fibFanBoxOf(anchors);
  const x = side === 'left' ? box.left - LABEL_GAP_PX : box.right + LABEL_GAP_PX;
  const textAlign: TextHorizontalAlign = side === 'left' ? 'right' : 'left';
  return { x, y: levelY, textAlign, textBaseline: 'middle' };
}

/** A time level's label: above the box or below it, a small gap away and centred on the level. */
export function fibFanTimeLabelAnchor(
  anchors: FibFanAnchorPoints,
  levelX: number,
  side: FibFanTimeLabelSide,
): FibFanLabelAnchor {
  const box = fibFanBoxOf(anchors);
  const y = side === 'top' ? box.top - LABEL_GAP_PX : box.bottom + LABEL_GAP_PX;
  const textBaseline: CanvasTextBaseline = side === 'top' ? 'bottom' : 'top';
  return { x: levelX, y, textAlign: 'center', textBaseline };
}

/** The box the two anchors span: its edges in pane CSS px, whichever way round the anchors lie. */
export function fibFanBoxOf(anchors: FibFanAnchorPoints): FibFanBox {
  return {
    left: Math.min(anchors.pointA.x, anchors.pointB.x),
    right: Math.max(anchors.pointA.x, anchors.pointB.x),
    top: Math.min(anchors.pointA.y, anchors.pointB.y),
    bottom: Math.max(anchors.pointA.y, anchors.pointB.y),
  };
}
