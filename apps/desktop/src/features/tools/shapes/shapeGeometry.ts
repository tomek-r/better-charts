import { nearSegment, type PanePoint, type PaneSegment } from '../geometry/lineGeometry';

/**
 * The pane geometry the shape drawings share: the four corners of an upright rectangle from either diagonal,
 * the four corners of a rectangle turned about a middle axis, the axis two points name and how far a third
 * sits off it, and whether a point lies on the outline of a closed polygon. Everything is in pane CSS px,
 * where x grows right and y grows down.
 */

/** An axis in pane CSS px: the vector its two points span, its length and its unit normal. */
export interface AxisSpan {
  readonly dx: number;
  readonly dy: number;
  readonly length: number;
  readonly normalX: number;
  readonly normalY: number;
}

/**
 * The axis the two points name: its vector, its length and its unit normal, or null while a point is
 * unplaceable or the axis has no length, since an axis of no length names no direction to measure across.
 */
export function axisSpanOf(axisStart: PanePoint, axisEnd: PanePoint): AxisSpan | null {
  if (!allFinite(axisStart, axisEnd)) {
    return null;
  }
  const dx = axisEnd.x - axisStart.x;
  const dy = axisEnd.y - axisStart.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) {
    return null;
  }
  return { dx, dy, length, normalX: -dy / length, normalY: dx / length };
}

/** How far a point sits off the axis' line along the axis' unit normal, positive on the normal's side. */
export function axisOffsetOf(axisStart: PanePoint, span: AxisSpan, offAxis: PanePoint): number {
  return (offAxis.x - axisStart.x) * span.normalX + (offAxis.y - axisStart.y) * span.normalY;
}

/**
 * The four corners of the upright rectangle the two diagonal corners name, in the order that closes it:
 * the first corner, the one beside it on its row, the opposite one, and the one below the first.
 */
export function rectangleCorners(first: PanePoint, second: PanePoint): PanePoint[] {
  if (!allFinite(first, second)) {
    return [];
  }
  return [
    { x: first.x, y: first.y },
    { x: second.x, y: first.y },
    { x: second.x, y: second.y },
    { x: first.x, y: second.y },
  ];
}

/**
 * The four corners of the rectangle whose middle axis runs from `axisStart` to `axisEnd`: the axis' two ends
 * moved both ways along the axis' normal by the perpendicular distance of `offAxis` from the axis line. An
 * axis of no length names no direction to move along, so it gives no corners at all.
 */
export function rotatedRectangleCorners(axisStart: PanePoint, axisEnd: PanePoint, offAxis: PanePoint): PanePoint[] {
  const span = axisSpanOf(axisStart, axisEnd);
  if (span === null) {
    return [];
  }
  // How far the third point sits from the axis line along the axis' unit normal.
  const reach = Math.abs(axisOffsetOf(axisStart, span, offAxis));
  if (!Number.isFinite(reach)) {
    return [];
  }
  const offsetX = span.normalX * reach;
  const offsetY = span.normalY * reach;
  return [
    { x: axisStart.x + offsetX, y: axisStart.y + offsetY },
    { x: axisEnd.x + offsetX, y: axisEnd.y + offsetY },
    { x: axisEnd.x - offsetX, y: axisEnd.y - offsetY },
    { x: axisStart.x - offsetX, y: axisStart.y - offsetY },
  ];
}

/** Whether the pane point lies within the hit tolerance of any edge of the closed polygon. */
export function isOnPolygonOutline(x: number, y: number, vertices: readonly PanePoint[]): boolean {
  return polygonEdges(vertices).some((segment) => nearSegment(x, y, segment));
}

/** The edges of the closed polygon: each vertex joined to the next, and the last one back to the first. */
export function polygonEdges(vertices: readonly PanePoint[]): PaneSegment[] {
  if (vertices.length < 2) {
    return [];
  }
  return vertices.map((from, index) => {
    const to = vertices[(index + 1) % vertices.length];
    return { x1: from.x, y1: from.y, x2: to.x, y2: to.y };
  });
}

/** Whether every coordinate of every point is a number the pane can place. */
function allFinite(...points: readonly PanePoint[]): boolean {
  return points.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y));
}
