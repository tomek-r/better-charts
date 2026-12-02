import { expect, test } from '@playwright/test';
import { formatPointPrice } from '../src/features/chart/engine/drawings/drawingRecord';
import type { SettingValues } from '../src/features/chart/engine/settings/settingInputs';
import { assertUniqueSettingKeys, resolveSettingValues } from '../src/features/chart/engine/settings/settingsSchema';
import type { ChartDrawLayer, ChartDrawTarget, ChartToolHost } from '../src/features/chart/engine/tools/toolContract';
import { palette } from '../src/shared/theme/palette';
import {
  createOrthogonalLinePlugin,
  createTwoPointLinePlugin,
  paintPriceAxisLabels,
  paintTimeAxisLabels,
  type LinePluginDefinition,
  type OrthogonalLinePluginOptions,
  type TaggedLine,
  type TwoPointLinePluginOptions,
} from '../src/features/tools/lines/linePluginFactory';
import { crosslinePlugin } from '../src/features/tools/lines/crosslinePlugin';
import { horizontalLinePlugin } from '../src/features/tools/lines/horizontalLinePlugin';
import { horizontalRayPlugin } from '../src/features/tools/lines/horizontalRayPlugin';
import {
  lineStyles,
  readLine,
  readSwitch,
  SHOW_PRICE_INPUT_ID,
  SHOW_TIME_INPUT_ID,
  TWO_POINT_RULE,
  twoPointStyleInputs,
} from '../src/features/tools/lines/lineSettings';
import { trendlinePlugin } from '../src/features/tools/lines/trendlinePlugin';
import { verticalLinePlugin } from '../src/features/tools/lines/verticalLinePlugin';
import { formatAngleDegrees } from '../src/features/tools/geometry/lineGeometry';
import { fakePane, newPaneCalls, type PaneCalls } from './helpers/fakePane';
import { expectEachPluginBuildsItsTool } from './helpers/fakeToolHost';

/**
 * The line tools' shared factory: the rail, cursor, toolbar and anchor rules every one of the nine lines
 * declares the same way, the settings readers their painters draw with, and the Price label and Time label
 * switches the axis tags follow. Pure Node, no browser.
 */

/** A stand-in icon: the factory passes whichever spec it is given straight to the rail. */
const ICON = { node: null };

/** The two definitions the two factories read the same way. */
const SHARED: LinePluginDefinition<'probe'> = {
  id: 'probe',
  label: 'Probe',
  icon: ICON,
  withText: true,
  inputs: [],
  styles: lineStyles(),
};

const TWO_POINT: TwoPointLinePluginOptions<'probe'> = { ...SHARED, ends: { left: 'input', right: 'input' } };

const ORTHOGONAL: OrthogonalLinePluginOptions<'probe'> = { ...SHARED, shape: 'horizontal', anchorKind: 'price' };

/** The input ids of the text a labelled line carries, in the order the settings form lists them. */
const TEXT_INPUT_IDS = ['text', 'textColor', 'fontSize', 'textBold', 'textItalic', 'textVAlign', 'textHAlign'];

/** A host with only what building a tool touches: the repaint the drawings ask for. */
function stubHost(): ChartToolHost {
  return { requestRepaint: () => undefined } as unknown as ChartToolHost;
}

/** The pane the axis-tag cases paint on: 600 CSS px wide and 400 tall. */
const PANE_WIDTH = 600;
const PANE_HEIGHT = 400;

/** The price a case tags: 250 sits a quarter down a pane whose scale runs 0…400. */
const TAGGED_PRICE = 250;

/** The instant a case tags, and the pane x the time axis places it at. */
const TAGGED_TIME_MS = 1_700_000_000_000;
const TAGGED_TIME_X = 120;

/** The text the cases' host writes every instant with. */
const FORMATTED_TIME = 'T';

/** The layers the engine hands a tool for the axis tags: on the axis, under the trading overlays. */
const PRICE_AXIS_TAG_LAYER: ChartDrawLayer = { surface: 'priceAxis', depth: 'belowTradingOverlays' };
const TIME_AXIS_TAG_LAYER: ChartDrawLayer = { surface: 'timeAxis', depth: 'belowTradingOverlays' };

/** An axis pass to paint a tag on: only the pane's size, its price scale and the layer are real. */
function axisTagTarget(calls: PaneCalls, layer: ChartDrawLayer): ChartDrawTarget {
  const chartRect = { x: 0, y: 0, width: PANE_WIDTH, height: PANE_HEIGHT };
  const viewport = { chartRect, priceToY: (price: number) => PANE_HEIGHT - price };
  return { context: fakePane(calls), viewport, layer } as unknown as ChartDrawTarget;
}

/** A price-axis pass to paint a price tag on. */
function priceAxisTagTarget(calls: PaneCalls): ChartDrawTarget {
  return axisTagTarget(calls, PRICE_AXIS_TAG_LAYER);
}

/** A time-axis pass to paint a time tag on. */
function timeAxisTagTarget(calls: PaneCalls): ChartDrawTarget {
  return axisTagTarget(calls, TIME_AXIS_TAG_LAYER);
}

/** A host whose time axis writes every instant 'T' and places it at the case's pane x. */
function timeTagHost(): ChartToolHost {
  return {
    geometry: { timeToX: () => TAGGED_TIME_X },
    formatTimeLabel: () => FORMATTED_TIME,
  } as unknown as ChartToolHost;
}

/** One shown drawing as the axis tags read it, its label switch turned the way the case asks. */
function shownLineTag(
  plugin: typeof horizontalLinePlugin | typeof verticalLinePlugin,
  labelInputId: string,
  labelOn: boolean,
  anchor: TaggedLine['anchor'],
): TaggedLine {
  const settings: SettingValues = { ...resolveSettingValues(plugin, undefined), [labelInputId]: labelOn };
  return { visible: true, settings, anchor };
}

/** One shown horizontal line as the price-axis tags read it, its Price label switch in a given state. */
function horizontalLineTag(showPrice: boolean): TaggedLine {
  return shownLineTag(horizontalLinePlugin, SHOW_PRICE_INPUT_ID, showPrice, { price: TAGGED_PRICE });
}

/** One shown vertical line as the time-axis tags read it, its Time label switch in a given state. */
function verticalLineTag(showTime: boolean): TaggedLine {
  return shownLineTag(verticalLinePlugin, SHOW_TIME_INPUT_ID, showTime, { timeMs: TAGGED_TIME_MS });
}

test('a line plugin sits in the trend-lines rail section and places drawings with a crosshair', () => {
  const plugin = createTwoPointLinePlugin(TWO_POINT);

  expect(plugin.railGroup).toEqual({ id: 'trendLines', label: 'Trend line tools', section: 'Lines' });
  expect(plugin.cursor).toBe('crosshair');
  expect(plugin.placesDrawings).toBe(true);
  expect(plugin.icon).toBe(ICON);
});

test('a line drawn between two anchors holds exactly two time-and-price anchors', () => {
  expect(createTwoPointLinePlugin(TWO_POINT).points).toEqual(TWO_POINT_RULE);
  expect(TWO_POINT_RULE).toEqual({ min: 2, max: 2, anchor: 'timePrice', timeCoordinate: 'bar' });
});

test('a line drawn from one anchor holds that one anchor, of the kind its shape carries', () => {
  const anchors: ReadonlyArray<[OrthogonalLinePluginOptions<'probe'>['anchorKind'], string]> = [
    ['price', 'price'],
    ['time', 'time'],
    ['timePrice', 'timePrice'],
  ];
  for (const [anchorKind, expected] of anchors) {
    const plugin = createOrthogonalLinePlugin({ ...ORTHOGONAL, anchorKind });
    expect(plugin.points).toEqual(
      expected === 'price'
        ? { min: 1, max: 1, anchor: 'price' }
        : { min: 1, max: 1, anchor: expected, timeCoordinate: 'bar' },
    );
  }
});

test('a labelled line declares the shared text inputs, its own, then the two-point Style options', () => {
  const plugin = createTwoPointLinePlugin({
    ...TWO_POINT,
    inputs: [{ kind: 'bool', id: 'extendLeft', title: 'Extend Left', defaultValue: false }],
  });

  expect((plugin.inputs ?? []).map(({ id }) => id)).toEqual([
    ...TEXT_INPUT_IDS,
    'extendLeft',
    ...twoPointStyleInputs().map(({ id }) => id),
  ]);
  expect(plugin.toolbarStyle).toEqual({ lineStyleId: 'line', textColorId: 'textColor', textInputId: 'text' });
});

test('a line without text declares no text inputs and no text toolbar button', () => {
  const plugin = createTwoPointLinePlugin({ ...TWO_POINT, withText: false, styleOptions: false });

  expect(plugin.inputs).toEqual([]);
  expect(plugin.toolbarStyle).toEqual({ lineStyleId: 'line' });
});

test('a line plugin declares no setting key twice', () => {
  for (const plugin of [createTwoPointLinePlugin(TWO_POINT), createOrthogonalLinePlugin(ORTHOGONAL)]) {
    expect(() => assertUniqueSettingKeys(plugin)).not.toThrow();
  }
});

test('the shared line style resolves to TradingView blue, solid and two pixels wide by default', () => {
  expect(readLine(resolveSettingValues({ styles: lineStyles() }, undefined))).toEqual({
    visible: true,
    color: palette.selection,
    width: 2,
    style: 'solid',
  });
  expect(readLine(resolveSettingValues({ styles: lineStyles(1) }, undefined)).width).toBe(1);
  expect(palette.selection).toBe('#2962ff');
});

test('the text inputs resolve to no text, the line colour, fourteen pixels and top-aligned plain text', () => {
  const plugin = createTwoPointLinePlugin(TWO_POINT);
  const values = resolveSettingValues(plugin, undefined);

  expect(values.text).toBe('');
  expect(values.textColor).toBe(palette.selection);
  expect(values.fontSize).toBe(14);
  expect(values.textBold).toBe(false);
  expect(values.textItalic).toBe(false);
  expect(values.textVAlign).toBe('top');
  expect(values.textHAlign).toBe('center');
});

test('a line tool overrides the size and alignment its label starts with', () => {
  const plugin = createOrthogonalLinePlugin({ ...ORTHOGONAL, textDefaults: { fontSize: 12, vAlign: 'bottom' } });
  const values = resolveSettingValues(plugin, undefined);

  expect(values.fontSize).toBe(12);
  expect(values.textVAlign).toBe('bottom');
  expect(values.textColor).toBe('#2962ff');
});

test('a switch that holds no boolean reads as off', () => {
  expect(readSwitch({}, 'showAngle')).toBe(false);
  expect(readSwitch({ showAngle: 'yes' }, 'showAngle')).toBe(false);
  expect(readSwitch({ showAngle: true }, 'showAngle')).toBe(true);
});

test('an angle reads to two decimals, with the typographic minus for a falling line', () => {
  expect(formatAngleDegrees(0, 100, 100, 100)).toBe('0.00°');
  expect(formatAngleDegrees(0, 100, 100, 0)).toBe('45.00°');
  expect(formatAngleDegrees(0, 100, 100, 200)).toBe('−45.00°');
  expect(formatAngleDegrees(0, 10, 30, 0)).toBe('18.43°');
});

test('every line plugin builds its tool from the chart host', () => {
  expectEachPluginBuildsItsTool(
    [createTwoPointLinePlugin(TWO_POINT), createOrthogonalLinePlugin(ORTHOGONAL)],
    stubHost,
  );
});

test('a horizontal line, a horizontal ray and a crossline tag their price by default', () => {
  expect(resolveSettingValues(horizontalLinePlugin, undefined).showPrice).toBe(true);
  expect(resolveSettingValues(horizontalRayPlugin, undefined).showPrice).toBe(true);
  expect(resolveSettingValues(crosslinePlugin, undefined).showPrice).toBe(true);
});

test('the crossline declares a Price label and a Time label switch, in that order', () => {
  expect((crosslinePlugin.inputs ?? []).map(({ id }) => id)).toEqual(['showPrice', 'showTime']);
});

test('the vertical line declares a Time label switch and no Price label one', () => {
  const ids = (verticalLinePlugin.inputs ?? []).map(({ id }) => id);

  expect(ids).toContain(SHOW_TIME_INPUT_ID);
  expect(ids).not.toContain(SHOW_PRICE_INPUT_ID);
});

test('every axis label switch starts on', () => {
  expect(resolveSettingValues(crosslinePlugin, undefined).showTime).toBe(true);
  expect(resolveSettingValues(verticalLinePlugin, undefined).showTime).toBe(true);
});

test('a line drawn between two anchors declares neither axis label switch', () => {
  const ids = (trendlinePlugin.inputs ?? []).map(({ id }) => id);

  expect(ids).not.toContain(SHOW_PRICE_INPUT_ID);
  expect(ids).not.toContain(SHOW_TIME_INPUT_ID);
});

test('an orthogonal line declares the axis label switches after its own inputs', () => {
  const plugin = createOrthogonalLinePlugin({
    ...ORTHOGONAL,
    inputs: [{ kind: 'bool', id: 'showAngle', title: 'Show Angle', defaultValue: false }],
    priceAxisTag: true,
    timeAxisTag: true,
  });

  // A labelled line lists its text inputs first; the tool's own come next, then the axis label switches.
  expect((plugin.inputs ?? []).map(({ id }) => id).slice(-3)).toEqual(['showAngle', 'showPrice', 'showTime']);
});

test('a horizontal line tags its price on the price axis while its Price label switch is on', () => {
  const calls = newPaneCalls();

  paintPriceAxisLabels(priceAxisTagTarget(calls), [horizontalLineTag(true)]);

  expect(calls.fillText).toEqual([formatPointPrice(TAGGED_PRICE)]);
});

test('a horizontal line paints no price-axis tag while its Price label switch is off', () => {
  const calls = newPaneCalls();

  paintPriceAxisLabels(priceAxisTagTarget(calls), [horizontalLineTag(false)]);

  expect(calls.fillText).toEqual([]);
});

test('a vertical line tags its time on the time axis while its Time label switch is on', () => {
  const calls = newPaneCalls();

  paintTimeAxisLabels(timeAxisTagTarget(calls), [verticalLineTag(true)], timeTagHost());

  expect(calls.fillText).toEqual([FORMATTED_TIME]);
});

test('a vertical line paints no time-axis tag while its Time label switch is off', () => {
  const calls = newPaneCalls();

  paintTimeAxisLabels(timeAxisTagTarget(calls), [verticalLineTag(false)], timeTagHost());

  expect(calls.fillText).toEqual([]);
});

test('a hidden drawing paints no time-axis tag', () => {
  const calls = newPaneCalls();

  paintTimeAxisLabels(timeAxisTagTarget(calls), [{ ...verticalLineTag(true), visible: false }], timeTagHost());

  expect(calls.fillText).toEqual([]);
});

test('a time-axis tag paints only on the time axis, never on the price axis', () => {
  const calls = newPaneCalls();

  paintTimeAxisLabels(priceAxisTagTarget(calls), [verticalLineTag(true)], timeTagHost());

  expect(calls.fillText).toEqual([]);
});

test('a host that cannot write a time writes no time-axis tag', () => {
  const calls = newPaneCalls();
  const hostWithoutFormatter = { geometry: { timeToX: () => TAGGED_TIME_X } } as unknown as ChartToolHost;

  paintTimeAxisLabels(timeAxisTagTarget(calls), [verticalLineTag(true)], hostWithoutFormatter);

  expect(calls.fillText).toEqual([]);
});
