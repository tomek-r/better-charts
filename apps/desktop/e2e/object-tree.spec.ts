import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  chartDrawings,
  drawingToolbar,
  savedDrawings,
  selectedDrawing,
  TOOLBAR_ACCOUNT_KEY,
  TOOLBAR_SYMBOL,
} from './helpers/drawingToolbarPage';
import { showObjectTreeDrawer } from './helpers/indicatorObjectTree';
import { openChart } from './helpers/openChart';
import { savedProfile } from './helpers/savedProfile';
import { chartScopeKey, gotoWithStub, stubChartSettingOverrides } from './helpers/tauriStub';

/**
 * The object tree drawer: the drawings of the chart listed topmost first, the click that selects one,
 * the lock, hide and remove buttons a hovered row reveals, the settings dialog a double click opens,
 * the keys a focused row answers, and the one button of the price bars row. Every tree locator stays
 * inside the 'Drawings' list, because a selected drawing shows the same command labels on the floating
 * toolbar.
 */

/** The label of the only tool these cases seed, which is also the name of each row. */
const PROFILE_ROW_NAME = 'Fixed range volume profile';

/** The two faces of the bars row's only action, each naming the state it leads to. */
const HIDE_BARS_LABEL = 'Hide price bars';
const SHOW_BARS_LABEL = 'Show price bars';

/** What the anchor candle series paints once the chart hides the price bars. */
const NO_PAINT_COLOR = 'transparent';

/** The settings key of the chart the stub draws: its one chart, on the account and symbol the tree lists. */
const BARS_CHART_SCOPE = chartScopeKey(TOOLBAR_ACCOUNT_KEY, TOOLBAR_SYMBOL);

/** The flags of a row that is neither locked nor hidden, which most cases start from. */
const EDITABLE = { locked: false, visible: true };

/** One seeded record, in the shape the stub's backend holds it. */
type SavedProfile = ReturnType<typeof savedProfile>;

/** Every row of the tree, topmost first. */
function drawingRows(page: Page): Locator {
  return page.getByRole('list', { name: 'Drawings' }).getByRole('listitem');
}

/** One row, by the id its saved record was seeded with. */
function drawingRow(page: Page, drawingId: string): Locator {
  return page.getByRole('list', { name: 'Drawings' }).locator(`[data-drawing-id="${drawingId}"]`);
}

/** The name button of a row: what a click, a double click and the row keys land on. */
function rowName(row: Locator): Locator {
  return row.getByRole('button', { name: PROFILE_ROW_NAME, exact: true });
}

/** The price bars row, which sits among the drawings at its place in the stacking order. */
function barsRow(page: Page): Locator {
  return page.getByRole('list', { name: 'Drawings' }).locator('[data-layer="bars"]');
}

/** The name button of the price bars row, which the arrow keys and the row keys land on. */
function barsName(page: Page): Locator {
  return barsRow(page).locator('.object-tree-row-name');
}

/** Whether the chart paints the price bars: the anchor's rising bars are drawn in the up colour unless they hide. */
async function priceBarsPainted(page: Page): Promise<boolean> {
  return page.evaluate((noPaintColor) => window.__chartTest!.candles().colors.upColor !== noPaintColor, NO_PAINT_COLOR);
}

/** Whether the series drawing a bar style other than candles is hidden. */
async function barStyleSeriesHidden(page: Page): Promise<boolean> {
  return page.evaluate(() => window.__chartTest!.barStyle().options.visible === false);
}

/** The name of every row, topmost first: a drawing by its seeded id, the price bars as 'bars'. */
async function layerNames(page: Page): Promise<Array<string | null>> {
  return drawingRows(page).evaluateAll((rows) =>
    rows.map((row) => row.getAttribute('data-drawing-id') ?? row.getAttribute('data-layer')),
  );
}

/** One action button of a row, by the label the floating toolbar shares with the tree. */
function rowAction(row: Locator, name: string): Locator {
  return row.getByRole('button', { name, exact: true });
}

/** The labels of the action buttons a row reveals, in the order it shows them. */
async function rowActionNames(row: Locator): Promise<Array<string | null>> {
  return row
    .locator('.object-tree-row-actions')
    .getByRole('button')
    .evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label')));
}

/** The settings dialog of the seeded profile drawing. */
function settingsDialog(page: Page): Locator {
  return page.getByRole('dialog', { name: `${PROFILE_ROW_NAME} settings` });
}

/** Opens the drawer from the right-edge strip, which mounts the panel, unless a reload restored it open. */
async function openObjectTree(page: Page): Promise<void> {
  await showObjectTreeDrawer(page);
  await expect(page.getByRole('heading', { name: 'Object tree' })).toBeVisible();
}

/** Boots the app with the given profiles saved, waits for them on the chart and opens the tree. */
async function gotoWithSavedProfiles(page: Page, records: readonly SavedProfile[]): Promise<void> {
  await gotoWithStub(page, {
    chartDrawings: { [chartScopeKey(TOOLBAR_ACCOUNT_KEY, TOOLBAR_SYMBOL)]: [...records] },
  });
  await expect.poll(async () => (await chartDrawings(page)).length).toBe(records.length);
  await openObjectTree(page);
}

/** Asserts the tree lists the price bars as its only row, with no placeholder for missing drawings. */
async function expectTreeListsOnlyBars(page: Page): Promise<void> {
  await expect(drawingRows(page)).toHaveCount(1);
  await expect(barsRow(page)).toBeVisible();
  await expect(page.getByText('No drawings yet')).toHaveCount(0);
}

/** Seeds one editable profile, opens the tree and hovers its row, which reveals the row actions. */
async function hoverEditableRow(page: Page): Promise<Locator> {
  await gotoWithSavedProfiles(page, [savedProfile('first', EDITABLE)]);
  const row = drawingRow(page, 'first');
  await row.hover();
  return row;
}

test('a chart without drawings lists only the price bars', async ({ page }) => {
  await gotoWithStub(page);
  await openObjectTree(page);

  await expectTreeListsOnlyBars(page);
});

test('two saved profiles list as rows, the topmost drawing first and the price bars last', async ({ page }) => {
  await gotoWithSavedProfiles(page, [savedProfile('first', EDITABLE), savedProfile('second', EDITABLE)]);

  await expect(drawingRows(page)).toHaveCount(3);
  await expect(rowName(drawingRows(page).first())).toHaveText(PROFILE_ROW_NAME);
  expect(await layerNames(page)).toEqual(['second', 'first', 'bars']);
  await expect(barsName(page)).toHaveAccessibleName(/^EURUSD/);
});

test('a drawing saved below the price bars lists under the bars row', async ({ page }) => {
  await gotoWithSavedProfiles(page, [savedProfile('first', { ...EDITABLE, belowBars: true })]);

  expect(await layerNames(page)).toEqual(['bars', 'first']);
});

test('the bars row offers one button, which hides the price bars', async ({ page }) => {
  await gotoWithStub(page);
  await openChart(page);
  await openObjectTree(page);
  await barsRow(page).hover();

  expect(await rowActionNames(barsRow(page))).toEqual([HIDE_BARS_LABEL]);
});

test('hiding the price bars stops the chart drawing them, marks the row and saves the choice', async ({ page }) => {
  await gotoWithStub(page);
  await openChart(page);
  await openObjectTree(page);
  const row = barsRow(page);
  await row.hover();

  await rowAction(row, HIDE_BARS_LABEL).click();

  await expect(row).toHaveAttribute('data-hidden', 'true');
  await expect.poll(() => priceBarsPainted(page)).toBe(false);
  await expect
    .poll(async () => (await stubChartSettingOverrides(page))[BARS_CHART_SCOPE])
    .toEqual({
      priceBarsHidden: true,
    });

  // Pointer and focus leave the row, so only the pressed toggle can keep the crossed eye in sight.
  await page.mouse.move(0, 0);
  await page.locator('.chart-host').focus();
  await expect(rowAction(row, SHOW_BARS_LABEL)).toHaveCSS('opacity', '1');
});

test('a chart saved with the price bars hidden opens hidden', async ({ page }) => {
  await gotoWithStub(page, {
    chartSettingOverrides: { [BARS_CHART_SCOPE]: { barStyle: 'line', priceBarsHidden: true } },
  });
  await openChart(page);
  await openObjectTree(page);

  await expect(barsRow(page)).toHaveAttribute('data-hidden', 'true');
  await expect.poll(() => barStyleSeriesHidden(page)).toBe(true);
});

test('reloading a hidden chart keeps the price bars hidden, and Show draws them again', async ({ page }) => {
  await gotoWithStub(page);
  await openChart(page);
  await openObjectTree(page);
  await barsRow(page).hover();
  await rowAction(barsRow(page), HIDE_BARS_LABEL).click();
  await expect.poll(() => priceBarsPainted(page)).toBe(false);

  await page.reload();
  await openChart(page);
  await openObjectTree(page);
  const row = barsRow(page);

  await expect(row).toHaveAttribute('data-hidden', 'true');
  await expect.poll(() => priceBarsPainted(page)).toBe(false);

  await row.hover();
  await rowAction(row, SHOW_BARS_LABEL).click();

  await expect(row).not.toHaveAttribute('data-hidden', 'true');
  await expect.poll(() => priceBarsPainted(page)).toBe(true);
  await expect.poll(async () => (await stubChartSettingOverrides(page))[BARS_CHART_SCOPE]).toBeUndefined();
});

test('dragging the price bars row above the top drawing puts every drawing under the bars', async ({ page }) => {
  await gotoWithSavedProfiles(page, [savedProfile('first', EDITABLE), savedProfile('second', EDITABLE)]);

  await barsRow(page).dragTo(drawingRow(page, 'second'), { targetPosition: { x: 20, y: 2 } });

  await expect.poll(async () => (await chartDrawings(page)).map((record) => record.belowBars)).toEqual([true, true]);
  await expect.poll(async () => (await savedDrawings(page)).map((record) => record.belowBars)).toEqual([true, true]);
  expect(await layerNames(page)).toEqual(['bars', 'second', 'first']);
});

test('dragging a drawing row above another reorders the chart', async ({ page }) => {
  await gotoWithSavedProfiles(page, [savedProfile('first', EDITABLE), savedProfile('second', EDITABLE)]);

  await drawingRow(page, 'first').dragTo(drawingRow(page, 'second'), { targetPosition: { x: 20, y: 2 } });

  await expect.poll(async () => (await chartDrawings(page)).map((record) => record.id)).toEqual(['second', 'first']);
});

test('Alt+ArrowUp moves the focused row up and keeps focus on it', async ({ page }) => {
  await gotoWithSavedProfiles(page, [savedProfile('first', EDITABLE), savedProfile('second', EDITABLE)]);
  const name = rowName(drawingRow(page, 'first'));

  await name.focus();
  await page.keyboard.press('Alt+ArrowUp');

  await expect.poll(async () => (await chartDrawings(page)).map((record) => record.id)).toEqual(['second', 'first']);
  expect(await layerNames(page)).toEqual(['first', 'second', 'bars']);
  await expect(name).toBeFocused();
});

test('clicking a row selects its drawing and shows the toolbar', async ({ page }) => {
  await gotoWithSavedProfiles(page, [savedProfile('first', EDITABLE)]);
  const row = drawingRow(page, 'first');

  await rowName(row).click();

  await expect.poll(async () => (await selectedDrawing(page))?.drawingId).toBe('first');
  await expect(drawingToolbar(page)).toBeVisible();
  await expect(rowName(row)).toHaveAttribute('aria-current', 'true');
});

test('the row lock button locks the drawing, saves it and stays in sight', async ({ page }) => {
  const row = await hoverEditableRow(page);

  await rowAction(row, 'Lock drawing').click();
  // Pointer and focus leave the row, so only the pressed toggle can keep the button in sight.
  await page.mouse.move(0, 0);
  await page.locator('.chart-host').focus();

  const unlock = rowAction(row, 'Unlock drawing');
  await expect(unlock).toHaveAttribute('aria-pressed', 'true');
  await expect(unlock).toHaveCSS('opacity', '1');
  await expect.poll(async () => (await savedDrawings(page)).map((record) => record.locked)).toEqual([true]);
});

test('hiding from the tree saves the drawing hidden, and the row shows it again', async ({ page }) => {
  const row = await hoverEditableRow(page);

  await rowAction(row, 'Hide drawing').click();

  await expect(row).toHaveAttribute('data-hidden', 'true');
  await expect.poll(async () => (await savedDrawings(page)).map((record) => record.visible)).toEqual([false]);

  await rowAction(row, 'Show drawing').click();

  await expect(row).not.toHaveAttribute('data-hidden', 'true');
  await expect.poll(async () => (await savedDrawings(page)).map((record) => record.visible)).toEqual([true]);
});

test('removing a row deletes the drawing and focuses the row that takes its place', async ({ page }) => {
  await gotoWithSavedProfiles(page, [savedProfile('first', EDITABLE), savedProfile('second', EDITABLE)]);
  const removed = drawingRow(page, 'second');
  await removed.hover();

  await rowAction(removed, 'Remove drawing').click();

  await expect(removed).toHaveCount(0);
  await expect(rowName(drawingRow(page, 'first'))).toBeFocused();
  await expect.poll(async () => (await savedDrawings(page)).map((record) => record.id)).toEqual(['first']);
});

test('Delete on a focused row removes its drawing', async ({ page }) => {
  await gotoWithSavedProfiles(page, [savedProfile('first', EDITABLE)]);
  const name = rowName(drawingRow(page, 'first'));

  await name.click();
  await name.press('Delete');

  await expectTreeListsOnlyBars(page);
  await expect(barsName(page)).toBeFocused();
  await expect.poll(async () => (await savedDrawings(page)).length).toBe(0);
});

test('double-clicking a row opens the settings of its drawing', async ({ page }) => {
  await gotoWithSavedProfiles(page, [savedProfile('first', EDITABLE)]);

  await rowName(drawingRow(page, 'first')).dblclick();

  await expect(settingsDialog(page)).toBeVisible();
});

test('a hovered row offers settings, lock, hide and remove, in the floating toolbar order', async ({ page }) => {
  await gotoWithSavedProfiles(page, [savedProfile('first', EDITABLE)]);
  const row = drawingRow(page, 'first');
  await row.hover();

  expect(await rowActionNames(row)).toEqual(['Drawing settings', 'Lock drawing', 'Hide drawing', 'Remove drawing']);
});

test('the row settings button opens the settings of its drawing', async ({ page }) => {
  const row = await hoverEditableRow(page);

  await rowAction(row, 'Drawing settings').click();

  await expect(settingsDialog(page)).toBeVisible();
});

test('Tab reaches the row settings button and Enter opens the settings', async ({ page }) => {
  await gotoWithSavedProfiles(page, [savedProfile('first', EDITABLE)]);
  const row = drawingRow(page, 'first');

  await rowName(row).focus();
  await page.keyboard.press('Tab');
  await expect(rowAction(row, 'Drawing settings')).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(settingsDialog(page)).toBeVisible();
});

test('a long drawing name is cut with an ellipsis, never under the row actions, and its full name is its tooltip', async ({
  page,
}) => {
  await gotoWithSavedProfiles(page, [savedProfile('first', EDITABLE)]);
  const row = drawingRow(page, 'first');
  await row.hover();

  const label = row.locator('.object-tree-row-label');
  const fit = await label.evaluate((element) => {
    const rowBox = element.closest('li')?.getBoundingClientRect();
    const labelBox = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return {
      textOverflow: style.textOverflow,
      whiteSpace: style.whiteSpace,
      title: element.getAttribute('title'),
      text: element.textContent,
      labelLeft: labelBox.left,
      labelRight: labelBox.right,
      rowLeft: rowBox?.left ?? 0,
      rowRight: rowBox?.right ?? 0,
      actionsLeft: element.closest('li')?.querySelector('.object-tree-row-actions')?.getBoundingClientRect().left ?? 0,
    };
  });

  expect(fit.textOverflow).toBe('ellipsis');
  expect(fit.whiteSpace).toBe('nowrap');
  expect(fit.labelLeft).toBeGreaterThanOrEqual(fit.rowLeft);
  expect(fit.labelRight).toBeLessThanOrEqual(fit.rowRight);
  expect(fit.labelRight).toBeLessThanOrEqual(fit.actionsLeft);
  expect(fit.title).toBe(fit.text);
});

test('locking from the toolbar updates the tree row', async ({ page }) => {
  await gotoWithSavedProfiles(page, [savedProfile('first', EDITABLE)]);
  await rowName(drawingRow(page, 'first')).click();

  await drawingToolbar(page).getByRole('button', { name: 'Lock drawing', exact: true }).click();

  await expect(rowAction(drawingRow(page, 'first'), 'Unlock drawing')).toHaveAttribute('aria-pressed', 'true');
});

test('the arrow keys walk the rows and stop at both ends', async ({ page }) => {
  await gotoWithSavedProfiles(page, [savedProfile('first', EDITABLE), savedProfile('second', EDITABLE)]);
  const topRow = rowName(drawingRow(page, 'second'));
  const middleRow = rowName(drawingRow(page, 'first'));
  const bottomRow = barsName(page);

  await topRow.focus();
  await page.keyboard.press('ArrowDown');
  await expect(middleRow).toBeFocused();

  await page.keyboard.press('ArrowDown');
  await expect(bottomRow).toBeFocused();

  await page.keyboard.press('ArrowDown');
  await expect(bottomRow).toBeFocused();

  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(topRow).toBeFocused();
});
