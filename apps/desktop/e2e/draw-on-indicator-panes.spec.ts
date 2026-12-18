import { expect, test, type Page } from '@playwright/test';
import { drawingToolbar, savedDrawings, selectedDrawing } from './helpers/drawingToolbarPage';
import { panePoint, pickTool } from './helpers/drawingToolsPage';
import { FAST_PLOT, frameOf, openChartTimes, showFrame } from './helpers/indicatorFrames';

/**
 * Drawings placed inside an indicator's own pane: every anchor is clicked over that pane's row, so the record
 * the stub backend saves carries the pane's own values and names the indicator the drawing belongs to.
 */

/** The id the oscillator these cases show in a pane of its own is drawn under. */
const OSCILLATOR_ID = 'osc';
/** The chart's rows: the price pane is row 0, the separator row 1, the indicator's pane row 2, the time axis last. */
const CHART_ROWS = '.chart-host table > tr';
const PRICE_PANE_ROW = 0;
const INDICATOR_PANE_ROW = 2;
/** The depth of the mid-height clicks, and of the x probe a pane point measures over the whole chart host. */
const MID_DOWN = 0.5;
/** The two tools these cases pick, by the flyout label and by the id their saved record carries. */
const TRENDLINE_LABEL = 'Trendline';
const TRENDLINE_TOOL_ID = 'trendline';
const HORIZONTAL_LINE_LABEL = 'Horizontal line';
const HORIZONTAL_LINE_TOOL_ID = 'horizontalLine';
/** The tool that reads the price bars, and the notice it leaves on a pane that plots no prices. */
const REGRESSION_TREND_LABEL = 'Regression trend';
const PRICE_BARS_NOTICE = 'This tool reads the price bars, so it draws on the main chart only.';
/** The bar slots and depths the trend line's two anchors land on in the indicator's pane. */
const TREND_START_SLOT = 2;
const TREND_START_DOWN = 0.7;
const TREND_END_SLOT = 6;
const TREND_END_DOWN = 0.3;
const TRENDLINE_POINT_COUNT = 2;
/** The bar slot the horizontal lines are placed on, and the empty spot of the pane a click deselects at. */
const LINE_SLOT = 5;
const EMPTY_SPOT_SLOT = 1;
const EMPTY_SPOT_DOWN = 0.9;
/** How far up the horizontal line is dragged, and in how many pointer steps. */
const DRAGGED_DOWN = 0.2;
const DRAG_STEPS = 8;
/** How many drawings the backend holds once a single one of these cases has placed it. */
const SAVED_DRAWING_COUNT = 1;
/** The band the oscillator's own values fall in, and how far a placed or dragged price must rise. */
const LOWEST_PANE_PRICE = -5;
const HIGHEST_PANE_PRICE = 15;
const MIN_PRICE_RISE = 1;

/** One page point as the pointer needs it: where the click lands, in the page's own pixels. */
interface RowPoint {
  readonly x: number;
  readonly y: number;
}

/** The tool one saved drawing names and the pane it belongs to, an absent `paneId` reading as null. */
interface SavedBinding {
  readonly toolId: string | null;
  readonly paneId: string | null;
}

/** Opens the stub chart and shows the oscillator under `OSCILLATOR_ID` in a pane of its own. */
async function openWithOscillator(page: Page): Promise<void> {
  const times = await openChartTimes(page);
  // The frame plots each bar's index: the pane's own values sit far away from the chart's prices near 1.08.
  const frame = frameOf([FAST_PLOT], times, (_plot, bar) => bar);
  await showFrame(page, OSCILLATOR_ID, frame, 'own');
}

/** A page point over bar `slot`, `down` of the way down the chart row at `rowIndex`. */
async function pointInRow(page: Page, rowIndex: number, slot: number, down: number): Promise<RowPoint> {
  const box = await page.locator(CHART_ROWS).nth(rowIndex).boundingBox();
  if (box === null) {
    throw new Error(`the chart row at index ${rowIndex} has no box to click in`);
  }
  const bar = await panePoint(page, slot, MID_DOWN);
  // panePoint measures its y over the whole chart host, so only its x over the bar slot is used here.
  return { x: bar.x, y: box.y + box.height * down };
}

/** A page point over bar `slot`, `down` of the way down the indicator's own pane. */
function indicatorPanePoint(page: Page, slot: number, down: number): Promise<RowPoint> {
  return pointInRow(page, INDICATOR_PANE_ROW, slot, down);
}

/** Clicks one page point through real pointer events. */
async function clickPoint(page: Page, point: RowPoint): Promise<void> {
  await page.mouse.click(point.x, point.y);
}

/** The tool id the chart reports as selected, or null when it reports nothing selected. */
async function selectedToolId(page: Page): Promise<string | null> {
  const selected = await selectedDrawing(page);
  if (selected === null) {
    return null;
  }
  const { toolId } = selected;
  return typeof toolId === 'string' ? toolId : null;
}

/** The tool and the pane id of one saved record, each read off the record the stub backend holds. */
function bindingOf(record: Record<string, unknown>): SavedBinding {
  return { toolId: textOf(record['toolId']), paneId: textOf(record['paneId']) };
}

/** Whether one saved record carries a `paneId` key at all: a price-pane drawing must carry none. */
function namesPane(record: Record<string, unknown>): boolean {
  return 'paneId' in record;
}

/** A saved text field as a string, or null when the record does not carry one. */
function textOf(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/** The one drawing the stub backend holds, once a case has proved there is exactly one. */
async function onlySavedDrawing(page: Page): Promise<Record<string, unknown>> {
  const records = await savedDrawings(page);
  if (records.length !== SAVED_DRAWING_COUNT) {
    throw new Error(`expected one saved drawing, found ${records.length}`);
  }
  return records[0]!;
}

/** The price one saved point carries as a finite number, or null when it carries none these cases can read. */
function pointPrice(point: unknown): number | null {
  if (typeof point !== 'object' || point === null) {
    return null;
  }
  const price = (point as Record<string, unknown>)['price'];
  if (typeof price !== 'string') {
    return null;
  }
  const value = Number(price);
  return Number.isFinite(value) ? value : null;
}

/** The price one saved point carries, which every point of these cases is expected to hold as text. */
function requiredPrice(point: unknown): number {
  const price = pointPrice(point);
  if (price === null) {
    throw new Error(`the saved point carries no readable price: ${JSON.stringify(point)}`);
  }
  return price;
}

/** The prices of one saved drawing's points, in the order the backend holds them. */
function savedPrices(record: Record<string, unknown>): number[] {
  const points = record['points'];
  return Array.isArray(points) ? (points as unknown[]).map(requiredPrice) : [];
}

/** The first price of the saved drawing, or NaN while the backend holds nothing these cases can read. */
async function firstSavedPrice(page: Page): Promise<number> {
  const records = await savedDrawings(page);
  if (records.length === 0) {
    return Number.NaN;
  }
  const points = records[0]!['points'];
  if (!Array.isArray(points)) {
    return Number.NaN;
  }
  const list = points as unknown[];
  return pointPrice(list[0]) ?? Number.NaN;
}

test('a trend line placed on an indicator pane belongs to that pane', async ({ page }) => {
  await openWithOscillator(page);
  await pickTool(page, TRENDLINE_LABEL);
  await clickPoint(page, await indicatorPanePoint(page, TREND_START_SLOT, TREND_START_DOWN));
  await clickPoint(page, await indicatorPanePoint(page, TREND_END_SLOT, TREND_END_DOWN));
  await expect(drawingToolbar(page)).toBeVisible();

  await expect
    .poll(async () => (await savedDrawings(page)).map(bindingOf))
    .toEqual([{ toolId: TRENDLINE_TOOL_ID, paneId: OSCILLATOR_ID }]);

  const prices = savedPrices(await onlySavedDrawing(page));
  expect(prices).toHaveLength(TRENDLINE_POINT_COUNT);
  for (const price of prices) {
    expect(price).toBeGreaterThan(LOWEST_PANE_PRICE);
    expect(price).toBeLessThan(HIGHEST_PANE_PRICE);
  }
  const [firstPrice, secondPrice] = prices;
  expect(secondPrice! - firstPrice!).toBeGreaterThan(MIN_PRICE_RISE);
});

test('a line on an indicator pane is selected and dragged there', async ({ page }) => {
  await openWithOscillator(page);
  await pickTool(page, HORIZONTAL_LINE_LABEL);
  await clickPoint(page, await indicatorPanePoint(page, LINE_SLOT, MID_DOWN));
  await expect(drawingToolbar(page)).toBeVisible();

  await clickPoint(page, await indicatorPanePoint(page, EMPTY_SPOT_SLOT, EMPTY_SPOT_DOWN));
  await expect.poll(() => selectedToolId(page)).toBeNull();

  await clickPoint(page, await indicatorPanePoint(page, LINE_SLOT, MID_DOWN));
  await expect.poll(() => selectedToolId(page)).toBe(HORIZONTAL_LINE_TOOL_ID);

  await expect.poll(async () => (await savedDrawings(page)).length).toBe(SAVED_DRAWING_COUNT);
  const placedPrice = await firstSavedPrice(page);
  expect(Number.isFinite(placedPrice)).toBe(true);

  const from = await indicatorPanePoint(page, LINE_SLOT, MID_DOWN);
  const to = await indicatorPanePoint(page, LINE_SLOT, DRAGGED_DOWN);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: DRAG_STEPS });
  await page.mouse.up();

  await expect.poll(() => firstSavedPrice(page)).toBeGreaterThan(placedPrice + MIN_PRICE_RISE);
  await expect
    .poll(async () => (await savedDrawings(page)).map(bindingOf))
    .toEqual([{ toolId: HORIZONTAL_LINE_TOOL_ID, paneId: OSCILLATOR_ID }]);
});

test('a drawing on the price pane names no pane', async ({ page }) => {
  await openWithOscillator(page);
  await pickTool(page, HORIZONTAL_LINE_LABEL);
  await clickPoint(page, await pointInRow(page, PRICE_PANE_ROW, LINE_SLOT, MID_DOWN));
  await expect(drawingToolbar(page)).toBeVisible();

  await expect.poll(async () => (await savedDrawings(page)).map(namesPane)).toEqual([false]);
});

test('a tool that reads the price bars says it draws on the main chart only', async ({ page }) => {
  await openWithOscillator(page);
  await pickTool(page, REGRESSION_TREND_LABEL);
  await clickPoint(page, await indicatorPanePoint(page, LINE_SLOT, MID_DOWN));
  await expect(page.getByText(PRICE_BARS_NOTICE)).toBeVisible();
  expect(await savedDrawings(page)).toEqual([]);
});
