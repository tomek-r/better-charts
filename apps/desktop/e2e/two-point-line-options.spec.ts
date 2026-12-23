import { expect, test } from '@playwright/test';
import { formatPointPrice } from '../src/features/chart/engine/drawings/drawingRecord';
import type { SettingValues } from '../src/features/chart/engine/settings/settingInputs';
import { resolveSettingValues } from '../src/features/chart/engine/settings/settingsSchema';
import type { PanePoint } from '../src/features/tools/geometry/lineGeometry';
import type { GeometricDrawingContext } from '../src/features/tools/geometry/pointDrawingTool';
import { paintLineStyleOptions } from '../src/features/tools/lines/lineDecorations';
import { trendAnglePlugin } from '../src/features/tools/lines/trendAnglePlugin';
import { trendlinePlugin } from '../src/features/tools/lines/trendlinePlugin';
import { fakePane, newPaneCalls, type PaneCalls } from './helpers/fakePane';
import { createPreviewToolHost, expectEachPluginBuildsItsTool } from './helpers/fakeToolHost';
import {
  anchorAt,
  FIRST_POINT,
  inputOf,
  SECOND_POINT,
  settingsOf,
  stubHost,
  trendLineSettingsOf,
  TWO_POINT_TOOLS,
  twoPointLineGeometryOf,
} from './helpers/twoPointLineFixtures';

/**
 * The Style options TradingView gives a line drawn between two points — the middle point, the price labels
 * of its anchors and the arrowheads its Left end and Right end choices ask for — as the tools that carry them
 * declare and paint them. The four lines offer all four; the trend angle offers the options of its anchors
 * alone, since its line has no ends. Pure Node, no browser.
 */

/** The four Style options, under the ids, titles and defaults TradingView gives them. */
const STYLE_OPTIONS: ReadonlyArray<readonly [string, string, string | boolean]> = [
  ['showMiddlePoint', 'Middle point', false],
  ['showPriceLabels', 'Price labels', false],
  ['leftEnd', 'Left end', 'normal'],
  ['rightEnd', 'Right end', 'normal'],
];

/** The radius of every round grip the drawings paint, which the middle point shares. */
const HANDLE_RADIUS = 4.5;

/** The point halfway between the two pane points every case paints between. */
const MIDDLE_POINT: PanePoint = { x: 200, y: 160 };

/** The prices the two anchors hold, in the order the points name them. */
const FIRST_PRICE = 300;
const SECOND_PRICE = 200;

/** The instant of every anchor: a case reads prices, and a time-and-price anchor needs a time as well. */
const ANCHOR_TIME_MS = 1_700_000_000_000;

/** One line as a case paints it: its two pane points, the prices its anchors hold and its settings. */
interface PaintedLine {
  readonly points: readonly [PanePoint, PanePoint];
  readonly prices: readonly [number, number];
  readonly settings: SettingValues;
}

/** The line every case starts from, with the values it gives on top of the tool's defaults. */
function lineOf(overrides: SettingValues): PaintedLine {
  return {
    points: [FIRST_POINT, SECOND_POINT],
    prices: [FIRST_PRICE, SECOND_PRICE],
    settings: trendLineSettingsOf(overrides),
  };
}

/** The drawing context a case paints through: both anchors placed, the drawing shown and unselected. */
function drawingContextOf({ prices, settings }: PaintedLine): GeometricDrawingContext {
  const [firstPrice, secondPrice] = prices;
  return {
    host: stubHost(),
    drawingId: 'line-1',
    anchors: [anchorAt(ANCHOR_TIME_MS, firstPrice), anchorAt(ANCHOR_TIME_MS, secondPrice)],
    settings,
    selected: false,
    hovered: false,
    isPreview: false,
  };
}

/** One line's Style options painted on a fresh fake pane, and what that paint walked. */
function paintStyleOptions(line: PaintedLine): PaneCalls {
  const calls = newPaneCalls();
  paintLineStyleOptions(fakePane(calls), drawingContextOf(line), twoPointLineGeometryOf(line.points, line.settings));
  return calls;
}

test('every two-point line tool declares the four Style options under their titles and defaults', () => {
  for (const plugin of TWO_POINT_TOOLS) {
    for (const [id, title, defaultValue] of STYLE_OPTIONS) {
      expect(inputOf(plugin, id)).toMatchObject({ title, defaultValue });
    }
  }
});

test('the Left end and Right end choices are TradingView’s Normal and Arrow', () => {
  const choices = [
    { value: 'normal', title: 'Normal' },
    { value: 'arrow', title: 'Arrow' },
  ];

  expect(inputOf(trendlinePlugin, 'leftEnd')).toMatchObject({ options: choices });
  expect(inputOf(trendlinePlugin, 'rightEnd')).toMatchObject({ options: choices });
});

test('the trend angle declares the Style options of its own anchors and none for its line ends', () => {
  const declaredIds = (trendAnglePlugin.inputs ?? []).map(({ id }) => id);

  expect(declaredIds).toContain('showMiddlePoint');
  expect(declaredIds).toContain('showPriceLabels');
  expect(declaredIds).not.toContain('leftEnd');
  expect(declaredIds).not.toContain('rightEnd');
});

test('a trend angle with its middle point switched on paints the point halfway between its anchors', () => {
  const line: PaintedLine = {
    points: [FIRST_POINT, SECOND_POINT],
    prices: [FIRST_PRICE, SECOND_PRICE],
    settings: settingsOf(trendAnglePlugin, { showMiddlePoint: true }),
  };

  expect(paintStyleOptions(line).arc).toEqual([[MIDDLE_POINT.x, MIDDLE_POINT.y, HANDLE_RADIUS]]);
});

test('a drawing saved before the Style options existed resolves to their defaults', () => {
  const values = resolveSettingValues(trendlinePlugin, { extendLeft: true, text: 'Breakout' });

  expect(values.extendLeft).toBe(true);
  expect(values.text).toBe('Breakout');
  expect(values.showMiddlePoint).toBe(false);
  expect(values.showPriceLabels).toBe(false);
  expect(values.leftEnd).toBe('normal');
  expect(values.rightEnd).toBe('normal');
});

test('every two-point line plugin builds its tool from the chart host', () => {
  expectEachPluginBuildsItsTool(TWO_POINT_TOOLS, createPreviewToolHost);
});

test('an unselected drawing paints one filled dot on its middle point while the switch is on', () => {
  const calls = paintStyleOptions(lineOf({ showMiddlePoint: true }));

  expect(calls.arc).toEqual([[MIDDLE_POINT.x, MIDDLE_POINT.y, HANDLE_RADIUS]]);
});

test('a drawing paints no middle point while its middle point switch is off', () => {
  const calls = paintStyleOptions(lineOf({ showMiddlePoint: false }));

  expect(calls.arc).toEqual([]);
});

test('each anchor price is written once, above the higher end and below the lower one', () => {
  const calls = paintStyleOptions(lineOf({ showPriceLabels: true }));

  const [above, below] = calls.roundRect;
  expect(calls.fillText).toEqual([formatPointPrice(FIRST_PRICE), formatPointPrice(SECOND_PRICE)]);
  expect(above?.[1]).toBeLessThanOrEqual(FIRST_POINT.y);
  expect(below?.[1]).toBeGreaterThanOrEqual(SECOND_POINT.y);
});

test('a drawing writes no anchor price while its price labels switch is off', () => {
  const calls = paintStyleOptions(lineOf({ showPriceLabels: false }));

  expect(calls.fillText).toEqual([]);
  expect(calls.roundRect).toEqual([]);
});

test('a Right end arrow puts its tip on the right-most anchor and points away from the line', () => {
  const calls = paintStyleOptions(lineOf({ rightEnd: 'arrow' }));

  expect(calls.moveTo).toEqual([[SECOND_POINT.x, SECOND_POINT.y]]);
  expect(calls.lineTo).toHaveLength(2);
  // The head's two back corners sit left of its tip, so the head points rightwards, out of the drawing.
  expect(calls.lineTo.every(([x]) => x < SECOND_POINT.x)).toBe(true);
});

test('swapping the anchors keeps the Right end arrow on the anchor with the larger x', () => {
  const calls = paintStyleOptions({
    ...lineOf({ rightEnd: 'arrow' }),
    points: [SECOND_POINT, FIRST_POINT],
    prices: [SECOND_PRICE, FIRST_PRICE],
  });

  expect(calls.moveTo).toEqual([[SECOND_POINT.x, SECOND_POINT.y]]);
});
