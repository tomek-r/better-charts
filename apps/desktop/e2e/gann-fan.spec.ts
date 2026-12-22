import { expect, test } from '@playwright/test';
import { resolveSettingValues } from '../src/features/chart/engine/settings/settingsSchema';
import { settingStyleKey } from '../src/features/chart/engine/settings/settingStyles';
import { gannFanRay } from '../src/features/tools/gann/gannFanGeometry';
import {
  GANN_LABEL_FONT_SIZE,
  GANN_RAY_STYLES,
  gannFanLayoutOf,
  gannFanPlugin,
  readGannFanSettings,
  type GannFanLayout,
  type GannFanSettings,
} from '../src/features/tools/gann/gannFanPlugin';
import { clipRayToRect, type FibFanAnchorPoints } from '../src/features/tools/fibonacci/fibFanGeometry';
import { pointInPolygon, type PanePoint } from '../src/features/tools/geometry/lineGeometry';
import { withOpacityPercent } from '../src/shared/theme/hexColor';
import { dragAnchorTo, hitsAt, placeDrawing, type PlacedDrawing, type StoredSettings } from './helpers/toolPreview';

/**
 * The Gann fan: the point each ratio's ray passes through with B on every side of A, the nine rays the
 * fan draws, the bands the shown rays claim, the ratios its labels write, the defaults its rows hold, the
 * presses a drawing takes and the handle drag it answers. Pure Node, no browser.
 */

/** Anchor A of a fan placed on the preview host: bar slot 1 and price 300, at x 20 and y 100. */
const ANCHOR_A_PRESS = [20, 100] as const;

/** Anchor B of that fan: bar slot 3 and price 200, at x 60 and y 200. */
const ANCHOR_B_PRESS = [60, 200] as const;

/** The pane the preview host paints on, in CSS px. */
const PANE = { width: 600, height: 400 };

/** The two anchors those presses land on the pane, in pane CSS px. */
const FAN_ANCHORS: FibFanAnchorPoints = { pointA: { x: 20, y: 100 }, pointB: { x: 60, y: 200 } };

/** The nine ratios the fan draws, in the order its Style tab lists them. */
const RATIOS = ['1/8', '1/4', '1/3', '1/2', '1/1', '2/1', '3/1', '4/1', '8/1'] as const;

/** The colour each of those ratios draws its ray, its band and its label in. */
const RAY_COLORS = [
  '#ff9800',
  '#089981',
  '#4caf50',
  '#089981',
  '#00bcd4',
  '#2962ff',
  '#9c27b0',
  '#e91e63',
  '#f23645',
] as const;

/** A colour the geometry test hands the rays it measures, whose arithmetic does not depend on it. */
const ANY_RAY_COLOR = '#2962ff';

/** The anchor A a test measures B on every side of, well clear of the pane's edges. */
const CENTRED_A: PanePoint = { x: 100, y: 200 };

/** The three ratios a test hand-computes against the box of A and B. */
const HAND_COMPUTED_RATIOS = [1 / 8, 1, 4] as const;

/** One side of A: where B sits there, and the point the 1/8, 1/1 and 4/1 rays pass through from it. */
interface AnchorSide {
  readonly pointB: PanePoint;
  readonly throughPoints: readonly PanePoint[];
}

/**
 * B on each of the four sides of A, a step of 40 across and 100 down the pane, with the points the 1/8,
 * 1/1 and 4/1 rays pass through: the 1/8 an eighth of the step across on B's row, the 1/1 on B itself,
 * and the 4/1 a quarter of the step down on B's column.
 */
const ANCHOR_SIDES: readonly AnchorSide[] = [
  {
    pointB: { x: 140, y: 300 },
    throughPoints: [
      { x: 105, y: 300 },
      { x: 140, y: 300 },
      { x: 140, y: 225 },
    ],
  },
  {
    pointB: { x: 60, y: 100 },
    throughPoints: [
      { x: 95, y: 100 },
      { x: 60, y: 100 },
      { x: 60, y: 175 },
    ],
  },
  {
    pointB: { x: 140, y: 100 },
    throughPoints: [
      { x: 105, y: 100 },
      { x: 140, y: 100 },
      { x: 140, y: 175 },
    ],
  },
  {
    pointB: { x: 60, y: 300 },
    throughPoints: [
      { x: 95, y: 300 },
      { x: 60, y: 300 },
      { x: 60, y: 225 },
    ],
  },
];

/** One ray the default fan draws: the point it passes through, its colour and where it leaves the pane. */
interface ExpectedRay {
  readonly through: PanePoint;
  readonly color: string;
  readonly end: PanePoint;
}

/**
 * The nine rays the default fan over FAN_ANCHORS draws, in the order the Style tab lists them: the point
 * each passes through and the point it leaves the 600 by 400 pane by. The 1/8 ray passes an eighth of the
 * step across A to B, the 4/1 a quarter of the step down it, and the 8/1 leaves by the pane's right edge.
 */
const DEFAULT_RAYS: readonly ExpectedRay[] = [
  { through: { x: 25, y: 200 }, color: '#ff9800', end: { x: 35, y: 400 } },
  { through: { x: 30, y: 200 }, color: '#089981', end: { x: 50, y: 400 } },
  { through: { x: 20 + 40 / 3, y: 200 }, color: '#4caf50', end: { x: 60, y: 400 } },
  { through: { x: 40, y: 200 }, color: '#089981', end: { x: 80, y: 400 } },
  { through: { x: 60, y: 200 }, color: '#00bcd4', end: { x: 140, y: 400 } },
  { through: { x: 60, y: 150 }, color: '#2962ff', end: { x: 260, y: 400 } },
  { through: { x: 60, y: 100 + 100 / 3 }, color: '#9c27b0', end: { x: 380, y: 400 } },
  { through: { x: 60, y: 125 }, color: '#e91e63', end: { x: 500, y: 400 } },
  { through: { x: 60, y: 112.5 }, color: '#f23645', end: { x: 600, y: 281.25 } },
];

/** The settings that show every ray with the background hidden, so only the rays can be hit. */
const RAY_ONLY_SETTINGS: StoredSettings = {
  [settingStyleKey('background', 'visible')]: false,
};

/** The strength the background row shades a fan's bands at, in percent. */
const BAND_OPACITY_PERCENT = 20;

/** The colours the eight bands of the default fan shade, in the order its rays lay them out. */
const DEFAULT_BAND_COLORS = ['#ff9800', '#089981', '#4caf50', '#00bcd4', '#2962ff', '#9c27b0', '#e91e63', '#f23645'];

/** The colours the bands shade once the 1/4 and 1/3 rays are hidden. */
const HIDDEN_RAY_BAND_COLORS = ['#ff9800', '#00bcd4', '#2962ff', '#9c27b0', '#e91e63', '#f23645'];

/** The settings a fan reads from the record a test stores over the plugin's defaults. */
function fanSettingsOf(stored: StoredSettings = {}): GannFanSettings {
  return readGannFanSettings(resolveSettingValues(gannFanPlugin, stored));
}

/** The figures the default fan over FAN_ANCHORS draws on the preview host's pane. */
function defaultLayout(): GannFanLayout {
  return gannFanLayoutOf(FAN_ANCHORS, fanSettingsOf(), PANE);
}

/** The index of the band a pane point lies inside, or -1 while it lies in none of them. */
function bandIndexOf(layout: GannFanLayout, x: number, y: number): number {
  return layout.bands.findIndex((band) => pointInPolygon(x, y, band.polygon));
}

/** Places one fan by its two presses and stores the settings a test overrides over the defaults. */
function placeFan(stored: StoredSettings = {}): PlacedDrawing {
  return placeDrawing(gannFanPlugin, [ANCHOR_A_PRESS, ANCHOR_B_PRESS], stored);
}

/** Asserts the colours a fan's bands shade, each at the strength the background row gives it. */
function expectBandColorsOf(layout: GannFanLayout, colors: readonly string[]): void {
  const shaded = colors.map((color) => withOpacityPercent(color, BAND_OPACITY_PERCENT));
  expect(layout.bands.map((band) => band.color)).toEqual(shaded);
}

test('the 1/8, 1/1 and 4/1 rays pass through the point their ratio marks on the box of A and B', () => {
  for (const side of ANCHOR_SIDES) {
    const anchors: FibFanAnchorPoints = { pointA: CENTRED_A, pointB: side.pointB };
    HAND_COMPUTED_RATIOS.forEach((ratio, index) => {
      const through = side.throughPoints[index];
      const ray = gannFanRay(anchors, ratio, ANY_RAY_COLOR);
      expect(ray?.origin).toEqual(CENTRED_A);
      expect(ray?.through.x).toBeCloseTo(through.x, 6);
      expect(ray?.through.y).toBeCloseTo(through.y, 6);
    });
  }
});

test('a fan draws nine rays out of A, one per ratio, each in its colour and out to the pane edge', () => {
  const layout = defaultLayout();
  expect(layout.rays).toHaveLength(DEFAULT_RAYS.length);
  DEFAULT_RAYS.forEach((expected, index) => {
    const ray = layout.rays[index];
    expect(ray.origin).toEqual(FAN_ANCHORS.pointA);
    expect(ray.color).toBe(expected.color);
    expect(ray.stroke).toEqual({ width: 2, style: 'solid' });
    expect(ray.through.x).toBeCloseTo(expected.through.x, 6);
    expect(ray.through.y).toBeCloseTo(expected.through.y, 6);
    const segment = clipRayToRect(ray.origin, ray.through, PANE);
    expect(segment?.x1).toBeCloseTo(FAN_ANCHORS.pointA.x);
    expect(segment?.y1).toBeCloseTo(FAN_ANCHORS.pointA.y);
    expect(segment?.x2).toBeCloseTo(expected.end.x, 3);
    expect(segment?.y2).toBeCloseTo(expected.end.y, 3);
  });
});

test('every shown ray claims the band its ratio gives it, filled in its own colour', () => {
  const layout = defaultLayout();
  expectBandColorsOf(layout, DEFAULT_BAND_COLORS);
  expect(layout.bands.every((band) => band.polygon[0] === FAN_ANCHORS.pointA)).toBe(true);

  // On the row y = 300 the 1/8 ray is at x = 30 and the 1/4 ray at x = 40, so a point between them sits in
  // the band the 1/8 claims. On the row y = 380 the rays cross x = 34, 48, 57.3, 76, 132, 244, 356 and 468,
  // so a point between the 1/2 and the 1/1 sits in the band the 1/1 claims, and one left of the 1/8 ray
  // lies in no band at all.
  expect(bandIndexOf(layout, 35, 300)).toBe(0);
  expect(bandIndexOf(layout, 104, 380)).toBe(3);
  expect(bandIndexOf(layout, 10, 380)).toBe(-1);
});

test('hiding a ray widens the band the ray below it claimed out to the next shown ray', () => {
  const layout = gannFanLayoutOf(
    FAN_ANCHORS,
    fanSettingsOf({
      [settingStyleKey('ray1of4', 'visible')]: false,
      [settingStyleKey('ray1of3', 'visible')]: false,
    }),
    PANE,
  );
  expect(layout.rays.map((ray) => ray.color)).toEqual([
    '#ff9800',
    '#089981',
    '#00bcd4',
    '#2962ff',
    '#9c27b0',
    '#e91e63',
    '#f23645',
  ]);
  expect(layout.labels.map((label) => label.text)).toEqual(['1/8', '1/2', '1/1', '2/1', '3/1', '4/1', '8/1']);
  expectBandColorsOf(layout, HIDDEN_RAY_BAND_COLORS);

  // With the 1/4 and 1/3 rays hidden, the 1/8 claims the band across to the 1/2 ray, which at y = 380 runs
  // at x = 76, so a point between where the 1/3 ray would run and that 1/2 ray is inside the 1/8's band.
  expect(bandIndexOf(layout, 60, 380)).toBe(0);
});

test('every shown ray writes its ratio from the point it passes through, in its own colour', () => {
  const layout = defaultLayout();
  expect(layout.labels.map((label) => label.text)).toEqual(RATIOS);
  expect(layout.labels.map((label) => label.color)).toEqual(RAY_COLORS);
  expect(layout.labels[0]).toEqual({ text: '1/8', color: '#ff9800', point: { x: 25, y: 200 } });
  expect(layout.labels[4]).toEqual({ text: '1/1', color: '#00bcd4', point: { x: 60, y: 200 } });
  expect(layout.labels[7]).toEqual({ text: '4/1', color: '#e91e63', point: { x: 60, y: 125 } });
  expect(GANN_LABEL_FONT_SIZE).toBe(12);
  expect(fanSettingsOf().showLabels).toBe(true);
  expect(fanSettingsOf({ [settingStyleKey('labels', 'visible')]: false }).showLabels).toBe(false);
});

test('a fan defaults to nine two-pixel solid rays, the bands a fifth strong and the labels on', () => {
  const settings = fanSettingsOf();
  expect(settings.rays.map((ray) => ray.ratioText)).toEqual(RATIOS);
  expect(settings.rays.map((ray) => ray.color)).toEqual(RAY_COLORS);
  expect(settings.rays.map((ray) => ray.ratio)).toEqual([1 / 8, 1 / 4, 1 / 3, 1 / 2, 1, 2, 3, 4, 8]);
  expect(settings.rays.map((ray) => ray.stroke)).toEqual(RATIOS.map(() => ({ width: 2, style: 'solid' })));
  expect(settings.bandOpacityPercent).toBe(BAND_OPACITY_PERCENT);
  expect(settings.showLabels).toBe(true);
});

test('the nine ray rows are plain line rows titled by their ratio, each shown at two pixels solid', () => {
  expect(GANN_RAY_STYLES.map((row) => row.title)).toEqual(RATIOS);
  expect(GANN_RAY_STYLES.map((row) => row.defaults.color)).toEqual(RAY_COLORS);
  expect(GANN_RAY_STYLES.every((row) => row.defaults.visible)).toBe(true);
  expect(GANN_RAY_STYLES.every((row) => row.defaults.width === 2 && row.defaults.style === 'solid')).toBe(true);
  expect(new Set(GANN_RAY_STYLES.map((row) => row.id)).size).toBe(RATIOS.length);
});

test('a press selects the fan on a ray of any ratio', () => {
  const placed = placeFan(RAY_ONLY_SETTINGS);
  expect(hitsAt(placed, [60, 200])).toBe(true);
  expect(hitsAt(placed, [500, 250])).toBe(true);
  expect(hitsAt(placed, [30, 300])).toBe(true);
  expect(hitsAt(placed, [104, 380])).toBe(false);
  expect(hitsAt(placed, [560, 20])).toBe(false);
});

test('a press selects the fan inside a band only while the background is on', () => {
  const bandsOn = placeFan();
  expect(hitsAt(bandsOn, [104, 380])).toBe(true);
  expect(hitsAt(bandsOn, [500, 330])).toBe(true);
  expect(hitsAt(bandsOn, [10, 380])).toBe(false);

  const bandsOff = placeFan(RAY_ONLY_SETTINGS);
  expect(hitsAt(bandsOff, [104, 380])).toBe(false);
  expect(hitsAt(bandsOff, [500, 330])).toBe(false);
});

test('dragging B moves the 1/1 ray onto the dragged anchor', () => {
  const placed = placeFan(RAY_ONLY_SETTINGS);
  expect(hitsAt(placed, [400, 300])).toBe(false);

  dragAnchorTo(placed, ANCHOR_B_PRESS, [400, 300]);

  expect(hitsAt(placed, [400, 300])).toBe(true);
});
