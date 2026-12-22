import { expect, test } from '@playwright/test';
import { resolveSettingValues } from '../src/features/chart/engine/settings/settingsSchema';
import {
  defaultSettingStyleValues,
  settingStyleKey,
  type SettingStyleLevel,
} from '../src/features/chart/engine/settings/settingStyles';
import {
  FIB_CIRCLES_LEVEL_STYLES,
  FIB_CIRCLES_STYLES,
  fibCirclesPlugin,
} from '../src/features/tools/fibonacci/fibCirclesPlugin';
import { FIB_LABEL_DEFAULTS } from '../src/features/tools/fibonacci/fibLevels';
import {
  fibArcCurve,
  fibArcLabelPoint,
  fibArcSide,
  fibCircleCurve,
  fibCircleLabelPoint,
  fibRingBandsOf,
  nearFibRingCurve,
  nearFibRings,
  pointInFibRingBand,
  type PaneFibRingLevel,
} from '../src/features/tools/fibonacci/fibRingGeometry';
import { fibRingLabelText, readFibRingSettings } from '../src/features/tools/fibonacci/fibRingToolFactory';
import {
  FIB_ARCS_LEVEL_STYLES,
  FIB_ARCS_STYLES,
  fibSpeedResistanceArcsPlugin,
} from '../src/features/tools/fibonacci/fibSpeedResistanceArcsPlugin';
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
 * The Fib circles and Fib speed resistance arcs tools: the radii and label points their curves answer to by
 * hand, a flat A-B, the side an arc draws on both ways, full circles, the bands between neighbouring levels,
 * the hole a hidden level leaves, the defaults their rows hold, the presses a drawing takes and the handle
 * drag it answers. Pure Node, no browser.
 */

/** Anchor A of a ring drawing placed on the preview host: bar slot 1 and price 300, at x 20 and y 100. */
const ANCHOR_A_PRESS: PressPoint = [20, 100];

/** Anchor B of a ring drawing placed on the preview host: bar slot 3 and price 200, at x 60 and y 200. */
const ANCHOR_B_PRESS: PressPoint = [60, 200];

/** The two presses that place a ring drawing: A first, B second. */
const ANCHOR_PRESSES: readonly PressPoint[] = [ANCHOR_A_PRESS, ANCHOR_B_PRESS];

/** The pane point anchor A sits at, the middle of the box a level is measured from being read off the two. */
const POINT_A: PanePoint = { x: 20, y: 100 };

/** The pane point anchor B sits at, one bar to the right of A and a hundred px below it. */
const POINT_B: PanePoint = { x: 60, y: 200 };

/** The pane distance from A to B, which every arc's radius is a multiple of. */
const DISTANCE_AB = Math.hypot(40, 100);

/** The stored ids of the switches and the choice the two ring tools keep in their records. */
const FULL_CIRCLES_ID = 'fullCircles';
const LABELS_ID = 'labels';
const LEVELS_FORMAT_ID = 'levelsFormat';
const BACKGROUND_ID = 'background';

/** The eleven coefficients both ring tools draw, in the order their Style tab lists them. */
const RING_RATIOS = [0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618, 2.618, 3.618, 4.236, 4.618];

/** The colour each of those eleven coefficients paints its curve, band and label in. */
const RING_COLORS = [
  '#f23645',
  '#ff9800',
  '#089981',
  '#4caf50',
  '#00bcd4',
  '#808080',
  '#2962ff',
  '#e91e63',
  '#2962ff',
  '#e91e63',
  '#f23645',
];

test('a circle level reaches half the box of A and B times its coefficient and labels its lowest point', () => {
  const whole = fibCircleCurve(POINT_A, POINT_B, 1);
  expect(whole.center).toEqual({ x: 40, y: 150 });
  expect(whole.radiusX).toBeCloseTo(20);
  expect(whole.radiusY).toBeCloseTo(50);
  expect(whole.half).toBeNull();
  expect(fibCircleLabelPoint(whole)).toEqual({ x: 40, y: 200 });

  const retracement = fibCircleCurve(POINT_A, POINT_B, 0.618);
  expect(retracement.radiusX).toBeCloseTo(12.36);
  expect(retracement.radiusY).toBeCloseTo(30.9);
  expect(fibCircleLabelPoint(retracement).x).toBeCloseTo(40);
  expect(fibCircleLabelPoint(retracement).y).toBeCloseTo(180.9);

  const extension = fibCircleCurve(POINT_A, POINT_B, 2.618);
  expect(extension.radiusX).toBeCloseTo(52.36);
  expect(extension.radiusY).toBeCloseTo(130.9);
  expect(fibCircleLabelPoint(extension).y).toBeCloseTo(280.9);
});

test('a negative circle coefficient reaches as far as its size does', () => {
  const positive = fibCircleCurve(POINT_A, POINT_B, 0.382);
  const negative = fibCircleCurve(POINT_A, POINT_B, -0.382);
  expect(negative.radiusX).toBeCloseTo(positive.radiusX);
  expect(negative.radiusY).toBeCloseTo(positive.radiusY);
  expect(negative.center).toEqual(positive.center);
});

test('an arc level is a circle around A of the distance A-B times its coefficient, labelled straight below A', () => {
  const whole = fibArcCurve(POINT_A, POINT_B, 1, 'half');
  expect(whole.center).toEqual(POINT_A);
  expect(whole.radiusX).toBeCloseTo(DISTANCE_AB);
  expect(whole.radiusY).toBeCloseTo(DISTANCE_AB);
  expect(whole.half).toBe('lower');

  const retracement = fibArcCurve(POINT_A, POINT_B, 0.382, 'half');
  expect(retracement.radiusX).toBeCloseTo(DISTANCE_AB * 0.382);
  const label = fibArcLabelPoint(retracement, fibArcSide(POINT_A, POINT_B));
  expect(label.x).toBe(20);
  expect(label.y).toBeCloseTo(100 + DISTANCE_AB * 0.382);

  const extension = fibArcCurve(POINT_A, POINT_B, -2.618, 'half');
  expect(extension.radiusX).toBeCloseTo(DISTANCE_AB * 2.618);
});

test('an arc draws the half on the side of B, and the upper half while B sits level with A', () => {
  expect(fibArcSide(POINT_A, POINT_B)).toBe('lower');
  expect(fibArcSide(POINT_B, POINT_A)).toBe('upper');

  const level = { x: 60, y: 100 };
  expect(fibArcSide(POINT_A, level)).toBe('upper');
  const arc = fibArcCurve(POINT_A, level, 1, 'half');
  expect(arc.half).toBe('upper');
  expect(fibArcLabelPoint(arc, 'upper')).toEqual({ x: 20, y: 60 });
});

test('a flat A-B collapses every circle to a segment while its arcs still rise above A', () => {
  const level = { x: 60, y: 100 };
  const circle = fibCircleCurve(POINT_A, level, 1);
  expect(circle.center).toEqual({ x: 40, y: 100 });
  expect(circle.radiusX).toBeCloseTo(20);
  expect(circle.radiusY).toBe(0);
  expect(fibCircleLabelPoint(circle)).toEqual({ x: 40, y: 100 });

  const arc = fibArcCurve(POINT_A, level, 0.5, 'half');
  expect(arc.radiusX).toBeCloseTo(20);
  expect(arc.radiusY).toBeCloseTo(20);
  expect(arc.half).toBe('upper');
  expect(fibArcLabelPoint(arc, 'upper')).toEqual({ x: 20, y: 80 });
});

test('a full circle reaches both sides of A while its label stays on B side of A row', () => {
  const full = fibArcCurve(POINT_A, POINT_B, 0.5, 'full');
  expect(full.half).toBeNull();
  expect(full.radiusX).toBeCloseTo(DISTANCE_AB * 0.5);
  expect(fibArcLabelPoint(full, fibArcSide(POINT_A, POINT_B)).y).toBeCloseTo(100 + DISTANCE_AB * 0.5);
});

test('a half arc is hit only on its own side of A row and a full circle on both', () => {
  const half = fibArcCurve(POINT_A, POINT_B, 0.5, 'half');
  const full = fibArcCurve(POINT_A, POINT_B, 0.5, 'full');
  const radius = half.radiusX;
  expect(nearFibRingCurve(20, 100 + radius, half)).toBe(true);
  expect(nearFibRingCurve(20, 100 - radius, half)).toBe(false);
  expect(nearFibRingCurve(20, 100 - radius, full)).toBe(true);
  expect(nearFibRingCurve(20, 100 + radius, full)).toBe(true);
});

test('each band fills in the outer level colour and the innermost fills down to the centre', () => {
  const levels: PaneFibRingLevel[] = [1, 0.5].map((ratio) => ({
    value: ratio,
    color: ratio === 0.5 ? '#089981' : '#808080',
    curve: fibCircleCurve(POINT_A, POINT_B, ratio),
  }));
  const bands = fibRingBandsOf(levels, 20);
  expect(bands).toHaveLength(2);
  expect(bands[0].outer).toEqual(fibCircleCurve(POINT_A, POINT_B, 0.5));
  expect(bands[0].inner).toBeNull();
  expect(bands[0].half).toBeNull();
  expect(bands[0].color).toBe(withOpacityPercent('#089981', 20));
  expect(bands[1].outer).toEqual(fibCircleCurve(POINT_A, POINT_B, 1));
  expect(bands[1].inner).toEqual(fibCircleCurve(POINT_A, POINT_B, 0.5));
  expect(bands[1].color).toBe(withOpacityPercent('#808080', 20));
  expect(pointInFibRingBand(40, 150, bands[0])).toBe(true);
  expect(pointInFibRingBand(40, 150, bands[1])).toBe(false);
  expect(pointInFibRingBand(40, 189, bands[1])).toBe(true);
  expect(fibRingBandsOf(levels, 0)).toEqual([]);
});

test('a negative level shades the ring its size names, in the colour of the level outside it', () => {
  const levels: PaneFibRingLevel[] = [0.618, -1].map((ratio) => ({
    value: ratio,
    color: Math.abs(ratio) === 1 ? '#808080' : '#4caf50',
    curve: fibArcCurve(POINT_A, POINT_B, ratio, 'half'),
  }));
  const bands = fibRingBandsOf(levels, 20);
  expect(bands).toHaveLength(2);
  expect(bands[0].outer.radiusX).toBeCloseTo(DISTANCE_AB * 0.618);
  expect(bands[0].half).toBe('lower');
  expect(bands[1].outer.radiusX).toBeCloseTo(DISTANCE_AB);
  expect(bands[1].color).toBe(withOpacityPercent('#808080', 20));
});

test('both ring tools default to eleven shown levels two px solid, a dashed gray trend line and shaded bands', () => {
  const circles = readFibRingSettings(defaultSettingStyleValues(FIB_CIRCLES_STYLES), FIB_CIRCLES_LEVEL_STYLES);
  const arcs = readFibRingSettings(defaultSettingStyleValues(FIB_ARCS_STYLES), FIB_ARCS_LEVEL_STYLES);
  for (const settings of [circles, arcs]) {
    expect(settings.levels.map((level) => level.value)).toEqual(RING_RATIOS);
    expect(settings.levels.map((level) => level.color)).toEqual(RING_COLORS);
    expect(settings.levels.every((level) => level.stroke.width === 2)).toBe(true);
    expect(settings.levels.every((level) => level.stroke.style === 'solid')).toBe(true);
    expect(settings.trendLine).toEqual({ visible: true, color: '#808080', width: 2, style: 'dashed' });
    expect(settings.bandOpacityPercent).toBe(20);
    expect(settings.labels).toEqual(FIB_LABEL_DEFAULTS);
  }
});

test('both ring tools list their eleven levels as rows of their own, each with a switch and a colour', () => {
  for (const levelStyles of [FIB_CIRCLES_LEVEL_STYLES, FIB_ARCS_LEVEL_STYLES]) {
    expect(levelStyles).toHaveLength(RING_RATIOS.length);
    expect(new Set(levelStyles.map((row) => row.id)).size).toBe(RING_RATIOS.length);
  }
});

test('a ring tool reads its hidden rows, its label switch, its format and its bands from the record', () => {
  const stored = resolveSettingValues(fibSpeedResistanceArcsPlugin, {
    ...shownRatios(FIB_ARCS_LEVEL_STYLES, [0.618, 1]),
    [settingStyleKey(LABELS_ID, 'visible')]: false,
    [settingStyleKey(BACKGROUND_ID, 'visible')]: false,
    [LEVELS_FORMAT_ID]: 'percents',
  });
  const settings = readFibRingSettings(stored, FIB_ARCS_LEVEL_STYLES);
  expect(settings.levels.map((level) => level.value)).toEqual([0.618, 1]);
  expect(settings.labels).toEqual({ ...FIB_LABEL_DEFAULTS, showLabels: false, format: 'percents' });
  expect(settings.bandOpacityPercent).toBe(0);
});

test('a ring label writes its coefficient alone, or that coefficient as a percentage', () => {
  const labels = readFibRingSettings(defaultSettingStyleValues(FIB_CIRCLES_STYLES), FIB_CIRCLES_LEVEL_STYLES).labels;
  expect(fibRingLabelText(0.618, labels)).toBe('0.618');
  expect(fibRingLabelText(0.618, { ...labels, format: 'percents' })).toBe('61.80%');
  expect(fibRingLabelText(0.618, { ...labels, showLabels: false })).toBe('');
});

/** The settings that show only the named coefficients with the bands switched off, so only curves are hit. */
function curveOnlySettings(levelStyles: readonly SettingStyleLevel[], ratios: readonly number[]): StoredSettings {
  return {
    ...shownRatios(levelStyles, ratios),
    [settingStyleKey(BACKGROUND_ID, 'visible')]: false,
  };
}

test('a press off a wide flat ellipse is measured to its curve and not to its centre', () => {
  const curve = { center: { x: 0, y: 0 }, radiusX: 200, radiusY: 10, half: null };
  const level: PaneFibRingLevel = { value: 1, color: '#808080', curve };
  // With the background off no band shades, so only the level's curve answers a press.
  expect(nearFibRings(150, 10, [level], 0)).toBe(true);
  expect(nearFibRings(150, 20, [level], 0)).toBe(false);
});

test('a press selects a Fib circles drawing on a curve, on its trend line or inside a ring while shaded', () => {
  const curvesOnly = placeDrawing(
    fibCirclesPlugin,
    ANCHOR_PRESSES,
    curveOnlySettings(FIB_CIRCLES_LEVEL_STYLES, [0.5, 1]),
  );
  expect(hitsAt(curvesOnly, [40, 175])).toBe(true);
  expect(hitsAt(curvesOnly, [40, 200])).toBe(true);
  expect(hitsAt(curvesOnly, [40, 150])).toBe(true);

  const bandsOn = placeDrawing(fibCirclesPlugin, ANCHOR_PRESSES, shownRatios(FIB_CIRCLES_LEVEL_STYLES, [0.5, 1]));
  // The press sits where the hidden 0.786 level's curve would be: a ring while the background is on.
  expect(hitsAt(bandsOn, [40, 189])).toBe(true);
  expect(hitsAt(bandsOn, [40, 250])).toBe(false);
});

test('the ring between two shown levels is a hole while the background is off', () => {
  const curvesOnly = placeDrawing(
    fibCirclesPlugin,
    ANCHOR_PRESSES,
    curveOnlySettings(FIB_CIRCLES_LEVEL_STYLES, [0.5, 1]),
  );
  expect(hitsAt(curvesOnly, [40, 189])).toBe(false);
  expect(hitsAt(curvesOnly, [40, 250])).toBe(false);
});

test('a press selects a Fib speed resistance arc on its curve or inside its ring on the drawn side only', () => {
  const curvesOnly = placeDrawing(
    fibSpeedResistanceArcsPlugin,
    ANCHOR_PRESSES,
    curveOnlySettings(FIB_ARCS_LEVEL_STYLES, [0.382, 1]),
  );
  const radius = DISTANCE_AB * 0.382;
  expect(hitsAt(curvesOnly, [20, 100 + radius])).toBe(true);
  expect(hitsAt(curvesOnly, [20, 100 - radius])).toBe(false);
  expect(hitsAt(curvesOnly, [20, 170])).toBe(false);

  const bandsOn = placeDrawing(
    fibSpeedResistanceArcsPlugin,
    ANCHOR_PRESSES,
    shownRatios(FIB_ARCS_LEVEL_STYLES, [0.382, 1]),
  );
  expect(hitsAt(bandsOn, [20, 170])).toBe(true);
  expect(hitsAt(bandsOn, [20, 30])).toBe(false);
});

test('a full circle arc takes a press on the far side of A only while Full circles is on', () => {
  const shown = curveOnlySettings(FIB_ARCS_LEVEL_STYLES, [0.382]);
  const half = placeDrawing(fibSpeedResistanceArcsPlugin, ANCHOR_PRESSES, shown);
  const full = placeDrawing(fibSpeedResistanceArcsPlugin, ANCHOR_PRESSES, { ...shown, [FULL_CIRCLES_ID]: true });
  const onTheFarSide: PressPoint = [20, 100 - DISTANCE_AB * 0.382];
  expect(hitsAt(half, onTheFarSide)).toBe(false);
  expect(hitsAt(full, onTheFarSide)).toBe(true);
});

test('dragging anchor B of a Fib circles drawing moves the ellipses it spans', () => {
  const placed = placeDrawing(fibCirclesPlugin, ANCHOR_PRESSES, curveOnlySettings(FIB_CIRCLES_LEVEL_STYLES, [0.5, 1]));
  expect(hitsAt(placed, [40, 175])).toBe(true);

  dragAnchorTo(placed, ANCHOR_B_PRESS, [100, 200]);

  // A at (20, 100) and B at (100, 200) put the box middle at (60, 150) and level 1 at (60, 200).
  expect(hitsAt(placed, [60, 200])).toBe(true);
  expect(hitsAt(placed, [40, 175])).toBe(false);
});

test('dragging anchor B of a Fib speed resistance arc moves the circles it draws', () => {
  const placed = placeDrawing(
    fibSpeedResistanceArcsPlugin,
    ANCHOR_PRESSES,
    curveOnlySettings(FIB_ARCS_LEVEL_STYLES, [0.382]),
  );
  const belowA: PressPoint = [20, 100 + DISTANCE_AB * 0.382];
  expect(hitsAt(placed, belowA)).toBe(true);

  dragAnchorTo(placed, ANCHOR_B_PRESS, [60, 100]);

  // B now sits level with A one bar to the right, so the arc draws above A at a radius of 40 * 0.382.
  expect(hitsAt(placed, [20, 85])).toBe(true);
  expect(hitsAt(placed, belowA)).toBe(false);
});
