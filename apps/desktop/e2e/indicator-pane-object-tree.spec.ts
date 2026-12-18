import { expect, test, type Page } from '@playwright/test';
import { REMOVE_INDICATOR_LABEL } from '../src/features/chart/engine/legend/indicatorLegendLabels';
import { drawingToolbar } from './helpers/drawingToolbarPage';
import { PRICE_PANE_GROUP, paneGroup } from './helpers/indicatorObjectTree';
import { failOnPageNoise } from './helpers/pageNoise';
import {
  DRAWINGS_LIST_NAME,
  INDICATORS_LIST_NAME,
  ORPHAN_DRAWING_ID,
  ORPHAN_PANE_LINE,
  PRICE_DRAWING_ID,
  PRICE_PANE_LINE,
  REMOVE_DRAWING_BUTTON_NAME,
  RSI_DRAWING_ID,
  RSI_PANE_GROUP,
  RSI_PANE_LINE,
  SAVED_RSI,
  bootWithDrawings,
  clickRowButton,
  drawingNameButton,
  drawingRow,
  drawingRowAnywhere,
  drawingRowSelector,
  groupList,
  indicatorRow,
  paneRows,
  savedDrawingIds,
  savedHorizontalLine,
  savedZOrder,
} from './helpers/paneDrawings';

failOnPageNoise();

/** What selecting a drawing turns the toolbar into, and the dialog its settings open as. */
const DRAWING_SETTINGS_BUTTON_NAME = 'Drawing settings';
const HORIZONTAL_LINE_DIALOG_NAME = 'Horizontal line settings';
const COORDINATES_TAB_NAME = 'Coordinates';
/** A price finer than the RSI pane's two decimals can show, and the text that pane reads it at. */
const FINE_PRICE = '50.123456';
const RSI_PANE_PRICE_TEXT = '50.12';

/** Opens the settings dialog of the selected drawing and shows its coordinates tab. */
async function openDrawingCoordinates(page: Page): Promise<void> {
  await drawingToolbar(page).getByRole('button', { name: DRAWING_SETTINGS_BUTTON_NAME, exact: true }).click();
  const settings = page.getByRole('dialog', { name: HORIZONTAL_LINE_DIALOG_NAME });
  await settings.getByRole('tab', { name: COORDINATES_TAB_NAME, exact: true }).click();
}

test("a pane's drawings are listed with its indicator, not on the price pane", async ({ page }) => {
  await bootWithDrawings(page, [RSI_PANE_LINE, PRICE_PANE_LINE, ORPHAN_PANE_LINE]);
  const rsiRows = paneRows(page, RSI_PANE_GROUP);
  await expect(rsiRows).toHaveCount(2);
  await expect(rsiRows.nth(0)).toHaveAttribute('data-drawing-id', RSI_DRAWING_ID);
  await expect(rsiRows.nth(1)).toHaveAttribute('data-instance-id', SAVED_RSI.instanceId);
  await expect(groupList(page, RSI_PANE_GROUP, DRAWINGS_LIST_NAME)).toBeVisible();
  const pricePane = paneGroup(page, PRICE_PANE_GROUP);
  await expect(pricePane.locator(drawingRowSelector(PRICE_DRAWING_ID))).toBeVisible();
  await expect(pricePane.locator(drawingRowSelector(RSI_DRAWING_ID))).toHaveCount(0);
  await expect(drawingRowAnywhere(page, ORPHAN_DRAWING_ID)).toHaveCount(0);
});

test("a drawing moved under the indicator's row paints behind its plots", async ({ page }) => {
  await bootWithDrawings(page, [RSI_PANE_LINE]);
  const rsiRows = paneRows(page, RSI_PANE_GROUP);
  const nameButton = drawingNameButton(page, RSI_PANE_GROUP, RSI_DRAWING_ID);
  await nameButton.focus();
  await page.keyboard.press('Alt+ArrowDown');
  await expect(rsiRows.nth(0)).toHaveAttribute('data-instance-id', SAVED_RSI.instanceId);
  await expect(rsiRows.nth(1)).toHaveAttribute('data-drawing-id', RSI_DRAWING_ID);
  await expect(nameButton).toBeFocused();
  await expect.poll(() => savedZOrder(page, RSI_DRAWING_ID)).toBeLessThan(0);
  await page.keyboard.press('Alt+ArrowUp');
  await expect(rsiRows.nth(0)).toHaveAttribute('data-drawing-id', RSI_DRAWING_ID);
  await expect(rsiRows.nth(1)).toHaveAttribute('data-instance-id', SAVED_RSI.instanceId);
  await expect.poll(() => savedZOrder(page, RSI_DRAWING_ID)).toBeGreaterThan(0);
});

test('removing an indicator removes the drawings of its pane', async ({ page }) => {
  await bootWithDrawings(page, [RSI_PANE_LINE, PRICE_PANE_LINE]);
  const rsiIndicator = indicatorRow(page, RSI_PANE_GROUP, SAVED_RSI.instanceId);
  await rsiIndicator.hover();
  await rsiIndicator.getByRole('button', { name: REMOVE_INDICATOR_LABEL }).click();
  await expect.poll(() => savedDrawingIds(page)).toEqual([PRICE_DRAWING_ID]);
});

test('a pane without drawings lists its indicator alone', async ({ page }) => {
  await bootWithDrawings(page, [PRICE_PANE_LINE]);
  const rsiRows = paneRows(page, RSI_PANE_GROUP);
  await expect(rsiRows).toHaveCount(1);
  await expect(rsiRows.first()).toHaveAttribute('data-instance-id', SAVED_RSI.instanceId);
  await expect(groupList(page, RSI_PANE_GROUP, INDICATORS_LIST_NAME)).toBeVisible();
  expect(await rsiRows.first().getAttribute('draggable')).toBeNull();
});

const RSI_FINE_LINE = savedHorizontalLine({
  id: RSI_DRAWING_ID,
  zOrder: 1024,
  price: FINE_PRICE,
  paneId: SAVED_RSI.instanceId,
});

test('the coordinates of a drawing on an indicator pane read with the decimals of that pane', async ({ page }) => {
  await bootWithDrawings(page, [RSI_FINE_LINE]);
  await drawingNameButton(page, RSI_PANE_GROUP, RSI_DRAWING_ID).click();
  await openDrawingCoordinates(page);
  await expect(page.getByLabel('#1 price', { exact: true })).toHaveValue(RSI_PANE_PRICE_TEXT);
});

test('a drawing whose indicator is not on the chart stays saved', async ({ page }) => {
  await bootWithDrawings(page, [PRICE_PANE_LINE, ORPHAN_PANE_LINE]);
  const priceRow = drawingRow(page, PRICE_PANE_GROUP, PRICE_DRAWING_ID);
  await clickRowButton(priceRow, REMOVE_DRAWING_BUTTON_NAME);
  await expect.poll(() => savedDrawingIds(page)).toEqual([ORPHAN_DRAWING_ID]);
});
