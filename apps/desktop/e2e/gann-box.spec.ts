import { expect, test } from '@playwright/test';
import { defaultSettingStyleValues, settingStyleKey } from '../src/features/chart/engine/settings/settingStyles';
import {
  fibFanBarLevel,
  fibFanBarSpan,
  fibFanBoxOf,
  fibFanPriceLevel,
  fibFanPriceSpan,
} from '../src/features/tools/fibonacci/fibFanGeometry';
import { gannBoxPriceAngles, gannBoxTimeAngles } from '../src/features/tools/gann/gannBoxGeometry';
import {
  GANN_BOX_PRICE_LEVEL_STYLES,
  GANN_BOX_STYLES,
  GANN_BOX_TIME_LEVEL_STYLES,
  gannBoxPlugin,
  readGannBoxSettings,
} from '../src/features/tools/gann/gannBoxPlugin';
import { gannFanPlugin } from '../src/features/tools/gann/gannFanPlugin';
import { CHART_TOOL_PLUGINS } from '../src/features/tools/registry';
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
 * The Gann box: the hand-computed places its price and time levels take, the angle lines of one level, the
 * presses a drawing takes on a line, in a shaded stretch and beside its box, the corner handle that moves
 * two edges at once, the defaults its rows hold and the rail it is listed in. Pure Node, no browser.
 */

/** Anchor A of a box placed on the preview host: bar slot 1 and price 300, at x 20 and y 100. */
const ANCHOR_A_PRESS: PressPoint = [20, 100];

/** Anchor B of a box placed on the preview host: bar slot 6 and price 200, at x 120 and y 200. */
const ANCHOR_B_PRESS: PressPoint = [120, 200];

/** The seven coefficients a box counts its levels at, in the order its rows list them. */
const BOX_COEFFICIENTS = [0, 0.25, 0.382, 0.5, 0.618, 0.75, 1] as const;

/** The colours those seven coefficients paint in. */
const BOX_COLORS = ['#808080', '#ff9800', '#00bcd4', '#4caf50', '#089981', '#2962ff', '#808080'];

/** The settings that shade neither background, so only the lines inside the box can be hit. */
const LINES_ONLY_SETTINGS: StoredSettings = {
  [settingStyleKey('priceBackground', 'visible')]: false,
  [settingStyleKey('timeBackground', 'visible')]: false,
};

/** The settings that hide every level and shade neither background, so only an angle line can be hit. */
const ANGLES_ONLY_SETTINGS: StoredSettings = {
  ...shownRatios([...GANN_BOX_PRICE_LEVEL_STYLES, ...GANN_BOX_TIME_LEVEL_STYLES], []),
  ...LINES_ONLY_SETTINGS,
};

/** Places one box by its two presses and stores the settings a test overrides over the plugin's defaults. */
function placeBox(stored: StoredSettings): PlacedDrawing {
  return placeDrawing(gannBoxPlugin, [ANCHOR_A_PRESS, ANCHOR_B_PRESS], stored);
}

test('a price level stands at A at 0 and at B at 1, and the other way round when reversed', () => {
  const reverse = fibFanPriceSpan(300, 200, 'reverse');
  const reversedPrices = [300, 275, 261.8, 250, 238.2, 225, 200];
  BOX_COEFFICIENTS.forEach((coefficient, index) => {
    expect(fibFanPriceLevel(coefficient, reverse)).toBeCloseTo(reversedPrices[index], 6);
  });

  const forward = fibFanPriceSpan(300, 200, 'forward');
  expect(fibFanPriceLevel(0, forward)).toBe(200);
  expect(fibFanPriceLevel(1, forward)).toBe(300);
});

test('a time level stands on a whole bar at A at 0 and at B at 1, and the other way round when reversed', () => {
  const reverse = fibFanBarSpan(1, 6, 'reverse');
  expect(BOX_COEFFICIENTS.map((coefficient) => fibFanBarLevel(coefficient, reverse))).toEqual([1, 2, 3, 4, 4, 5, 6]);

  const forward = fibFanBarSpan(1, 6, 'forward');
  expect(BOX_COEFFICIENTS.map((coefficient) => fibFanBarLevel(coefficient, forward))).toEqual([6, 5, 4, 4, 3, 2, 1]);
});

test('a box placed on A and B runs its levels across the box at the places their spans name', () => {
  const placed = placeBox(LINES_ONLY_SETTINGS);
  expect(hitsAt(placed, [70, 125])).toBe(true);
  expect(hitsAt(placed, [70, 175])).toBe(true);
  expect(hitsAt(placed, [80, 190])).toBe(true);
  expect(hitsAt(placed, [110, 112.5])).toBe(false);
});

test('the Reverse input counts level 0 at B instead of A', () => {
  expect(readGannBoxSettings(defaultSettingStyleValues(GANN_BOX_STYLES)).order).toBe('reverse');

  const reversed = readGannBoxSettings({ ...defaultSettingStyleValues(GANN_BOX_STYLES), reverse: true });
  expect(reversed.order).toBe('forward');
});

test('one time level draws four angle lines from the corners of the box to its column', () => {
  const box = fibFanBoxOf({ pointA: { x: 20, y: 100 }, pointB: { x: 120, y: 200 } });
  expect(gannBoxTimeAngles(box, 40)).toEqual([
    { x1: 20, y1: 200, x2: 40, y2: 100 },
    { x1: 120, y1: 200, x2: 40, y2: 100 },
    { x1: 20, y1: 100, x2: 40, y2: 200 },
    { x1: 120, y1: 100, x2: 40, y2: 200 },
  ]);
});

test('one price level draws four angle lines from the corners of the box to its row', () => {
  const box = fibFanBoxOf({ pointA: { x: 20, y: 100 }, pointB: { x: 120, y: 200 } });
  expect(gannBoxPriceAngles(box, 125)).toEqual([
    { x1: 20, y1: 100, x2: 120, y2: 125 },
    { x1: 20, y1: 200, x2: 120, y2: 125 },
    { x1: 120, y1: 100, x2: 20, y2: 125 },
    { x1: 120, y1: 200, x2: 20, y2: 125 },
  ]);
});

test('a press selects the box on an angle line of a hidden level only while the angle row is on', () => {
  const anglesOn = placeBox({ ...ANGLES_ONLY_SETTINGS, [settingStyleKey('angles', 'visible')]: true });
  expect(hitsAt(anglesOn, [50, 112.5])).toBe(true);

  const anglesOff = placeBox(ANGLES_ONLY_SETTINGS);
  expect(hitsAt(anglesOff, [50, 112.5])).toBe(false);
});

test('a press selects the box on a level line, in a shaded stretch and nowhere beside the box', () => {
  const linesOnly = placeBox(LINES_ONLY_SETTINGS);
  expect(hitsAt(linesOnly, [70, 125])).toBe(true);
  expect(hitsAt(linesOnly, [70, 112.5])).toBe(false);

  const shaded = placeBox({});
  expect(hitsAt(shaded, [70, 112.5])).toBe(true);
  expect(hitsAt(shaded, [150, 150])).toBe(false);
});

test('dragging the corner of A time and B price moves that time and that price only', () => {
  const placed = placeBox(LINES_ONLY_SETTINGS);
  expect(hitsAt(placed, [100, 200])).toBe(true);
  expect(hitsAt(placed, [20, 150])).toBe(true);

  dragAnchorTo(placed, [20, 200], [60, 150]);

  expect(hitsAt(placed, [60, 130])).toBe(true);
  expect(hitsAt(placed, [100, 150])).toBe(true);
  expect(hitsAt(placed, [20, 150])).toBe(false);
  expect(hitsAt(placed, [100, 200])).toBe(false);
  expect(hitsAt(placed, [100, 100])).toBe(true);
  expect(hitsAt(placed, [120, 120])).toBe(true);
});

test('a box defaults to seven price and seven time levels, a two-pixel solid stroke and both backgrounds on', () => {
  const settings = readGannBoxSettings(defaultSettingStyleValues(GANN_BOX_STYLES));
  expect(settings.priceLevels.map((level) => level.value)).toEqual([...BOX_COEFFICIENTS]);
  expect(settings.priceLevels.map((level) => level.color)).toEqual(BOX_COLORS);
  expect(settings.timeLevels.map((level) => level.value)).toEqual([...BOX_COEFFICIENTS]);
  expect(settings.timeLevels.map((level) => level.color)).toEqual(BOX_COLORS);
  expect(settings.anglePriceLevels).toHaveLength(BOX_COEFFICIENTS.length);
  expect(settings.angleTimeLevels).toHaveLength(BOX_COEFFICIENTS.length);
  expect(settings.stroke).toEqual({ width: 2, style: 'solid' });
  expect(settings.priceBackgroundOpacityPercent).toBe(20);
  expect(settings.timeBackgroundOpacityPercent).toBe(20);
  expect(settings.angleLines).toEqual({ visible: false, color: '#808080', width: 2, style: 'solid' });
  expect(settings.labelSides).toEqual({ left: true, right: true, top: true, bottom: true });
});

test('the rail lists the Gann box in the Gann section beside the Gann fan', () => {
  const ids = CHART_TOOL_PLUGINS.map((plugin) => plugin.id);
  const box = CHART_TOOL_PLUGINS.find((plugin) => plugin.id === 'gannBox');
  expect(box?.label).toBe('Gann box');
  expect(box?.railGroup).toEqual(gannFanPlugin.railGroup);
  expect(ids.indexOf('gannBox')).toBe(ids.indexOf('gannFan') + 1);
});
