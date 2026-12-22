import { expect, test } from '@playwright/test';
import { circleOf, ellipseOf, ellipseSidePoints, type Oval, ovalHit } from '../src/features/tools/shapes/ovalGeometry';

/**
 * The round shapes' pure geometry: the circle two anchors name, the ellipse three anchors name, the two ends
 * of its other axis, and where a pane point sits against an oval. Pure Node, no browser: every figure here is
 * hand-computed in pane CSS px.
 */

/** How far off an oval's curve the points that are still on its outline are placed, in CSS px. */
const OFF_CURVE_PX = 0.25;

/** The oval a reading names, or an error, so a test reads the radii of one that exists. */
function ovalOf(oval: Oval | null): Oval {
  if (oval === null) {
    throw new Error('the anchors named no oval');
  }
  return oval;
}

test('a circle is as wide as the distance from its centre to its edge point', () => {
  const circle = ovalOf(circleOf({ x: 100, y: 100 }, { x: 130, y: 140 }));
  // A 30 by 40 step is a 50 px radius, and a circle is never turned.
  expect(circle).toEqual({ x: 100, y: 100, radiusX: 50, radiusY: 50, rotation: 0 });
});

test('an ellipse runs one axis from its first two anchors and the other across its third', () => {
  const ellipse = ovalOf(ellipseOf({ x: 0, y: 0 }, { x: 60, y: 80 }, { x: 6, y: 58 }));
  // (0, 0) to (60, 80) is a 100 px axis on the 3-4-5 direction, so a 50 px half axis centred on (30, 40).
  expect(ellipse.x).toBe(30);
  expect(ellipse.y).toBe(40);
  expect(ellipse.radiusX).toBe(50);
  expect(ellipse.radiusY).toBe(30);
  expect(Math.cos(ellipse.rotation)).toBeCloseTo(0.6, 10);
  expect(Math.sin(ellipse.rotation)).toBeCloseTo(0.8, 10);

  // The third anchor sits 30 px off the axis' line, so the ends of the other axis are 30 px either side of
  // the centre along the axis' normal (-0.8, 0.6): (30 - 24, 40 + 18) and (30 + 24, 40 - 18).
  const [firstSide, secondSide] = ellipseSidePoints(ellipse);
  expect(firstSide.x).toBeCloseTo(6, 10);
  expect(firstSide.y).toBeCloseTo(58, 10);
  expect(secondSide.x).toBeCloseTo(54, 10);
  expect(secondSide.y).toBeCloseTo(22, 10);
});

test('a pane point is on a circle outline, inside it or nowhere near it', () => {
  const circle = ovalOf(circleOf({ x: 100, y: 100 }, { x: 150, y: 100 }));
  expect(ovalHit(150, 100, circle)).toBe('outline');
  expect(ovalHit(100, 150 + OFF_CURVE_PX, circle)).toBe('outline');
  expect(ovalHit(100, 130, circle)).toBe('inside');
  expect(ovalHit(200, 100, circle)).toBeNull();
  // Seventy pixels above the centre is twenty pixels clear of the fifty pixel radius.
  expect(ovalHit(100, 30, circle)).toBeNull();
});

test('a flat oval answers a point on its long side and off its flat end the same way', () => {
  // An oval forty times wider than it is tall: 400 px across and 30 px up.
  const flatOval: Oval = { x: 0, y: 0, radiusX: 400, radiusY: 30, rotation: 0 };
  expect(ovalHit(0, 0, flatOval)).toBe('inside');
  expect(ovalHit(200, 0, flatOval)).toBe('inside');
  expect(ovalHit(400, 0, flatOval)).toBe('outline');
  expect(ovalHit(0, 30, flatOval)).toBe('outline');
  expect(ovalHit(0, 30 + OFF_CURVE_PX, flatOval)).toBe('outline');
  expect(ovalHit(0, 90, flatOval)).toBeNull();
});

test('an axis of no length names no ellipse and no circle', () => {
  expect(ellipseOf({ x: 5, y: 5 }, { x: 5, y: 5 }, { x: 20, y: 20 })).toBeNull();
  expect(circleOf({ x: 5, y: 5 }, { x: 5, y: 5 })).toBeNull();
});
