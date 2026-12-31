import { expect, test, type Locator, type Page } from '@playwright/test';
import type { AnchorClick } from './helpers/drawingToolsPage';
import {
  INDICATOR_PANE,
  attachRsiPane,
  canZoomOut,
  expectPaneScaleChanged,
  indicatorAnchorPoint,
  paneScale,
  paneState,
  pricePanePrices,
  spansFramedSlots,
  type VisibleRange,
} from './helpers/chartZoomPage';
import {
  anchorPoint,
  dragBetween,
  openDeskOnChart,
  openDeskWithTrendLine,
  railButton,
  savedLineAnchors,
  type PagePoint,
} from './helpers/railModeSwitchPage';
import { expectNoOrderCommand, readyWithTradingLines, slLineY } from './helpers/tradingLinesDesk';

/**
 * The zoom tool as its cases drive it: the zoom button on the rail, the Zoom out control that steps a zoom
 * back while one is left, the pointer group's head, which reads active exactly while the chart is back on
 * the pointer, and the gesture that frames an area of the pane.
 */

/** The zoom tool's button. */
function zoomButton(page: Page): Locator {
  return railButton(page, 'Zoom in');
}

/** The pointer group's head: it shows the active tool, so it reads active exactly when the pointer is back. */
function pointerHead(page: Page): Locator {
  return railButton(page, 'Pointer tools');
}

/** The stay-in-drawing switch, which keeps a drawing's tool active instead of returning to the pointer. */
function stayInDrawingModeSwitch(page: Page): Locator {
  return railButton(page, 'Stay in drawing mode');
}

/** Picks the zoom tool, which stays active until a frame is zoomed into or another tool is picked. */
async function pickZoomIn(page: Page): Promise<void> {
  await zoomButton(page).click();
  await expect(zoomButton(page)).toHaveClass(/active/);
}

/** The slots a frame spans: an early slot of the stub's ten and a later one, wide enough to hold a zoom. */
const FRAME_FROM_SLOT = 2;
const FRAME_TO_SLOT = 6;

/** The corners of one frame on the stub's bars: the first slot low in the pane, the second high up. */
const FRAME_FROM: AnchorClick = [FRAME_FROM_SLOT, 0.7];
const FRAME_TO: AnchorClick = [FRAME_TO_SLOT, 0.3];

/** The slots the frame over the trend line spans: a slot along the line, and one past its far anchor. */
const ON_LINE_SLOT = 4;
const LINE_FRAME_TO_SLOT = 7;

/**
 * Where the pointer crosses the trend line the desk placed: a quarter of the way along the line, at the height
 * the line's own slope gives it there, so the press lands on the line.
 */
const ON_LINE: AnchorClick = [ON_LINE_SLOT, 0.45];

/** The corner that frame ends on: a later slot, high in the pane and well clear of the line. */
const LINE_FRAME_TO: AnchorClick = [LINE_FRAME_TO_SLOT, 0.3];

/** How many slots the chart scrolls between the two clicks, so the first corner's bar moves off its x. */
const SCROLLED_SLOTS = 2;

/** Frames an area with two separate clicks, one per corner. */
async function frameWithClicks(page: Page, from: PagePoint, to: PagePoint): Promise<void> {
  await page.mouse.click(from.x, from.y);
  await page.mouse.click(to.x, to.y);
}

/**
 * Opens the desk on the chart with the zoom tool picked and presses the frame's first corner, which starts a
 * frame waiting for its second one; answers that corner, so a case can press it again.
 */
async function startFrameOnFirstCorner(page: Page): Promise<PagePoint> {
  await openDeskOnChart(page);
  await pickZoomIn(page);
  const corner = await anchorPoint(page, FRAME_FROM);
  await page.mouse.click(corner.x, corner.y);
  return corner;
}

/** Asserts the chart is back on the pointer: the frame zoomed, or was dropped with nothing framed. */
async function expectBackOnPointer(page: Page): Promise<void> {
  await expect(pointerHead(page)).toHaveClass(/active/);
  await expect(zoomButton(page)).not.toHaveClass(/active/);
}

/** Asserts the frame zoomed the chart: a step is left to undo, the view spans its slots and the pointer is back. */
async function expectZoomedSlots(page: Page, left: number, right: number): Promise<void> {
  await expectBackOnPointer(page);
  await expect.poll(() => canZoomOut(page)).toBe(true);
  await expect.poll(async () => spansFramedSlots((await paneState(page)).range, left, right)).toBe(true);
}

/** The slots the chart's view spans right now; a chart showing no view is a failure of the case that asked. */
async function viewSlots(page: Page): Promise<VisibleRange> {
  const { range } = await paneState(page);
  if (range === null) {
    throw new Error('The chart shows no visible range.');
  }
  return range;
}

/** Scrolls the chart's view `slots` to the left, so every bar moves that many slots along the x axis. */
async function scrollViewLeft(page: Page, slots: number): Promise<void> {
  const view = await viewSlots(page);
  await page.evaluate((range) => window.__chartTest!.scrollToRange(range), {
    from: view.from - slots,
    to: view.to - slots,
  });
}

test.describe('zoom tool', () => {
  test('two clicks frame an area and zoom the chart, returning to the pointer', async ({ page }) => {
    await openDeskOnChart(page);
    await pickZoomIn(page);
    const from = await anchorPoint(page, FRAME_FROM);
    const to = await anchorPoint(page, FRAME_TO);
    await page.mouse.click(from.x, from.y);
    // One corner alone frames nothing, so the tool still holds the press its second corner belongs to.
    await expect(zoomButton(page)).toHaveClass(/active/);
    await page.mouse.click(to.x, to.y);
    await expectZoomedSlots(page, FRAME_FROM_SLOT, FRAME_TO_SLOT);
  });

  test('one press dragged and released frames the same area, returning to the pointer', async ({ page }) => {
    await openDeskOnChart(page);
    await pickZoomIn(page);
    await dragBetween(page, await anchorPoint(page, FRAME_FROM), await anchorPoint(page, FRAME_TO));
    await expectZoomedSlots(page, FRAME_FROM_SLOT, FRAME_TO_SLOT);
  });

  test('a scroll between the two clicks keeps the first corner on its bar', async ({ page }) => {
    await openDeskOnChart(page);
    await pickZoomIn(page);
    const viewBefore = await viewSlots(page);
    const from = await anchorPoint(page, FRAME_FROM);
    await page.mouse.click(from.x, from.y);
    await scrollViewLeft(page, SCROLLED_SLOTS);
    // Unscrolled, the frame would take the same slots from the same pixels, so prove the view moved.
    await expect.poll(async () => (await viewSlots(page)).from).toBeLessThanOrEqual(viewBefore.from - SCROLLED_SLOTS);
    const to = await anchorPoint(page, FRAME_TO);
    await page.mouse.click(to.x, to.y);
    await expectZoomedSlots(page, FRAME_FROM_SLOT, FRAME_TO_SLOT);
  });

  test('a still second click on the first corner frames nothing and keeps waiting', async ({ page }) => {
    const corner = await startFrameOnFirstCorner(page);
    await page.mouse.click(corner.x, corner.y);
    await expect(zoomButton(page)).toHaveClass(/active/);
    await expect(pointerHead(page)).not.toHaveClass(/active/);
    // The frame is still waiting, so the next click on a corner away from it does zoom.
    const far = await anchorPoint(page, FRAME_TO);
    await page.mouse.click(far.x, far.y);
    await expectZoomedSlots(page, FRAME_FROM_SLOT, FRAME_TO_SLOT);
  });

  test('Escape drops the frame and returns to the pointer', async ({ page }) => {
    await startFrameOnFirstCorner(page);
    await expect(zoomButton(page)).toHaveClass(/active/);
    await page.keyboard.press('Escape');
    await expectBackOnPointer(page);
  });

  test('zooming returns to the pointer while Stay in drawing mode is on', async ({ page }) => {
    await openDeskOnChart(page);
    await stayInDrawingModeSwitch(page).click();
    await pickZoomIn(page);
    await frameWithClicks(page, await anchorPoint(page, FRAME_FROM), await anchorPoint(page, FRAME_TO));
    await expectZoomedSlots(page, FRAME_FROM_SLOT, FRAME_TO_SLOT);
  });

  test('a press over a drawing starts the frame and moves neither', async ({ page }) => {
    await openDeskWithTrendLine(page);
    const anchorsBefore = await savedLineAnchors(page);
    await pickZoomIn(page);
    await dragBetween(page, await anchorPoint(page, ON_LINE), await anchorPoint(page, LINE_FRAME_TO));
    await expectZoomedSlots(page, ON_LINE_SLOT, LINE_FRAME_TO_SLOT);
    expect(await savedLineAnchors(page)).toEqual(anchorsBefore);
  });

  test('a press over the position stop loss line zooms and sends no order command', async ({ page }) => {
    await readyWithTradingLines(page);
    await pickZoomIn(page);
    const from = await anchorPoint(page, FRAME_FROM);
    const to = await anchorPoint(page, FRAME_TO);
    await page.mouse.click(from.x, await slLineY(page));
    await page.mouse.click(to.x, to.y);
    await expectZoomedSlots(page, FRAME_FROM_SLOT, FRAME_TO_SLOT);
    await expectNoOrderCommand(page);
  });

  test('a frame drawn on an RSI pane changes that pane scale and leaves the price pane prices', async ({ page }) => {
    await openDeskOnChart(page);
    await attachRsiPane(page);
    const scaleBefore = await paneScale(page, INDICATOR_PANE);
    const pricesBefore = await pricePanePrices(page);
    await pickZoomIn(page);
    await frameWithClicks(
      page,
      await indicatorAnchorPoint(page, FRAME_FROM),
      await indicatorAnchorPoint(page, FRAME_TO),
    );
    await expectZoomedSlots(page, FRAME_FROM_SLOT, FRAME_TO_SLOT);
    await expectPaneScaleChanged(page, INDICATOR_PANE, scaleBefore);
    expect(await pricePanePrices(page)).toEqual(pricesBefore);
  });

  test('Zoom out stands on the rail after a zoom, steps the view back and takes itself away', async ({ page }) => {
    await openDeskOnChart(page);
    const zoomOut = railButton(page, 'Zoom out');
    // No zoom took a step yet, so the rail has nothing to take back and offers no Zoom out.
    await expect(zoomOut).toHaveCount(0);
    const viewBefore = await viewSlots(page);
    await pickZoomIn(page);
    await frameWithClicks(page, await anchorPoint(page, FRAME_FROM), await anchorPoint(page, FRAME_TO));
    await expectZoomedSlots(page, FRAME_FROM_SLOT, FRAME_TO_SLOT);
    await expect(zoomOut).toBeVisible();
    await zoomOut.click();
    // One press takes one step back: the whole stub is in view again and no step is left to take back.
    await expect.poll(async () => (await viewSlots(page)).from).toBeCloseTo(viewBefore.from, 1);
    await expect.poll(async () => (await viewSlots(page)).to).toBeCloseTo(viewBefore.to, 1);
    await expect(zoomOut).toHaveCount(0);
  });
});
