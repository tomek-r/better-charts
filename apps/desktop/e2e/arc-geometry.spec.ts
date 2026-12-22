import { expect, test } from '@playwright/test';
import type { PanePoint } from '../src/features/tools/geometry/lineGeometry';
import {
  arcBulgePointOf,
  arcHit,
  arcOf,
  arcTopBulgePointOf,
  type Arc,
  type ArcCurve,
} from '../src/features/tools/shapes/arcGeometry';

/**
 * The arc's pure geometry: the arc three pane points name, the height its top stands above its chord, the
 * ellipse its curve lies on, the point its handles drag the bulge to, and where a pane point sits against it.
 * Pure Node, no browser: every figure here is hand-computed in pane CSS px.
 */

/** How far the top of a 60 degree arc of radius 100 stands above its chord: 100·(1 − √3/2) ≈ 13.397 px. */
const UNSCALED_TOP_PX = 100 * (1 - Math.sqrt(3) / 2);

/** The arc a reading names, or an error, so a test reads the parts of one that exists. */
function arcOfPoints(chordStart: PanePoint, chordEnd: PanePoint, offAxis: PanePoint): Arc {
  const arc = arcOf(chordStart, chordEnd, offAxis);
  if (arc === null) {
    throw new Error('the points named no arc');
  }
  return arc;
}

/** The curve an arc follows, or an error, so a test reads the ellipse of one that curves. */
function curveOf(arc: Arc): ArcCurve {
  if (arc.curve === null) {
    throw new Error('the arc is the straight chord');
  }
  return arc.curve;
}

test('an arc runs its chord between its two ends and tops out at its third point', () => {
  const arc = arcOfPoints({ x: 0, y: 100 }, { x: 100, y: 100 }, { x: 50, y: 40 });
  expect(arc.start).toEqual({ x: 0, y: 100 });
  expect(arc.end).toEqual({ x: 100, y: 100 });
  // The third point sits 60 px above the chord's middle, and so does the top the arc bulges to.
  expect(arc.top).toEqual({ x: 50, y: 40 });
  expect(arc.height).toBe(-60);
});

test('an arc whose top stands the unscaled height is a 60 degree arc of a circle of radius u', () => {
  const arc = arcOfPoints({ x: 0, y: 100 }, { x: 100, y: 100 }, { x: 50, y: 100 - UNSCALED_TOP_PX });
  const curve = curveOf(arc);
  // A 100 px chord names a circle of 100 px radius, centred 100·cos30 = 50·√3 ≈ 86.603 px below the chord.
  expect(curve.radiusX).toBe(100);
  expect(curve.radiusY).toBeCloseTo(100, 10);
  expect(curve.x).toBeCloseTo(50, 10);
  expect(curve.y).toBeCloseTo(100 + 50 * Math.sqrt(3), 10);
  expect(curve.rotation).toBe(0);
});

test('an arc on a slanted chord scales its 60 degree curve across that chord', () => {
  // (0, 0) to (60, 80) is a 100 px chord on the 3-4-5 direction, so its unit normal is (-0.8, 0.6).
  const arc = arcOfPoints({ x: 0, y: 0 }, { x: 60, y: 80 }, { x: -10, y: 70 });
  // The third point sits 50 px off the chord on the normal's side: -10·-0.8 + 70·0.6 = 8 + 42 = 50.
  expect(arc.height).toBe(50);
  expect(arc.top).toEqual({ x: -10, y: 70 });

  const curve = curveOf(arc);
  // Half the chord along the 3-4-5 direction, and 50 px of height scaled by 1/(1 - √3/2) = 4 + 2√3 across it.
  expect(curve.radiusX).toBe(100);
  expect(curve.radiusY).toBeCloseTo(50 * (4 + 2 * Math.sqrt(3)), 10);
  expect(Math.cos(curve.rotation)).toBeCloseTo(0.6, 10);
  expect(Math.sin(curve.rotation)).toBeCloseTo(0.8, 10);
  // The centre sits 50·(4 + 2√3)·cos30 = 150 + 100√3 ≈ 323.205 px beyond the middle along -normal:
  // (30 + 0.8·323.205, 40 - 0.6·323.205) = (288.564, -153.923).
  expect(curve.x).toBeCloseTo(288.5641, 3);
  expect(curve.y).toBeCloseTo(-153.923, 3);
});

test('the third point on either side of the chord puts the arc and its curve on that side', () => {
  const above = arcOfPoints({ x: 0, y: 100 }, { x: 100, y: 100 }, { x: 50, y: 40 });
  const below = arcOfPoints({ x: 0, y: 100 }, { x: 100, y: 100 }, { x: 50, y: 160 });
  expect(above.top).toEqual({ x: 50, y: 40 });
  expect(below.top).toEqual({ x: 50, y: 160 });
  expect(above.height).toBe(-60);
  expect(below.height).toBe(60);
  // 60 px of height is 60·(4 + 2√3) ≈ 447.846 px of radius, so the centre sits 447.846·cos30 ≈ 387.846 px on
  // the far side of the chord from the bulge: 100 + 387.846 above, 100 - 387.846 below.
  expect(curveOf(above).y).toBeCloseTo(487.8461, 3);
  expect(curveOf(below).y).toBeCloseTo(-287.8461, 3);
});

test('an arc less than a pixel high is the straight chord between its ends', () => {
  const flat = arcOfPoints({ x: 0, y: 100 }, { x: 100, y: 100 }, { x: 50, y: 99.5 });
  expect(flat.curve).toBeNull();
  expect(flat.height).toBe(-0.5);
  expect(flat.top).toEqual({ x: 50, y: 99.5 });

  // A whole pixel of height is already a curve.
  const curved = arcOfPoints({ x: 0, y: 100 }, { x: 100, y: 100 }, { x: 50, y: 99 });
  expect(curved.curve).not.toBeNull();
});

test('a press hits an arc on its curve, inside the area under it and nowhere else', () => {
  const arc = arcOfPoints({ x: 0, y: 100 }, { x: 100, y: 100 }, { x: 50, y: 40 });
  expect(arcHit(50, 40, arc)).toBe('outline');
  expect(arcHit(0, 100, arc)).toBe('outline');
  expect(arcHit(100, 100, arc)).toBe('outline');
  // The chord lies 60 px below the top, so a point thirty pixels above the chord is between the two.
  expect(arcHit(50, 70, arc)).toBe('inside');
  expect(arcHit(50, 20, arc)).toBeNull();
  expect(arcHit(50, 200, arc)).toBeNull();
});

test('a flat arc is hit on its chord and nowhere above it', () => {
  const flat = arcOfPoints({ x: 0, y: 100 }, { x: 100, y: 100 }, { x: 50, y: 99.5 });
  expect(arcHit(50, 100, flat)).toBe('outline');
  expect(arcHit(50, 60, flat)).toBeNull();
});

test('an arc keeps its height when an end moves and follows the pointer when its top moves', () => {
  const arc = arcOfPoints({ x: 0, y: 100 }, { x: 100, y: 100 }, { x: 50, y: 40 });
  // The second end moved to (200, 100): the middle moves to (100, 100), so the bulge stays 60 px above it.
  expect(arcBulgePointOf({ x: 0, y: 100 }, { x: 200, y: 100 }, arc.height)).toEqual({ x: 100, y: 40 });
  // A top dragged to (50, 80) names a bulge 20 px above the chord, wherever along the chord the pointer is.
  expect(arcTopBulgePointOf(arc, { x: 50, y: 80 })).toEqual({ x: 50, y: 80 });
  expect(arcTopBulgePointOf(arc, { x: 300, y: 80 })).toEqual({ x: 50, y: 80 });
});

test('a chord of no length names no arc', () => {
  expect(arcOf({ x: 5, y: 5 }, { x: 5, y: 5 }, { x: 20, y: 20 })).toBeNull();
});
