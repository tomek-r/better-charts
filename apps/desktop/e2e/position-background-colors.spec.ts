// The long and short position tools paint a profit and a stop background, so their drawing toolbar carries
// one paint-bucket button per background instead of a single fill button.
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { settingStyleKey } from '../src/features/chart/engine/settings/settingStyles';
import { drawingToolbarButtonOrder } from '../src/features/tools/drawingToolbar/drawingToolbarButtons';
import { FORECAST_MEASURE_SECTIONS, forecastMeasureRailGroup } from '../src/features/tools/forecastMeasureRailGroup';
import { longPositionPlugin, shortPositionPlugin } from '../src/features/tools/positions/positionPlugins';
import { HUE_ROW } from '../src/shared/ui/colorPicker/colorPalette';
import { drawingToolbar, savedDrawings } from './helpers/drawingToolbarPage';
import { clickAnchors, savedSettings } from './helpers/drawingToolsPage';
import type { AnchorClick } from './helpers/drawingToolsPage';
import { ready } from './helpers/fixedRangeProfilePage';
import { gotoWithStub } from './helpers/tauriStub';
import { pickRailTool } from './helpers/toolRailPage';

const PROFIT_STYLE_ID = 'targetColor';
const STOP_STYLE_ID = 'stopColor';
const PROFIT_TITLE = 'Profit background color';
const STOP_TITLE = 'Stop background color';
const FILL_COLOR_LABEL = 'Fill color';
const SWATCH_ALPHA_SUFFIX = '33';
const PROFIT_COLOR_KEY = settingStyleKey(PROFIT_STYLE_ID, 'color');
const STOP_COLOR_KEY = settingStyleKey(STOP_STYLE_ID, 'color');

const POSITION_TOOLS = [
  { toolName: 'Long position', plugin: longPositionPlugin },
  { toolName: 'Short position', plugin: shortPositionPlugin },
];

const POSITION_TOOLBAR_ORDER = [
  'grip',
  'lineColor',
  'profitFillColor',
  'stopFillColor',
  'textColor',
  'textSize',
  'lineWidth',
  'lineStyle',
  'settings',
  'lock',
  'visibility',
  'remove',
  'more',
];

const POSITION_ANCHORS: AnchorClick[] = [[4, 0.5]];

for (const { toolName, plugin } of POSITION_TOOLS) {
  test(`${toolName} toolbar orders the profit background button before the stop background button`, () => {
    expect(drawingToolbarButtonOrder(plugin.toolbarStyle, {})).toEqual(POSITION_TOOLBAR_ORDER);
  });

  test(`${toolName} style rows name the profit background before the stop background`, () => {
    const backgroundRows = (plugin.styles ?? [])
      .filter((style) => style.id === PROFIT_STYLE_ID || style.id === STOP_STYLE_ID)
      .map(({ id, title }) => ({ id, title }));

    expect(backgroundRows).toEqual([
      { id: PROFIT_STYLE_ID, title: PROFIT_TITLE },
      { id: STOP_STYLE_ID, title: STOP_TITLE },
    ]);
  });
}

/** The settings the saved drawing holds, empty while nothing is saved yet, so polling never throws. */
async function savedPositionSettings(page: Page): Promise<Record<string, unknown>> {
  const drawings = await savedDrawings(page);
  const drawing = drawings[0];
  return drawing === undefined ? {} : { ...savedSettings(drawing) };
}

async function pickBackgroundSwatch(page: Page, buttonLabel: string, swatchHex: string) {
  await drawingToolbar(page).getByRole('button', { name: buttonLabel, exact: true }).click();
  const popover = page.getByRole('dialog', { name: `${buttonLabel} options` });
  await popover.getByRole('button', { name: swatchHex, exact: true }).click();
}

test('a position background button edits its own background colour only', async ({ page }) => {
  await gotoWithStub(page);
  await ready(page);
  await pickRailTool(page, forecastMeasureRailGroup(FORECAST_MEASURE_SECTIONS.forecasting), 'Long position');
  await clickAnchors(page, POSITION_ANCHORS);

  const toolbar = drawingToolbar(page);
  await expect(toolbar).toBeVisible();
  await expect(toolbar.getByRole('button', { name: PROFIT_TITLE, exact: true })).toBeVisible();
  await expect(toolbar.getByRole('button', { name: STOP_TITLE, exact: true })).toBeVisible();
  await expect(toolbar.getByRole('button', { name: FILL_COLOR_LABEL, exact: true })).toHaveCount(0);

  const profitHex = HUE_ROW[3];
  const profitColor = profitHex + SWATCH_ALPHA_SUFFIX;
  await pickBackgroundSwatch(page, PROFIT_TITLE, profitHex);
  await expect.poll(() => savedPositionSettings(page)).toMatchObject({ [PROFIT_COLOR_KEY]: profitColor });
  expect((await savedPositionSettings(page))[STOP_COLOR_KEY]).not.toBe(profitColor);
  expect(await savedDrawings(page)).toHaveLength(1);

  await page.keyboard.press('Escape');
  const stopHex = HUE_ROW[6];
  await pickBackgroundSwatch(page, STOP_TITLE, stopHex);
  await expect
    .poll(() => savedPositionSettings(page))
    .toMatchObject({ [PROFIT_COLOR_KEY]: profitColor, [STOP_COLOR_KEY]: stopHex + SWATCH_ALPHA_SUFFIX });
});
