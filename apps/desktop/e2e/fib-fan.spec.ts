import { expect, test } from '@playwright/test';
import { resolveSettingValues } from '../src/features/chart/engine/settings/settingsSchema';
import { defaultSettingStyleValues, settingStyleKey } from '../src/features/chart/engine/settings/settingStyles';
import {
  clipRayToRect,
  fibFanBands,
  fibFanBarLevel,
  fibFanBarSpan,
  fibFanPriceGridLine,
  fibFanPriceLabelAnchor,
  fibFanPriceLevel,
  fibFanPriceRay,
  fibFanPriceSpan,
  fibFanTimeGridLine,
  fibFanTimeLabelAnchor,
  fibFanTimeRay,
  type FibFanAnchorPoints,
  type FibFanRay,
} from '../src/features/tools/fibonacci/fibFanGeometry';
import {
  FIB_FAN_PRICE_LEVEL_STYLES,
  FIB_FAN_STYLES,
  FIB_FAN_TIME_LEVEL_STYLES,
  fibSpeedResistanceFanPlugin,
  readFibFanSettings,
} from '../src/features/tools/fibonacci/fibSpeedResistanceFanPlugin';
import { pointInPolygon, type PanePoint } from '../src/features/tools/geometry/lineGeometry';
import { withOpacityPercent } from '../src/shared/theme/hexColor';
import {
  dragAnchorTo,
  hitsAt,
  placeDrawing,
  shownRatios,
  type PlacedDrawing,
  type PressPoint,
  type StoredSettings,
} from './helpers/toolPreview';

/**
 * The Fib speed resistance fan: the hand-computed price and time levels both ways round, its rays at the
 * pane's edges, the wedge between its bands, the defaults its rows hold, its label places, the presses a
 * drawing takes and the handle drag it answers. Pure Node, no browser.
 */

/** Anchor A of a fan placed on the preview host: bar slot 1 and price 300, at x 20 and y 100. */
const ANCHOR_A_PRESS: PressPoint = [20, 100];

/** Anchor B of a fan placed on the preview host: bar slot 3 and price 200, at x 60 and y 200. */
const ANCHOR_B_PRESS: PressPoint = [60, 200];

/** The seven coefficients a fan counts its levels at. */
const FAN_COEFFICIENTS = [0, 0.25, 0.382, 0.5, 0.618, 0.75, 1] as const;

/** The colours those seven coefficients paint in. */
const FAN_COLORS = ['#808080', '#ff9800', '#00bcd4', '#4caf50', '#089981', '#2962ff', '#808080'];

test('a price level runs from B at 0 to A at 1 and the other way round when reversed', () => {
  const forward = fibFanPriceSpan(300, 200, 'forward');
  const forwardPrices = [200, 225, 238.2, 250, 261.8, 275, 300];
  FAN_COEFFICIENTS.forEach((coefficient, index) => {
    expect(fibFanPriceLevel(coefficient, forward)).toBeCloseTo(forwardPrices[index], 6);
  });

  const reverse = fibFanPriceSpan(300, 200, 'reverse');
  expect(fibFanPriceLevel(0, reverse)).toBe(300);
  expect(fibFanPriceLevel(0.25, reverse)).toBe(275);
  expect(fibFanPriceLevel(0.5, reverse)).toBe(250);
  expect(fibFanPriceLevel(1, reverse)).toBe(200);
});

test('a time level stands on a whole bar between B at 0 and A at 1 and the other way round when reversed', () => {
  const forward = fibFanBarSpan(10, 20, 'forward');
  expect(FAN_COEFFICIENTS.map((coefficient) => fibFanBarLevel(coefficient, forward))).toEqual([
    20, 18, 16, 15, 14, 13, 10,
  ]);

  const reverse = fibFanBarSpan(10, 20, 'reverse');
  expect(FAN_COEFFICIENTS.map((coefficient) => fibFanBarLevel(coefficient, reverse))).toEqual([
    10, 13, 14, 15, 16, 18, 20,
  ]);
});

test('a price ray and a time ray leave A through B and clip to the pane edge', () => {
  const rect = { width: 200, height: 100 };
  const anchors: FibFanAnchorPoints = { pointA: { x: 50, y: 50 }, pointB: { x: 100, y: 25 } };

  const priceRay = fibFanPriceRay(anchors, 25, '#2962ff');
  expect(priceRay).not.toBeNull();
  const priceSegment = priceRay === null ? null : clipRayToRect(priceRay.origin, priceRay.through, rect);
  expect(priceSegment?.x1).toBeCloseTo(50);
  expect(priceSegment?.y1).toBeCloseTo(50);
  expect(priceSegment?.x2).toBeCloseTo(150);
  expect(priceSegment?.y2).toBeCloseTo(0);

  const timeRay = fibFanTimeRay(anchors, 150, '#ff9800');
  expect(timeRay).not.toBeNull();
  const timeSegment = timeRay === null ? null : clipRayToRect(timeRay.origin, timeRay.through, rect);
  expect(timeSegment?.x1).toBeCloseTo(50);
  expect(timeSegment?.y1).toBeCloseTo(50);
  expect(timeSegment?.x2).toBeCloseTo(200);
  expect(timeSegment?.y2).toBeCloseTo(12.5);
});

test('a ray whose through point is A itself draws no ray and one leaving the pane clips to none', () => {
  const rect = { width: 200, height: 100 };
  const sharing: FibFanAnchorPoints = { pointA: { x: 50, y: 50 }, pointB: { x: 50, y: 50 } };
  expect(fibFanPriceRay(sharing, 50, '#2962ff')).toBeNull();
  expect(fibFanTimeRay(sharing, 50, '#2962ff')).toBeNull();

  const leaving: FibFanAnchorPoints = { pointA: { x: 0, y: 50 }, pointB: { x: -10, y: 50 } };
  const ray = fibFanPriceRay(leaving, 50, '#2962ff');
  expect(ray).not.toBeNull();
  expect(ray === null ? null : clipRayToRect(ray.origin, ray.through, rect)).toBeNull();
});

test('the band between two neighbouring rays covers the pane corner their exits stand either side of', () => {
  const rect = { width: 200, height: 100 };
  const origin: PanePoint = { x: 100, y: 50 };
  const topRay: FibFanRay = { origin, through: { x: 150, y: 0 }, color: '#2962ff' };
  const rightRay: FibFanRay = { origin, through: { x: 200, y: 50 }, color: '#ff9800' };

  const bands = fibFanBands([topRay, rightRay], 20, rect);
  expect(bands).toHaveLength(1);
  expect(bands[0].color).toBe(withOpacityPercent('#ff9800', 20));
  expect(bands[0].polygon).toHaveLength(3);
  expect(bands[0].polygon[0]).toEqual(origin);
  expect(pointInPolygon(200, 0, bands[0].polygon)).toBe(true);

  const bottomRay: FibFanRay = { origin, through: { x: 150, y: 100 }, color: '#2962ff' };
  const lower = fibFanBands([bottomRay, rightRay], 20, rect);
  expect(lower).toHaveLength(1);
  expect(lower[0].polygon).toHaveLength(3);
  expect(lower[0].polygon[0]).toEqual(origin);
  expect(pointInPolygon(200, 100, lower[0].polygon)).toBe(true);

  expect(fibFanBands([topRay, rightRay], 0, rect)).toEqual([]);
});

test('a fan with A off each side of the pane still shades the pane between two rays', () => {
  const rect = { width: 200, height: 100 };
  const center = { x: 100, y: 50 };
  const sides: readonly {
    readonly origin: PanePoint;
    readonly first: PanePoint;
    readonly second: PanePoint;
  }[] = [
    { origin: { x: -50, y: 50 }, first: { x: -40, y: -100 }, second: { x: -40, y: 200 } },
    { origin: { x: 250, y: 50 }, first: { x: 240, y: -100 }, second: { x: 240, y: 200 } },
    { origin: { x: 100, y: -50 }, first: { x: -100, y: -40 }, second: { x: 300, y: -40 } },
    { origin: { x: 100, y: 150 }, first: { x: -100, y: 140 }, second: { x: 300, y: 140 } },
  ];
  for (const side of sides) {
    const rays: readonly FibFanRay[] = [
      { origin: side.origin, through: side.first, color: '#2962ff' },
      { origin: side.origin, through: side.second, color: '#ff9800' },
    ];
    expect(clipRayToRect(side.origin, side.first, rect)).toBeNull();
    expect(clipRayToRect(side.origin, side.second, rect)).toBeNull();
    const bands = fibFanBands(rays, 20, rect);
    expect(bands).toHaveLength(1);
    expect(bands[0].polygon[0]).toEqual(side.origin);
    expect(pointInPolygon(center.x, center.y, bands[0].polygon)).toBe(true);
  }
});

test('a pane point between two rays is inside their band when neither ray crosses the pane', () => {
  const rect = { width: 200, height: 100 };
  const anchors: FibFanAnchorPoints = { pointA: { x: -50, y: 50 }, pointB: { x: 100, y: 50 } };
  const upper = fibFanPriceRay(anchors, -200, '#2962ff');
  const lower = fibFanPriceRay(anchors, 300, '#ff9800');
  expect(upper).not.toBeNull();
  expect(lower).not.toBeNull();
  if (upper === null || lower === null) {
    return;
  }
  expect(clipRayToRect(upper.origin, upper.through, rect)).toBeNull();
  expect(clipRayToRect(lower.origin, lower.through, rect)).toBeNull();
  const bands = fibFanBands([upper, lower], 20, rect);
  expect(bands).toHaveLength(1);
  expect(pointInPolygon(100, 50, bands[0].polygon)).toBe(true);
});

test('neighbouring rays with the same or the opposite direction shade no band', () => {
  const rect = { width: 200, height: 100 };
  const origin: PanePoint = { x: 100, y: 50 };
  const right: FibFanRay = { origin, through: { x: 150, y: 50 }, color: '#2962ff' };
  const fartherRight: FibFanRay = { origin, through: { x: 200, y: 50 }, color: '#ff9800' };
  const left: FibFanRay = { origin, through: { x: 50, y: 50 }, color: '#ff9800' };
  expect(fibFanBands([right, fartherRight], 20, rect)).toEqual([]);
  expect(fibFanBands([left, right], 20, rect)).toEqual([]);
});

test('a fan defaults to seven price and seven time levels, a two-pixel solid ray stroke and a shaded grid', () => {
  const settings = readFibFanSettings(defaultSettingStyleValues(FIB_FAN_STYLES));
  expect(settings.priceLevels.map((level) => level.value)).toEqual([...FAN_COEFFICIENTS]);
  expect(settings.priceLevels.map((level) => level.color)).toEqual(FAN_COLORS);
  expect(settings.timeLevels.map((level) => level.value)).toEqual([...FAN_COEFFICIENTS]);
  expect(settings.timeLevels.map((level) => level.color)).toEqual(FAN_COLORS);
  expect(settings.stroke).toEqual({ width: 2, style: 'solid' });
  expect(settings.bandOpacityPercent).toBe(20);
  expect(settings.gridLine).toEqual({ visible: true, color: '#153899cc', width: 1, style: 'solid' });
  expect(settings.labelSides).toEqual({ left: true, right: true, top: true, bottom: true });
  expect(settings.order).toBe('forward');
});

test('the price and time levels are separate rows with separate ids', () => {
  const priceIds = FIB_FAN_PRICE_LEVEL_STYLES.map((row) => row.id);
  const timeIds = FIB_FAN_TIME_LEVEL_STYLES.map((row) => row.id);
  expect(priceIds).toHaveLength(7);
  expect(timeIds).toHaveLength(7);
  expect(priceIds.some((id) => timeIds.includes(id))).toBe(false);
});

test('a fan reads its switches, hidden rows and reversed order from the record it stores', () => {
  const stored = resolveSettingValues(fibSpeedResistanceFanPlugin, {
    [settingStyleKey('priceLevel2', 'visible')]: false,
    [settingStyleKey('labelsBottom', 'visible')]: false,
    [settingStyleKey('grid', 'visible')]: false,
    [settingStyleKey('background', 'visible')]: false,
  });
  const settings = readFibFanSettings(stored);
  expect(settings.priceLevels.map((level) => level.value)).not.toContain(0.25);
  expect(settings.timeLevels.map((level) => level.value)).toContain(0.25);
  expect(settings.labelSides.bottom).toBe(false);
  expect(settings.gridLine.visible).toBe(false);
  expect(settings.bandOpacityPercent).toBe(0);

  const reversed = readFibFanSettings({ ...defaultSettingStyleValues(FIB_FAN_STYLES), reverse: true });
  expect(reversed.order).toBe('reverse');
});

test('price labels hang five pixels off the box on either side and time labels above and below it', () => {
  const anchors: FibFanAnchorPoints = { pointA: { x: 50, y: 50 }, pointB: { x: 100, y: 80 } };
  expect(fibFanPriceLabelAnchor(anchors, 65, 'left')).toEqual({
    x: 45,
    y: 65,
    textAlign: 'right',
    textBaseline: 'middle',
  });
  expect(fibFanPriceLabelAnchor(anchors, 65, 'right')).toEqual({
    x: 105,
    y: 65,
    textAlign: 'left',
    textBaseline: 'middle',
  });
  expect(fibFanTimeLabelAnchor(anchors, 75, 'top')).toEqual({
    x: 75,
    y: 45,
    textAlign: 'center',
    textBaseline: 'bottom',
  });
  expect(fibFanTimeLabelAnchor(anchors, 75, 'bottom')).toEqual({
    x: 75,
    y: 85,
    textAlign: 'center',
    textBaseline: 'top',
  });
});

test('the grid lines stay inside the box of A and B', () => {
  const anchors: FibFanAnchorPoints = { pointA: { x: 50, y: 50 }, pointB: { x: 100, y: 80 } };
  expect(fibFanPriceGridLine(anchors, 65)).toEqual({ x1: 50, y1: 65, x2: 100, y2: 65 });
  expect(fibFanTimeGridLine(anchors, 75)).toEqual({ x1: 75, y1: 50, x2: 75, y2: 80 });
});

/** The stored visibility switches that show only the named ratios in both level sets. */
function shownFanRatios(ratios: readonly number[]): StoredSettings {
  return shownRatios([...FIB_FAN_PRICE_LEVEL_STYLES, ...FIB_FAN_TIME_LEVEL_STYLES], ratios);
}

/** The settings that show both end levels with their bands and grid hidden, so only rays can be hit. */
const FAN_RAY_ONLY_SETTINGS: StoredSettings = {
  ...shownFanRatios([0, 1]),
  [settingStyleKey('background', 'visible')]: false,
  [settingStyleKey('grid', 'visible')]: false,
};

/** The settings that show both end levels with their bands on and the grid hidden. */
const FAN_BAND_SETTINGS: StoredSettings = {
  ...shownFanRatios([0, 1]),
  [settingStyleKey('grid', 'visible')]: false,
};

/** The settings that show both end levels with the grid on and the bands hidden. */
const FAN_GRID_SETTINGS: StoredSettings = {
  ...shownFanRatios([0, 1]),
  [settingStyleKey('background', 'visible')]: false,
};

/** Places one fan by its two presses and stores the settings a test overrides over the plugin's defaults. */
function placeFan(stored: StoredSettings): PlacedDrawing {
  return placeDrawing(fibSpeedResistanceFanPlugin, [ANCHOR_A_PRESS, ANCHOR_B_PRESS], stored);
}

test('a press selects the fan on a price ray or a time ray and misses off both', () => {
  const placed = placeFan(FAN_RAY_ONLY_SETTINGS);
  expect(hitsAt(placed, [100, 100])).toBe(true);
  expect(hitsAt(placed, [20, 300])).toBe(true);
  expect(hitsAt(placed, [200, 150])).toBe(false);
});

test('a press selects the fan inside a band only while the background is on', () => {
  const bandsOff = placeFan(FAN_RAY_ONLY_SETTINGS);
  expect(hitsAt(bandsOff, [200, 150])).toBe(false);

  const bandsOn = placeFan(FAN_BAND_SETTINGS);
  expect(hitsAt(bandsOn, [200, 150])).toBe(true);
});

test('a press selects the fan on a grid line inside its box only while the grid is on', () => {
  const gridOn = placeFan(FAN_GRID_SETTINGS);
  expect(hitsAt(gridOn, [40, 200])).toBe(true);
  expect(hitsAt(gridOn, [40, 120])).toBe(false);

  const gridOff = placeFan(FAN_RAY_ONLY_SETTINGS);
  expect(hitsAt(gridOff, [40, 200])).toBe(false);
});

test('dragging anchor B one bar further moves the level rays that count from B and leaves those from A', () => {
  const placed = placeFan(FAN_RAY_ONLY_SETTINGS);
  expect(hitsAt(placed, ANCHOR_B_PRESS)).toBe(true);
  expect(hitsAt(placed, [100, 200])).toBe(false);

  dragAnchorTo(placed, ANCHOR_B_PRESS, [100, 200]);

  expect(hitsAt(placed, [100, 200])).toBe(true);
  expect(hitsAt(placed, ANCHOR_B_PRESS)).toBe(false);
});
