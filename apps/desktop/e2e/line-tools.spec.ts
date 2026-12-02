import { expect, test } from '@playwright/test';
import type { ChartToolHost } from '../src/features/chart/engine/tools/toolContract';
import { assertUniqueSettingKeys, resolveSettingValues } from '../src/features/chart/engine/settings/settingsSchema';
import { palette } from '../src/shared/theme/palette';
import {
  createOrthogonalLinePlugin,
  createTwoPointLinePlugin,
  type LinePluginDefinition,
  type OrthogonalLinePluginOptions,
  type TwoPointLinePluginOptions,
} from '../src/features/tools/lines/linePluginFactory';
import { lineStyles, readLine, readSwitch, TWO_POINT_RULE } from '../src/features/tools/lines/lineSettings';
import { formatAngleDegrees } from '../src/features/tools/geometry/lineGeometry';

/**
 * The line tools' shared factory: the rail, cursor, toolbar and anchor rules every one of the nine lines
 * declares the same way, and the settings readers their painters draw with. Pure Node, no browser.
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

test('a labelled line declares the shared text inputs and their toolbar buttons', () => {
  const plugin = createTwoPointLinePlugin({
    ...TWO_POINT,
    inputs: [{ kind: 'bool', id: 'extendLeft', title: 'Extend Left', defaultValue: false }],
  });

  expect((plugin.inputs ?? []).map(({ id }) => id)).toEqual([...TEXT_INPUT_IDS, 'extendLeft']);
  expect(plugin.toolbarStyle).toEqual({ lineStyleId: 'line', textColorId: 'textColor', textInputId: 'text' });
});

test('a line without text declares no text inputs and no text toolbar button', () => {
  const plugin = createTwoPointLinePlugin({ ...TWO_POINT, withText: false });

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
  for (const plugin of [createTwoPointLinePlugin(TWO_POINT), createOrthogonalLinePlugin(ORTHOGONAL)]) {
    const tool = new plugin.toolClass(stubHost());
    expect(typeof tool.pointerDown).toBe('function');
    expect(tool.drawings).toBeDefined();
  }
});
