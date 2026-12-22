import { expect, test } from '@playwright/test';
import { resolveSettingValues } from '../src/features/chart/engine/settings/settingsSchema';
import { defaultSettingStyleValues, settingStyleKey } from '../src/features/chart/engine/settings/settingStyles';
import { FIB_LABEL_DEFAULTS } from '../src/features/tools/fibonacci/fibLevels';
import { fibRingLevelRows } from '../src/features/tools/fibonacci/fibRingToolFactory';
import {
  FIB_WEDGE_LEVEL_STYLES,
  FIB_WEDGE_STYLES,
  fibWedgePlugin,
  readFibWedgeSettings,
} from '../src/features/tools/fibonacci/fibWedgePlugin';
import {
  fibWedgeArcOf,
  fibWedgeLabelPoint,
  fibWedgeSecondEnd,
  fibWedgeSlicesOf,
  type FibWedgeAnchors,
} from '../src/features/tools/fibonacci/fibWedgeGeometry';
import type { PaneArcWedge } from '../src/features/tools/geometry/arcWedge';
import type { PanePoint } from '../src/features/tools/geometry/lineGeometry';
import { withOpacityPercent } from '../src/shared/theme/hexColor';
import {
  dragAnchorTo,
  hitsAt,
  placeDrawing,
  shownRatios,
  type PressPoint,
  type StoredSettings,
} from './helpers/toolPreview';

/**
 * The Fib wedge: the radii and label points its arcs answer to by hand, the angles it spans across the 0°
 * line both ways, the place of the third handle, the defaults its rows hold, the presses a drawing takes
 * and the drag of each of its three handles. Pure Node, no browser.
 */

/** Anchor A of a wedge placed on the preview host: bar slot 1 and price 300, at x 20 and y 100. */
const ANCHOR_A_PRESS: PressPoint = [20, 100];

/** Anchor B of that wedge: bar slot 3 and price 200, at x 60 and y 200. */
const ANCHOR_B_PRESS: PressPoint = [60, 200];

/** Anchor C of that wedge, which only aims the second edge: bar slot 3 and price 300, at x 60 and y 100. */
const ANCHOR_C_PRESS: PressPoint = [60, 100];

/** The three presses that place a wedge: A first, B second and the direction C last. */
const WEDGE_PRESSES: readonly PressPoint[] = [ANCHOR_A_PRESS, ANCHOR_B_PRESS, ANCHOR_C_PRESS];

/** A press whose direction runs the same way from A as B does, out at twice its distance. */
const ALIGNED_C_PRESS: PressPoint = [100, 300];

/** The pane points those presses land on: A, B and the C that aims the second edge. */
const POINT_A: PanePoint = { x: 20, y: 100 };
const POINT_B: PanePoint = { x: 60, y: 200 };
const POINT_C: PanePoint = { x: 60, y: 100 };

/** The anchors of the wedge those presses place, and the centre a geometry test measures from. */
const WEDGE_ANCHORS: FibWedgeAnchors = { pointA: POINT_A, pointB: POINT_B, pointC: POINT_C };
const ORIGIN: PanePoint = { x: 0, y: 0 };

/** How long both of that wedge's edges are: the pane distance from A to B, which C only aims. */
const DISTANCE_AB = Math.hypot(POINT_B.x - POINT_A.x, POINT_B.y - POINT_A.y);

/** The pane angle the edge A-B runs at, and the bisector every arc of that wedge labels. */
const AB_ANGLE = Math.atan2(POINT_B.y - POINT_A.y, POINT_B.x - POINT_A.x);
const WEDGE_BISECTOR = AB_ANGLE / 2;

/** The stored ids of the background row and the choice that picks the label format. */
const BACKGROUND_ID = 'background';
const LEVELS_FORMAT_ID = 'levelsFormat';

/** The six coefficients a wedge shows at first: the rest of the ring tools' eleven stay hidden. */
const SHOWN_RATIOS = [0.236, 0.382, 0.5, 0.618, 0.786, 1];

/** The settings that show the 0.5 and 1 levels with the background off, so only arcs and trend lines answer. */
const ARC_ONLY_SETTINGS: StoredSettings = {
  ...shownRatios(FIB_WEDGE_LEVEL_STYLES, [0.5, 1]),
  [settingStyleKey(BACKGROUND_ID, 'visible')]: false,
};

/** The pane point one level's arc passes at, `angle` radians round A at a radius of that level's own. */
function arcPointAt(radius: number, angle: number): PressPoint {
  return [POINT_A.x + radius * Math.cos(angle), POINT_A.y + radius * Math.sin(angle)];
}

/** The arc one level of a wedge draws, or a failure while the wedge names no arc at all. */
function arcOf(anchors: FibWedgeAnchors, coefficient: number): PaneArcWedge {
  const arc = fibWedgeArcOf(anchors, coefficient);
  if (arc === null) {
    throw new Error(`the wedge draws no arc at ${coefficient}`);
  }
  return arc;
}

test('a wedge level is an arc round A at the edge length times its coefficient', () => {
  const half = arcOf(WEDGE_ANCHORS, 0.5);
  expect(half.centre).toEqual(POINT_A);
  expect(half.innerRadius).toBe(0);
  expect(half.outerRadius).toBeCloseTo(DISTANCE_AB * 0.5);
  expect(half.startAngle).toBeCloseTo(AB_ANGLE);
  expect(half.sweepAngle).toBeCloseTo(-AB_ANGLE);

  expect(arcOf(WEDGE_ANCHORS, 1).outerRadius).toBeCloseTo(DISTANCE_AB);
  expect(arcOf(WEDGE_ANCHORS, 2.618).outerRadius).toBeCloseTo(DISTANCE_AB * 2.618);
  expect(arcOf(WEDGE_ANCHORS, -0.5).outerRadius).toBeCloseTo(DISTANCE_AB * 0.5);
});

test('a wedge level labels the point of its bisector at its own radius', () => {
  const radius = DISTANCE_AB * 0.5;
  const label = fibWedgeLabelPoint(arcOf(WEDGE_ANCHORS, 0.5));
  expect(label.x).toBeCloseTo(POINT_A.x + radius * Math.cos(WEDGE_BISECTOR));
  expect(label.y).toBeCloseTo(POINT_A.y + radius * Math.sin(WEDGE_BISECTOR));

  const whole = fibWedgeLabelPoint(arcOf(WEDGE_ANCHORS, 1));
  expect(whole.x).toBeCloseTo(POINT_A.x + DISTANCE_AB * Math.cos(WEDGE_BISECTOR));
  expect(whole.y).toBeCloseTo(POINT_A.y + DISTANCE_AB * Math.sin(WEDGE_BISECTOR));
});

test('the second edge runs from A towards C for the length of A-B, wherever C sits', () => {
  const far = fibWedgeSecondEnd(WEDGE_ANCHORS);
  expect(far.x).toBeCloseTo(POINT_A.x + DISTANCE_AB);
  expect(far.y).toBeCloseTo(POINT_A.y);

  const near = fibWedgeSecondEnd({ ...WEDGE_ANCHORS, pointC: { x: POINT_A.x, y: POINT_A.y + 10 } });
  expect(near.x).toBeCloseTo(POINT_A.x);
  expect(near.y).toBeCloseTo(POINT_A.y + DISTANCE_AB);
});

test('a wedge spanning the 0 degree line takes the shorter turn whichever way its edges fall', () => {
  const across = Math.atan2(40, 80);
  const fromAbove = arcOf({ pointA: ORIGIN, pointB: { x: 80, y: -40 }, pointC: { x: 80, y: 40 } }, 1);
  const fromBelow = arcOf({ pointA: ORIGIN, pointB: { x: 80, y: 40 }, pointC: { x: 80, y: -40 } }, 1);
  expect(fromAbove.startAngle).toBeCloseTo(-across);
  expect(fromAbove.sweepAngle).toBeCloseTo(2 * across);
  expect(fromBelow.startAngle).toBeCloseTo(across);
  expect(fromBelow.sweepAngle).toBeCloseTo(-2 * across);

  // Edges either side of the 180° line turn by the small angle between them, not the wide way round.
  const wrapped = arcOf({ pointA: ORIGIN, pointB: { x: -80, y: 10 }, pointC: { x: -80, y: -10 } }, 1);
  expect(wrapped.sweepAngle).toBeCloseTo(2 * Math.atan2(10, 80));
});

test('a wedge whose two edges run the same way draws no arc at all', () => {
  const aligned = { ...WEDGE_ANCHORS, pointC: { x: POINT_A.x + 80, y: POINT_A.y + 200 } };
  expect(fibWedgeArcOf(aligned, 1)).toBeNull();
  expect(fibWedgeArcOf({ ...WEDGE_ANCHORS, pointB: POINT_A }, 1)).toBeNull();
});

test('the slices a wedge shades reach from A out to the outermost level, each in the outer level colour', () => {
  const half = { value: 0.5, color: '#089981', arc: arcOf(WEDGE_ANCHORS, 0.5) };
  const whole = { value: 1, color: '#808080', arc: arcOf(WEDGE_ANCHORS, 1) };
  const slices = fibWedgeSlicesOf([whole, half], 20);
  expect(slices).toHaveLength(2);
  expect(slices[0].wedge.innerRadius).toBe(0);
  expect(slices[0].wedge.outerRadius).toBeCloseTo(DISTANCE_AB * 0.5);
  expect(slices[0].color).toBe(withOpacityPercent('#089981', 20));
  expect(slices[1].wedge.innerRadius).toBeCloseTo(DISTANCE_AB * 0.5);
  expect(slices[1].wedge.outerRadius).toBeCloseTo(DISTANCE_AB);
  expect(slices[1].color).toBe(withOpacityPercent('#808080', 20));
  expect(fibWedgeSlicesOf([whole, half], 0)).toEqual([]);
});

test('a wedge lists the ring tools eleven level rows, only the six up to 1 shown at first', () => {
  const ringRows = fibRingLevelRows();
  const wedgeRows = FIB_WEDGE_LEVEL_STYLES.map((row) => row.defaults);
  expect(wedgeRows.map((defaults) => defaults.value)).toEqual(ringRows.map((row) => row.value));
  expect(wedgeRows.map((defaults) => defaults.color)).toEqual(ringRows.map((row) => row.color));
  expect(wedgeRows.every((defaults) => defaults.width === 2 && defaults.style === 'solid')).toBe(true);
  const shown = wedgeRows.filter((defaults) => defaults.visible);
  expect(shown.map((defaults) => defaults.value)).toEqual(SHOWN_RATIOS);
});

test('a wedge defaults to a solid gray trend line, six shown levels, bands a fifth strong and labels on', () => {
  const settings = readFibWedgeSettings(defaultSettingStyleValues(FIB_WEDGE_STYLES));
  expect(settings.labels).toEqual(FIB_LABEL_DEFAULTS);
  expect(settings.bandOpacityPercent).toBe(20);
  expect(settings.levels.map((level) => level.value)).toEqual(SHOWN_RATIOS);
  expect(settings.levels.every((level) => level.stroke.width === 2)).toBe(true);
  expect(settings.levels.every((level) => level.stroke.style === 'solid')).toBe(true);
  expect(settings.trendLine).toEqual({ visible: true, color: '#808080', width: 2, style: 'solid' });
});

test('a wedge reads the rows its record shows, its background strength and its label format', () => {
  const stored = resolveSettingValues(fibWedgePlugin, {
    [settingStyleKey(BACKGROUND_ID, 'opacity')]: 40,
    [LEVELS_FORMAT_ID]: 'percents',
    ...shownRatios(FIB_WEDGE_LEVEL_STYLES, [0.786, 1.618]),
  });
  const settings = readFibWedgeSettings(stored);
  expect(settings.levels.map((level) => level.color)).toEqual(['#00bcd4', '#2962ff']);
  expect(settings.bandOpacityPercent).toBe(40);
  expect(settings.labels.format).toBe('percents');
});

test('a press selects a wedge on a trend line or on an arc', () => {
  const placed = placeDrawing(fibWedgePlugin, WEDGE_PRESSES, ARC_ONLY_SETTINGS);
  expect(hitsAt(placed, [40, 150])).toBe(true);
  expect(hitsAt(placed, [100, 100])).toBe(true);
  expect(hitsAt(placed, [140, 100])).toBe(false);
  expect(hitsAt(placed, arcPointAt(DISTANCE_AB * 0.5, WEDGE_BISECTOR))).toBe(true);
  expect(hitsAt(placed, arcPointAt(DISTANCE_AB, WEDGE_BISECTOR))).toBe(true);
  expect(hitsAt(placed, arcPointAt(DISTANCE_AB * 0.75, WEDGE_BISECTOR))).toBe(false);
});

test('a press selects a wedge inside a slice only while the background is on', () => {
  const bandsOn = placeDrawing(fibWedgePlugin, WEDGE_PRESSES, shownRatios(FIB_WEDGE_LEVEL_STYLES, [0.5, 1]));
  const insideTheSector = arcPointAt(DISTANCE_AB * 0.75, WEDGE_BISECTOR);
  expect(hitsAt(bandsOn, insideTheSector)).toBe(true);
  expect(hitsAt(bandsOn, arcPointAt(DISTANCE_AB * 1.5, WEDGE_BISECTOR))).toBe(false);

  const bandsOff = placeDrawing(fibWedgePlugin, WEDGE_PRESSES, ARC_ONLY_SETTINGS);
  expect(hitsAt(bandsOff, insideTheSector)).toBe(false);
});

test('a wedge whose C runs the same way as B draws only its trend lines', () => {
  const placed = placeDrawing(fibWedgePlugin, [ANCHOR_A_PRESS, ANCHOR_B_PRESS, ALIGNED_C_PRESS]);
  expect(hitsAt(placed, [40, 150])).toBe(true);
  expect(hitsAt(placed, [60, 100])).toBe(false);
  expect(hitsAt(placed, [100, 300])).toBe(false);
});

test('the third handle sits on the far end of the second edge', () => {
  const placed = placeDrawing(fibWedgePlugin, WEDGE_PRESSES, ARC_ONLY_SETTINGS);
  const far = fibWedgeSecondEnd(WEDGE_ANCHORS);
  expect(hitsAt(placed, arcPointAt(DISTANCE_AB, WEDGE_BISECTOR))).toBe(true);

  dragAnchorTo(placed, [far.x, far.y], [60, 140]);

  // C now aims the second edge 45° round from the pane's horizontal, so the arcs turn that far.
  const bisector = (AB_ANGLE + Math.PI / 4) / 2;
  expect(hitsAt(placed, arcPointAt(DISTANCE_AB, bisector))).toBe(true);
  expect(hitsAt(placed, arcPointAt(DISTANCE_AB, WEDGE_BISECTOR))).toBe(false);
});

test('dragging anchor B lengthens both edges and the arcs with them', () => {
  const placed = placeDrawing(fibWedgePlugin, WEDGE_PRESSES, ARC_ONLY_SETTINGS);
  expect(hitsAt(placed, arcPointAt(DISTANCE_AB * 0.5, WEDGE_BISECTOR))).toBe(true);

  dragAnchorTo(placed, ANCHOR_B_PRESS, [100, 200]);

  // A at (20, 100) and B at (100, 200) put both edges at hypot(80, 100) and the edge A-B at 51°.
  const radius = Math.hypot(80, 100) * 0.5;
  expect(hitsAt(placed, arcPointAt(radius, Math.atan2(100, 80) / 2))).toBe(true);
  expect(hitsAt(placed, arcPointAt(DISTANCE_AB * 0.5, WEDGE_BISECTOR))).toBe(false);
});

test('dragging anchor A moves the whole wedge', () => {
  const placed = placeDrawing(fibWedgePlugin, WEDGE_PRESSES, ARC_ONLY_SETTINGS);
  expect(hitsAt(placed, arcPointAt(DISTANCE_AB * 0.5, WEDGE_BISECTOR))).toBe(true);

  dragAnchorTo(placed, ANCHOR_A_PRESS, [20, 200]);

  // A now sits level with B, so both edges are 40 px long and the arcs turn below A's new row.
  const movedA: PanePoint = { x: 20, y: 200 };
  const radius = 40 * 0.5;
  const bisector = -Math.atan2(100, 40) / 2;
  const moved: PressPoint = [movedA.x + radius * Math.cos(bisector), movedA.y + radius * Math.sin(bisector)];
  expect(hitsAt(placed, moved)).toBe(true);
  expect(hitsAt(placed, arcPointAt(DISTANCE_AB * 0.5, WEDGE_BISECTOR))).toBe(false);
});
