import { HIT_TOLERANCE_PX, nearSegment, pointInPolygon, type PanePoint, type PaneSegment } from './lineGeometry';

/**
 * The pane-space geometry of a slice of a disc: the angles its two edges name, the ends those edges reach,
 * the outline of the slice between an inner and an outer radius, and whether a press lands on it. Everything
 * is in pane CSS px, where x grows right and y grows down, and an angle is measured from the pane's horizontal
 * towards growing y, the way `Math.atan2` reads it.
 */

/** A full turn and half of one: no slice spans more than half a turn, whichever way its edges were picked. */
const FULL_TURN_RADIANS = Math.PI * 2;
const HALF_TURN_RADIANS = Math.PI;

/** The angle one step of a sampled arc spans: a twelfth of a right angle keeps a wide arc within a pixel. */
const ARC_STEP_RADIANS = Math.PI / 24;

/**
 * The smallest sweep worth a slice: a billionth of a radian is a millionth of a pixel at any pane size, so a
 * turn below it names the radius' own direction rather than a sliver.
 */
const MIN_SWEEP_RADIANS = 1e-9;

/** A slice of a disc in pane CSS px: its centre, its two radii and the sweep between its edges. */
export interface PaneArcWedge {
  readonly centre: PanePoint;
  /** How far the slice starts from its centre: 0 for a slice that reaches the centre. */
  readonly innerRadius: number;
  readonly outerRadius: number;
  /** Where the sweep starts, in radians from the pane's horizontal towards growing y. */
  readonly startAngle: number;
  /** How far the sweep turns from `startAngle`, signed: never more than half a turn either way. */
  readonly sweepAngle: number;
}

/** The pane angle of a point seen from a centre, in radians: 0 while the point sits on that centre. */
export function paneAngleOf(centre: PanePoint, point: PanePoint): number {
  return Math.atan2(point.y - centre.y, point.x - centre.x);
}

/**
 * The signed turn in radians from one pane angle to another, the short way round: within (−π, π]. Two edges
 * always span the smaller of the angles between them, so the slice comes out the same whichever way round
 * its last two points were picked and whichever side of the 0° line they fall on.
 */
export function shortTurnRadians(fromAngle: number, toAngle: number): number {
  const turn = wrappedTurn(fromAngle, toAngle);
  return turn > HALF_TURN_RADIANS ? turn - FULL_TURN_RADIANS : turn;
}

/** The turn from one angle to another, wrapped into [0, 2π). */
function wrappedTurn(fromAngle: number, toAngle: number): number {
  const turn = (toAngle - fromAngle) % FULL_TURN_RADIANS;
  return turn < 0 ? turn + FULL_TURN_RADIANS : turn;
}

/** How long the edges of a slice are: the pane distance from its centre to the point its radius reaches. */
export function edgeLengthOf(centre: PanePoint, radiusPoint: PanePoint): number {
  return Math.hypot(radiusPoint.x - centre.x, radiusPoint.y - centre.y);
}

/**
 * The far end of an edge that starts at a centre, points towards a pane point and is `radius` long. A
 * direction with no length reaches nowhere, so such an edge stays at its centre.
 */
export function edgeEnd(centre: PanePoint, towards: PanePoint, radius: number): PanePoint {
  const reach = edgeLengthOf(centre, towards);
  if (reach === 0) {
    return centre;
  }
  const share = radius / reach;
  return { x: centre.x + (towards.x - centre.x) * share, y: centre.y + (towards.y - centre.y) * share };
}

/**
 * The slice three pane points name: centred on `centre`, as wide as `radiusPoint` reaches and turned towards
 * `directionPoint`. Null while there is no slice to fill: a radius point on the centre, a direction point on
 * it, or a direction that runs the same way as the radius, which leaves the first edge on its own.
 */
export function arcWedgeOf(
  centre: PanePoint,
  radiusPoint: PanePoint,
  directionPoint: PanePoint,
  innerRadius = 0,
): PaneArcWedge | null {
  const outerRadius = edgeLengthOf(centre, radiusPoint);
  if (outerRadius === 0 || edgeLengthOf(centre, directionPoint) === 0) {
    return null;
  }
  const startAngle = paneAngleOf(centre, radiusPoint);
  const sweepAngle = shortTurnRadians(startAngle, paneAngleOf(centre, directionPoint));
  if (Math.abs(sweepAngle) < MIN_SWEEP_RADIANS) {
    return null;
  }
  return { centre, innerRadius, outerRadius, startAngle, sweepAngle };
}

/**
 * The outline of the slice in pane CSS px: its outer arc, then its inner arc back, so a slice that reaches
 * the centre ends on the centre itself. The outline closes on the two radial edges the radii span.
 */
export function arcWedgePath(wedge: PaneArcWedge): PanePoint[] {
  const steps = arcStepCount(wedge.sweepAngle);
  const outer = arcPointsOf(wedge, wedge.outerRadius, steps);
  if (wedge.innerRadius <= 0) {
    return [...outer, wedge.centre];
  }
  return [...outer, ...arcPointsOf(wedge, wedge.innerRadius, steps).reverse()];
}

/**
 * Whether a press at the pane point selects the slice: inside it, on its outer arc, on the inner arc a ring
 * leaves behind, or within the hit tolerance of either radial edge.
 */
export function nearArcWedge(wedge: PaneArcWedge, x: number, y: number): boolean {
  if (nearRim(wedge, x, y)) {
    return true;
  }
  const edges = edgeAnglesOf(wedge).map((angle) => radialEdgeOf(wedge, angle));
  return edges.some((edge) => nearSegment(x, y, edge)) || pointInPolygon(x, y, arcWedgePath(wedge));
}

/** How many straight steps sample the arc: at most `ARC_STEP_RADIANS` apart, and one for a tiny sweep. */
function arcStepCount(sweepAngle: number): number {
  return Math.max(1, Math.ceil(Math.abs(sweepAngle) / ARC_STEP_RADIANS));
}

/** The points along one radius of the slice, from its start angle over its whole sweep. */
function arcPointsOf(wedge: PaneArcWedge, radius: number, steps: number): PanePoint[] {
  return Array.from({ length: steps + 1 }, (_, step) =>
    pointOnCircle(wedge.centre, radius, wedge.startAngle + (wedge.sweepAngle * step) / steps),
  );
}

/** One point of a circle around a centre, in pane CSS px. */
function pointOnCircle(centre: PanePoint, radius: number, angle: number): PanePoint {
  return { x: centre.x + radius * Math.cos(angle), y: centre.y + radius * Math.sin(angle) };
}

/** Whether the point lies on the slice's rim, within the hit tolerance of its outer arc or its inner one. */
function nearRim(wedge: PaneArcWedge, x: number, y: number): boolean {
  if (!withinSweep(wedge, paneAngleOf(wedge.centre, { x, y }))) {
    return false;
  }
  const reach = Math.hypot(x - wedge.centre.x, y - wedge.centre.y);
  return nearRadius(reach, wedge.outerRadius) || nearRadius(reach, wedge.innerRadius);
}

/** Whether a point `reach` px from the centre lies on a circle of that radius; radius 0 is the centre. */
function nearRadius(reach: number, radius: number): boolean {
  return radius > 0 && Math.abs(reach - radius) <= HIT_TOLERANCE_PX;
}

/** Whether an angle falls inside the sweep, its two edges included. */
function withinSweep(wedge: PaneArcWedge, angle: number): boolean {
  const turn = shortTurnRadians(wedge.startAngle, angle);
  const along = wedge.sweepAngle < 0 ? -turn : turn;
  return along >= 0 && along <= Math.abs(wedge.sweepAngle);
}

/** The two angles the slice's radial edges sit at: where its sweep starts and where it ends. */
function edgeAnglesOf(wedge: PaneArcWedge): readonly [number, number] {
  return [wedge.startAngle, wedge.startAngle + wedge.sweepAngle];
}

/** One radial edge of the slice, from its inner radius out to its outer one. */
function radialEdgeOf(wedge: PaneArcWedge, angle: number): PaneSegment {
  const inner = pointOnCircle(wedge.centre, wedge.innerRadius, angle);
  const outer = pointOnCircle(wedge.centre, wedge.outerRadius, angle);
  return { x1: inner.x, y1: inner.y, x2: outer.x, y2: outer.y };
}
