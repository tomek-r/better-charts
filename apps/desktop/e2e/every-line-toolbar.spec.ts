import { expect, test, type Page } from '@playwright/test';
import {
  defaultSettingStyleValues,
  settingStyleKey,
  type SettingStyleDefinition,
} from '../src/features/chart/engine/settings/settingStyles';
import type { EveryLineTargets } from '../src/features/tools/chartToolPlugin';
import { LINE_STYLE_LABEL, LINE_WIDTH_LABEL } from '../src/features/tools/drawingToolbar/drawingCommandLabels';
import { drawingToolbarButtonOrder } from '../src/features/tools/drawingToolbar/drawingToolbarButtons';
import {
  FIB_COLOR_STYLES,
  FIB_LABEL_STYLES,
  FIB_LEVEL_STROKE_STYLES,
  FIB_LEVEL_TEXT_STYLES,
  FIB_TEXT_LEVEL_STYLES,
  FIB_TREND_LINE_ID,
  FIB_TREND_LINE_STYLE,
} from '../src/features/tools/fibonacci/fibLevels';
import {
  everyLineColorUpdatesOf,
  everyLineSettingsOf,
  everyLineUpdatesOf,
} from '../src/features/tools/geometry/everyLineSettings';
import { LEVELS_LINE_STYLE_ID, LEVELS_WIDTH_ID } from '../src/features/tools/geometry/lineSettingsSchemas';
import { CHART_TOOL_PLUGINS } from '../src/features/tools/registry';
import { savedSettings } from './helpers/drawingToolsPage';
import { drawingToolbar, savedDrawings } from './helpers/drawingToolbarPage';
import { placeRetracement } from './helpers/retracementPage';

/**
 * The quick-style line buttons of the Fibonacci and Gann tools: a retracement's width, dash and colour
 * edit its trend line and every level row together, each in the type its row stores, and every tool of
 * the rail group declares the lines its buttons edit.
 */

/** One registered chart tool plugin. */
type ToolPlugin = (typeof CHART_TOOL_PLUGINS)[number];

/** The rail group id the Fibonacci and Gann tools share. */
const FIB_GANN_RAIL_GROUP_ID = 'fibGann';

/** The registered ids of the two tools whose one plain line row keeps its own width and dash. */
const SPEED_RESISTANCE_FAN_ID = 'fibSpeedResistanceFan';
const GANN_BOX_ID = 'gannBox';

/** The stored ids of the fan's grid row and the Gann box's angles row, which keep their own stroke. */
const FAN_GRID_ROW_ID = 'grid';
const GANN_BOX_ANGLES_ROW_ID = 'angles';

/** The retracement's Style tab rows, in the order the tool lists them. */
const RETRACEMENT_STYLES: readonly SettingStyleDefinition[] = [
  FIB_TREND_LINE_STYLE,
  ...FIB_TEXT_LEVEL_STYLES,
  ...FIB_LEVEL_STROKE_STYLES,
  ...FIB_COLOR_STYLES,
  ...FIB_LABEL_STYLES,
  ...FIB_LEVEL_TEXT_STYLES,
];

const LEVEL_COUNT = 24;
const LEVEL_COLOR_KEYS = Array.from({ length: LEVEL_COUNT }, (_, index) => `level${index + 1}.color`);
const TREND_LINE_COLOR_KEY = `${FIB_TREND_LINE_ID}.color`;
const ONE_COLOR_ROW_COLOR_KEY = 'useOneColor.color';
const ONE_COLOR_ROW_VISIBLE_KEY = 'useOneColor.visible';
const TREND_LINE_WIDTH_KEY = 'trendline.width';
const TREND_LINE_DASH_KEY = 'trendline.style';
const DEFAULT_WIDTH_LABEL = '2px';
const PICKED_WIDTH = 4;
const PICKED_WIDTH_LABEL = `${PICKED_WIDTH}px`;
const PICKED_DASH = 'dotted';
const PICKED_DASH_LABEL = 'Dotted';
const PICKED_COLOR = '#ff00aa';

/** The flattened settings saved with the placed retracement, empty until it is saved. */
async function savedRetracementSettings(page: Page): Promise<Record<string, unknown>> {
  const [retracement] = await savedDrawings(page);
  return retracement === undefined ? {} : savedSettings(retracement);
}

/** The registered Fibonacci and Gann tools, which each declare an every-line toolbar style. */
function fibGannPlugins(): readonly ToolPlugin[] {
  return CHART_TOOL_PLUGINS.filter((plugin) => plugin.railGroup?.id === FIB_GANN_RAIL_GROUP_ID);
}

/** One registered tool by the id it registers under. */
function pluginOf(id: string): ToolPlugin {
  const plugin = CHART_TOOL_PLUGINS.find((candidate) => candidate.id === id);
  if (plugin === undefined) {
    throw new Error(`tool ${id} is not registered`);
  }
  return plugin;
}

/** The every-line style a tool declares for its line toolbar buttons. */
function everyLineOf(plugin: ToolPlugin): EveryLineTargets {
  const everyLine = plugin.toolbarStyle?.everyLine;
  if (everyLine === undefined) {
    throw new Error(`tool ${plugin.id} declares no every-line toolbar style`);
  }
  return everyLine;
}

/** The Style tab rows a tool declares. */
function stylesOf(plugin: ToolPlugin): readonly SettingStyleDefinition[] {
  const styles = plugin.styles;
  if (styles === undefined) {
    throw new Error(`tool ${plugin.id} declares no styles`);
  }
  return styles;
}

/** The one row a tool's Style tab stores under this id. */
function rowOf(plugin: ToolPlugin, id: string): SettingStyleDefinition {
  const row = stylesOf(plugin).find((style) => style.id === id);
  if (row === undefined) {
    throw new Error(`tool ${plugin.id} lists no ${id} row`);
  }
  return row;
}

/** The setting keys a list of every-line width or dash targets writes to. */
function targetKeysOf(targets: EveryLineTargets['widths']): string[] {
  return targets.map((target) => target.key);
}

/** Checks that a tool holds one row's colour but not its width or dash in its every-line lists. */
function expectKeptStrokeOf(plugin: ToolPlugin, rowId: string): void {
  const row = rowOf(plugin, rowId);
  const everyLine = everyLineOf(plugin);
  expect(everyLine.colors).toContain(settingStyleKey(row.id, 'color'));
  expect(targetKeysOf(everyLine.widths)).not.toContain(settingStyleKey(row.id, 'width'));
  expect(targetKeysOf(everyLine.dashes)).not.toContain(settingStyleKey(row.id, 'style'));
}

test('the retracement every-line lists hold every colour and both stroke storage types', () => {
  const everyLine = everyLineSettingsOf(RETRACEMENT_STYLES);
  expect(everyLine.colors).toEqual([TREND_LINE_COLOR_KEY, ...LEVEL_COLOR_KEYS, ONE_COLOR_ROW_COLOR_KEY]);
  expect(everyLine.widths).toEqual([
    { key: TREND_LINE_WIDTH_KEY, storedAs: 'number' },
    { key: LEVELS_WIDTH_ID, storedAs: 'text' },
  ]);
  expect(everyLine.dashes).toEqual([
    { key: TREND_LINE_DASH_KEY, storedAs: 'text' },
    { key: LEVELS_LINE_STYLE_ID, storedAs: 'text' },
  ]);
});

test('keepStrokeOf leaves a row width and dash out but keeps its colour', () => {
  const everyLine = everyLineSettingsOf(RETRACEMENT_STYLES, { keepStrokeOf: [FIB_TREND_LINE_ID] });
  expect(everyLine.colors).toContain(TREND_LINE_COLOR_KEY);
  expect(everyLine.widths).toEqual([{ key: LEVELS_WIDTH_ID, storedAs: 'text' }]);
  expect(everyLine.dashes).toEqual([{ key: LEVELS_LINE_STYLE_ID, storedAs: 'text' }]);
});

test('every-line line buttons appear only while their target list is not empty', () => {
  expect(drawingToolbarButtonOrder({ everyLine: everyLineSettingsOf(RETRACEMENT_STYLES) }, {})).toEqual([
    'grip',
    'lineColor',
    'lineWidth',
    'lineStyle',
    'settings',
    'lock',
    'visibility',
    'remove',
    'more',
  ]);
  expect(drawingToolbarButtonOrder({ everyLine: { colors: [], widths: [], dashes: [] } }, {})).toEqual([
    'grip',
    'settings',
    'lock',
    'visibility',
    'remove',
    'more',
  ]);
});

test('a width pick writes each every-line target in its stored type', () => {
  const everyLine = everyLineSettingsOf(RETRACEMENT_STYLES);
  expect(everyLineUpdatesOf(everyLine.widths, PICKED_WIDTH)).toEqual({
    [TREND_LINE_WIDTH_KEY]: PICKED_WIDTH,
    [LEVELS_WIDTH_ID]: String(PICKED_WIDTH),
  });
});

test('a colour pick writes every line colour without switching one-colour mode', () => {
  const everyLine = everyLineSettingsOf(RETRACEMENT_STYLES);
  const updates = everyLineColorUpdatesOf(everyLine.colors, PICKED_COLOR);
  expect(Object.keys(updates)).toHaveLength(LEVEL_COUNT + 2);
  expect(updates[TREND_LINE_COLOR_KEY]).toBe(PICKED_COLOR);
  expect(updates['level1.color']).toBe(PICKED_COLOR);
  expect(updates['level24.color']).toBe(PICKED_COLOR);
  expect(updates[ONE_COLOR_ROW_COLOR_KEY]).toBe(PICKED_COLOR);
  expect(updates[ONE_COLOR_ROW_VISIBLE_KEY]).toBeUndefined();
});

test('every tool of the Fibonacci and Gann rail group declares every-line colours, widths and dashes', () => {
  for (const plugin of fibGannPlugins()) {
    const everyLine = everyLineOf(plugin);
    expect(everyLine.colors.length, `${plugin.id} colours`).toBeGreaterThan(0);
    expect(everyLine.widths.length, `${plugin.id} widths`).toBeGreaterThan(0);
    expect(everyLine.dashes.length, `${plugin.id} dashes`).toBeGreaterThan(0);
  }
});

test('every every-line target is a default setting of its tool, stored in the type it names', () => {
  for (const plugin of fibGannPlugins()) {
    const defaults = defaultSettingStyleValues(stylesOf(plugin));
    const everyLine = everyLineOf(plugin);
    for (const colorKey of everyLine.colors) {
      expect(typeof defaults[colorKey], `${plugin.id} ${colorKey}`).toBe('string');
    }
    for (const target of [...everyLine.widths, ...everyLine.dashes]) {
      const storedType = target.storedAs === 'number' ? 'number' : 'string';
      expect(typeof defaults[target.key], `${plugin.id} ${target.key}`).toBe(storedType);
    }
  }
});

test('the speed resistance fan holds its grid colour but not the grid stroke in its every-line lists', () => {
  expectKeptStrokeOf(pluginOf(SPEED_RESISTANCE_FAN_ID), FAN_GRID_ROW_ID);
});

test('the Gann box holds its angles colour but not the angles stroke in its every-line lists', () => {
  expectKeptStrokeOf(pluginOf(GANN_BOX_ID), GANN_BOX_ANGLES_ROW_ID);
});

test('the line width button shows the shared width and writes a pick to trend and levels', async ({ page }) => {
  await placeRetracement(page);
  const widthButton = drawingToolbar(page).getByRole('button', { name: LINE_WIDTH_LABEL });
  await expect(widthButton).toContainText(DEFAULT_WIDTH_LABEL);

  await widthButton.click();
  await page.getByText(PICKED_WIDTH_LABEL, { exact: true }).click();

  await expect(widthButton).toContainText(PICKED_WIDTH_LABEL);
  await expect
    .poll(async () => {
      const settings = await savedRetracementSettings(page);
      return { trendline: settings[TREND_LINE_WIDTH_KEY], levels: settings[LEVELS_WIDTH_ID] };
    })
    .toEqual({ trendline: PICKED_WIDTH, levels: String(PICKED_WIDTH) });
});

test('the line style button shows Mixed and writes a dash pick to trend and levels', async ({ page }) => {
  await placeRetracement(page);
  const styleButton = drawingToolbar(page).getByRole('button', { name: LINE_STYLE_LABEL });
  await expect(styleButton).toContainText('Mixed');

  await styleButton.click();
  await page.getByText(PICKED_DASH_LABEL, { exact: true }).click();

  await expect(styleButton).not.toContainText('Mixed');
  await expect
    .poll(async () => {
      const settings = await savedRetracementSettings(page);
      return { trendline: settings[TREND_LINE_DASH_KEY], levels: settings[LEVELS_LINE_STYLE_ID] };
    })
    .toEqual({ trendline: PICKED_DASH, levels: PICKED_DASH });
});
