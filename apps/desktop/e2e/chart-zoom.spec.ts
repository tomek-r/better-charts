import { expect, test, type Locator, type Page } from '@playwright/test';
import { PriceScaleMode } from 'lightweight-charts';
import { PRICE_PANE } from '../src/features/chart/engine/drawings/drawingPaneStore';
import type { ChartZoomFrame } from '../src/features/chart/engine/viewport/chartZoom';
import { MS_PER_SECOND } from '../src/shared/time/units';
import { waitTwoAnimationFrames } from './helpers/animationFrames';
import { CHART_HOST_SELECTOR } from './helpers/chartHost';
import { openChartMenu } from './helpers/chartMenu';
import {
  INDICATOR_PANE,
  RSI_PANE,
  SLOT_SLACK,
  attachRsiPane,
  canZoomOut,
  paneScale,
  paneState,
  pricePanePrices,
  rangeIsNear,
  spansSlots,
} from './helpers/chartZoomPage';
import { openChart } from './helpers/openChart';
import { chartScopeKey, expectNoErrors, gotoWithStub } from './helpers/tauriStub';

/**
 * The chart's zoom steps in the browser, driven through the DEV `window.__chartTest` hook: the slots and
 * prices a frame puts on a pane, the views and price scales the steps put back, the pane a frame's prices
 * belong to, and the changes that forget the steps.
 */

/** The account key the stub's bridge status and account snapshot both report. */
const ACCOUNT_KEY = '50123456@Broker-Demo';
/** One chart is one account and one symbol, so the backend keys its settings that way. */
const EURUSD_CHART = chartScopeKey(ACCOUNT_KEY, 'EURUSD');
/** A price range no stub candle trades in, so only a frame can hold it on the price pane. */
const FRAME_LOW_PRICE = 1.05;
const FRAME_HIGH_PRICE = 1.15;
/** The slots the frames span: inside the stub's ten bars, and wide enough to hold a zoom. */
const FRAME_FROM_SLOT = 2;
const FRAME_TO_SLOT = 7;
/** A second frame inside the first, which a second zoom steps onto. */
const INNER_FROM_SLOT = 4;
const INNER_TO_SLOT = 6;
const INNER_LOW_PRICE = 1.08;
const INNER_HIGH_PRICE = 1.11;
/** One pixel of slack for the rounding a pane edge keeps to itself. */
const EDGE_SLACK_PX = 1;
/** The row the price pane's `A` and `L` buttons sit in, and the name its `A` button carries. */
const PRICE_ROW = 'Price scale';
const PRICE_AUTO = 'Auto scale — fit the visible data to the pane';
/** Deep inside the axis column, which a scale showing labels is wider than. */
const AXIS_INSET = 4;
/** A price range no RSI value reaches, so only the frame can hold it on the RSI pane. */
const RSI_FRAME_LOW_PRICE = 120;
const RSI_FRAME_HIGH_PRICE = 160;
/** The timeframe the switch case moves to, which the stub answers for the same symbol. */
const OTHER_TIMEFRAME = '15m';
/** The price margins at zero, so a range a frame holds spans its pane from edge to edge. */
const FLUSH_CHART = { [EURUSD_CHART]: { canvas: { topMargin: 0, bottomMargin: 0 } } };
/** The same flush chart, holding its prices on a logarithmic scale. */
const FLUSH_LOG_CHART = {
  [EURUSD_CHART]: { canvas: { topMargin: 0, bottomMargin: 0 }, scales: { priceScaleMode: 'logarithmic' } },
};

/** The frame that spans the price pane's slots and holds a price range of its own. */
const PRICE_FRAME: ChartZoomFrame = {
  paneId: PRICE_PANE,
  fromSlot: FRAME_FROM_SLOT,
  toSlot: FRAME_TO_SLOT,
  fromPrice: FRAME_LOW_PRICE,
  toPrice: FRAME_HIGH_PRICE,
};

/** A frame inside the price frame, which a second zoom steps onto. */
const INNER_PRICE_FRAME: ChartZoomFrame = {
  paneId: PRICE_PANE,
  fromSlot: INNER_FROM_SLOT,
  toSlot: INNER_TO_SLOT,
  fromPrice: INNER_LOW_PRICE,
  toPrice: INNER_HIGH_PRICE,
};

/** The frame whose prices only a zoom can put on the RSI pane. */
const RSI_FRAME: ChartZoomFrame = {
  paneId: RSI_PANE,
  fromSlot: FRAME_FROM_SLOT,
  toSlot: FRAME_TO_SLOT,
  fromPrice: RSI_FRAME_LOW_PRICE,
  toPrice: RSI_FRAME_HIGH_PRICE,
};

async function zoomTo(page: Page, frame: ChartZoomFrame): Promise<void> {
  await page.evaluate((asked) => window.__chartTest!.zoomTo(asked), frame);
}

async function zoomOut(page: Page): Promise<void> {
  await page.evaluate(() => window.__chartTest!.zoomOut());
}

/** Opens the chart in the stub and takes one zoom step, leaving a step for a clearing action to forget. */
async function openChartWithZoomStep(page: Page): Promise<Awaited<ReturnType<typeof gotoWithStub>>> {
  const collected = await gotoWithStub(page);
  await openChart(page);
  await zoomTo(page, PRICE_FRAME);
  expect(await canZoomOut(page)).toBe(true);
  return collected;
}

/** The pane's x of the bar at `slot`, in CSS px from the pane's left edge. */
async function slotX(page: Page, slot: number): Promise<number> {
  const time = (await page.evaluate(() => window.__chartTest!.data().map((bar) => bar.time)))[slot];
  return page.evaluate((timeMs) => window.__chartTest!.timeToX(timeMs), time * MS_PER_SECOND);
}

/** The pane's y of `price` in the price pane, in CSS px from the pane's top edge. */
async function priceY(page: Page, price: number): Promise<number> {
  return page.evaluate((value) => window.__chartTest!.priceToY(value), price);
}

/** The plot area's width and the price pane's height in CSS px: the host less the axis, and the pane itself. */
async function paneExtent(page: Page): Promise<{ width: number; height: number }> {
  return page.evaluate((selector) => {
    const hostWidth = document.querySelector(selector)!.getBoundingClientRect().width;
    const { axisWidth, paneHeight } = window.__chartTest!.priceScale();
    return { width: hostWidth - axisWidth, height: paneHeight };
  }, CHART_HOST_SELECTOR);
}

/** Reveals the price pane's `A` / `L` row by resting the pointer on its axis, and answers its `A` button. */
async function priceAutoButton(page: Page): Promise<Locator> {
  const host = (await page.locator(CHART_HOST_SELECTOR).boundingBox())!;
  const { paneHeight } = await page.evaluate(() => window.__chartTest!.priceScale());
  await page.mouse.move(host.x + host.width - AXIS_INSET, host.y + paneHeight / 2);
  const row = page.getByRole('group', { name: PRICE_ROW, exact: true });
  await expect(row).toHaveClass(/price-scale-controls-revealed/);
  return row.getByRole('button', { name: PRICE_AUTO });
}

/** Proves the frame's slots and prices land on the pane's edges, and its range spans the frame's slots. */
async function expectFrameOnPaneEdges(page: Page): Promise<void> {
  const extent = await paneExtent(page);
  await zoomTo(page, PRICE_FRAME);
  await expect.poll(async () => Math.abs(await slotX(page, FRAME_FROM_SLOT))).toBeLessThanOrEqual(EDGE_SLACK_PX);
  await expect
    .poll(async () => Math.abs((await slotX(page, FRAME_TO_SLOT)) - extent.width))
    .toBeLessThanOrEqual(EDGE_SLACK_PX);
  await expect.poll(async () => Math.abs(await priceY(page, FRAME_HIGH_PRICE))).toBeLessThanOrEqual(EDGE_SLACK_PX);
  await expect
    .poll(async () => Math.abs((await priceY(page, FRAME_LOW_PRICE)) - extent.height))
    .toBeLessThanOrEqual(EDGE_SLACK_PX);
  await expect.poll(async () => spansSlots((await paneState(page)).range, FRAME_FROM_SLOT, FRAME_TO_SLOT)).toBe(true);
}

test('a frame on the price pane reaches the pane edges on a regular scale', async ({ page }) => {
  const collected = await gotoWithStub(page, { chartSettingOverrides: FLUSH_CHART });
  await openChart(page);

  await expectFrameOnPaneEdges(page);

  expectNoErrors(collected);
});

test('a frame on the price pane reaches the pane edges on a logarithmic scale', async ({ page }) => {
  const collected = await gotoWithStub(page, { chartSettingOverrides: FLUSH_LOG_CHART });
  await openChart(page);
  await expect.poll(() => page.evaluate(() => window.__chartTest!.priceScale().mode)).toBe(PriceScaleMode.Logarithmic);

  await expectFrameOnPaneEdges(page);

  expectNoErrors(collected);
});

test('two zooms and two steps back restore the visible range and the auto scale', async ({ page }) => {
  const collected = await gotoWithStub(page);
  await openChart(page);
  const autoButton = await priceAutoButton(page);
  await autoButton.click();
  await expect.poll(() => page.evaluate(() => window.__chartTest!.priceScale().autoScale)).toBe(true);
  // The range the auto scale fits is drawn on the library's own paint, so read it once that has landed.
  await waitTwoAnimationFrames(page);
  const before = await paneState(page);

  await zoomTo(page, PRICE_FRAME);
  await expect.poll(() => canZoomOut(page)).toBe(true);
  await expect.poll(async () => spansSlots((await paneState(page)).range, FRAME_FROM_SLOT, FRAME_TO_SLOT)).toBe(true);
  // The frame holds its prices by hand, which the `A` button of the pane it wrote follows.
  await expect.poll(async () => (await pricePanePrices(page)).autoScale).toBe(false);
  await expect(autoButton).toHaveAttribute('aria-pressed', 'false');

  await zoomTo(page, INNER_PRICE_FRAME);
  await expect.poll(async () => spansSlots((await paneState(page)).range, INNER_FROM_SLOT, INNER_TO_SLOT)).toBe(true);

  await zoomOut(page);
  await expect.poll(async () => spansSlots((await paneState(page)).range, FRAME_FROM_SLOT, FRAME_TO_SLOT)).toBe(true);
  await expect.poll(async () => (await pricePanePrices(page)).range?.from).toBeCloseTo(FRAME_LOW_PRICE);

  await zoomOut(page);
  await expect.poll(async () => rangeIsNear((await paneState(page)).range, before.range, SLOT_SLACK)).toBe(true);
  await expect.poll(async () => (await pricePanePrices(page)).autoScale).toBe(true);
  await expect(autoButton).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await pricePanePrices(page)).range?.from).toBeCloseTo(before.scale.range!.from, 3);
  await expect.poll(async () => (await pricePanePrices(page)).range?.to).toBeCloseTo(before.scale.range!.to, 3);
  expect(await canZoomOut(page)).toBe(false);

  expectNoErrors(collected);
});

test('a frame on the RSI pane changes that pane scale and leaves the price pane prices', async ({ page }) => {
  const collected = await gotoWithStub(page);
  await openChart(page);
  await attachRsiPane(page);
  const pricesBefore = await pricePanePrices(page);

  await zoomTo(page, RSI_FRAME);

  await expect
    .poll(async () => (await paneScale(page, INDICATOR_PANE)).lowestVisiblePrice)
    .toBeCloseTo(RSI_FRAME_LOW_PRICE);
  await expect
    .poll(async () => (await paneScale(page, INDICATOR_PANE)).highestVisiblePrice)
    .toBeCloseTo(RSI_FRAME_HIGH_PRICE);
  expect(await pricePanePrices(page)).toEqual(pricesBefore);

  expectNoErrors(collected);
});

test('a timeframe change clears the zoom steps', async ({ page }) => {
  const collected = await openChartWithZoomStep(page);

  await page.getByRole('button', { name: OTHER_TIMEFRAME, exact: true }).click();
  await expect(page.locator('.timeframe-tabs button[aria-pressed="true"]')).toHaveText(OTHER_TIMEFRAME);
  await expect.poll(() => canZoomOut(page)).toBe(false);

  expectNoErrors(collected);
});

test('a view reset clears the zoom steps', async ({ page }) => {
  const collected = await openChartWithZoomStep(page);

  const menu = await openChartMenu(page);
  await menu.getByRole('menuitem', { name: 'Reset chart view' }).click();
  await expect.poll(() => canZoomOut(page)).toBe(false);

  expectNoErrors(collected);
});
