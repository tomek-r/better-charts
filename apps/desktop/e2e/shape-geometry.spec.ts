import { expect, test } from '@playwright/test';
import type { PanePoint } from '../src/features/tools/geometry/lineGeometry';
import {
  isOnPolygonOutline,
  rectangleCorners,
  rotatedRectangleCorners,
} from '../src/features/tools/shapes/shapeGeometry';

/**
 * The geometry the shape drawings are built on, checked on its own: the four corners of an upright rectangle
 * from either diagonal, the four corners of a rectangle turned about a middle axis, and whether a pane point
 * lies on the outline of a closed polygon. Pure Node, no browser.
 */

/** A square 40 px on a side, far enough across that its middle is clear of the outline's hit tolerance. */
const SQUARE: readonly PanePoint[] = [
  { x: 0, y: 0 },
  { x: 40, y: 0 },
  { x: 40, y: 40 },
  { x: 0, y: 40 },
];

/** Corners in one order whichever diagonal named them: left to right, top to bottom within a column. */
function sortedCorners(corners: readonly PanePoint[]): PanePoint[] {
  return [...corners].sort((first, second) => first.x - second.x || first.y - second.y);
}

/** Asserts that two corner lists name the same points, to the precision a floating-point slope leaves. */
function expectSameCorners(actual: readonly PanePoint[], expected: readonly PanePoint[]): void {
  expect(actual).toHaveLength(expected.length);
  expected.forEach((point, index) => {
    expect(actual[index].x).toBeCloseTo(point.x, 10);
    expect(actual[index].y).toBeCloseTo(point.y, 10);
  });
}

/**
 * The corners of the rectangle the fixed slanted axis from (0, 0) to (30, 40) names, its width how far
 * `offAxis` sits off that axis line.
 */
function slantedRectangleCorners(offAxis: PanePoint): PanePoint[] {
  return rotatedRectangleCorners({ x: 0, y: 0 }, { x: 30, y: 40 }, offAxis);
}

test.describe('rectangleCorners', () => {
  test('the two diagonal corners name the four corners of an upright rectangle', () => {
    expect(rectangleCorners({ x: 10, y: 20 }, { x: 40, y: 60 })).toEqual([
      { x: 10, y: 20 },
      { x: 40, y: 20 },
      { x: 40, y: 60 },
      { x: 10, y: 60 },
    ]);
  });

  test('either diagonal names the same rectangle, whichever corner the drag started on', () => {
    const forward = rectangleCorners({ x: 10, y: 20 }, { x: 40, y: 60 });
    const backward = rectangleCorners({ x: 40, y: 60 }, { x: 10, y: 20 });

    expect(sortedCorners(backward)).toEqual(sortedCorners(forward));
  });
});

test.describe('rotatedRectangleCorners', () => {
  test('a horizontal axis with its third point below it stands the rectangle on the axis', () => {
    // The axis runs 40 px from (10, 50) to (50, 50); the third point (30, 70) is 20 px below that line.
    expect(rotatedRectangleCorners({ x: 10, y: 50 }, { x: 50, y: 50 }, { x: 30, y: 70 })).toEqual([
      { x: 10, y: 70 },
      { x: 50, y: 70 },
      { x: 50, y: 30 },
      { x: 10, y: 30 },
    ]);
  });

  test('a third point the same distance above the axis names the same rectangle', () => {
    const below = rotatedRectangleCorners({ x: 10, y: 50 }, { x: 50, y: 50 }, { x: 30, y: 70 });
    const above = rotatedRectangleCorners({ x: 10, y: 50 }, { x: 50, y: 50 }, { x: 30, y: 30 });

    expect(above).toEqual(below);
  });

  test('a slanted axis turns the rectangle with it, its width the third point distance from the line', () => {
    // The axis runs from (0, 0) to (30, 40), 50 px long, so its unit normal is (-0.8, 0.6); the third point
    // (0, 10) sits 6 px off the line, which moves each axis end 6 px both ways along that normal.
    const corners = slantedRectangleCorners({ x: 0, y: 10 });

    expectSameCorners(corners, [
      { x: -4.8, y: 3.6 },
      { x: 25.2, y: 43.6 },
      { x: 34.8, y: 36.4 },
      { x: 4.8, y: -3.6 },
    ]);
  });

  test('a third point on the other side of a slanted axis names the same rectangle', () => {
    const oneSide = slantedRectangleCorners({ x: 0, y: 10 });
    // (30, 30) sits 6 px off the same line, on its other side.
    const otherSide = slantedRectangleCorners({ x: 30, y: 30 });

    expectSameCorners(otherSide, oneSide);
  });

  test('the axis runs through the middle of the rectangle it names', () => {
    const corners = slantedRectangleCorners({ x: 0, y: 10 });
    const centre = corners.reduce(
      (sum, point) => ({ x: sum.x + point.x / corners.length, y: sum.y + point.y / corners.length }),
      { x: 0, y: 0 },
    );

    expect(centre.x).toBeCloseTo(15, 10);
    expect(centre.y).toBeCloseTo(20, 10);
  });

  test('an axis of no length names no corners', () => {
    expect(rotatedRectangleCorners({ x: 5, y: 5 }, { x: 5, y: 5 }, { x: 9, y: 9 })).toEqual([]);
  });
});

test.describe('isOnPolygonOutline', () => {
  test('a point on an edge or within the hit tolerance of one is on the outline', () => {
    expect(isOnPolygonOutline(20, 0, SQUARE)).toBe(true);
    expect(isOnPolygonOutline(2, 20, SQUARE)).toBe(true);
    expect(isOnPolygonOutline(43, 20, SQUARE)).toBe(true);
  });

  test('a point well inside the outline or well outside it is off it', () => {
    expect(isOnPolygonOutline(20, 20, SQUARE)).toBe(false);
    expect(isOnPolygonOutline(-10, 20, SQUARE)).toBe(false);
    expect(isOnPolygonOutline(20, 50, SQUARE)).toBe(false);
  });

  test('fewer than two vertices name no edge at all', () => {
    expect(isOnPolygonOutline(0, 0, [])).toBe(false);
    expect(isOnPolygonOutline(0, 0, [{ x: 0, y: 0 }])).toBe(false);
  });
});
