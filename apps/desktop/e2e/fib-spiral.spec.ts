import { expect, test } from '@playwright/test';
import { defaultSettingStyleValues, settingStyleKey } from '../src/features/chart/engine/settings/settingStyles';
import {
  fibSpiralPointAt,
  fibSpiralPointsOf,
  fibSpiralRadiusAt,
  fibSpiralRadiusFactor,
  fibSpiralRayOf,
  nearFibSpiral,
  type FibSpiralAnchors,
  type FibSpiralDirection,
} from '../src/features/tools/fibonacci/fibSpiralGeometry';
import {
  FIB_SPIRAL_STYLES,
  fibSpiralPlugin,
  readFibSpiralSettings,
} from '../src/features/tools/fibonacci/fibSpiralPlugin';
import type { PanePoint } from '../src/features/tools/geometry/lineGeometry';
import {
  dragAnchorTo,
  hitsAt,
  placeDrawing,
  type PlacedDrawing,
  type PressPoint,
  type StoredSettings,
} from './helpers/toolPreview';

/**
 * The Fib spiral: the radius and the direction it stands at step by step both ways round, the ray that runs
 * from A through B to the pane's edge, the defaults of its one line row, the presses a drawing takes on and
 * between its windings and the handle drag it answers. Pure Node, no browser.
 */

/** Anchor A of a spiral placed on the preview host, at pane (100, 100). */
const ANCHOR_A_PRESS: PressPoint = [100, 100];

/** Anchor B of a spiral placed there, at pane (140, 100): forty px right of A, so a spiral unit is eight px. */
const ANCHOR_B_PRESS: PressPoint = [140, 100];

/** Where the handle of anchor B is dragged to: straight below A, a hundred px down. */
const DRAGGED_ANCHOR_B_PRESS: PressPoint = [100, 200];

/** The anchors of one spiral measured on the pane itself, with no preview host between them. */
const ANCHORS: FibSpiralAnchors = { pointA: { x: 100, y: 100 }, pointB: { x: 140, y: 100 } };

/** The radius one step counts in for those anchors: |AB| / 5, which is eight px. */
const SPIRAL_UNIT = 8;

/** The radius factor halfway through the fifth step: 5 + (8 - 5) * 0.5 ** 1.15. */
const HALF_STEP_FACTOR = 6.35188;

/** The component of a branch that stands at 45° to the direction the spiral starts along. */
const DIAGONAL_UNIT = Math.SQRT1_2;

/** The row a spiral strokes its ray and its spiral in, which is the only row its Style tab lists. */
const SPIRAL_LINE_ROW_ID = FIB_SPIRAL_STYLES[0].id;

/** One step of the spiral round the anchors' A, checked against the pane point it reaches there. */
function expectSpiralPointAt(step: number, direction: FibSpiralDirection, expected: PanePoint): void {
  const point = fibSpiralPointAt(ANCHORS, step, direction);
  expect(point?.x).toBeCloseTo(expected.x, 6);
  expect(point?.y).toBeCloseTo(expected.y, 6);
}

/** A spiral placed on the preview host by its two presses, with the settings a test overrides. */
function placeSpiral(stored: StoredSettings = {}): PlacedDrawing {
  return placeDrawing(fibSpiralPlugin, [ANCHOR_A_PRESS, ANCHOR_B_PRESS], stored);
}

test('a clockwise spiral turns a quarter turn a step and is back on B four steps in', () => {
  expectSpiralPointAt(1, 'clockwise', { x: 100, y: 108 });
  expectSpiralPointAt(2, 'clockwise', { x: 84, y: 100 });
  expectSpiralPointAt(4, 'clockwise', { x: 140, y: 100 });

  expect(fibSpiralRadiusAt(ANCHORS, 1)).toBeCloseTo(SPIRAL_UNIT, 6);
  expect(fibSpiralRadiusAt(ANCHORS, 2)).toBeCloseTo(2 * SPIRAL_UNIT, 6);
  expect(fibSpiralRadiusAt(ANCHORS, 4)).toBeCloseTo(5 * SPIRAL_UNIT, 6);
});

test('winding the spiral the other way round mirrors its first steps and still reaches B at t = 4', () => {
  expectSpiralPointAt(1, 'counterclockwise', { x: 100, y: 92 });
  expectSpiralPointAt(2, 'counterclockwise', { x: 84, y: 100 });
  expectSpiralPointAt(4, 'counterclockwise', { x: 140, y: 100 });
});

test('the fifth step eases half a unit on at t = 4.5, on the branch 45° to either side', () => {
  expect(fibSpiralRadiusFactor(4.5)).toBeCloseTo(HALF_STEP_FACTOR, 4);
  expect(fibSpiralRadiusAt(ANCHORS, 4.5)).toBeCloseTo(HALF_STEP_FACTOR * SPIRAL_UNIT, 3);

  const branches: readonly (readonly [FibSpiralDirection, PanePoint])[] = [
    ['clockwise', { x: DIAGONAL_UNIT, y: DIAGONAL_UNIT }],
    ['counterclockwise', { x: DIAGONAL_UNIT, y: -DIAGONAL_UNIT }],
  ];
  for (const [direction, branch] of branches) {
    const point = fibSpiralPointAt(ANCHORS, 4.5, direction);
    expect(point).not.toBeNull();
    if (point === null) {
      return;
    }
    const offsetX = point.x - ANCHORS.pointA.x;
    const offsetY = point.y - ANCHORS.pointA.y;
    const radius = Math.hypot(offsetX, offsetY);
    expect(radius).toBeCloseTo(HALF_STEP_FACTOR * SPIRAL_UNIT, 3);
    expect(offsetX / radius).toBeCloseTo(branch.x, 6);
    expect(offsetY / radius).toBeCloseTo(branch.y, 6);
  }
});

test('the spiral is sampled in fifty points a step, from anchor A to its last branch', () => {
  const path = fibSpiralPointsOf(ANCHORS, 'clockwise');
  expect(path).toHaveLength(501);
  expect(path[0].x).toBeCloseTo(100, 6);
  expect(path[0].y).toBeCloseTo(100, 6);
});

test('the ray leaves A through B and runs on to the edge of the pane', () => {
  const pane = { width: 400, height: 300 };
  expect(fibSpiralRayOf(ANCHORS, pane)).toEqual({ x1: 100, y1: 100, x2: 400, y2: 100 });
});

test('a spiral whose anchors are one point draws no ray, no spiral and takes no press', () => {
  const sharing: FibSpiralAnchors = { pointA: ANCHORS.pointA, pointB: ANCHORS.pointA };
  const pane = { width: 400, height: 300 };
  expect(fibSpiralRayOf(sharing, pane)).toBeNull();
  expect(fibSpiralPointsOf(sharing, 'clockwise')).toEqual([]);
  expect(nearFibSpiral(100, 100, sharing, 'clockwise')).toBe(false);
});

test('a spiral takes a press on its ray, on either winding, and not between two of them', () => {
  const placed = placeSpiral();
  expect(hitsAt(placed, [110, 100])).toBe(true);
  expect(hitsAt(placed, [100, 108])).toBe(true);
  expect(hitsAt(placed, [84, 100])).toBe(true);
  expect(hitsAt(placed, [100, 164])).toBe(true);
  // Straight below A the branches stand eight and sixty-four px out, so twenty px sits between two of them.
  expect(hitsAt(placed, [100, 120])).toBe(false);
});

test('a spiral defaults to a two-pixel solid cyan line and a clockwise turn', () => {
  const settings = readFibSpiralSettings(defaultSettingStyleValues(FIB_SPIRAL_STYLES));
  expect(settings.line).toEqual({ visible: true, color: '#00bcd4', width: 2, style: 'solid' });
  expect(settings.direction).toBe('clockwise');
});

test('a spiral winds the other way round when its Counterclockwise switch is on', () => {
  const stored = { ...defaultSettingStyleValues(FIB_SPIRAL_STYLES), counterclockwise: true };
  expect(readFibSpiralSettings(stored).direction).toBe('counterclockwise');
});

test('a spiral whose line row is hidden takes no press on either its ray or its spiral', () => {
  const placed = placeSpiral({ [settingStyleKey(SPIRAL_LINE_ROW_ID, 'visible')]: false });
  expect(hitsAt(placed, ANCHOR_B_PRESS)).toBe(false);
  expect(hitsAt(placed, [100, 108])).toBe(false);
});

test('dragging anchor B moves the ray and the spiral to the anchors they now span', () => {
  const placed = placeSpiral();
  expect(hitsAt(placed, ANCHOR_B_PRESS)).toBe(true);
  expect(hitsAt(placed, DRAGGED_ANCHOR_B_PRESS)).toBe(false);

  dragAnchorTo(placed, ANCHOR_B_PRESS, DRAGGED_ANCHOR_B_PRESS);

  expect(hitsAt(placed, DRAGGED_ANCHOR_B_PRESS)).toBe(true);
  expect(hitsAt(placed, ANCHOR_B_PRESS)).toBe(false);
});
