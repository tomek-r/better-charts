import { pointInPolygon, type PanePoint } from '../geometry/lineGeometry';
import { nearOutline } from './multiPointShape';
import { ovalSpanPoints, type Oval } from './ovalGeometry';
import { axisOffsetOf, axisSpanOf, type AxisSpan } from './shapeGeometry';

/**
 * The pane geometry the arc shares: the arc three pane points name, the point its top handle sets, and where a
 * pane point sits against it. Everything is in pane CSS px, where x grows right and y grows down.
 */

/** The stretch of an oval an arc walks: the oval its curve lies on, and the two angles of that oval it spans. */
export interface ArcCurve extends Oval {
  readonly startAngle: number;
  readonly endAngle: number;
}

/** An arc in pane CSS px: the ends of its chord, the top it bulges to and the curve it follows. */
export interface Arc {
  readonly start: PanePoint;
  readonly end: PanePoint;
  readonly top: PanePoint;
  /** How far the top stands off the chord's middle, signed by the side of the chord's normal it bulges to. */
  readonly height: number;
  /** The curve the arc follows, or null while the arc is the straight chord its two ends name. */
  readonly curve: ArcCurve | null;
}

/** Where a pane point sits against an arc: on its curve, between its curve and its chord, or nowhere. */
export type ArcHitRegion = 'outline' | 'inside' | null;

/** How far a 60 degree arc runs either side of its top, in radians. */
const ARC_HALF_SPAN_RADIANS = Math.PI / 6;

/** How far the top of a 60 degree arc stands above its chord, as a fraction of the arc's radius. */
const ARC_TOP_RATIO = 1 - Math.sqrt(3) / 2;

/** How far the centre of a 60 degree arc sits beyond its chord, as a fraction of the arc's radius. */
const ARC_CENTRE_RATIO = Math.sqrt(3) / 2;

/** How high the top stands off the chord before the arc is a curve rather than the straight chord. */
const FLAT_ARC_HEIGHT_PX = 1;

/**
 * The arc three pane points name: its chord runs from the first to the second, and the third names how far the
 * top stands off that chord's middle and which side the arc bulges to. An unplaceable point or a chord of no
 * length names no arc at all, and a top under a pixel high is the straight chord itself.
 */
export function arcOf(chordStart: PanePoint, chordEnd: PanePoint, offAxis: PanePoint): Arc | null {
  const span = axisSpanOf(chordStart, chordEnd);
  if (span === null) {
    return null;
  }
  const height = axisOffsetOf(chordStart, span, offAxis);
  if (!Number.isFinite(height)) {
    return null;
  }
  const middle = middleOf(chordStart, chordEnd);
  const top = pointOffAxis(middle, span, height);
  const curve = Math.abs(height) < FLAT_ARC_HEIGHT_PX ? null : arcCurveOf(middle, span, height);
  return { start: chordStart, end: chordEnd, top, height, curve };
}

/**
 * The point an arc bulges to when its chord runs from `chordStart` to `chordEnd`: the chord's middle moved
 * `height` along the axis' normal. Null while the chord names no direction or the height no place.
 */
export function arcBulgePointOf(chordStart: PanePoint, chordEnd: PanePoint, height: number): PanePoint | null {
  if (!Number.isFinite(height)) {
    return null;
  }
  const span = axisSpanOf(chordStart, chordEnd);
  if (span === null) {
    return null;
  }
  return pointOffAxis(middleOf(chordStart, chordEnd), span, height);
}

/**
 * The point the arc's top handle sets the bulge to when it is dragged to `movedTop`: the chord's middle moved
 * along the axis' normal by the pointer's own signed distance from the chord's line.
 */
export function arcTopBulgePointOf(arc: Arc, movedTop: PanePoint): PanePoint | null {
  const span = axisSpanOf(arc.start, arc.end);
  if (span === null) {
    return null;
  }
  return arcBulgePointOf(arc.start, arc.end, axisOffsetOf(arc.start, span, movedTop));
}

/**
 * Where a pane point sits against an arc. The curve is walked as a polyline and the point measured against
 * that, so an arc is hit on the same tolerance off its curve that a polygon's outline is, and the area the arc
 * encloses is the one between the curve and the chord.
 */
export function arcHit(x: number, y: number, arc: Arc): ArcHitRegion {
  const outline = arcOutlineOf(arc);
  if (nearOutline(x, y, outline)) {
    return 'outline';
  }
  if (arc.curve === null) {
    return null;
  }
  return pointInPolygon(x, y, outline) ? 'inside' : null;
}

/** The arc's own points from one end of its chord to the other: its curve, or the straight chord it is. */
function arcOutlineOf(arc: Arc): PanePoint[] {
  if (arc.curve === null) {
    return [arc.start, arc.end];
  }
  return ovalSpanPoints(arc.curve, arc.curve.startAngle, arc.curve.endAngle);
}

/** The middle of two pane points. */
function middleOf(from: PanePoint, to: PanePoint): PanePoint {
  return { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
}

/** The point a signed height off the axis' middle names: on the axis' normal side while the height is positive. */
function pointOffAxis(middle: PanePoint, span: AxisSpan, height: number): PanePoint {
  return { x: middle.x + span.normalX * height, y: middle.y + span.normalY * height };
}

/**
 * The ellipse an arc's curve lies on: half the chord along it, the height its top stands off the middle
 * scaled up by the 60 degree span it walks across it, and its centre the other side of the chord from the top.
 */
function arcCurveOf(middle: PanePoint, span: AxisSpan, height: number): ArcCurve {
  const bulgeSide = Math.sign(height);
  const radiusY = Math.abs(height) / ARC_TOP_RATIO;
  const centreReach = bulgeSide * radiusY * ARC_CENTRE_RATIO;
  const topAngle = (bulgeSide * Math.PI) / 2;
  return {
    x: middle.x - span.normalX * centreReach,
    y: middle.y - span.normalY * centreReach,
    radiusX: span.length,
    radiusY,
    rotation: Math.atan2(span.dy, span.dx),
    startAngle: topAngle - ARC_HALF_SPAN_RADIANS,
    endAngle: topAngle + ARC_HALF_SPAN_RADIANS,
  };
}
