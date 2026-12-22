import { expect, test } from '@playwright/test';
import type { PanePoint, PaneSize } from '../src/features/tools/geometry/lineGeometry';
import {
  curveAddedPoints,
  curveHit,
  curveOf,
  curvePoints,
  doubleCurveAddedPoints,
  doubleCurveOf,
  strokedCurvePoints,
  type CurveReach,
} from '../src/features/tools/shapes/curveGeometry';

/**
 * The pane geometry of the curve and the double curve, worked by hand: the points the last press adds, the curve
 * running through them, an extension past an end, and where a press lands against the curve. Pure Node, no
 * browser: every number is the arithmetic the facts give, written out in pane CSS px.
 */

/** The first pressed anchor, the chord's left end. */
const FROM: PanePoint = { x: 100, y: 100 };

/** The second pressed anchor, the chord's right end: a flat chord 100 px long. */
const TO: PanePoint = { x: 200, y: 100 };

/** The point the single curve's last press adds: the chord's middle, 15 px below it. */
const BEND: PanePoint = { x: 150, y: 115 };

/** The two points the double curve's last press adds: a third and two thirds along, either side of the chord. */
const FIRST_BEND: PanePoint = { x: 133, y: 115 };
const SECOND_BEND: PanePoint = { x: 167, y: 85 };

/** The pane the extensions walk out of, with room on every side of the chord. */
const PANE: PaneSize = { width: 400, height: 300 };

/** The reach of a curve with neither Extend switch on, so its stroke stays its own curve. */
const PLAIN_REACH: CurveReach = { pane: PANE, extendLeft: false, extendRight: false };

/** The reach of a curve whose Extend left switch alone carries the smaller-x end on past it. */
const EXTENDING_LEFT_REACH: CurveReach = { pane: PANE, extendLeft: true, extendRight: false };

/** The reach of a curve whose Extend right switch alone carries the larger-x end on past it. */
const EXTENDING_RIGHT_REACH: CurveReach = { pane: PANE, extendLeft: false, extendRight: true };

/** Expects a computed pane point to sit where the hand arithmetic puts it. */
function expectPointAt(point: PanePoint, x: number, y: number): void {
  expect(point.x).toBeCloseTo(x, 9);
  expect(point.y).toBeCloseTo(y, 9);
}

/** How far the nearest point of a walk lies from a pane point. */
function nearestDistance(points: readonly PanePoint[], target: PanePoint): number {
  return Math.min(...points.map((point) => Math.hypot(point.x - target.x, point.y - target.y)));
}

/** Whether every point of a walk stays inside the pane. */
function allInsidePane(points: readonly PanePoint[], pane: PaneSize): boolean {
  return points.every((point) => point.x >= 0 && point.x <= pane.width && point.y >= 0 && point.y <= pane.height);
}

/** How far a walk reaches across the pane: its smallest x and its largest. */
interface PaneExtent {
  readonly left: number;
  readonly right: number;
}

/** How far across the pane a walk of a curve's stroke reaches. */
function xExtentOf(points: readonly PanePoint[]): PaneExtent {
  const xs = points.map((point) => point.x);
  return { left: Math.min(...xs), right: Math.max(...xs) };
}

test('the point a curve adds sits off the middle of its chord', () => {
  const added = curveAddedPoints(FROM, TO);

  expect(added).toHaveLength(1);
  expectPointAt(added[0], 150, 115);
});

test('the two points a double curve adds sit a third and two thirds along, either side of its chord', () => {
  const added = doubleCurveAddedPoints(FROM, TO);

  expect(added).toHaveLength(2);
  expectPointAt(added[0], 133, 115);
  expectPointAt(added[1], 167, 85);
});

test('a curve runs from its first press through the point its last press adds to its second', () => {
  const walked = curvePoints(curveOf(FROM, TO, BEND));

  expect(walked[0]).toEqual(FROM);
  expect(walked[walked.length - 1]).toEqual(TO);
  expect(nearestDistance(walked, BEND)).toBeLessThan(1e-9);
});

test('a double curve runs through both points its last press adds', () => {
  const walked = curvePoints(doubleCurveOf(FROM, TO, FIRST_BEND, SECOND_BEND));

  expect(walked[0]).toEqual(FROM);
  expect(walked[walked.length - 1]).toEqual(TO);
  expect(nearestDistance(walked, FIRST_BEND)).toBeLessThan(1e-9);
  expect(nearestDistance(walked, SECOND_BEND)).toBeLessThan(1e-9);
});

test('Extend right carries a left-to-right curve on past its last press until it leaves the pane', () => {
  const curve = curveOf(FROM, TO, BEND);
  const plain = curvePoints(curve);
  const extended = strokedCurvePoints(curve, EXTENDING_RIGHT_REACH);

  expect(extended.slice(0, plain.length)).toEqual(plain);
  expect(extended.length).toBeGreaterThan(plain.length);
  const reached = extended[extended.length - 1];
  expect(reached.x).toBeGreaterThan(TO.x);
  // The walk stops the step it would leave the pane on, so it reaches the pane's own top edge and no further.
  expect(reached.y).toBeLessThan(5);
  expect(allInsidePane(extended, PANE)).toBe(true);
});

test('Extend left carries a left-to-right curve on back before its first press until it leaves the pane', () => {
  const curve = curveOf(FROM, TO, BEND);
  const plain = curvePoints(curve);
  const extended = strokedCurvePoints(curve, EXTENDING_LEFT_REACH);

  expect(extended.slice(extended.length - plain.length)).toEqual(plain);
  expect(extended.length).toBeGreaterThan(plain.length);
  const reached = extended[0];
  expect(reached.x).toBeLessThan(FROM.x);
  expect(reached.y).toBeLessThan(5);
  expect(allInsidePane(extended, PANE)).toBe(true);
});

test('a curve with neither Extend switch on is walked as its own curve alone', () => {
  const curve = curveOf(FROM, TO, BEND);

  const stroke = strokedCurvePoints(curve, PLAIN_REACH);

  expect(stroke).toEqual(curvePoints(curve));
});

test('a press hits a curve on its stroke, inside it between curve and chord, and nowhere off it', () => {
  const curve = curveOf(FROM, TO, BEND);

  expect(curveHit(BEND.x, BEND.y, curve, PLAIN_REACH)).toBe('outline');
  expect(curveHit(150, 107, curve, PLAIN_REACH)).toBe('inside');
  expect(curveHit(150, 130, curve, PLAIN_REACH)).toBeNull();
});

test('a press on the stroke an Extend switch adds hits with the switch on and misses with it off', () => {
  const curve = curveOf(FROM, TO, BEND);

  // The right extension carries the chord's last piece on past (200, 100), and stands at (250, 55) a whole step
  // of that piece's parameter beyond its end.
  expect(curveHit(250, 55, curve, EXTENDING_RIGHT_REACH)).toBe('outline');
  expect(curveHit(250, 55, curve, PLAIN_REACH)).toBeNull();
});

test('a press beside the stroke an Extend switch adds misses it', () => {
  const curve = curveOf(FROM, TO, BEND);

  // (250, 100) sits well below the extension's own point at (250, 55), off every stroke either reach walks.
  expect(curveHit(250, 100, curve, EXTENDING_RIGHT_REACH)).toBeNull();
});

test('a curve placed right to left extends on the side of the pane its Extend switch names', () => {
  const rightToLeft = curveOf(TO, FROM, BEND);

  const extendingLeft = xExtentOf(strokedCurvePoints(rightToLeft, EXTENDING_LEFT_REACH));
  expect(extendingLeft.left).toBeLessThan(FROM.x);
  expect(extendingLeft.right).toBeCloseTo(TO.x, 9);

  const extendingRight = xExtentOf(strokedCurvePoints(rightToLeft, EXTENDING_RIGHT_REACH));
  expect(extendingRight.right).toBeGreaterThan(TO.x);
  expect(extendingRight.left).toBeCloseTo(FROM.x, 9);
});

test('a point only the extensions enclose is not inside the curve', () => {
  const curve = curveOf(FROM, TO, BEND);
  const extended = { pane: PANE, extendLeft: true, extendRight: true };

  // (150, 50) sits between the two extensions and above the chord, so only the stroke the switches add closes it
  // in, while the area the curve fills is still the one between the curve and its chord.
  expect(curveHit(150, 50, curve, extended)).toBeNull();
  expect(curveHit(150, 107, curve, extended)).toBe('inside');
});
