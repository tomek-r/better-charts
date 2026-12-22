import { expect, test } from '@playwright/test';
import type { SettingValue } from '../src/features/chart/engine/settings/settingInputs';
import { resolveSettingValues } from '../src/features/chart/engine/settings/settingsSchema';
import { defaultSettingStyleValues, settingStyleKey } from '../src/features/chart/engine/settings/settingStyles';
import { slotToTimeMs } from '../src/features/tools/geometry/anchorPoint';
import type { PanePoint } from '../src/features/tools/geometry/lineGeometry';
import { gannFanPlugin } from '../src/features/tools/gann/gannFanPlugin';
import { gannSquareFixedPlugin } from '../src/features/tools/gann/gannSquareFixedPlugin';
import {
  gannSquareArcOutlineOf,
  gannSquareArcRadiiOf,
  gannSquareArcReachOf,
  gannSquareCornersFor,
  gannSquareCornersOf,
  gannSquareFanLineOf,
  gannSquareLevelLinesOf,
  type GannSquareCorners,
} from '../src/features/tools/gann/gannSquareGeometry';
import {
  gannSquareBarsOf,
  gannSquareLayoutOf,
  gannSquarePlugin,
  readGannSquarePluginSettings,
  type GannSquareAnchorPair,
  type GannSquareLayout,
  type GannSquarePane,
  type GannSquarePluginSettings,
} from '../src/features/tools/gann/gannSquarePlugin';
import {
  GANN_SQUARE_ARC_ROWS,
  GANN_SQUARE_FAN_ROWS,
  GANN_SQUARE_LEVEL_ROWS,
  GANN_SQUARE_STYLES,
  readGannSquareSettings,
} from '../src/features/tools/gann/gannSquareStyles';
import { CHART_TOOL_PLUGINS } from '../src/features/tools/registry';
import { createPreviewToolHost } from './helpers/fakeToolHost';
import { hitsAt, placeDrawing, type PlacedDrawing, type PressPoint, type StoredSettings } from './helpers/toolPreview';

/**
 * The Gann square fixed: the end corner the two anchors place, the level lines, the fan lines and the arcs
 * its figure carries, the presses a drawing takes on an arc, in a ring and outside its box, the Reverse
 * input, the defaults its rows hold and the rail it is listed in. Pure Node, no browser.
 */

/** Anchor A: pressed at bar slot 5 and price 300, which the preview host places at (100, 100). */
const POINT_A: PanePoint = { x: 100, y: 100 };

/** Anchor B: 20 px from A, so the square's side is 100 px and its end corner (200, 200). */
const POINT_B: PanePoint = { x: 112, y: 116 };

/** The pane points the two anchors are pressed at. */
const PRESS_A: PressPoint = [100, 100];
const PRESS_B: PressPoint = [112, 116];

/** How far apart the two anchors stand and how far the side they measure reaches, in pane CSS px. */
const ANCHOR_DISTANCE_PX = 20;
const SIDE_PX = 100;

/** The slack a point of a cut arc may have over a box edge, in pane CSS px. */
const BOX_TOLERANCE_PX = 1e-6;

/** The corners of the square the two anchors place, which every figure measurement starts from. */
function squareCorners(): GannSquareCorners {
  const corners = gannSquareCornersOf(POINT_A, POINT_B);
  if (corners === null) {
    throw new Error('the two anchors place no square');
  }
  return corners;
}

/** The stored switches that hide every row of the given kinds. */
function hiddenRows(rows: readonly { readonly id: string }[]): StoredSettings {
  const switches: Record<string, SettingValue> = {};
  for (const row of rows) {
    switches[settingStyleKey(row.id, 'visible')] = false;
  }
  return switches;
}

/** The settings that hide the grid and the fan lines, so only the arcs and the rings behind them answer. */
const ARCS_ONLY_SETTINGS: StoredSettings = {
  ...hiddenRows(GANN_SQUARE_LEVEL_ROWS),
  ...hiddenRows(GANN_SQUARE_FAN_ROWS),
};

/** The settings that hide every arc, so no ring shades the box and only the lines of the figure answer. */
const NO_ARCS_SETTINGS: StoredSettings = hiddenRows(GANN_SQUARE_ARC_ROWS);

/** The settings that show the arc at 1/0 alone, the shortest ring the figure fills, out from the start. */
const INNERMOST_ARC_ONLY_SETTINGS: StoredSettings = {
  ...ARCS_ONLY_SETTINGS,
  ...hiddenRows(GANN_SQUARE_ARC_ROWS.filter((row) => row.numerator !== 1 || row.denominator !== 0)),
};

/** The background row of a Gann square's Style tab, whose switch turns the rings behind its arcs off. */
const BACKGROUND_ROW = GANN_SQUARE_STYLES[GANN_SQUARE_STYLES.length - 1];

/** The settings that hide the grid, the fan lines and the background, leaving only the arcs to answer. */
const ARCS_WITHOUT_BACKGROUND_SETTINGS: StoredSettings = {
  ...ARCS_ONLY_SETTINGS,
  ...hiddenRows([BACKGROUND_ROW]),
};

/** Places one square by its two presses and stores the settings a test overrides over the defaults. */
function placeSquare(stored: StoredSettings = {}): PlacedDrawing {
  return placeDrawing(gannSquareFixedPlugin, [PRESS_A, PRESS_B], stored);
}

/** Anchor A of a Gann square on the preview host: bar slot 5 at price 100, at (100, 300). */
const SQUARE_A_PRESS: PressPoint = [100, 300];

/** Anchor B pressed above A on bar slot 10, at (200, 250), which the square moves to y 200. */
const SQUARE_B_PRESS: PressPoint = [200, 250];

/** The preview host the placed Gann squares are measured on. */
const PREVIEW_HOST = createPreviewToolHost();

/** The bar offsets from the preview host's first bar inside the grid the square rounds to its own bars. */
const BAR_OFFSET_A = 5.5;
const BAR_OFFSET_B = 9.4;

/** The whole bars between the two offsets once each rounds to its bar. */
const WHOLE_BARS_BETWEEN = 3;

/** The pane the preview host gives a placed Gann square: its geometry and its bars. */
const PREVIEW_PANE: GannSquarePane = { geometry: PREVIEW_HOST.geometry, barSeries: PREVIEW_HOST.barSeries };

/** Places one Gann square by its two presses and stores the settings a test overrides over the defaults. */
function placeGannSquare(
  presses: readonly PressPoint[] = [SQUARE_A_PRESS, SQUARE_B_PRESS],
  stored: StoredSettings = {},
): PlacedDrawing {
  return placeDrawing(gannSquarePlugin, presses, stored);
}

/** The anchors one placed Gann square stored, as the preview host reads their times and prices. */
function gannSquareAnchorsOf(placed: PlacedDrawing): GannSquareAnchorPair {
  const record = placed.tool.drawings?.exportRecords()[0];
  if (record === undefined) {
    throw new Error('the Gann square placed no drawing');
  }
  const [first, second] = record.points;
  if (first === undefined || second === undefined) {
    throw new Error('the Gann square stored fewer than two anchors');
  }
  return {
    anchorA: { timeMs: first.timeMs ?? 0, price: Number(first.price) },
    anchorB: { timeMs: second.timeMs ?? 0, price: Number(second.price) },
  };
}

/** The settings one placed Gann square is shown with, read as its paint reads them. */
function gannSquareSettingsOf(placed: PlacedDrawing): GannSquarePluginSettings {
  const settings = placed.tool.drawings?.settingsShown(placed.drawingId);
  if (settings === undefined) {
    throw new Error('the placed Gann square holds no settings');
  }
  return readGannSquarePluginSettings(settings);
}

/** The corners, texts and labels one placed Gann square draws on the preview pane. */
function gannSquareLayoutOfPlaced(placed: PlacedDrawing): GannSquareLayout {
  const layout = gannSquareLayoutOf(gannSquareAnchorsOf(placed), gannSquareSettingsOf(placed), PREVIEW_PANE);
  if (layout === null) {
    throw new Error('the placed Gann square has no layout');
  }
  return layout;
}

test('a square placed on A and B reaches an end corner five anchor distances away', () => {
  expect(Math.hypot(POINT_B.x - POINT_A.x, POINT_B.y - POINT_A.y)).toBeCloseTo(ANCHOR_DISTANCE_PX, 6);

  const corners = squareCorners();
  expect(corners.start).toEqual(POINT_A);
  expect(corners.end).toEqual({ x: 200, y: 200 });
  expect(Math.abs(corners.end.x - corners.start.x)).toBeCloseTo(SIDE_PX, 6);
  expect(Math.abs(corners.end.y - corners.start.y)).toBeCloseTo(SIDE_PX, 6);
});

test('the level at 2 stands two fifths of the way from A to the end corner', () => {
  expect(gannSquareLevelLinesOf(squareCorners(), 2 / 5)).toEqual([
    { x1: 140, y1: 100, x2: 140, y2: 200 },
    { x1: 100, y1: 140, x2: 200, y2: 140 },
  ]);
});

test('the fan line at 2/1 ends at (200, 150) and the one at 1/2 at (150, 200)', () => {
  const corners = squareCorners();
  expect(gannSquareFanLineOf(corners, 2, 1)).toEqual({ x1: 100, y1: 100, x2: 200, y2: 150 });
  expect(gannSquareFanLineOf(corners, 1, 2)).toEqual({ x1: 100, y1: 100, x2: 150, y2: 200 });
});

test('the arc at 3/1 reaches 63.246 px and the one at 5/1 never leaves the box', () => {
  const corners = squareCorners();
  const radii = gannSquareArcRadiiOf(corners, gannSquareArcReachOf(3, 1));
  expect(radii.x).toBeCloseTo(63.246, 3);
  expect(radii.y).toBeCloseTo(63.246, 3);

  const reach = gannSquareArcReachOf(5, 1);
  expect(gannSquareArcRadiiOf(corners, reach).x).toBeGreaterThan(SIDE_PX);

  const clipped = gannSquareArcOutlineOf(corners, reach);
  expect(clipped.length).toBeGreaterThan(1);
  expect(clipped[0].x).toBeCloseTo(POINT_A.x + SIDE_PX, 4);
  expect(clipped[clipped.length - 1].y).toBeCloseTo(POINT_A.y + SIDE_PX, 4);
  for (const point of clipped) {
    expect(point.x).toBeGreaterThan(POINT_A.x - BOX_TOLERANCE_PX);
    expect(point.x).toBeLessThan(POINT_A.x + SIDE_PX + BOX_TOLERANCE_PX);
    expect(point.y).toBeGreaterThan(POINT_A.y - BOX_TOLERANCE_PX);
    expect(point.y).toBeLessThan(POINT_A.y + SIDE_PX + BOX_TOLERANCE_PX);
  }
});

test('a press selects the square on an arc, in a ring and nowhere outside its box', () => {
  const innermost = placeSquare(INNERMOST_ARC_ONLY_SETTINGS);
  // The arc at 1/0 reaches a fifth of the side, so it passes 20 px from A halfway round its quarter turn.
  expect(hitsAt(innermost, [114.14, 114.14])).toBe(true);
  expect(hitsAt(innermost, [150, 150])).toBe(false);

  const shaded = placeSquare(ARCS_ONLY_SETTINGS);
  expect(hitsAt(shaded, [150, 150])).toBe(true);
  expect(hitsAt(shaded, [250, 250])).toBe(false);
});

test('a square with the background off has no rings, so a press inside one selects nothing', () => {
  const fixed = placeSquare(ARCS_WITHOUT_BACKGROUND_SETTINGS);
  expect(hitsAt(fixed, [150, 150])).toBe(false);
  expect(hitsAt(fixed, [114.14, 114.14])).toBe(true);

  const square = placeGannSquare([SQUARE_A_PRESS, SQUARE_B_PRESS], ARCS_WITHOUT_BACKGROUND_SETTINGS);
  expect(hitsAt(square, [150, 250])).toBe(false);
  expect(hitsAt(square, [114.14, 285.86])).toBe(true);
});

test('the Reverse input starts the figure at B and runs its side from there towards A', () => {
  expect(gannSquareCornersFor(POINT_A, POINT_B, 'fromB')).toEqual({ start: POINT_B, end: { x: 12, y: 16 } });

  const straight = placeSquare(NO_ARCS_SETTINGS);
  expect(hitsAt(straight, [140, 140])).toBe(true);

  const reversed = placeSquare({ ...NO_ARCS_SETTINGS, reverse: true });
  expect(hitsAt(reversed, [140, 140])).toBe(false);
  expect(hitsAt(reversed, [72, 76])).toBe(true);
});

test('a square defaults to six levels, three fan lines, eleven arcs and a 20 % ring', () => {
  const settings = readGannSquareSettings(defaultSettingStyleValues(GANN_SQUARE_STYLES));
  expect(settings.levels.map((level) => level.share)).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1]);
  expect(settings.levels.map((level) => level.color)).toEqual([
    '#808080',
    '#ff9800',
    '#00bcd4',
    '#4caf50',
    '#089981',
    '#808080',
  ]);
  expect(settings.fans.map((fan) => `${fan.numerator}/${fan.denominator}`)).toEqual(['2/1', '1/1', '1/2']);
  expect(settings.fans.map((fan) => fan.color)).toEqual(['#00bcd4', '#4caf50', '#089981']);
  expect(settings.arcs.map((arc) => `${arc.numerator}/${arc.denominator}`)).toEqual([
    '1/0',
    '1/1',
    '1.5/0',
    '2/0',
    '2/1',
    '3/0',
    '3/1',
    '4/0',
    '4/1',
    '5/0',
    '5/1',
  ]);
  expect(settings.arcs.map((arc) => arc.color)).toEqual([
    '#ff9800',
    '#ff9800',
    '#ff9800',
    '#00bcd4',
    '#00bcd4',
    '#4caf50',
    '#4caf50',
    '#089981',
    '#089981',
    '#2962ff',
    '#2962ff',
  ]);
  expect(settings.levels[0].stroke).toEqual({ width: 2, style: 'solid' });
  expect(settings.fans[0].stroke).toEqual({ width: 2, style: 'solid' });
  expect(settings.arcs[0].stroke).toEqual({ width: 2, style: 'solid' });
  expect(settings.ringOpacityPercent).toBe(20);
});

test('the rail lists the Gann square fixed in the Gann section after the Gann box', () => {
  const ids = CHART_TOOL_PLUGINS.map((plugin) => plugin.id);
  const square = CHART_TOOL_PLUGINS.find((plugin) => plugin.id === 'gannSquareFixed');
  expect(square?.label).toBe('Gann square fixed');
  expect(square?.railGroup).toEqual(gannFanPlugin.railGroup);
  expect(ids.indexOf('gannSquareFixed')).toBe(ids.indexOf('gannBox') + 1);
});

test('a Gann square placed on A and B moves B to y 200 so its box is square', () => {
  const placed = placeGannSquare();
  const layout = gannSquareLayoutOfPlaced(placed);
  expect(layout.pointA).toEqual({ x: 100, y: 300 });
  expect(layout.pointB).toEqual({ x: 200, y: 200 });
  expect(layout.corners).toEqual({ start: { x: 100, y: 300 }, end: { x: 200, y: 200 } });
  expect(placed.tool.drawings?.exportRecords()[0].points[1].price).toBe('200');
});

test('a Gann square writes the price difference, the bar count and the price per bar outside its box', () => {
  const layout = gannSquareLayoutOfPlaced(placeGannSquare());
  expect(layout.texts).toEqual({ priceDifference: '100', barCount: '5', pricePerBar: '20' });
  expect(layout.labels.map((label) => label.text)).toEqual(['100', '5', '20']);
  expect(layout.labels.map((label) => label.color)).toEqual(['#808080', '#808080', '#808080']);
  expect(layout.labels[0]).toMatchObject({ x: 90, y: 190, textAlign: 'right', textBaseline: 'bottom' });
  expect(layout.labels[1]).toMatchObject({ x: 210, y: 310, textAlign: 'left', textBaseline: 'top' });
  expect(layout.labels[2]).toMatchObject({ x: 210, y: 190, textAlign: 'left', textBaseline: 'bottom' });
});

test('a Price per bar of 2 over five bars puts the end corner ten price units from A', () => {
  const placed = placeGannSquare([SQUARE_A_PRESS, SQUARE_B_PRESS], { pricePerBar: 2 });
  const layout = gannSquareLayoutOfPlaced(placed);
  expect(layout.texts.priceDifference).toBe('10');
  expect(layout.texts.pricePerBar).toBe('2');
  expect(layout.pointB).toEqual({ x: 200, y: 290 });
});

test('a Gann square snaps its presses to bars and divides its price difference by the whole bars between them', () => {
  // The presses snap to bar slots 6 and 9: the square spans 60 px, three whole bars, so 60 divides into 20.
  const placed = placeGannSquare([
    [110, 300],
    [188, 250],
  ]);
  const layout = gannSquareLayoutOfPlaced(placed);
  expect(layout.texts).toEqual({ priceDifference: '60', barCount: '3', pricePerBar: '20' });
  expect(
    gannSquareBarsOf(
      PREVIEW_HOST.barSeries,
      slotToTimeMs(PREVIEW_HOST.barSeries, BAR_OFFSET_A),
      slotToTimeMs(PREVIEW_HOST.barSeries, BAR_OFFSET_B),
    ),
  ).toBe(WHOLE_BARS_BETWEEN);
});

test('the Reverse input starts the figure at B and ends it at A', () => {
  const straight = gannSquareLayoutOfPlaced(placeGannSquare());
  const reversed = gannSquareLayoutOfPlaced(placeGannSquare([SQUARE_A_PRESS, SQUARE_B_PRESS], { reverse: true }));
  expect(straight.corners).toEqual({ start: { x: 100, y: 300 }, end: { x: 200, y: 200 } });
  expect(reversed.corners).toEqual({ start: { x: 200, y: 200 }, end: { x: 100, y: 300 } });
  expect(reversed.texts).toEqual({ priceDifference: '-100', barCount: '5', pricePerBar: '-20' });
});

test('two Gann square presses on one bar keep the anchors as they were pressed', () => {
  const placed = placeGannSquare([
    [100, 300],
    [100, 250],
  ]);
  const layout = gannSquareLayoutOfPlaced(placed);
  expect(layout.pointB).toEqual({ x: 100, y: 250 });
  expect(layout.texts.barCount).toBe('0');
  expect(layout.texts.pricePerBar).toBe('0');
  expect(placed.tool.drawings?.exportRecords()[0].points[1].price).toBe('150');
});

test('a Gann square defaults to drawing as pressed, with its labels on at twelve pixels', () => {
  const settings = readGannSquarePluginSettings(resolveSettingValues(gannSquarePlugin, {}));
  expect(settings.pricePerBar).toBe(0);
  expect(settings.order).toBe('fromA');
  expect(settings.labels).toEqual({
    showLabels: true,
    fontSize: 12,
    bold: false,
    italic: false,
    color: '#808080',
  });
  expect(settings.figure.levels).toHaveLength(6);
  expect(settings.figure.arcs).toHaveLength(11);
  const unlabeled = readGannSquarePluginSettings(resolveSettingValues(gannSquarePlugin, { labels: false }));
  expect(unlabeled.labels.showLabels).toBe(false);
  const pricePerBar = gannSquarePlugin.inputs?.find((input) => input.id === 'pricePerBar');
  expect(pricePerBar?.title).toBe('Price per bar');
  expect(pricePerBar?.defaultValue).toBe(0);
});

test('the rail lists the Gann square last in the Gann section after the Gann square fixed', () => {
  const section = CHART_TOOL_PLUGINS.filter((plugin) => plugin.railGroup === gannFanPlugin.railGroup);
  const square = section.find((plugin) => plugin.id === 'gannSquare');
  expect(square?.label).toBe('Gann square');
  expect(section.slice(-2).map((plugin) => plugin.id)).toEqual(['gannSquareFixed', 'gannSquare']);
});
