import { expect, test } from '@playwright/test';
import { resolveSettingValues } from '../src/features/chart/engine/settings/settingsSchema';
import { settingStyleKey } from '../src/features/chart/engine/settings/settingStyles';
import { clipRayToRect } from '../src/features/tools/fibonacci/fibFanGeometry';
import {
  PITCHFAN_LEVEL_STYLES,
  pitchfanLayoutOf,
  pitchfanPlugin,
  readPitchfanSettings,
  type PitchfanLayout,
  type PitchfanPoints,
  type PitchfanSettings,
} from '../src/features/tools/fibonacci/pitchfanPlugin';
import { pointInPolygon, type PanePoint } from '../src/features/tools/geometry/lineGeometry';
import { withOpacityPercent } from '../src/shared/theme/hexColor';
import { dragAnchorTo, hitsAt, placeDrawing, shownRatios } from './helpers/toolPreview';

/**
 * The pitchfan: the median ray from A through the middle of B and C with the segment B to C beside it, the
 * level rays either side of that median, the bands they bound, the single ray it draws while C is
 * unplaced, the defaults its rows hold, the presses a drawing takes and the handle drag it answers.
 * Pure Node, no browser.
 */

/** The settings a test stores over the plugin's defaults, as the preview host's helpers take them. */
type StoredSettings = ReturnType<typeof shownRatios>;

/** Anchor A of a pitchfan placed on the preview host: bar slot 1 and price 300, at x 20 and y 100. */
const ANCHOR_A_PRESS = [20, 100] as const;

/** Anchor B of that pitchfan: bar slot 3 and price 200, at x 60 and y 200. */
const ANCHOR_B_PRESS = [60, 200] as const;

/** Anchor C of that pitchfan: bar slot 5 and price 250, at x 100 and y 150. */
const ANCHOR_C_PRESS = [100, 150] as const;

/** The pane the preview host paints on, in CSS px. */
const PANE = { width: 600, height: 400 };

/**
 * The three anchors of that pitchfan on the pane: the middle of B and C is (80, 175) and half a step of B
 * to C is (20, -25), so level k passes the middle at (80, 175) plus or minus k times that half step.
 */
const POINTS: PitchfanPoints = {
  pointA: { x: 20, y: 100 },
  pointB: { x: 60, y: 200 },
  pointC: { x: 100, y: 150 },
};

/** One ray the default pitchfan draws: the point it passes, its colour and where it leaves the pane below. */
interface ExpectedRay {
  readonly through: PanePoint;
  readonly color: string;
  readonly endX: number;
}

/** The five rays the default pitchfan draws, in the order the drawing lists them: median, plus, minus. */
const DEFAULT_RAYS: readonly ExpectedRay[] = [
  { through: { x: 80, y: 175 }, color: '#f23645', endX: 260 },
  { through: { x: 90, y: 162.5 }, color: '#00bcd4', endX: 356 },
  { through: { x: 100, y: 150 }, color: '#2962ff', endX: 500 },
  { through: { x: 70, y: 187.5 }, color: '#00bcd4', endX: 191.4286 },
  { through: { x: 60, y: 200 }, color: '#2962ff', endX: 140 },
];

/** The settings that show the 0.5 and 1 levels with their bands shaded. */
const PITCHFAN_BAND_SETTINGS = shownRatios(PITCHFAN_LEVEL_STYLES, [0.5, 1]);

/** The settings that show the 0.5 and 1 levels with the bands hidden, so only rays and B to C can be hit. */
const PITCHFAN_RAY_ONLY_SETTINGS: StoredSettings = {
  ...PITCHFAN_BAND_SETTINGS,
  [settingStyleKey('background', 'visible')]: false,
};

/** The settings a pitchfan reads from the record a test stores over the plugin's defaults. */
function pitchfanSettingsOf(stored: StoredSettings = {}): PitchfanSettings {
  return readPitchfanSettings(resolveSettingValues(pitchfanPlugin, stored));
}

/** The figures the default pitchfan over POINTS draws on the preview host's pane. */
function defaultLayout(): PitchfanLayout {
  return pitchfanLayoutOf(POINTS, pitchfanSettingsOf(), PANE);
}

/** The index of the band a pane point lies inside, or -1 while it lies in none of them. */
function bandIndexOf(layout: PitchfanLayout, x: number, y: number): number {
  return layout.bands.findIndex((band) => pointInPolygon(x, y, band.polygon));
}

/** Places one pitchfan by its three presses and stores the settings a test overrides over the defaults. */
function placePitchfan(stored: StoredSettings) {
  return placeDrawing(pitchfanPlugin, [ANCHOR_A_PRESS, ANCHOR_B_PRESS, ANCHOR_C_PRESS], stored);
}

test('the median ray runs from A through the middle of B and C and every level passes it half a step aside', () => {
  const layout = defaultLayout();
  expect(layout.rays).toHaveLength(DEFAULT_RAYS.length);
  DEFAULT_RAYS.forEach((expected, index) => {
    const ray = layout.rays[index];
    expect(ray.origin).toEqual(POINTS.pointA);
    expect(ray.through).toEqual(expected.through);
    expect(ray.color).toBe(expected.color);
    expect(ray.stroke).toEqual({ width: 2, style: 'solid' });
    const segment = clipRayToRect(ray.origin, ray.through, PANE);
    expect(segment?.x1).toBeCloseTo(POINTS.pointA.x);
    expect(segment?.y1).toBeCloseTo(POINTS.pointA.y);
    expect(segment?.x2).toBeCloseTo(expected.endX, 3);
    expect(segment?.y2).toBeCloseTo(PANE.height);
  });
  expect(layout.medianSegment).toEqual({ x1: 60, y1: 200, x2: 100, y2: 150 });
});

test('each side of the median shades the band between a shown level and the shown ray inside it', () => {
  const layout = defaultLayout();
  expect(layout.bands.map((band) => band.color)).toEqual([
    withOpacityPercent('#00bcd4', 20),
    withOpacityPercent('#2962ff', 20),
    withOpacityPercent('#00bcd4', 20),
    withOpacityPercent('#2962ff', 20),
  ]);
  expect(layout.bands.every((band) => band.polygon[0] === POINTS.pointA)).toBe(true);

  // On the row y = 390 the rays cross x = 136, 185.7, 252, 344.8 and 484, so a point between two of them
  // sits in the band those two bound: level 1 to 0.5 on the minus side, then 0.5 to the median and out.
  expect(bandIndexOf(layout, 161, 390)).toBe(3);
  expect(bandIndexOf(layout, 219, 390)).toBe(2);
  expect(bandIndexOf(layout, 298, 390)).toBe(0);
  expect(bandIndexOf(layout, 414, 390)).toBe(1);

  // The row y = 300 away from both sides lies outside every band the level 0.5 and 1 rays bound.
  expect(bandIndexOf(layout, 60, 300)).toBe(-1);
  expect(bandIndexOf(layout, 400, 300)).toBe(-1);
});

test('hiding the level inside a band widens the band out to the median', () => {
  const layout = pitchfanLayoutOf(POINTS, pitchfanSettingsOf(shownRatios(PITCHFAN_LEVEL_STYLES, [1])), PANE);
  expect(layout.bands.map((band) => band.color)).toEqual([
    withOpacityPercent('#2962ff', 20),
    withOpacityPercent('#2962ff', 20),
  ]);
  expect(bandIndexOf(layout, 219, 390)).toBe(1);
  expect(bandIndexOf(layout, 298, 390)).toBe(0);
  expect(bandIndexOf(layout, 414, 390)).toBe(0);
});

test('a pitchfan with only A and B placed draws the single ray from A through B and no bands', () => {
  const layout = pitchfanLayoutOf({ ...POINTS, pointC: null }, pitchfanSettingsOf(), PANE);
  expect(layout.rays).toHaveLength(1);
  expect(layout.rays[0].through).toEqual(POINTS.pointB);
  expect(layout.rays[0].color).toBe('#f23645');
  expect(layout.medianSegment).toBeNull();
  expect(layout.bands).toEqual([]);
});

test('a pitchfan defaults to a two-pixel solid red median, the 0.5 and 1 levels and a fifth-strong background', () => {
  const settings = pitchfanSettingsOf();
  expect(settings.median).toEqual({ visible: true, color: '#f23645', width: 2, style: 'solid' });
  expect(settings.levels.map((level) => level.value)).toEqual([0.5, 1]);
  expect(settings.levels.map((level) => level.color)).toEqual(['#00bcd4', '#2962ff']);
  expect(settings.levels.map((level) => level.stroke)).toEqual([
    { width: 2, style: 'solid' },
    { width: 2, style: 'solid' },
  ]);
  expect(settings.bandOpacityPercent).toBe(20);
});

test('a pitchfan lists nine level rows, each with its own switch, coefficient, colour and two-pixel stroke', () => {
  const rows = PITCHFAN_LEVEL_STYLES.map((row) => row.defaults);
  expect(rows.map((row) => row.value)).toEqual([0.25, 0.382, 0.5, 0.618, 0.75, 1, 1.5, 1.75, 2]);
  expect(rows.map((row) => row.color)).toEqual([
    '#ffb74d',
    '#81c784',
    '#00bcd4',
    '#089981',
    '#00bcd4',
    '#2962ff',
    '#9c27b0',
    '#e91e63',
    '#e57373',
  ]);
  expect(rows.map((row) => row.visible)).toEqual([false, false, true, false, false, true, false, false, false]);
  expect(new Set(PITCHFAN_LEVEL_STYLES.map((row) => row.id)).size).toBe(9);

  const allShown = shownRatios(PITCHFAN_LEVEL_STYLES, [0.25, 0.382, 0.5, 0.618, 0.75, 1, 1.5, 1.75, 2]);
  const levels = pitchfanSettingsOf(allShown).levels;
  expect(levels).toHaveLength(9);
  expect(levels.every((level) => level.stroke.width === 2 && level.stroke.style === 'solid')).toBe(true);
});

test('a pitchfan reads a level switch and a hidden background from the record it stores', () => {
  const layout = pitchfanLayoutOf(
    POINTS,
    pitchfanSettingsOf({
      [settingStyleKey('level1', 'visible')]: true,
      [settingStyleKey('background', 'visible')]: false,
    }),
    PANE,
  );
  expect(layout.bands).toEqual([]);
  expect(layout.rays.map((ray) => ray.color)).toEqual([
    '#f23645',
    '#ffb74d',
    '#00bcd4',
    '#2962ff',
    '#ffb74d',
    '#00bcd4',
    '#2962ff',
  ]);
});

test('a press selects the pitchfan on the median, on a level ray or on the segment between B and C', () => {
  const placed = placePitchfan(PITCHFAN_RAY_ONLY_SETTINGS);
  expect(hitsAt(placed, [180, 300])).toBe(true);
  expect(hitsAt(placed, [244, 300])).toBe(true);
  expect(hitsAt(placed, [340, 300])).toBe(true);
  expect(hitsAt(placed, [134, 300])).toBe(true);
  expect(hitsAt(placed, [100, 300])).toBe(true);
  expect(hitsAt(placed, [65, 194])).toBe(true);
  expect(hitsAt(placed, [60, 300])).toBe(false);
  expect(hitsAt(placed, [400, 300])).toBe(false);
});

test('a press selects the pitchfan inside a band on either side only while the background is on', () => {
  const bandsOn = placePitchfan(PITCHFAN_BAND_SETTINGS);
  expect(hitsAt(bandsOn, [161, 390])).toBe(true);
  expect(hitsAt(bandsOn, [219, 390])).toBe(true);
  expect(hitsAt(bandsOn, [298, 390])).toBe(true);
  expect(hitsAt(bandsOn, [414, 390])).toBe(true);
  expect(hitsAt(bandsOn, [60, 300])).toBe(false);

  const bandsOff = placePitchfan(PITCHFAN_RAY_ONLY_SETTINGS);
  expect(hitsAt(bandsOff, [161, 390])).toBe(false);
  expect(hitsAt(bandsOff, [219, 390])).toBe(false);
});

test('dragging C moves the level 1 ray and the segment B to C onto the dragged anchor', () => {
  const placed = placePitchfan(PITCHFAN_RAY_ONLY_SETTINGS);
  expect(hitsAt(placed, [400, 100])).toBe(false);

  dragAnchorTo(placed, ANCHOR_C_PRESS, [400, 100]);

  expect(hitsAt(placed, [400, 100])).toBe(true);
});
