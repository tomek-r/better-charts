import { expect, test } from '@playwright/test';
import { PRICE_PANE } from '../src/features/chart/engine/drawings/drawingPaneStore';
import type { ChartToolHost } from '../src/features/chart/engine/tools/toolContract';
import { anchorFromPointer } from '../src/features/tools/geometry/anchorPoint';
import {
  TwoCornerGesture,
  type CornerAnchors,
  type PanePoint,
  type PlacedCorners,
} from '../src/features/tools/geometry/twoCornerGesture';
import { createPreviewToolHost } from './helpers/fakeToolHost';

/** The preview host's bars and pane: one-minute bars twenty pixels apart over a 400-pixel-tall pane. */
const FIRST_BAR_SECONDS = 1020;
const BAR_SECONDS = 60;
const BAR_WIDTH_PX = 20;
const PANE_HEIGHT_PX = 400;

/** The corners the specs press: x = 20 is the 1 080 s bar and y = 100 is price 300. */
const FIRST_CORNER: PanePoint = { x: 20, y: 100 };
const SECOND_CORNER: PanePoint = { x: 60, y: 200 };

/** The two bars those corners sit on, in milliseconds. */
const FIRST_CORNER_TIME_MS = 1_080_000;
const SECOND_CORNER_TIME_MS = 1_200_000;

/** How far a chart's geometry has moved a corner's bar and price on its pane. */
interface GeometryShift {
  x: number;
  y: number;
}

/** How far the chart's geometry moves between the presses: bars slide right and prices drop. */
const GEOMETRY_SHIFT: GeometryShift = { x: 100, y: 40 };

/** The second corner where the moved geometry places it: still the 1 200 s bar and price 200. */
const SHIFTED_SECOND_CORNER: PanePoint = {
  x: SECOND_CORNER.x + GEOMETRY_SHIFT.x,
  y: SECOND_CORNER.y + GEOMETRY_SHIFT.y,
};

/** A preview host whose geometry a spec can move under a running gesture, as scrolling and rescaling do. */
interface MovableHost {
  readonly host: ChartToolHost;
  moveGeometry(shift: GeometryShift): void;
}

/** Creates a preview host whose bars and prices sit at a shift a spec can change between presses. */
function createMovableHost(): MovableHost {
  const shift: GeometryShift = { x: 0, y: 0 };
  const base = createPreviewToolHost();
  const geometry = {
    ...base.geometry,
    timeToX: (timeMs: number) => barX(timeMs) + shift.x,
    xToTime: (x: number) => barTimeMsAt(x - shift.x),
    priceToY: (price: number) => priceY(price, shift.y),
    yToPrice: (y: number) => PANE_HEIGHT_PX - (y - shift.y),
    slotAt: (x: number) => Math.round((x - shift.x) / BAR_WIDTH_PX),
  };
  return {
    host: { ...base, geometry } as unknown as ChartToolHost,
    moveGeometry: (next) => {
      shift.x = next.x;
      shift.y = next.y;
    },
  };
}

/** The x an unmoved preview host gives a bar time. */
function barX(timeMs: number): number {
  return ((timeMs / 1000 - FIRST_BAR_SECONDS) / BAR_SECONDS) * BAR_WIDTH_PX;
}

/** The time at an unmoved preview host's x. */
function barTimeMsAt(x: number): number {
  return (FIRST_BAR_SECONDS + (x / BAR_WIDTH_PX) * BAR_SECONDS) * 1000;
}

/** The y a preview host gives a price once its geometry has moved down by `offsetY` pixels. */
function priceY(price: number, offsetY: number): number {
  return PANE_HEIGHT_PX - price + offsetY;
}

/** Presses a corner with the purpose the pointer gives a new drawing. */
function pressCorner(gesture: TwoCornerGesture, corner: PanePoint): boolean {
  return gesture.press(corner.x, corner.y, 'startNewDrawing');
}

/** A gesture over the host given, reading its corners without the magnet, as Zoom reads them. */
function gestureOn(host: ChartToolHost): TwoCornerGesture {
  return new TwoCornerGesture(host, anchorFromPointer);
}

/** A gesture on a fresh preview host, its first corner pressed and released and waiting for the second. */
function waitingGesture(): TwoCornerGesture {
  const gesture = gestureOn(createMovableHost().host);
  pressCorner(gesture, FIRST_CORNER);
  expect(gesture.release()).toBe('waiting');
  return gesture;
}

/** The gesture's anchors; only a spec that placed both corners asks for them. */
function anchorsOf(gesture: TwoCornerGesture): CornerAnchors {
  const anchors = gesture.anchors();
  if (anchors === null) {
    throw new Error('The gesture holds no corner anchors.');
  }
  return anchors;
}

/** The gesture's corners as its pane places them now; only a spec that placed them asks for them. */
function placedOf(gesture: TwoCornerGesture): PlacedCorners {
  const placed = gesture.placedCorners();
  if (placed === null) {
    throw new Error('The gesture has no corners on its pane.');
  }
  return placed;
}

test.describe('two-corner gesture', () => {
  test('two presses place both corners and frame their area', () => {
    const gesture = gestureOn(createMovableHost().host);

    expect(pressCorner(gesture, FIRST_CORNER)).toBe(true);
    expect(gesture.release()).toBe('waiting');
    expect(gesture.hasFrame()).toBe(true);

    expect(pressCorner(gesture, SECOND_CORNER)).toBe(true);
    expect(gesture.release()).toBe('framed');
    expect(gesture.paneId).toBe(PRICE_PANE);
    expect(gesture.framesArea()).toBe(true);
    const anchors = anchorsOf(gesture);
    expect(anchors.from.timeMs).toBe(FIRST_CORNER_TIME_MS);
    expect(anchors.to.timeMs).toBe(SECOND_CORNER_TIME_MS);
  });

  test('a press dragged to the second corner frames the area on release', () => {
    const gesture = gestureOn(createMovableHost().host);

    expect(pressCorner(gesture, FIRST_CORNER)).toBe(true);
    expect(gesture.follow(SECOND_CORNER.x, SECOND_CORNER.y)).toBe(true);
    expect(gesture.release()).toBe('framed');
    expect(gesture.framesArea()).toBe(true);
  });

  test('a still second press on the first corner waits for a corner away from it', () => {
    const gesture = waitingGesture();

    pressCorner(gesture, FIRST_CORNER);
    expect(gesture.release()).toBe('waiting');
    expect(gesture.hasFrame()).toBe(true);

    pressCorner(gesture, SECOND_CORNER);
    expect(gesture.release()).toBe('framed');
  });

  test('a cancel after a finished release leaves the waiting corner alone', () => {
    const gesture = waitingGesture();

    expect(gesture.cancel()).toBe(false);
    expect(gesture.hasFrame()).toBe(true);
    expect(anchorsOf(gesture).from.timeMs).toBe(FIRST_CORNER_TIME_MS);
  });

  test('a cancel during a press drops the frame and ignores the release after it', () => {
    const gesture = gestureOn(createMovableHost().host);

    pressCorner(gesture, FIRST_CORNER);
    expect(gesture.follow(SECOND_CORNER.x, SECOND_CORNER.y)).toBe(true);
    expect(gesture.cancel()).toBe(true);
    expect(gesture.hasFrame()).toBe(false);
    expect(gesture.anchors()).toBeNull();
    expect(gesture.release()).toBe('ignored');
  });

  test('corners keep their bars after the geometry moves', () => {
    const movable = createMovableHost();
    const gesture = gestureOn(movable.host);

    pressCorner(gesture, FIRST_CORNER);
    expect(gesture.release()).toBe('waiting');
    movable.moveGeometry(GEOMETRY_SHIFT);

    const moved = placedOf(gesture);
    expect(moved.from.x).toBe(FIRST_CORNER.x + GEOMETRY_SHIFT.x);
    expect(moved.to.x).toBe(FIRST_CORNER.x + GEOMETRY_SHIFT.x);
    expect(anchorsOf(gesture).from.timeMs).toBe(FIRST_CORNER_TIME_MS);

    pressCorner(gesture, SHIFTED_SECOND_CORNER);
    expect(gesture.release()).toBe('framed');
    const anchors = anchorsOf(gesture);
    expect(anchors.from.timeMs).toBe(FIRST_CORNER_TIME_MS);
    expect(anchors.to.timeMs).toBe(SECOND_CORNER_TIME_MS);
    const placed = placedOf(gesture);
    expect(placed.from.x).toBe(FIRST_CORNER.x + GEOMETRY_SHIFT.x);
    expect(placed.to.x).toBe(SHIFTED_SECOND_CORNER.x);
    expect(placed.from.y).toBe(priceY(anchors.from.price, GEOMETRY_SHIFT.y));
    expect(placed.to.y).toBe(priceY(anchors.to.price, GEOMETRY_SHIFT.y));
  });
});
