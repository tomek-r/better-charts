import { expect, test, type Page } from '@playwright/test';
import { TABLE_ROW_HEIGHT } from '../src/features/chart/engine/barStyle/volumeFootprint/footprintTablePane';
import {
  FOOTPRINT_DEFAULT_TABLE_ROWS,
  FOOTPRINT_TABLE_ROW_LABELS,
  type FootprintTableRow,
} from '../src/features/chart/engine/barStyle/volumeFootprint/footprintTableRows';
import { chooseBarStyle } from './helpers/barStyleMenu';
import { canvasPaints, recordCanvasText } from './helpers/canvasText';
import { openChartSettingsTab } from './helpers/chartSettingsDialog';
import { clickAnchors, pickTool, type AnchorClick } from './helpers/drawingToolsPage';
import {
  NEWEST_COLUMN_TEXTS,
  REFINED_NEWEST_COLUMN_TEXTS,
  expectNewestColumnTexts,
  expectSummaryTableHidden,
  expectTableHeight,
  footprintSummaryTable,
  openSummaryTableChart,
  refinedNewestBarEvent,
  saveSummaryTableOn,
  summaryTableHeight,
} from './helpers/footprintFixtures';
import { DEMO_ID, FAST_PLOT, frameOf, paneCount, showFrame } from './helpers/indicatorFrames';
import { expectNoErrors, pushEvent } from './helpers/tauriStub';

/**
 * The footprint summary table's own pane: the Symbol tab's switch that shows it, the rows it writes, the forming
 * push that rewrites only the newest column, the bar type menu that drops it, an indicator pane standing above it,
 * the chart height it survives, and a drawing tool that must not draw inside its pane.
 */

/** The one pane a chart without the table has. */
const PRICE_PANE_ONLY = 1;
/** The panes a shown summary table makes: the price pane and the table's own. */
const PRICE_AND_TABLE_PANES = 2;
/** The panes once an indicator takes one of its own above the table. */
const PANES_WITH_INDICATOR = 3;
/** The table's pane index while it stands directly under the price pane, and once an indicator pane stands above it. */
const TABLE_PANE_UNDER_PRICE = 1;
const TABLE_PANE_BELOW_INDICATOR = 2;
/** The height the six default rows fit the pane to. */
const DEFAULT_TABLE_HEIGHT = FOOTPRINT_DEFAULT_TABLE_ROWS.length * TABLE_ROW_HEIGHT;
/** How much the viewport shrinks, leaving the table room to keep its height. */
const VIEWPORT_SHRINK_PX = 120;

/** The Symbol tab's summary table switch, and its show info switch that stays on. */
const SUMMARY_TABLE_LABEL = 'Summary table';
const SHOW_SUMMARY_INFO_LABEL = 'Show summary info';
/** The session CVD row the cases tick, added after the defaults. */
const SESSION_CVD_ROW: FootprintTableRow = 'sessionDelta';
const SESSION_CVD_LABEL = FOOTPRINT_TABLE_ROW_LABELS[SESSION_CVD_ROW];

/** The object tree drawer and the drawing list that holds the price bars row. */
const OBJECT_TREE_BUTTON_LABEL = 'Object tree';
const DRAWINGS_LIST_LABEL = 'Drawings';
/** The price bars row and the two actions that hide and show the bars. */
const BARS_ROW_SELECTOR = '[data-layer="bars"]';
const HIDE_PRICE_BARS_LABEL = 'Hide price bars';
const SHOW_PRICE_BARS_LABEL = 'Show price bars';

/** The aria labels of the table's pane overlay and of an indicator pane's price scale. */
const TABLE_PANE_OVERLAY_LABEL = 'Footprint summary table';
const INDICATOR_PRICE_SCALE_LABEL = 'Indicator price scale';

/** The trend line tool the table pane must ignore and the price pane must still take. */
const TREND_LINE_TOOL = 'Trendline';
const TREND_LINE_TOOL_ID = 'trendline';
/** The two price-pane slots and the height down the chart host the trend line's anchors sit at. */
const PRICE_ANCHOR_FIRST_SLOT = 5;
const PRICE_ANCHOR_SECOND_SLOT = 7;
const PRICE_PANE_DOWN = 0.3;
const PRICE_ANCHORS: readonly AnchorClick[] = [
  [PRICE_ANCHOR_FIRST_SLOT, PRICE_PANE_DOWN],
  [PRICE_ANCHOR_SECOND_SLOT, PRICE_PANE_DOWN],
];
/** Two clicks inside the table's pane, as shares of its width, and the share of its height they sit at. */
const TABLE_CLICK_WIDTH_SHARES = [0.25, 0.75] as const;
const TABLE_CLICK_HEIGHT_SHARE = 0.5;

/** Opens the chart, saves the summary table on and waits for the six default rows and their newest texts. */
async function openShownTable(page: Page) {
  const collected = await openSummaryTableChart(page);
  await saveSummaryTableOn(page);
  await expectNewestColumnTexts(page, NEWEST_COLUMN_TEXTS);
  await expectTableHeight(page, DEFAULT_TABLE_HEIGHT);
  return collected;
}

/** Opens the Symbol tab, ticks the summary table on and waits for its newest column texts at the default height. */
async function showTableInDialog(page: Page) {
  const dialog = await openChartSettingsTab(page, 'Symbol');
  await dialog.getByRole('checkbox', { name: SUMMARY_TABLE_LABEL, exact: true }).check();
  await expectNewestColumnTexts(page, NEWEST_COLUMN_TEXTS);
  await expectTableHeight(page, DEFAULT_TABLE_HEIGHT);
  return dialog;
}

/** The drawings the dev hook reports. */
function chartDrawings(page: Page) {
  return page.evaluate(() => window.__chartTest!.drawings());
}

/** The height of the price pane, which the chart lays out again when the viewport changes. */
function pricePaneHeight(page: Page): Promise<number> {
  return page.evaluate(() => window.__chartTest!.priceScale().paneHeight);
}

test('the summary table starts hidden, with its switch off and no session row offered', async ({ page }) => {
  const collected = await openSummaryTableChart(page);

  expect(await footprintSummaryTable(page)).toBeNull();
  expect(await paneCount(page)).toBe(PRICE_PANE_ONLY);
  const dialog = await openChartSettingsTab(page, 'Symbol');
  await expect(dialog.getByRole('checkbox', { name: SUMMARY_TABLE_LABEL, exact: true })).not.toBeChecked();
  await expect(dialog.getByRole('checkbox', { name: SESSION_CVD_LABEL, exact: true })).toHaveCount(0);
  expectNoErrors(collected);
});

test('ticking the summary table adds a six-row pane under the chart and cancelling removes it', async ({ page }) => {
  const collected = await openSummaryTableChart(page);
  const dialog = await showTableInDialog(page);
  const table = (await footprintSummaryTable(page))!;
  expect(table.rows).toEqual([...FOOTPRINT_DEFAULT_TABLE_ROWS]);
  expect(table.paneIndex).toBe(TABLE_PANE_UNDER_PRICE);
  expect(await paneCount(page)).toBe(PRICE_AND_TABLE_PANES);
  await expect(dialog.getByRole('checkbox', { name: SHOW_SUMMARY_INFO_LABEL, exact: true })).toBeChecked();

  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expectSummaryTableHidden(page);
  expect(await paneCount(page)).toBe(PRICE_PANE_ONLY);
  expectNoErrors(collected);
});

test('ticking Session CVD appends its row and unticking every row removes the pane', async ({ page }) => {
  const collected = await openSummaryTableChart(page);
  const dialog = await showTableInDialog(page);
  const heightWithDefaults = await summaryTableHeight(page);

  await dialog.getByRole('checkbox', { name: SESSION_CVD_LABEL, exact: true }).check();
  await expect
    .poll(async () => (await footprintSummaryTable(page))?.rows)
    .toEqual([...FOOTPRINT_DEFAULT_TABLE_ROWS, SESSION_CVD_ROW]);
  await expectTableHeight(page, heightWithDefaults + TABLE_ROW_HEIGHT);

  const rowLabels = [...FOOTPRINT_DEFAULT_TABLE_ROWS, SESSION_CVD_ROW].map((row) => FOOTPRINT_TABLE_ROW_LABELS[row]);
  for (const label of rowLabels) {
    await dialog.getByRole('checkbox', { name: label, exact: true }).uncheck();
  }
  await expectSummaryTableHidden(page);
  expect(await paneCount(page)).toBe(PRICE_PANE_ONLY);
  expectNoErrors(collected);
});

test('the saved summary table paints its row labels and the volume change on a canvas', async ({ page }) => {
  await recordCanvasText(page);
  const collected = await openShownTable(page);

  const painted = (await canvasPaints(page)).map((paint) => paint.text);
  for (const row of FOOTPRINT_DEFAULT_TABLE_ROWS) {
    expect(painted).toContain(FOOTPRINT_TABLE_ROW_LABELS[row]);
  }
  expect(painted).toContain(NEWEST_COLUMN_TEXTS.volumeChange);
  expectNoErrors(collected);
});

test('a forming push rewrites only the newest column of the summary table', async ({ page }) => {
  const collected = await openShownTable(page);
  const before = (await footprintSummaryTable(page))!;

  await pushEvent(page, 'chart-footprint-forming', refinedNewestBarEvent());

  await expectNewestColumnTexts(page, REFINED_NEWEST_COLUMN_TEXTS);
  const after = (await footprintSummaryTable(page))!;
  expect(after.columns.slice(0, -1)).toEqual(before.columns.slice(0, -1));
  expect(after.columns.at(-1)).not.toEqual(before.columns.at(-1));
  expectNoErrors(collected);
});

test('choosing Candles removes the table pane and choosing Volume footprint brings it back', async ({ page }) => {
  const collected = await openShownTable(page);

  await chooseBarStyle(page, 'Candles');
  await expectSummaryTableHidden(page);
  expect(await paneCount(page)).toBe(PRICE_PANE_ONLY);

  await chooseBarStyle(page, 'Volume footprint');
  await expectNewestColumnTexts(page, NEWEST_COLUMN_TEXTS);
  expect(await paneCount(page)).toBe(PRICE_AND_TABLE_PANES);
  expectNoErrors(collected);
});

test('hiding the price bars takes the table away and showing them brings it back', async ({ page }) => {
  const collected = await openShownTable(page);
  await page.getByRole('button', { name: OBJECT_TREE_BUTTON_LABEL, exact: true }).click();
  const barsRow = page.getByRole('list', { name: DRAWINGS_LIST_LABEL }).locator(BARS_ROW_SELECTOR);
  await barsRow.hover();

  await barsRow.getByRole('button', { name: HIDE_PRICE_BARS_LABEL, exact: true }).click();
  await expectSummaryTableHidden(page);
  expect(await paneCount(page)).toBe(PRICE_PANE_ONLY);

  await barsRow.hover();
  await barsRow.getByRole('button', { name: SHOW_PRICE_BARS_LABEL, exact: true }).click();
  await expectNewestColumnTexts(page, NEWEST_COLUMN_TEXTS);
  expectNoErrors(collected);
});

test('an indicator in a pane of its own stands above the table, which keeps its height', async ({ page }) => {
  const collected = await openShownTable(page);
  const tableHeight = await summaryTableHeight(page);

  const times = await page.evaluate(() => window.__chartTest!.data().map((bar) => bar.time));
  await showFrame(
    page,
    DEMO_ID,
    frameOf([FAST_PLOT], times, (_plotIndex, barIndex) => barIndex),
    'own',
  );

  await expect.poll(() => paneCount(page)).toBe(PANES_WITH_INDICATOR);
  await expect.poll(async () => (await footprintSummaryTable(page))?.paneIndex).toBe(TABLE_PANE_BELOW_INDICATOR);
  await expect(page.getByLabel(INDICATOR_PRICE_SCALE_LABEL, { exact: true })).toHaveCount(1);
  expect(await summaryTableHeight(page)).toBe(tableHeight);
  expectNoErrors(collected);
});

test('shrinking the viewport by 120 px keeps the table height', async ({ page }) => {
  const collected = await openShownTable(page);
  const tableHeight = await summaryTableHeight(page);
  const pricePaneHeightBefore = await pricePaneHeight(page);
  const viewport = page.viewportSize();
  if (viewport === null) {
    throw new Error('The page has no viewport to shrink.');
  }

  await page.setViewportSize({ width: viewport.width, height: viewport.height - VIEWPORT_SHRINK_PX });

  await expect.poll(() => pricePaneHeight(page)).toBeLessThan(pricePaneHeightBefore);
  await expectTableHeight(page, tableHeight);
  expectNoErrors(collected);
});

test('the table pane takes no trend line drawing and the price pane still does', async ({ page }) => {
  const collected = await openShownTable(page);
  const tablePane = await page.getByLabel(TABLE_PANE_OVERLAY_LABEL, { exact: true }).boundingBox();
  if (tablePane === null) {
    throw new Error('The summary table pane has no overlay to click in.');
  }

  await pickTool(page, TREND_LINE_TOOL);
  for (const share of TABLE_CLICK_WIDTH_SHARES) {
    const x = tablePane.x + tablePane.width * share;
    const y = tablePane.y + tablePane.height * TABLE_CLICK_HEIGHT_SHARE;
    await page.mouse.click(x, y);
  }
  expect(await chartDrawings(page)).toEqual([]);

  await clickAnchors(page, PRICE_ANCHORS);
  await expect.poll(async () => (await chartDrawings(page)).length).toBe(1);
  const drawings = await chartDrawings(page);
  expect(drawings[0].toolId).toBe(TREND_LINE_TOOL_ID);
  expectNoErrors(collected);
});
