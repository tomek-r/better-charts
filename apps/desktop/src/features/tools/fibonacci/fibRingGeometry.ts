import { withOpacityPercent } from '../../../shared/theme/hexColor';
import { distanceToSegment, HIT_TOLERANCE_PX, type PanePoint } from '../geometry/lineGeometry';

/**
 * The pane geometry the two ring tools share: the ellipse a Fib circle draws around the middle of the box
 * the anchors span, the circle a Fib speed resistance arc draws around A, the half of each curve that is
 * drawn, the bands the levels shade, the point each level's label starts at and the hits those curves and
 * those bands answer. Everything is in pane CSS px, where x grows right and y grows down.
 */

/** The side of the row through a curve's centre that a level draws and labels. */
export type FibRingSide = 'upper' | 'lower';

/** How much of one circle an arc tool draws: the half the box faces, or the whole closed circle. */
export type FibRingReach = 'half' | 'full';

/** An ellipse in pane CSS px: its centre and how far it reaches along each axis. */
export interface PaneFibEllipse {
  readonly center: PanePoint;
  readonly radiusX: number;
  readonly radiusY: number;
}

/** One level's curve as the pane places it: the ellipse it draws and the half drawn, or null for the whole. */
export interface PaneFibRingCurve extends PaneFibEllipse {
  readonly half: FibRingSide | null;
}

/** One shown level placed on the pane: the coefficient it sits at, its colour and the curve it draws. */
export interface PaneFibRingLevel {
  readonly value: number;
  readonly color: string;
  readonly curve: PaneFibRingCurve;
}

/** The region one shown level shades: the ring between it and the level inside it, or the disc at the centre. */
export interface FibRingBand {
  readonly outer: PaneFibEllipse;
  /** The ellipse the band is hollow around; null for the disc that reaches down to the centre. */
  readonly inner: PaneFibEllipse | null;
  /** The half the band is cut to, or null while the whole ring is shaded. */
  readonly half: FibRingSide | null;
  readonly color: string;
}

/**
 * One Fib circle level's curve: the ellipse around the middle of the box the anchors span, half as wide and
 * half as tall as that box times the level's coefficient, so level 1 just touches all four sides of the box.
 * A negative coefficient reaches as far as its size does.
 */
export function fibCircleCurve(pointA: PanePoint, pointB: PanePoint, coefficient: number): PaneFibRingCurve {
  const reach = Math.abs(coefficient);
  return {
    center: boxCenterOf(pointA, pointB),
    radiusX: (Math.abs(pointB.x - pointA.x) / 2) * reach,
    radiusY: (Math.abs(pointB.y - pointA.y) / 2) * reach,
    half: null,
  };
}

/**
 * One Fib speed resistance arc level's curve: the circle around A whose radius is the pane distance from A to
 * B times the level's coefficient, drawn as the half on the side the box faces or as the whole circle. A
 * negative coefficient reaches as far as its size does.
 */
export function fibArcCurve(
  pointA: PanePoint,
  pointB: PanePoint,
  coefficient: number,
  reach: FibRingReach,
): PaneFibRingCurve {
  const radius = Math.hypot(pointB.x - pointA.x, pointB.y - pointA.y) * Math.abs(coefficient);
  const half = reach === 'half' ? fibArcSide(pointA, pointB) : null;
  return { center: pointA, radiusX: radius, radiusY: radius, half };
}

/** The side of the row through A that faces B: above it while B sits on A's own row. */
export function fibArcSide(pointA: PanePoint, pointB: PanePoint): FibRingSide {
  return pointB.y <= pointA.y ? 'upper' : 'lower';
}

/** Where a Fib circle level writes its label: the lowest point of its ellipse. */
export function fibCircleLabelPoint(curve: PaneFibRingCurve): PanePoint {
  return { x: curve.center.x, y: curve.center.y + curve.radiusY };
}

/**
 * Where a Fib speed resistance arc level writes its label: the far point of its circle straight above or
 * below A. A full circle labels that same point, on the side of A's row that B sits on.
 */
export function fibArcLabelPoint(curve: PaneFibRingCurve, side: FibRingSide): PanePoint {
  const offset = side === 'upper' ? -curve.radiusX : curve.radiusX;
  return { x: curve.center.x, y: curve.center.y + offset };
}

/**
 * The bands a ring tool shades, innermost first: the disc down to the centre in the innermost shown level's
 * colour, then the ring between each level and the one inside it in the outer level's colour. A level sits
 * at its own size, so a negative coefficient shades the ring its size names. No opacity shades no band, so
 * only a painted band is ever hit.
 */
export function fibRingBandsOf(levels: readonly PaneFibRingLevel[], bandOpacityPercent: number): FibRingBand[] {
  if (bandOpacityPercent <= 0) {
    return [];
  }
  const ordered = [...levels].sort((left, right) => Math.abs(left.value) - Math.abs(right.value));
  const bands: FibRingBand[] = [];
  for (let index = 0; index < ordered.length; index += 1) {
    const level = ordered[index];
    bands.push({
      outer: level.curve,
      inner: index === 0 ? null : ordered[index - 1].curve,
      half: level.curve.half,
      color: withOpacityPercent(level.color, bandOpacityPercent),
    });
  }
  return bands;
}

/** Whether a pane point lies within the hit tolerance of a level's curve, on the side the curve is drawn on. */
export function nearFibRingCurve(x: number, y: number, curve: PaneFibRingCurve): boolean {
  if (!rowIsDrawn(curve.center.y, y, curve.half)) {
    return false;
  }
  return curveDistance(x, y, curve) <= HIT_TOLERANCE_PX;
}

/** Whether a pane point lies inside one of the bands a ring tool shades, on the side the band is drawn on. */
export function pointInFibRingBand(x: number, y: number, band: FibRingBand): boolean {
  if (!rowIsDrawn(band.outer.center.y, y, band.half)) {
    return false;
  }
  if (!ellipseHolds(x, y, band.outer)) {
    return false;
  }
  return band.inner === null || !ellipseHolds(x, y, band.inner);
}

/**
 * Whether a pane point selects a ring drawing: within the hit tolerance of one of its levels' curves, or
 * inside one of the bands those levels shade while the background is on.
 */
export function nearFibRings(
  x: number,
  y: number,
  levels: readonly PaneFibRingLevel[],
  bandOpacityPercent: number,
): boolean {
  if (levels.some((level) => nearFibRingCurve(x, y, level.curve))) {
    return true;
  }
  return fibRingBandsOf(levels, bandOpacityPercent).some((band) => pointInFibRingBand(x, y, band));
}

/** The middle of the box the two anchors span. */
function boxCenterOf(pointA: PanePoint, pointB: PanePoint): PanePoint {
  return { x: (pointA.x + pointB.x) / 2, y: (pointA.y + pointB.y) / 2 };
}

/** Whether a pane row is one a curve draws over: every row while the whole closed curve is drawn. */
function rowIsDrawn(centerY: number, y: number, half: FibRingSide | null): boolean {
  if (half === null) {
    return true;
  }
  return half === 'upper' ? y <= centerY : y >= centerY;
}

/**
 * How far a pane point lies from a curve, in pane CSS px: the first-order distance to the ellipse — the gap
 * between the point and the curve in the ellipse's own scale, over the slope of that scale there — which is
 * exact for the circles an arc draws and keeps a press three px off a wide, flat ellipse three px from it,
 * and the distance to the segment a flat ellipse collapses to.
 */
function curveDistance(x: number, y: number, ellipse: PaneFibEllipse): number {
  if (ellipse.radiusX === 0 || ellipse.radiusY === 0) {
    return flatCurveDistance(x, y, ellipse);
  }
  const offsetX = (x - ellipse.center.x) / ellipse.radiusX;
  const offsetY = (y - ellipse.center.y) / ellipse.radiusY;
  const scale = Math.hypot(offsetX, offsetY);
  if (scale === 0) {
    return Math.min(ellipse.radiusX, ellipse.radiusY);
  }
  const gradient = Math.hypot(offsetX / ellipse.radiusX, offsetY / ellipse.radiusY);
  return (Math.abs(scale - 1) * scale) / gradient;
}

/** How far a pane point lies from a curve whose ellipse collapsed to a segment, or to one point. */
function flatCurveDistance(x: number, y: number, ellipse: PaneFibEllipse): number {
  const { center } = ellipse;
  if (ellipse.radiusX === 0) {
    return distanceToSegment(x, y, center.x, center.y - ellipse.radiusY, center.x, center.y + ellipse.radiusY);
  }
  return distanceToSegment(x, y, center.x - ellipse.radiusX, center.y, center.x + ellipse.radiusX, center.y);
}

/** Whether a pane point lies inside an ellipse; an ellipse with no extent along an axis encloses nothing. */
function ellipseHolds(x: number, y: number, ellipse: PaneFibEllipse): boolean {
  if (ellipse.radiusX === 0 || ellipse.radiusY === 0) {
    return false;
  }
  const offsetX = (x - ellipse.center.x) / ellipse.radiusX;
  const offsetY = (y - ellipse.center.y) / ellipse.radiusY;
  return offsetX * offsetX + offsetY * offsetY <= 1;
}
