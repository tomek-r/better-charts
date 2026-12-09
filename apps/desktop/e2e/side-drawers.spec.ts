import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  SIDE_DRAWER_CLOSE_BELOW_PX,
  SIDE_DRAWER_DEFAULT_WIDTH_PX,
  SIDE_DRAWER_KEYBOARD_STEP_PX,
  SIDE_DRAWER_MAX_WIDTH_PX,
  SIDE_DRAWER_MIN_WIDTH_PX,
  sideDrawerMaxWidth,
  sideDrawerWidthKey,
} from '../src/features/side-drawers/sideDrawerWidth';
import { readStoredJson, seedStoredValue } from './helpers/pageStorage';
import { longIndexPortfolioSnapshot } from './helpers/panel';
import { gotoWithStub } from './helpers/tauriStub';

const TRADE_PANEL_LABEL = 'Trade panel';
const OBJECT_TREE_LABEL = 'Object tree';
const CHART_SECTION = '.chart-section';
const SIDE_DRAWER_STRIP = '.side-drawer-strip';
const TRADE_PANEL_DRAWER = 'aside.trade-panel';
const OBJECT_TREE_DRAWER = 'aside[aria-label="Object tree"]';

const VIEWPORT_WIDTH_PX = 1280;
const VIEWPORT_HEIGHT_PX = 800;

/* Wide enough for the dashboard to shrink the chart beside an open drawer instead
   of overlaying it, so the geometry assertions below hold. */
test.use({ viewport: { width: VIEWPORT_WIDTH_PX, height: VIEWPORT_HEIGHT_PX } });

/** A strip button by its accessible name: exact, so the topbar's "Toggle …" never matches. */
function stripButton(page: Page, name: string): Locator {
  return page.getByRole('button', { name, exact: true });
}

/** The horizontal edges of `locator`; fails when the element has no layout box. */
async function horizontalEdges(locator: Locator): Promise<{ left: number; right: number }> {
  const box = await locator.boundingBox();
  if (!box) {
    throw new Error('The measured element has no layout box.');
  }
  return { left: box.x, right: box.x + box.width };
}

/** Gap between the chart card's right edge and `neighbour`'s left edge; negative while they overlap. */
async function chartGapTo(page: Page, neighbour: Locator): Promise<number> {
  const chart = await horizontalEdges(page.locator(CHART_SECTION));
  const other = await horizontalEdges(neighbour);
  return other.left - chart.right;
}

const DRAWER_TO_STRIP_GAP_PX = 8;
const CHART_TO_DRAWER_GAP_PX = 8;
const GAP_TOLERANCE_PX = 0.5;

/** Gap between `neighbour`'s right edge and the strip's left edge. */
async function gapToStrip(page: Page, neighbour: Locator): Promise<number> {
  const strip = await horizontalEdges(page.locator(SIDE_DRAWER_STRIP));
  const other = await horizontalEdges(neighbour);
  return strip.left - other.right;
}

function isWithinTolerance(actualGap: number, expectedGap: number): boolean {
  return Math.abs(actualGap - expectedGap) <= GAP_TOLERANCE_PX;
}

const RESIZE_HANDLE_NAME = 'Resize side panel';
/** Drag distances: left widens the drawer, right narrows it. */
const WIDEN_BY_PX = 100;
/** A dragged width the drawer cannot take: under the minimum, yet well above the width that closes it. */
const WIDTH_BETWEEN_CLOSE_THRESHOLD_AND_MINIMUM_PX = (SIDE_DRAWER_MIN_WIDTH_PX + SIDE_DRAWER_CLOSE_BELOW_PX) / 2;
/** A dragged width under the close threshold, so releasing the drag at it closes the drawer. */
const WIDTH_BELOW_CLOSE_THRESHOLD_PX = SIDE_DRAWER_CLOSE_BELOW_PX / 2;
/** How far right the edge travels from the default width to reach each of those two widths. */
const NARROW_TO_MINIMUM_BY_PX = SIDE_DRAWER_DEFAULT_WIDTH_PX - WIDTH_BETWEEN_CLOSE_THRESHOLD_AND_MINIMUM_PX;
const NARROW_TO_CLOSE_BY_PX = SIDE_DRAWER_DEFAULT_WIDTH_PX - WIDTH_BELOW_CLOSE_THRESHOLD_PX;
/** A drag far past the drawer's maximum width, so the cap alone decides where the drawer stops. */
const FAR_PAST_MAXIMUM_BY_PX = 600;
/** Pointer moves per drag: a real drag arrives in steps, not as one jump. */
const DRAG_STEPS = 5;
const WIDENED_WIDTH_PX = SIDE_DRAWER_DEFAULT_WIDTH_PX + WIDEN_BY_PX;
const WIDTH_AFTER_ONE_KEY_STEP_PX = SIDE_DRAWER_DEFAULT_WIDTH_PX + SIDE_DRAWER_KEYBOARD_STEP_PX;
const WIDTH_AFTER_TWO_KEY_STEPS_PX = SIDE_DRAWER_DEFAULT_WIDTH_PX + 2 * SIDE_DRAWER_KEYBOARD_STEP_PX;
/** A width no 1280px window can honour, stored as the raw JSON these tests seed. */
const OVERWIDE_STORED_JSON = '5000';
/** A width below the minimum, stored as the raw JSON these tests seed. */
const BELOW_MINIMUM_STORED_JSON = '100';
const WIDEST_WIDTH_PX = sideDrawerMaxWidth(VIEWPORT_WIDTH_PX);

/* The narrow window of the smoke test's portfolio regression: at or under the stylesheet's overlay
   breakpoint, so the open drawer covers the chart instead of shrinking it. */
const OVERLAY_VIEWPORT_WIDTH_PX = 690;
const OVERLAY_VIEWPORT_HEIGHT_PX = 620;
const OVERLAY_WIDEST_WIDTH_PX = sideDrawerMaxWidth(OVERLAY_VIEWPORT_WIDTH_PX);

/** Any fixed instant will do: the trade panel only needs a captured snapshot to draw its rows. */
const SNAPSHOT_TIME_MS = 1_700_000_000_000;

/** The open drawer's resize handle. */
function resizeHandle(page: Page): Locator {
  return page.getByRole('separator', { name: RESIZE_HANDLE_NAME });
}

/** Rendered width of `locator`, measured on the same layout box the gap helpers use. */
async function widthOf(locator: Locator): Promise<number> {
  const { left, right } = await horizontalEdges(locator);
  return right - left;
}

/** Widths of `locator`'s content and of its box: the content clips sideways when it is the wider. */
async function contentVersusBoxWidth(locator: Locator): Promise<{ contentWidth: number; boxWidth: number }> {
  return locator.evaluate((element) => {
    const drawer = element as HTMLElement;
    return { contentWidth: drawer.scrollWidth, boxWidth: drawer.getBoundingClientRect().width };
  });
}

/** Waits until the drawer's slide settles and it stands its two gaps off the chart and the strip. */
async function expectDrawerGaps(page: Page, drawer: Locator): Promise<void> {
  const drawerSitsOffStrip = async () => isWithinTolerance(await gapToStrip(page, drawer), DRAWER_TO_STRIP_GAP_PX);
  const chartSitsOffDrawer = async () => isWithinTolerance(await chartGapTo(page, drawer), CHART_TO_DRAWER_GAP_PX);
  await expect.poll(drawerSitsOffStrip).toBe(true);
  await expect.poll(chartSitsOffDrawer).toBe(true);
}

/** Opens the drawer named `name` through its strip button and waits until it is visible. */
async function openDrawer(page: Page, name: string, drawerSelector: string): Promise<Locator> {
  await stripButton(page, name).click();
  const drawer = page.locator(drawerSelector);
  await expect(drawer).toBeVisible();
  return drawer;
}

/** Opens the trade panel and waits until it has settled in place. */
async function openTradePanel(page: Page): Promise<Locator> {
  const tradePanelDrawer = await openDrawer(page, TRADE_PANEL_LABEL, TRADE_PANEL_DRAWER);
  await expectDrawerGaps(page, tradePanelDrawer);
  return tradePanelDrawer;
}

/** Drags the open drawer's handle horizontally by `deltaX`, negative to widen the drawer. */
async function dragResizeHandle(page: Page, deltaX: number): Promise<void> {
  const handleBox = await resizeHandle(page).boundingBox();
  if (!handleBox) {
    throw new Error('The resize handle has no layout box.');
  }
  const startX = handleBox.x + handleBox.width / 2;
  const centreY = handleBox.y + handleBox.height / 2;
  await page.mouse.move(startX, centreY);
  await page.mouse.down();
  await page.mouse.move(startX + deltaX, centreY, { steps: DRAG_STEPS });
  await page.mouse.up();
}

/** Opens the trade panel at the default width, drags its handle `WIDEN_BY_PX` wider, and returns it widened. */
async function widenTradePanel(page: Page): Promise<Locator> {
  const tradePanelDrawer = await openTradePanel(page);
  expect(await widthOf(tradePanelDrawer)).toBe(SIDE_DRAWER_DEFAULT_WIDTH_PX);
  await dragResizeHandle(page, -WIDEN_BY_PX);
  await expect.poll(() => widthOf(tradePanelDrawer)).toBe(WIDENED_WIDTH_PX);
  return tradePanelDrawer;
}

test('the strip offers both drawers and none is open initially', async ({ page }) => {
  const { pageErrors, consoleErrors } = await gotoWithStub(page);
  const tradePanelButton = stripButton(page, TRADE_PANEL_LABEL);
  const objectTreeButton = stripButton(page, OBJECT_TREE_LABEL);
  await expect(tradePanelButton).toBeVisible();
  await expect(objectTreeButton).toBeVisible();
  await expect(tradePanelButton).toHaveAttribute('aria-pressed', 'false');
  await expect(objectTreeButton).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator(TRADE_PANEL_DRAWER)).toBeHidden();
  await expect(page.locator(OBJECT_TREE_DRAWER)).toBeHidden();
  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test('the object tree button opens and closes the object tree drawer', async ({ page }) => {
  await gotoWithStub(page);
  const objectTreeButton = stripButton(page, OBJECT_TREE_LABEL);
  const objectTreeDrawer = page.locator(OBJECT_TREE_DRAWER);
  await objectTreeButton.click();
  await expect(objectTreeDrawer).toBeVisible();
  await expect(objectTreeDrawer.getByRole('heading', { name: OBJECT_TREE_LABEL })).toBeVisible();
  await expect(objectTreeButton).toHaveAttribute('aria-pressed', 'true');
  await objectTreeButton.click();
  await expect(objectTreeDrawer).toBeHidden();
  await expect(objectTreeButton).toHaveAttribute('aria-pressed', 'false');
});

test('opening one drawer closes the other', async ({ page }) => {
  await gotoWithStub(page);
  const tradePanelButton = stripButton(page, TRADE_PANEL_LABEL);
  const objectTreeButton = stripButton(page, OBJECT_TREE_LABEL);
  const tradePanelDrawer = page.locator(TRADE_PANEL_DRAWER);
  const objectTreeDrawer = page.locator(OBJECT_TREE_DRAWER);
  const topbarButton = page.getByRole('button', { name: 'Toggle trade panel' });

  await tradePanelButton.click();
  await expect(tradePanelDrawer).toBeVisible();
  await objectTreeButton.click();
  await expect(objectTreeDrawer).toBeVisible();
  await expect(tradePanelDrawer).toBeHidden();
  await expect(topbarButton).toHaveAttribute('aria-expanded', 'false');

  await tradePanelButton.click();
  await expect(tradePanelDrawer).toBeVisible();
  await expect(objectTreeDrawer).toBeHidden();
  await expect(objectTreeButton).toHaveAttribute('aria-pressed', 'false');
});

test('the strip and topbar trade panel buttons stay in sync', async ({ page }) => {
  await gotoWithStub(page);
  const tradePanelButton = stripButton(page, TRADE_PANEL_LABEL);
  const topbarButton = page.getByRole('button', { name: 'Toggle trade panel' });

  await tradePanelButton.click();
  await expect(tradePanelButton).toHaveAttribute('aria-pressed', 'true');
  await expect(topbarButton).toHaveAttribute('aria-expanded', 'true');

  await topbarButton.click();
  await expect(tradePanelButton).toHaveAttribute('aria-pressed', 'false');
  await expect(topbarButton).toHaveAttribute('aria-expanded', 'false');
});

test('the chart clears the strip when closed and the open drawer when open', async ({ page }) => {
  await gotoWithStub(page);
  await expect.poll(() => chartGapTo(page, page.locator(SIDE_DRAWER_STRIP))).toBeGreaterThan(0);

  await stripButton(page, OBJECT_TREE_LABEL).click();
  const objectTreeDrawer = page.locator(OBJECT_TREE_DRAWER);
  await expect(objectTreeDrawer).toBeVisible();
  await expect.poll(() => chartGapTo(page, objectTreeDrawer)).toBeGreaterThan(0);
});

test('the open trade panel stands off the strip by the drawer gap', async ({ page }) => {
  await gotoWithStub(page);
  await openTradePanel(page);
});

test('dragging the drawer edge left widens it and the chart follows', async ({ page }) => {
  await gotoWithStub(page);
  const tradePanelDrawer = await widenTradePanel(page);

  await expectDrawerGaps(page, tradePanelDrawer);
  await expect(resizeHandle(page)).toHaveAttribute('aria-valuenow', `${WIDENED_WIDTH_PX}`);
});

test('the chosen drawer width survives a reload', async ({ page }) => {
  await gotoWithStub(page);
  await widenTradePanel(page);
  expect(await readStoredJson(page, sideDrawerWidthKey)).toBe(WIDENED_WIDTH_PX);

  await page.reload();
  const reopenedDrawer = await openTradePanel(page);
  await expect.poll(() => widthOf(reopenedDrawer)).toBe(WIDENED_WIDTH_PX);
});

test('dragging the drawer edge right stops at the minimum width', async ({ page }) => {
  await gotoWithStub(page);
  const tradePanelDrawer = await openTradePanel(page);

  await dragResizeHandle(page, NARROW_TO_MINIMUM_BY_PX);

  await expect.poll(() => widthOf(tradePanelDrawer)).toBe(SIDE_DRAWER_MIN_WIDTH_PX);
});

test('dragging the drawer edge far left stops at the maximum width', async ({ page }) => {
  await gotoWithStub(page);
  const tradePanelDrawer = await openTradePanel(page);

  await dragResizeHandle(page, -FAR_PAST_MAXIMUM_BY_PX);

  await expect.poll(() => widthOf(tradePanelDrawer)).toBe(SIDE_DRAWER_MAX_WIDTH_PX);
  await expect(resizeHandle(page)).toHaveAttribute('aria-valuemax', `${SIDE_DRAWER_MAX_WIDTH_PX}`);
});

test('dragging past the close threshold closes the drawer and it reopens at the minimum width', async ({ page }) => {
  await gotoWithStub(page);
  const tradePanelDrawer = await openTradePanel(page);
  const tradePanelButton = stripButton(page, TRADE_PANEL_LABEL);

  await dragResizeHandle(page, NARROW_TO_CLOSE_BY_PX);

  await expect(tradePanelDrawer).toBeHidden();
  await expect(tradePanelButton).toHaveAttribute('aria-pressed', 'false');

  const reopenedDrawer = await openTradePanel(page);
  await expect.poll(() => widthOf(reopenedDrawer)).toBe(SIDE_DRAWER_MIN_WIDTH_PX);
});

test('every drawer opens at the shared width', async ({ page }) => {
  await gotoWithStub(page);
  await widenTradePanel(page);

  await stripButton(page, OBJECT_TREE_LABEL).click();
  const objectTreeDrawer = page.locator(OBJECT_TREE_DRAWER);
  await expect(objectTreeDrawer).toBeVisible();
  await expect.poll(() => widthOf(objectTreeDrawer)).toBe(WIDENED_WIDTH_PX);
});

test('the drawer edge resizes from the keyboard', async ({ page }) => {
  await gotoWithStub(page);
  const tradePanelDrawer = await openTradePanel(page);
  const handle = resizeHandle(page);

  await handle.focus();
  await handle.press('ArrowLeft');
  await expect.poll(() => widthOf(tradePanelDrawer)).toBe(WIDTH_AFTER_ONE_KEY_STEP_PX);
  await handle.press('ArrowLeft');
  await expect.poll(() => widthOf(tradePanelDrawer)).toBe(WIDTH_AFTER_TWO_KEY_STEPS_PX);
  await expect(handle).toHaveAttribute('aria-valuenow', `${WIDTH_AFTER_TWO_KEY_STEPS_PX}`);

  await handle.press('ArrowRight');
  await expect.poll(() => widthOf(tradePanelDrawer)).toBe(WIDTH_AFTER_ONE_KEY_STEP_PX);

  /* The second press would cross the default, which is also the minimum, so the drawer stays at the default. */
  await handle.press('ArrowRight');
  await handle.press('ArrowRight');
  await expect.poll(() => widthOf(tradePanelDrawer)).toBe(SIDE_DRAWER_DEFAULT_WIDTH_PX);
  await expect(handle).toHaveAttribute('aria-valuemin', `${SIDE_DRAWER_DEFAULT_WIDTH_PX}`);
});

test('a stored drawer width too wide for the window is clamped', async ({ page }) => {
  await seedStoredValue(page, sideDrawerWidthKey, OVERWIDE_STORED_JSON);
  await gotoWithStub(page);
  const tradePanelDrawer = await openTradePanel(page);

  await expect.poll(() => widthOf(tradePanelDrawer)).toBe(WIDEST_WIDTH_PX);
  await expect(resizeHandle(page)).toHaveAttribute('aria-valuemax', `${WIDEST_WIDTH_PX}`);
});

test('the drawer stops at a minimum width that fits the trade panel content', async ({ page }) => {
  await seedStoredValue(page, sideDrawerWidthKey, BELOW_MINIMUM_STORED_JSON);
  await gotoWithStub(page, { responses: { get_portfolio_snapshot: longIndexPortfolioSnapshot(SNAPSHOT_TIME_MS) } });
  const tradePanelDrawer = await openTradePanel(page);

  await expect.poll(() => widthOf(tradePanelDrawer)).toBe(SIDE_DRAWER_MIN_WIDTH_PX);
  const sizes = await contentVersusBoxWidth(tradePanelDrawer);
  expect(sizes.contentWidth).toBeLessThanOrEqual(sizes.boxWidth + 1);
});

test.describe('a window narrow enough for the open drawer to overlay the chart', () => {
  test.use({ viewport: { width: OVERLAY_VIEWPORT_WIDTH_PX, height: OVERLAY_VIEWPORT_HEIGHT_PX } });

  /* The overlay reserves no chart space, so the drawer keeps the default width and stops at its fixed
     maximum instead of at the chart-reserving bound, which would pin it to the minimum here. */
  test('the trade panel opens at the default width rather than the chart-reserving one', async ({ page }) => {
    await gotoWithStub(page);
    const tradePanelDrawer = await openDrawer(page, TRADE_PANEL_LABEL, TRADE_PANEL_DRAWER);

    await expect.poll(() => widthOf(tradePanelDrawer)).toBe(SIDE_DRAWER_DEFAULT_WIDTH_PX);
    await expect(resizeHandle(page)).toHaveAttribute('aria-valuemax', `${OVERLAY_WIDEST_WIDTH_PX}`);
  });
});
