import { nearSegment, pointInPolygon, type PanePoint, type PaneSegment } from '../geometry/lineGeometry';

/**
 * The pane-space geometry of a Gann square: the box its two corners span, the level lines its side is cut
 * into, the fan lines out of its start corner to the box edge, the quarter ellipses centred on that corner,
 * the rings they reach across and the press tests over all of it. Everything is measured from the start and
 * the end corner alone, so a square measured from two anchors and one given a free end corner come out of
 * the same rules. All of it is in pane CSS px, where x grows right and y grows down.
 */

/** The two corners of one figure: the corner every line and arc starts from, and the corner it runs to. */
export interface GannSquareCorners {
  readonly start: PanePoint;
  readonly end: PanePoint;
}

/** Which anchor of a drawing a square starts from: A, or B while the drawing is reversed. */
export type GannSquareOrder = 'fromA' | 'fromB';

/** The radii of one arc in pane CSS px: how far its quarter ellipse reaches along each axis of the box. */
export interface GannSquareArcRadii {
  readonly x: number;
  readonly y: number;
}

/** One stretch of the quarter turn an arc spans, in radians, from the edge its start corner shares. */
interface GannSquareTurnRange {
  readonly start: number;
  readonly end: number;
}

/** How far a box reaches from its start corner along each axis, signed: negative when it runs left or up. */
interface GannSquareExtent {
  readonly width: number;
  readonly height: number;
}

/** How many steps the side of a square takes: one anchor distance each, and one level every step. */
export const GANN_SQUARE_DIVISIONS = 5;

/** A quarter turn, in radians: how far an arc turns from one box edge to the edge beside it. */
const QUARTER_TURN_RADIANS = Math.PI / 2;

/** How many straight steps sample a quarter arc: a twelfth of a right angle each keeps an arc within 1 px. */
const ARC_SAMPLE_STEPS = 12;

/** The reach that fills the box exactly: an arc that reaches further runs past its edges and is cut. */
const BOX_REACH = 1;

/** The whole quarter turn an arc turns through unless the box cuts it short. */
const QUARTER_TURN: GannSquareTurnRange = { start: 0, end: QUARTER_TURN_RADIANS };

/**
 * The corner a square reaches from `start` towards `towards`: its side is as many anchor distances long as
 * the square has divisions, and it runs right or left and down or up the way `towards` lies.
 */
export function gannSquareCornersOf(start: PanePoint, towards: PanePoint): GannSquareCorners | null {
  const distance = Math.hypot(towards.x - start.x, towards.y - start.y);
  if (distance === 0) {
    return null;
  }
  const side = GANN_SQUARE_DIVISIONS * distance;
  return {
    start,
    end: {
      x: start.x + sideWayOf(towards.x, start.x) * side,
      y: start.y + sideWayOf(towards.y, start.y) * side,
    },
  };
}

/** The corners of one drawing's figure: from A towards B, or from B towards A while the drawing is reversed. */
export function gannSquareCornersFor(
  pointA: PanePoint,
  pointB: PanePoint,
  order: GannSquareOrder,
): GannSquareCorners | null {
  if (order === 'fromB') {
    return gannSquareCornersOf(pointB, pointA);
  }
  return gannSquareCornersOf(pointA, pointB);
}

/**
 * The corners of a figure whose end corner is the second anchor itself, so its width and its height are
 * whatever the two anchors span: from A to B, or from B to A while the drawing is reversed.
 */
export function gannSquareCornersBetween(
  pointA: PanePoint,
  pointB: PanePoint,
  order: GannSquareOrder,
): GannSquareCorners {
  return order === 'fromB' ? { start: pointB, end: pointA } : { start: pointA, end: pointB };
}

/** Which way the side runs along one axis: towards the other anchor, or right and down when the two tie. */
function sideWayOf(towards: number, from: number): number {
  return towards >= from ? 1 : -1;
}

/** How far a box reaches from its start corner along each axis. */
function extentOf(corners: GannSquareCorners): GannSquareExtent {
  return { width: corners.end.x - corners.start.x, height: corners.end.y - corners.start.y };
}

/** The lines one level draws: the vertical down the box and the horizontal across it, `share` of the way in. */
export function gannSquareLevelLinesOf(corners: GannSquareCorners, share: number): PaneSegment[] {
  const { start, end } = corners;
  const x = start.x + share * (end.x - start.x);
  const y = start.y + share * (end.y - start.y);
  return [
    { x1: x, y1: start.y, x2: x, y2: end.y },
    { x1: start.x, y1: y, x2: end.x, y2: y },
  ];
}

/**
 * The fan line of one ratio: it leaves the start corner and ends on the box edge that ratio reaches, the
 * ratio's x over its y measuring how far along that edge it lands.
 */
export function gannSquareFanLineOf(corners: GannSquareCorners, numerator: number, denominator: number): PaneSegment {
  const { start, end } = corners;
  const { width, height } = extentOf(corners);
  if (numerator > denominator) {
    return { x1: start.x, y1: start.y, x2: end.x, y2: start.y + (denominator / numerator) * height };
  }
  return { x1: start.x, y1: start.y, x2: start.x + (numerator / denominator) * width, y2: end.y };
}

/**
 * How far the arc at one ratio reaches, as a share of the box's own sides: the ratio's x and y measured in
 * fifths from the start corner. A reach over 1 runs past the box and is cut to it.
 */
export function gannSquareArcReachOf(numerator: number, denominator: number): number {
  return Math.hypot(numerator, denominator) / GANN_SQUARE_DIVISIONS;
}

/** The radii of the arc at one reach: the box's own sides scaled by it, so the arc passes the ratio's point. */
export function gannSquareArcRadiiOf(corners: GannSquareCorners, reach: number): GannSquareArcRadii {
  const { width, height } = extentOf(corners);
  return { x: reach * width, y: reach * height };
}

/**
 * The outline of one arc inside the box, from one box edge to the next: the quarter ellipse its reach names,
 * cut where it runs past the box. An arc that reaches past both box edges at once keeps nothing.
 */
export function gannSquareArcOutlineOf(corners: GannSquareCorners, reach: number): PanePoint[] {
  const turn = keptTurnOf(reach);
  if (turn === null) {
    return [];
  }
  return arcPointsOf(corners, reach, turn);
}

/**
 * The outline of the ring one arc fills behind it, between the arc before it and itself: both arcs traced
 * round the start corner and cut to the box, so a ring also covers the stretch its arc runs past the box.
 */
export function gannSquareRingOutlineOf(
  corners: GannSquareCorners,
  innerReach: number,
  outerReach: number,
): PanePoint[] {
  const outer = quarterPointsInBoxOf(corners, outerReach);
  const inner = quarterPointsInBoxOf(corners, innerReach);
  inner.reverse();
  return [...outer, ...inner];
}

/** The whole quarter turn of one arc, every point of it kept inside the box. */
function quarterPointsInBoxOf(corners: GannSquareCorners, reach: number): PanePoint[] {
  return arcPointsOf(corners, reach, QUARTER_TURN).map((point) => keptInBox(corners, point));
}

/** The turn of the quarter ellipse the box keeps: the whole quarter until the arc runs past a box edge. */
function keptTurnOf(reach: number): GannSquareTurnRange | null {
  if (reach <= BOX_REACH) {
    return QUARTER_TURN;
  }
  const cut = Math.acos(BOX_REACH / reach);
  const end = QUARTER_TURN_RADIANS - cut;
  if (cut >= end) {
    return null;
  }
  return { start: cut, end };
}

/** The arc at one reach over one stretch of the quarter turn, in straight steps of a twelfth of a right angle. */
function arcPointsOf(corners: GannSquareCorners, reach: number, turn: GannSquareTurnRange): PanePoint[] {
  const radii = gannSquareArcRadiiOf(corners, reach);
  const points: PanePoint[] = [];
  for (let step = 0; step <= ARC_SAMPLE_STEPS; step += 1) {
    const angle = turn.start + ((turn.end - turn.start) * step) / ARC_SAMPLE_STEPS;
    points.push({
      x: corners.start.x + radii.x * Math.cos(angle),
      y: corners.start.y + radii.y * Math.sin(angle),
    });
  }
  return points;
}

/** A point of one arc put onto the box, so a ring covers the stretch an arc reaches past a box edge. */
function keptInBox(corners: GannSquareCorners, point: PanePoint): PanePoint {
  return {
    x: between(point.x, corners.start.x, corners.end.x),
    y: between(point.y, corners.start.y, corners.end.y),
  };
}

/** A value kept between the two ends of one axis, whichever of them is the lower. */
function between(value: number, first: number, second: number): number {
  return Math.min(Math.max(value, Math.min(first, second)), Math.max(first, second));
}

/** The straight steps between neighbouring pane points, in order: what one outline is stroked and tested as. */
export function segmentsOfPath(points: readonly PanePoint[]): PaneSegment[] {
  const steps: PaneSegment[] = [];
  for (let index = 1; index < points.length; index += 1) {
    const from = points[index - 1];
    const to = points[index];
    steps.push({ x1: from.x, y1: from.y, x2: to.x, y2: to.y });
  }
  return steps;
}

/** Whether a pane point lies within the hit tolerance of any of the steps a figure is stroked in. */
export function nearGannSquareSegments(x: number, y: number, steps: readonly PaneSegment[]): boolean {
  return steps.some((step) => nearSegment(x, y, step));
}

/** Whether a pane point falls inside one ring an arc fills behind it. */
export function insideGannSquareRing(x: number, y: number, outline: readonly PanePoint[]): boolean {
  return pointInPolygon(x, y, outline);
}

/** How far a label stands outside its corner of the box, in pane CSS px. */
export const GANN_SQUARE_LABEL_GAP_PX = 10;

/** The corner of the box a label stands beside: a start or end time with a start or end price. */
export type GannSquareLabelCorner = 'startTimeEndPrice' | 'endTimeStartPrice' | 'endCorner';

/** One axis of a labeled corner: the corner the box starts at or the one it ends at. */
type GannSquareCornerSide = 'start' | 'end';

/** The two axes of one labeled corner of the box. */
interface GannSquareCornerSides {
  readonly x: GannSquareCornerSide;
  readonly y: GannSquareCornerSide;
}

/** Where one label stands outside its corner of the box: its text anchor and the alignment it reads from. */
export interface GannSquareLabelPlacement {
  readonly x: number;
  readonly y: number;
  readonly textAlign: 'left' | 'right';
  readonly textBaseline: 'top' | 'bottom';
}

/** The two box sides of each labeled corner of the figure. */
const LABEL_CORNER_SIDES: Record<GannSquareLabelCorner, GannSquareCornerSides> = {
  startTimeEndPrice: { x: 'start', y: 'end' },
  endTimeStartPrice: { x: 'end', y: 'start' },
  endCorner: { x: 'end', y: 'end' },
};

/**
 * Where one label stands beside a corner of the box: ten pixels clear of it on the side away from the box,
 * its text aligned and based so it grows away from the box as well.
 */
export function gannSquareLabelPlacementOf(
  corners: GannSquareCorners,
  corner: GannSquareLabelCorner,
): GannSquareLabelPlacement {
  const sides = LABEL_CORNER_SIDES[corner];
  const point = cornerPointOf(corners, sides);
  const outX = outsideDirectionOf(corners.start.x, corners.end.x, sides.x);
  const outY = outsideDirectionOf(corners.start.y, corners.end.y, sides.y);
  return {
    x: point.x + outX * GANN_SQUARE_LABEL_GAP_PX,
    y: point.y + outY * GANN_SQUARE_LABEL_GAP_PX,
    textAlign: outX > 0 ? 'left' : 'right',
    textBaseline: outY > 0 ? 'top' : 'bottom',
  };
}

/** The point of one labeled corner of the box, each axis taken from the start or the end corner. */
function cornerPointOf(corners: GannSquareCorners, sides: GannSquareCornerSides): PanePoint {
  return {
    x: sides.x === 'start' ? corners.start.x : corners.end.x,
    y: sides.y === 'start' ? corners.start.y : corners.end.y,
  };
}

/** Which way points away from the box on one axis from the side of it a label takes: right or down is 1. */
function outsideDirectionOf(start: number, end: number, side: GannSquareCornerSide): number {
  const boxDirection = end >= start ? 1 : -1;
  return side === 'start' ? -boxDirection : boxDirection;
}
