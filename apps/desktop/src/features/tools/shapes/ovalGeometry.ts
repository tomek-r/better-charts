import { pointInPolygon, type PanePoint } from '../geometry/lineGeometry';
import { axisSpanOf, isOnPolygonOutline } from './shapeGeometry';

/**
 * The pane geometry the round shapes share: an oval as its centre, its two radii and the turn of its first
 * axis, the circle a centre and a point on its edge name, the ellipse two axis ends and an off-axis point
 * name, the two ends of its other axis, and where a pane point sits against it. Everything is in pane CSS px,
 * where x grows right and y grows down.
 */

/** An oval in pane CSS px: its centre, the radius of each of its two axes, and how far its first axis is turned. */
export interface Oval {
  readonly x: number;
  readonly y: number;
  readonly radiusX: number;
  readonly radiusY: number;
  readonly rotation: number;
}

/** Where a pane point sits against an oval: on its curve, inside it, or nowhere it can be selected at. */
export type OvalHitRegion = 'outline' | 'inside' | null;

/** A whole turn in radians: how far the walk of an oval's curve goes. */
const FULL_TURN_RADIANS = Math.PI * 2;

/** How finely an oval's curve is walked for its hit test: one vertex per this many CSS px of its perimeter. */
const OUTLINE_VERTEX_SPACING_PX = 4;

/** The fewest and the most vertices that walk uses, so an oval of any size is walked in bounded work. */
const OUTLINE_MIN_VERTICES = 32;
const OUTLINE_MAX_VERTICES = 256;

/** The circle a centre and a point on its edge name: the distance between the two is both of its radii. */
export function circleOf(centre: PanePoint, edgePoint: PanePoint): Oval | null {
  const radius = Math.hypot(edgePoint.x - centre.x, edgePoint.y - centre.y);
  if (!Number.isFinite(radius) || radius === 0) {
    return null;
  }
  return { x: centre.x, y: centre.y, radiusX: radius, radiusY: radius, rotation: 0 };
}

/**
 * The ellipse whose first axis runs from `axisStart` to `axisEnd` and whose other half axis is the distance of
 * `offAxis` from that axis' line. An axis of no length names no direction to measure across, so it names no
 * ellipse at all.
 */
export function ellipseOf(axisStart: PanePoint, axisEnd: PanePoint, offAxis: PanePoint): Oval | null {
  const span = axisSpanOf(axisStart, axisEnd);
  if (span === null) {
    return null;
  }
  // How far the third point sits from the axis' line: the area the axis and the point span, over the axis.
  const acrossSpan = span.dx * (offAxis.y - axisStart.y) - span.dy * (offAxis.x - axisStart.x);
  const acrossAxis = Math.abs(acrossSpan) / span.length;
  if (!Number.isFinite(acrossAxis)) {
    return null;
  }
  return {
    x: (axisStart.x + axisEnd.x) / 2,
    y: (axisStart.y + axisEnd.y) / 2,
    radiusX: span.length / 2,
    radiusY: acrossAxis,
    rotation: Math.atan2(span.dy, span.dx),
  };
}

/** The two ends of an oval's other axis: one either side of its centre, across its first axis. */
export function ellipseSidePoints(oval: Oval): readonly [PanePoint, PanePoint] {
  const acrossX = -Math.sin(oval.rotation) * oval.radiusY;
  const acrossY = Math.cos(oval.rotation) * oval.radiusY;
  return [
    { x: oval.x + acrossX, y: oval.y + acrossY },
    { x: oval.x - acrossX, y: oval.y - acrossY },
  ];
}

/**
 * Where a pane point sits against an oval. The curve is walked as a closed polyline and the point measured
 * against that, so an oval is hit on the same tolerance off its curve that a polygon's outline is and the
 * answer stays right however flat the oval is.
 */
export function ovalHit(x: number, y: number, oval: Oval): OvalHitRegion {
  const outline = ovalOutlineOf(oval);
  if (isOnPolygonOutline(x, y, outline)) {
    return 'outline';
  }
  return pointInPolygon(x, y, outline) ? 'inside' : null;
}

/** The oval's curve walked as a closed polyline, its chords fine enough to follow the curve within a pixel. */
function ovalOutlineOf(oval: Oval): PanePoint[] {
  const points = ovalSpanPoints(oval, 0, FULL_TURN_RADIANS);
  // The walk's last point lands back on its first, and a closed polygon names that point once.
  points.pop();
  return points;
}

/**
 * The points an oval's curve passes through from one angle of its own frame to another, both ends included:
 * one point per few CSS px of the oval's perimeter, so the chords follow the curve within a pixel.
 */
export function ovalSpanPoints(oval: Oval, startAngle: number, endAngle: number): PanePoint[] {
  const steps = ovalVertexCountOf(oval);
  const points: PanePoint[] = [];
  for (let step = 0; step <= steps; step += 1) {
    points.push(ovalPointAt(oval, startAngle + ((endAngle - startAngle) * step) / steps));
  }
  return points;
}

/** How many vertices the walk uses: one per few CSS px of perimeter, kept between the bounds. */
function ovalVertexCountOf(oval: Oval): number {
  const perimeter = Math.PI * (oval.radiusX + oval.radiusY);
  const vertices = Math.ceil(perimeter / OUTLINE_VERTEX_SPACING_PX);
  return Math.min(OUTLINE_MAX_VERTICES, Math.max(OUTLINE_MIN_VERTICES, vertices));
}

/** The point on an oval's curve at one angle of its own frame, turned by the oval's rotation about its centre. */
function ovalPointAt(oval: Oval, angle: number): PanePoint {
  const alongX = oval.radiusX * Math.cos(angle);
  const alongY = oval.radiusY * Math.sin(angle);
  const cos = Math.cos(oval.rotation);
  const sin = Math.sin(oval.rotation);
  return {
    x: oval.x + alongX * cos - alongY * sin,
    y: oval.y + alongX * sin + alongY * cos,
  };
}
