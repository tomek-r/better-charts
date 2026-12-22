import {
  HIT_TOLERANCE_PX,
  clipLineToRect,
  paneSidesReach,
  type PanePoint,
  type PaneSegment,
  type PaneSize,
} from '../geometry/lineGeometry';

/**
 * The pane geometry of the Fib spiral: the ray that leaves anchor A through anchor B and the spiral that winds
 * round A, its radius growing along the Fibonacci numbers. One spiral unit is a fifth of the distance between the
 * anchors, which is the radius of the spiral's fourth step, so the spiral is back on B a whole turn in. Everything
 * is in pane CSS px, where x grows right and y grows down, so a positive turn of a direction reads clockwise.
 */

/** Which way the spiral turns away from the direction it leaves A in. */
export type FibSpiralDirection = 'clockwise' | 'counterclockwise';

/** The two anchors of one spiral: its ray leaves A through B and its spiral winds round A. */
export interface FibSpiralAnchors {
  readonly pointA: PanePoint;
  readonly pointB: PanePoint;
}

/** How far one step of the spiral turns its direction: a quarter turn. */
const QUARTER_TURN_RADIANS = Math.PI / 2;

/** How many steps of the spiral make one whole winding round A, back at the direction it started in. */
const STEPS_PER_WINDING = 4;

/** How many steps the spiral is drawn through: two and a half windings, from A to its last branch. */
const LAST_STEP = 10;

/** How many samples one step of the spiral is drawn with. */
const SAMPLES_PER_STEP = 50;

/** The radii the spiral grows through, one per step: the Fibonacci numbers in the units the anchors set. */
const SPIRAL_RADIUS_FACTORS = [0, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89] as const;

/** The power the radius rises with between two of them, which eases one branch into the next. */
const RADIUS_GROWTH_POWER = 1.15;

/** The step whose radius is the whole distance from A to B; every other step is a fraction of it. */
const UNIT_STEP = 5;

/** How many of the spiral's branches can reach one angle round A: it winds round A two and a half times. */
const BRANCHES_PER_ANGLE = 3;

/** The radius factor of one step: the one below it plus the growth the step's fraction of a unit allows. */
export function fibSpiralRadiusFactor(step: number): number {
  const whole = Math.floor(step);
  if (whole < 0) {
    return SPIRAL_RADIUS_FACTORS[0];
  }
  if (whole >= SPIRAL_RADIUS_FACTORS.length - 1) {
    return SPIRAL_RADIUS_FACTORS[SPIRAL_RADIUS_FACTORS.length - 1];
  }
  const from = SPIRAL_RADIUS_FACTORS[whole];
  const to = SPIRAL_RADIUS_FACTORS[whole + 1];
  return from + (to - from) * (step - whole) ** RADIUS_GROWTH_POWER;
}

/** How far from A one step of the spiral stands, in pane CSS px. */
export function fibSpiralRadiusAt(anchors: FibSpiralAnchors, step: number): number {
  return fibSpiralRadiusFactor(step) * spiralUnitOf(anchors);
}

/** The point one step of the spiral reaches, or null while the anchors name no spiral to draw. */
export function fibSpiralPointAt(
  anchors: FibSpiralAnchors,
  step: number,
  direction: FibSpiralDirection,
): PanePoint | null {
  if (!anchorsAreFinite(anchors) || spiralUnitOf(anchors) === 0) {
    return null;
  }
  const angle = startAngleOf(anchors) + turnSignOf(direction) * step * QUARTER_TURN_RADIANS;
  const radius = fibSpiralRadiusAt(anchors, step);
  return {
    x: anchors.pointA.x + radius * Math.cos(angle),
    y: anchors.pointA.y + radius * Math.sin(angle),
  };
}

/** The whole spiral, sampled from the anchor it starts on to its last branch; empty while there is none. */
export function fibSpiralPointsOf(anchors: FibSpiralAnchors, direction: FibSpiralDirection): readonly PanePoint[] {
  const samples = LAST_STEP * SAMPLES_PER_STEP;
  const points: PanePoint[] = [];
  for (let index = 0; index <= samples; index += 1) {
    const point = fibSpiralPointAt(anchors, index / SAMPLES_PER_STEP, direction);
    if (point === null) {
      return [];
    }
    points.push(point);
  }
  return points;
}

/** The ray from A through B as far as it runs inside the pane, or null while the anchors name no direction. */
export function fibSpiralRayOf(anchors: FibSpiralAnchors, pane: PaneSize): PaneSegment | null {
  const { pointA, pointB } = anchors;
  if (!anchorsAreFinite(anchors) || spiralUnitOf(anchors) === 0) {
    return null;
  }
  const reach = paneSidesReach(pointA.x, pointB.x, false, true);
  return clipLineToRect(pointA.x, pointA.y, pointB.x, pointB.y, pane, reach.extendLeft, reach.extendRight);
}

/**
 * Whether a pane point selects the spiral: of the branches that reach the point's own angle round A, one has to
 * stand within the hit tolerance of it, measured along the direction from A. No other branch is looked at.
 */
export function nearFibSpiral(x: number, y: number, anchors: FibSpiralAnchors, direction: FibSpiralDirection): boolean {
  if (![x, y].every(Number.isFinite) || !anchorsAreFinite(anchors)) {
    return false;
  }
  const unit = spiralUnitOf(anchors);
  if (unit === 0) {
    return false;
  }
  const { pointA } = anchors;
  const radius = Math.hypot(x - pointA.x, y - pointA.y);
  const angle = Math.atan2(y - pointA.y, x - pointA.x);
  const firstStep = branchStepAt(anchors, angle, direction);
  for (let winding = 0; winding < BRANCHES_PER_ANGLE; winding += 1) {
    const step = firstStep + winding * STEPS_PER_WINDING;
    if (step > LAST_STEP) {
      return false;
    }
    if (Math.abs(radius - fibSpiralRadiusFactor(step) * unit) <= HIT_TOLERANCE_PX) {
      return true;
    }
  }
  return false;
}

/** The first step of the spiral whose branch reaches one angle round A, within the first winding, in [0, 4). */
function branchStepAt(anchors: FibSpiralAnchors, angle: number, direction: FibSpiralDirection): number {
  const steps = ((angle - startAngleOf(anchors)) * turnSignOf(direction)) / QUARTER_TURN_RADIANS;
  return ((steps % STEPS_PER_WINDING) + STEPS_PER_WINDING) % STEPS_PER_WINDING;
}

/** The direction the spiral starts along: the one that leaves A towards B. */
function startAngleOf(anchors: FibSpiralAnchors): number {
  return Math.atan2(anchors.pointB.y - anchors.pointA.y, anchors.pointB.x - anchors.pointA.x);
}

/**
 * The sign a turn the way the spiral is asked for takes in pane coordinates. The pane's y grows downward, so a
 * positive turn reads clockwise on it and the other way round is a negative one.
 */
function turnSignOf(direction: FibSpiralDirection): number {
  return direction === 'clockwise' ? 1 : -1;
}

/** How long one spiral unit is: the distance from A to B divided by the step whose radius is that distance. */
function spiralUnitOf(anchors: FibSpiralAnchors): number {
  const { pointA, pointB } = anchors;
  return Math.hypot(pointB.x - pointA.x, pointB.y - pointA.y) / UNIT_STEP;
}

/** Whether the pane can place both anchors: a price off the scale is NaN. */
function anchorsAreFinite({ pointA, pointB }: FibSpiralAnchors): boolean {
  return [pointA.x, pointA.y, pointB.x, pointB.y].every(Number.isFinite);
}
