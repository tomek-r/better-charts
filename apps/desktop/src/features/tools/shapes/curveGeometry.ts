import {
  distanceToSegment,
  HIT_TOLERANCE_PX,
  pointInPolygon,
  type PanePoint,
  type PaneSize,
} from '../geometry/lineGeometry';

/**
 * The pane geometry the curve tools share: the points a curve adds to its two presses, the Bezier pieces its
 * stored anchors name, the walk its stroke follows, the reach its Extend switches add and where a pane point
 * sits against it. Everything is in pane CSS px, where x grows right and y grows down.
 */

/** One piece of a curve: the ends it runs between and the control points that shape it. */
export interface BezierPiece {
  readonly from: PanePoint;
  readonly to: PanePoint;
  /** The controls in the order the piece passes them: one on a quadratic piece, two on a cubic one. */
  readonly controls: readonly PanePoint[];
}

/** A curve in pane CSS px: the ends its chord runs between, and the pieces it is walked through. */
export interface Curve {
  readonly from: PanePoint;
  readonly to: PanePoint;
  readonly pieces: readonly BezierPiece[];
}

/** Where a pane point sits against a curve: on its stroke, in the area between it and its chord, or nowhere. */
export type CurveHitRegion = 'outline' | 'inside' | null;

/** How far a curve's stroke reaches past its own ends: the pane it may leave, and its two Extend switches. */
export interface CurveReach {
  readonly pane: PaneSize;
  readonly extendLeft: boolean;
  readonly extendRight: boolean;
}

/** The two points a curve's ends point along: one just inside its start, and one just inside its end. */
export interface CurveEndNeighbours {
  readonly afterStart: PanePoint;
  readonly beforeEnd: PanePoint;
}

/**
 * Which of a curve's two ends it is: the end it starts from, or the end it walks to. Every switch and every
 * setting that names a side of the pane names one of these two ends.
 */
export type CurveEnd = 'first' | 'last';

/** How far the point a curve's last press adds stands off its chord, as a share of the chord's own length. */
const BULGE_SHARE = 0.15;

/** Where the middle of a chord sits along it, which is where its bulge starts from. */
const MIDPOINT_SHARE = 0.5;

/** How far along the chord the first of a double curve's two added points sits. */
const DOUBLE_FIRST_SHARE = 0.33;

/** How far along the chord the second of a double curve's two added points sits. */
const DOUBLE_SECOND_SHARE = 0.67;

/** How far a control point sits from the anchor it shapes, as a share of the chord the pieces open from. */
const CONTROL_SHARE = 0.25;

/** How many steps one piece is walked in, and how much of its parameter each step covers. */
const WALK_STEPS = 24;
const WALK_STEP = 1 / WALK_STEPS;

/** How many steps an extension may take, so a piece that leads nowhere cannot walk for ever. */
const EXTENSION_STEP_LIMIT = 256;

/** Which way an extension carries the piece at one end of a curve. */
type ExtensionDirection = 'pastEnd' | 'beforeStart';

/**
 * The points a single curve's last press adds: the middle of its chord, moved off the chord by the bulge the curve
 * bends by.
 */
export function curveAddedPoints(from: PanePoint, to: PanePoint): readonly PanePoint[] {
  const middle = pointAlong(from, to, MIDPOINT_SHARE);
  return [moved(middle, bulgeOf(from, to))];
}

/**
 * The points a double curve's last press adds: one a third and one two thirds along its chord, the first off the
 * chord's right side and the second off its left, each by the same bulge a curve bends by.
 */
export function doubleCurveAddedPoints(from: PanePoint, to: PanePoint): readonly PanePoint[] {
  const bulge = bulgeOf(from, to);
  const first = pointAlong(from, to, DOUBLE_FIRST_SHARE);
  const second = pointAlong(from, to, DOUBLE_SECOND_SHARE);
  return [moved(first, bulge), moved(second, flipped(bulge))];
}

/**
 * The curve three stored anchors name: it runs from `from` to `to` and passes through `through`, as two
 * quadratics meeting there, each shaped by a control a quarter of the chord off that point.
 */
export function curveOf(from: PanePoint, to: PanePoint, through: PanePoint): Curve {
  const controlReach = controlReachOf(from, to);
  return {
    from,
    to,
    pieces: [
      { from, controls: [moved(through, flipped(controlReach))], to: through },
      { from: through, controls: [moved(through, controlReach)], to },
    ],
  };
}

/**
 * The double curve four stored anchors name: it runs from `from` to `to`, bends through `firstBend` and
 * `secondBend`, and joins the quadratic to each bend to a cubic between them.
 */
export function doubleCurveOf(from: PanePoint, to: PanePoint, firstBend: PanePoint, secondBend: PanePoint): Curve {
  const chordReach = controlReachOf(from, secondBend);
  const bendReach = controlReachOf(firstBend, to);
  return {
    from,
    to,
    pieces: [
      { from, controls: [moved(firstBend, flipped(chordReach))], to: firstBend },
      {
        from: firstBend,
        controls: [moved(firstBend, chordReach), moved(secondBend, flipped(bendReach))],
        to: secondBend,
      },
      { from: secondBend, controls: [moved(secondBend, bendReach)], to },
    ],
  };
}

/** The points a curve walks through, from its first end to its last, every piece joined to the one before it. */
export function curvePoints(curve: Curve): PanePoint[] {
  const points: PanePoint[] = [];
  for (const piece of curve.pieces) {
    const walk = walkedPiece(piece);
    // A piece starts where the piece before it ended, so their shared point is walked once, not twice.
    points.push(...(points.length === 0 ? walk : walk.slice(1)));
  }
  return points;
}

/**
 * Which end of a curve sits on the left of the pane: the end with the smaller x, and the first end where both ends
 * stand at the same x. The Extend switches and the Left end and Right end settings all name an end this way.
 */
export function leftEndOf(curve: Curve): CurveEnd {
  return curve.from.x <= curve.to.x ? 'first' : 'last';
}

/**
 * The points a curve's stroke walks: its own curve, with whatever its Extend switches carry past its ends. Each
 * switch names the side of the pane its end sits on, so Extend left carries the end with the smaller x and Extend
 * right the end with the larger one. An extension runs on past the piece at its end until it leaves the pane, and
 * it is stroked, never filled.
 */
export function strokedCurvePoints(curve: Curve, reach: CurveReach): PanePoint[] {
  const beforeStart = endIsExtended(curve, 'first', reach)
    ? extensionPoints(curve.pieces[0], 'beforeStart', reach.pane)
    : [];
  const pastEnd = endIsExtended(curve, 'last', reach)
    ? extensionPoints(curve.pieces[curve.pieces.length - 1], 'pastEnd', reach.pane)
    : [];
  return [...beforeStart, ...curvePoints(curve), ...pastEnd];
}

/**
 * Where a pane point sits against a curve: on its stroke, inside the area its fill closes, or nowhere. The curve
 * is walked as a polyline and the point measured against that, so a press hits a curve on the same tolerance off
 * it that a shape's outline is hit on, and the area the curve encloses is the one between it and its chord. An
 * extension the Extend switches add is stroked too, so a press hits it, but it encloses no area of its own.
 */
export function curveHit(x: number, y: number, curve: Curve, reach: CurveReach): CurveHitRegion {
  if (nearWalk(x, y, strokedCurvePoints(curve, reach))) {
    return 'outline';
  }
  return pointInPolygon(x, y, curvePoints(curve)) ? 'inside' : null;
}

/** The points one step inside each end of a curve, so an arrowhead at that end points the way the curve leaves it. */
export function curveEndNeighbours(curve: Curve): CurveEndNeighbours {
  const firstPiece = curve.pieces[0];
  const lastPiece = curve.pieces[curve.pieces.length - 1];
  return { afterStart: pointOf(firstPiece, WALK_STEP), beforeEnd: pointOf(lastPiece, 1 - WALK_STEP) };
}

/** The points one piece walks: its start, its inner steps and its end, an even step of its parameter apart. */
function walkedPiece(piece: BezierPiece): PanePoint[] {
  const points: PanePoint[] = [];
  for (let step = 0; step <= WALK_STEPS; step += 1) {
    points.push(pointOf(piece, step / WALK_STEPS));
  }
  return points;
}

/** Whether the Extend switch naming the side of the pane one end of a curve sits on is on. */
function endIsExtended(curve: Curve, end: CurveEnd, reach: CurveReach): boolean {
  return leftEndOf(curve) === end ? reach.extendLeft : reach.extendRight;
}

/**
 * The points a piece reaches past its own end, or back before its own start, sampled until the walk leaves the
 * pane and handed back in the order the stroke walks them.
 */
function extensionPoints(piece: BezierPiece, direction: ExtensionDirection, pane: PaneSize): PanePoint[] {
  const end = direction === 'pastEnd' ? 1 : 0;
  const step = direction === 'pastEnd' ? WALK_STEP : -WALK_STEP;
  const reached: PanePoint[] = [];
  for (let index = 1; index <= EXTENSION_STEP_LIMIT; index += 1) {
    const point = pointOf(piece, end + step * index);
    if (!insidePane(point, pane)) {
      break;
    }
    reached.push(point);
  }
  // A piece carried backwards is sampled from its end towards its start, so the stroke walks it the other way.
  return direction === 'pastEnd' ? reached : reached.reverse();
}

/** The point of a piece at one parameter, by de Casteljau: its ends and controls halved down to a single point. */
function pointOf(piece: BezierPiece, t: number): PanePoint {
  let level: PanePoint[] = [piece.from, ...piece.controls, piece.to];
  while (level.length > 1) {
    level = level.slice(1).map((point, index) => pointAlong(level[index], point, t));
  }
  return level[0];
}

/** Whether a pane point lies within the hit tolerance of the polyline a curve walks. */
function nearWalk(x: number, y: number, points: readonly PanePoint[]): boolean {
  for (let index = 1; index < points.length; index += 1) {
    const from = points[index - 1];
    const to = points[index];
    if (distanceToSegment(x, y, from.x, from.y, to.x, to.y) <= HIT_TOLERANCE_PX) {
      return true;
    }
  }
  return false;
}

/** The bulge an added point stands off its chord: the chord turned a quarter turn and scaled to the bulge share. */
function bulgeOf(from: PanePoint, to: PanePoint): PanePoint {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  return { x: -dy * BULGE_SHARE, y: dx * BULGE_SHARE };
}

/** How far a control point sits off the anchor it shapes, towards the other end of the chord it opens from. */
function controlReachOf(from: PanePoint, to: PanePoint): PanePoint {
  return { x: (to.x - from.x) * CONTROL_SHARE, y: (to.y - from.y) * CONTROL_SHARE };
}

/** The point a share of the way from one pane point to another. */
function pointAlong(from: PanePoint, to: PanePoint, share: number): PanePoint {
  return { x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share };
}

/** One pane point moved by an offset. */
function moved(point: PanePoint, offset: PanePoint): PanePoint {
  return { x: point.x + offset.x, y: point.y + offset.y };
}

/** One offset turned the other way about. */
function flipped(offset: PanePoint): PanePoint {
  return { x: -offset.x, y: -offset.y };
}

/** Whether a pane point sits inside the pane's own box. */
function insidePane(point: PanePoint, pane: PaneSize): boolean {
  return point.x >= 0 && point.x <= pane.width && point.y >= 0 && point.y <= pane.height;
}
