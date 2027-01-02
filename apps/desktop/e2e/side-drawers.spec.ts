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
const TRADE_PANEL_HANDLE = 'Resize trade panel';
const OBJECT_TREE_HANDLE = 'Resize object tree';
const CHART_SECTION = '.chart-section';
const SIDE_DRAWER_STRIP = '.side-drawer-strip';
const TRADE_PANEL_DRAWER = 'aside.trade-panel';
const OBJECT_TREE_DRAWER = 'aside[aria-label="Object tree"]';

const VIEWPORT_WIDTH_PX = 1280;
const VIEWPORT_HEIGHT_PX = 800;
/** A window under the two-panel threshold: the companion overlays the chart here. */
const NARROW_TWO_PANEL_VIEWPORT_WIDTH_PX = 1000;
/* The narrow window of the smoke test's portfolio regression: at or under the stylesheet's overlay
   breakpoint, so both open drawers cover the chart instead of shrinking it. */
const OVERLAY_VIEWPORT_WIDTH_PX = 690;
const OVERLAY_VIEWPORT_HEIGHT_PX = 620;

/* Wide enough for the dashboard to shrink the chart beside an open drawer instead
   of overlaying it, so the geometry assertions below hold. */
test.use({ viewport: { width: VIEWPORT_WIDTH_PX, height: VIEWPORT_HEIGHT_PX } });

const DRAWER_TO_STRIP_GAP_PX = 8;
const CHART_TO_DRAWER_GAP_PX = 8;
const DRAWER_TO_DRAWER_GAP_PX = 8;
const GAP_TOLERANCE_PX = 0.5;

/** Width of the fixed strip the drawers stand off. */
const SIDE_DRAWER_STRIP_WIDTH_PX = 52;

/** A strip button by its accessible name: exact, so the topbar's "Toggle …" never matches. */
function stripButton(page: Page, name: string): Locator {
  return page.getByRole('button', { name, exact: true });
}

/** The open drawer's resize handle, named by its own place. */
function resizeHandle(page: Page, name: string): Locator {
  return page.getByRole('separator', { name });
}

/** The horizontal edges of `locator`; fails when the element has no layout box. */
async function horizontalEdges(locator: Locator): Promise<{ left: number; right: number }> {
  const box = await locator.boundingBox();
  if (!box) {
    throw new Error('The measured element has no layout box.');
  }
  return { left: box.x, right: box.x + box.width };
}

/** Gap between `left`'s right edge and `right`'s left edge; negative while they overlap. */
async function gapBetween(left: Locator, right: Locator): Promise<number> {
  const leftEdges = await horizontalEdges(left);
  const rightEdges = await horizontalEdges(right);
  return rightEdges.left - leftEdges.right;
}

/** Gap between the chart card's right edge and `neighbour`'s left edge; negative while they overlap. */
async function chartGapTo(page: Page, neighbour: Locator): Promise<number> {
  return gapBetween(page.locator(CHART_SECTION), neighbour);
}

function isWithinTolerance(actualGap: number, expectedGap: number): boolean {
  return Math.abs(actualGap - expectedGap) <= GAP_TOLERANCE_PX;
}

/** Waits until `left` and `right` stand `expectedGapPx` apart. */
async function expectGapBetween(left: Locator, right: Locator, expectedGapPx: number): Promise<void> {
  await expect.poll(async () => isWithinTolerance(await gapBetween(left, right), expectedGapPx)).toBe(true);
}

/** Right edge of the chart card while the dashboard clears one default-width panel and its gaps. */
function chartRightEdgeBesideOnePanel(viewportWidth: number): number {
  const reserved =
    SIDE_DRAWER_DEFAULT_WIDTH_PX + DRAWER_TO_STRIP_GAP_PX + CHART_TO_DRAWER_GAP_PX + SIDE_DRAWER_STRIP_WIDTH_PX;
  return viewportWidth - reserved;
}

const CHART_RIGHT_EDGE_BESIDE_ONE_PANEL_PX = chartRightEdgeBesideOnePanel(VIEWPORT_WIDTH_PX);
const CHART_RIGHT_EDGE_BESIDE_BOTH_PANELS_PX =
  CHART_RIGHT_EDGE_BESIDE_ONE_PANEL_PX - SIDE_DRAWER_DEFAULT_WIDTH_PX - DRAWER_TO_DRAWER_GAP_PX;

/** Drag distances: left widens the drawer, right narrows it. */
const WIDEN_BY_PX = 100;
/** A smaller widening, so each place's stored width is a number of its own. */
const WIDEN_TRADE_BY_PX = 60;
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
const WIDENED_TRADE_WIDTH_PX = SIDE_DRAWER_DEFAULT_WIDTH_PX + WIDEN_TRADE_BY_PX;
const WIDTH_AFTER_ONE_KEY_STEP_PX = SIDE_DRAWER_DEFAULT_WIDTH_PX + SIDE_DRAWER_KEYBOARD_STEP_PX;
const WIDTH_AFTER_TWO_KEY_STEPS_PX = SIDE_DRAWER_DEFAULT_WIDTH_PX + 2 * SIDE_DRAWER_KEYBOARD_STEP_PX;
/** A width no 1280px window can honour, stored as the raw JSON these tests seed. */
const OVERWIDE_STORED_JSON = '5000';
/** A width below the minimum, stored as the raw JSON these tests seed. */
const BELOW_MINIMUM_STORED_JSON = '100';
const WIDEST_WIDTH_PX = sideDrawerMaxWidth({
  place: 'trade',
  windowWidth: VIEWPORT_WIDTH_PX,
  otherPlaceWidth: null,
});
const OVERLAY_WIDEST_WIDTH_PX = sideDrawerMaxWidth({
  place: 'trade',
  windowWidth: OVERLAY_VIEWPORT_WIDTH_PX,
  otherPlaceWidth: null,
});

/** Any fixed instant will do: the trade panel only needs a captured snapshot to draw its rows. */
const SNAPSHOT_TIME_MS = 1_700_000_000_000;

/** Rendered width of `locator`, measured on the same layout box the gap helpers use. */
async function widthOf(locator: Locator): Promise<number> {
  const { left, right } = await horizontalEdges(locator);
  return right - left;
}

/** Right edge of the chart card: the dashboard's right padding is what moves it. */
async function chartRightEdge(page: Page): Promise<number> {
  const { right } = await horizontalEdges(page.locator(CHART_SECTION));
  return right;
}

/** Widths of `locator`'s content and of its box: the content clips sideways when it is the wider. */
async function contentVersusBoxWidth(locator: Locator): Promise<{ contentWidth: number; boxWidth: number }> {
  return locator.evaluate((element) => {
    const drawer = element as HTMLElement;
    return { contentWidth: drawer.scrollWidth, boxWidth: drawer.getBoundingClientRect().width };
  });
}

/** True when `top` is what the pointer meets at the centre of `bottom`: `top` covers it there. */
async function isTopmostAtCentreOf(top: Locator, bottom: Locator): Promise<boolean> {
  const box = await bottom.boundingBox();
  if (!box) {
    throw new Error('The measured element has no layout box.');
  }
  const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  return top.evaluate((element, point) => {
    const hit = document.elementFromPoint(point.x, point.y);
    return hit !== null && element.contains(hit);
  }, centre);
}

const RGB_COLOUR = /^rgba?\(([^)]*)\)$/;

/** Alpha channel of a computed `rgb(...)` or `rgba(...)` colour; the `rgb(...)` form is opaque. */
function colourAlpha(color: string): number {
  const match = RGB_COLOUR.exec(color.trim());
  if (!match) {
    throw new Error(`Not an rgb colour: ${color}`);
  }
  const channels = match[1].split(',').map((channel) => channel.trim());
  return channels.length === 3 ? 1 : Number(channels[3]);
}

/** Waits until `drawer` paints an opaque surface, so nothing behind it shows through. */
async function expectOpaqueBackground(drawer: Locator): Promise<void> {
  await expect
    .poll(async () => colourAlpha(await drawer.evaluate((element) => getComputedStyle(element).backgroundColor)))
    .toBe(1);
}

/** Opens the drawer named `name` through its strip button and waits until it is visible. */
async function openDrawer(page: Page, name: string, drawerSelector: string): Promise<Locator> {
  await stripButton(page, name).click();
  const drawer = page.locator(drawerSelector);
  await expect(drawer).toBeVisible();
  return drawer;
}

/** Waits until the drawer stands its two gaps off the strip and off the chart card beside it. */
async function expectDrawerGaps(page: Page, drawer: Locator): Promise<void> {
  await expectGapBetween(drawer, page.locator(SIDE_DRAWER_STRIP), DRAWER_TO_STRIP_GAP_PX);
  await expect.poll(async () => isWithinTolerance(await chartGapTo(page, drawer), CHART_TO_DRAWER_GAP_PX)).toBe(true);
}

/** Opens the trade panel and waits until it has settled in place. */
async function openTradePanel(page: Page): Promise<Locator> {
  const tradePanelDrawer = await openDrawer(page, TRADE_PANEL_LABEL, TRADE_PANEL_DRAWER);
  await expectDrawerGaps(page, tradePanelDrawer);
  return tradePanelDrawer;
}

/** Both open drawers beside the chart card they stand next to. */
interface OpenPanels {
  readonly chart: Locator;
  readonly tradePanelDrawer: Locator;
  readonly objectTreeDrawer: Locator;
}

/** Opens both places and returns the chart card the two panels stand beside. */
async function openBothPanels(page: Page): Promise<OpenPanels> {
  const chart = page.locator(CHART_SECTION);
  const tradePanelDrawer = await openTradePanel(page);
  const objectTreeDrawer = await openDrawer(page, OBJECT_TREE_LABEL, OBJECT_TREE_DRAWER);
  return { chart, tradePanelDrawer, objectTreeDrawer };
}

/** Drags the handle named `handleName` horizontally by `deltaX`, negative to widen its panel. */
async function dragResizeHandle(page: Page, handleName: string, deltaX: number): Promise<void> {
  const handleBox = await resizeHandle(page, handleName).boundingBox();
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
  await dragResizeHandle(page, TRADE_PANEL_HANDLE, -WIDEN_BY_PX);
  await expect.poll(() => widthOf(tradePanelDrawer)).toBe(WIDENED_WIDTH_PX);
  return tradePanelDrawer;
}

/** Widens the companion place from the strip and then the trade panel, leaving the trade panel open. */
async function widenBothPlaces(page: Page): Promise<void> {
  const objectTreeDrawer = await openDrawer(page, OBJECT_TREE_LABEL, OBJECT_TREE_DRAWER);
  await dragResizeHandle(page, OBJECT_TREE_HANDLE, -WIDEN_BY_PX);
  await expect.poll(() => widthOf(objectTreeDrawer)).toBe(WIDENED_WIDTH_PX);
  await stripButton(page, OBJECT_TREE_LABEL).click();
  await expect(objectTreeDrawer).toBeHidden();

  const tradePanelDrawer = await openTradePanel(page);
  await dragResizeHandle(page, TRADE_PANEL_HANDLE, -WIDEN_TRADE_BY_PX);
  await expect.poll(() => widthOf(tradePanelDrawer)).toBe(WIDENED_TRADE_WIDTH_PX);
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

test('both panels stay open beside the chart, the companion left of the trade panel', async ({ page }) => {
  await gotoWithStub(page);
  const { chart, tradePanelDrawer, objectTreeDrawer } = await openBothPanels(page);

  await expect(tradePanelDrawer).toBeVisible();
  await expect(stripButton(page, TRADE_PANEL_LABEL)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Toggle trade panel' })).toHaveAttribute('aria-expanded', 'true');
  await expect.poll(() => chartRightEdge(page)).toBe(CHART_RIGHT_EDGE_BESIDE_BOTH_PANELS_PX);
  await expectGapBetween(chart, objectTreeDrawer, CHART_TO_DRAWER_GAP_PX);
  await expectGapBetween(objectTreeDrawer, tradePanelDrawer, DRAWER_TO_DRAWER_GAP_PX);
  await expectGapBetween(tradePanelDrawer, page.locator(SIDE_DRAWER_STRIP), DRAWER_TO_STRIP_GAP_PX);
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

  const objectTreeDrawer = await openDrawer(page, OBJECT_TREE_LABEL, OBJECT_TREE_DRAWER);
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
  await expect(resizeHandle(page, TRADE_PANEL_HANDLE)).toHaveAttribute('aria-valuenow', `${WIDENED_WIDTH_PX}`);
});

test('the chosen drawer width survives a reload', async ({ page }) => {
  await gotoWithStub(page);
  await widenTradePanel(page);
  expect(await readStoredJson(page, sideDrawerWidthKey('trade'))).toBe(WIDENED_WIDTH_PX);

  await page.reload();
  const reopenedDrawer = page.locator(TRADE_PANEL_DRAWER);
  await expect(reopenedDrawer).toBeVisible();
  await expect.poll(() => widthOf(reopenedDrawer)).toBe(WIDENED_WIDTH_PX);
});

test('dragging the drawer edge right stops at the minimum width', async ({ page }) => {
  await gotoWithStub(page);
  const tradePanelDrawer = await openTradePanel(page);

  await dragResizeHandle(page, TRADE_PANEL_HANDLE, NARROW_TO_MINIMUM_BY_PX);

  await expect.poll(() => widthOf(tradePanelDrawer)).toBe(SIDE_DRAWER_MIN_WIDTH_PX);
});

test('dragging the drawer edge far left stops at the maximum width', async ({ page }) => {
  await gotoWithStub(page);
  const tradePanelDrawer = await openTradePanel(page);

  await dragResizeHandle(page, TRADE_PANEL_HANDLE, -FAR_PAST_MAXIMUM_BY_PX);

  await expect.poll(() => widthOf(tradePanelDrawer)).toBe(SIDE_DRAWER_MAX_WIDTH_PX);
  await expect(resizeHandle(page, TRADE_PANEL_HANDLE)).toHaveAttribute('aria-valuemax', `${SIDE_DRAWER_MAX_WIDTH_PX}`);
});

test('dragging past the close threshold closes the drawer and it reopens at the minimum width', async ({ page }) => {
  await gotoWithStub(page);
  const tradePanelDrawer = await openTradePanel(page);
  const tradePanelButton = stripButton(page, TRADE_PANEL_LABEL);

  await dragResizeHandle(page, TRADE_PANEL_HANDLE, NARROW_TO_CLOSE_BY_PX);

  await expect(tradePanelDrawer).toBeHidden();
  await expect(tradePanelButton).toHaveAttribute('aria-pressed', 'false');

  const reopenedDrawer = await openTradePanel(page);
  await expect.poll(() => widthOf(reopenedDrawer)).toBe(SIDE_DRAWER_MIN_WIDTH_PX);
});

test('widening one place keeps the other place width as it was stored', async ({ page }) => {
  await gotoWithStub(page);
  await widenBothPlaces(page);

  expect(await readStoredJson(page, sideDrawerWidthKey('trade'))).toBe(WIDENED_TRADE_WIDTH_PX);
  expect(await readStoredJson(page, sideDrawerWidthKey('companion'))).toBe(WIDENED_WIDTH_PX);
});

test('closing either panel gives its width back to the chart', async ({ page }) => {
  await gotoWithStub(page);
  const { chart, tradePanelDrawer, objectTreeDrawer } = await openBothPanels(page);
  await expect.poll(() => chartRightEdge(page)).toBe(CHART_RIGHT_EDGE_BESIDE_BOTH_PANELS_PX);

  await stripButton(page, TRADE_PANEL_LABEL).click();
  await expect(tradePanelDrawer).toBeHidden();
  await expect.poll(() => chartRightEdge(page)).toBe(CHART_RIGHT_EDGE_BESIDE_ONE_PANEL_PX);
  await expectGapBetween(chart, objectTreeDrawer, CHART_TO_DRAWER_GAP_PX);

  await stripButton(page, TRADE_PANEL_LABEL).click();
  await expect.poll(() => chartRightEdge(page)).toBe(CHART_RIGHT_EDGE_BESIDE_BOTH_PANELS_PX);
  await stripButton(page, OBJECT_TREE_LABEL).click();
  await expect(objectTreeDrawer).toBeHidden();
  await expect.poll(() => chartRightEdge(page)).toBe(CHART_RIGHT_EDGE_BESIDE_ONE_PANEL_PX);
  await expectGapBetween(chart, page.locator(TRADE_PANEL_DRAWER), CHART_TO_DRAWER_GAP_PX);
});

test('both places keep their own width across a reload', async ({ page }) => {
  await gotoWithStub(page);
  await widenBothPlaces(page);

  await page.reload();

  const reopenedTrade = page.locator(TRADE_PANEL_DRAWER);
  await expect(reopenedTrade).toBeVisible();
  await expect.poll(() => widthOf(reopenedTrade)).toBe(WIDENED_TRADE_WIDTH_PX);
  await stripButton(page, TRADE_PANEL_LABEL).click();
  await expect(reopenedTrade).toBeHidden();

  const reopenedTree = await openDrawer(page, OBJECT_TREE_LABEL, OBJECT_TREE_DRAWER);
  await expect.poll(() => widthOf(reopenedTree)).toBe(WIDENED_WIDTH_PX);
});

test('the drawer edge resizes from the keyboard', async ({ page }) => {
  await gotoWithStub(page);
  const tradePanelDrawer = await openTradePanel(page);
  const handle = resizeHandle(page, TRADE_PANEL_HANDLE);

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
  await seedStoredValue(page, sideDrawerWidthKey('trade'), OVERWIDE_STORED_JSON);
  await gotoWithStub(page);
  const tradePanelDrawer = await openTradePanel(page);

  await expect.poll(() => widthOf(tradePanelDrawer)).toBe(WIDEST_WIDTH_PX);
  await expect(resizeHandle(page, TRADE_PANEL_HANDLE)).toHaveAttribute('aria-valuemax', `${WIDEST_WIDTH_PX}`);
});

test('the drawer stops at a minimum width that fits the trade panel content', async ({ page }) => {
  await seedStoredValue(page, sideDrawerWidthKey('trade'), BELOW_MINIMUM_STORED_JSON);
  await gotoWithStub(page, { responses: { get_portfolio_snapshot: longIndexPortfolioSnapshot(SNAPSHOT_TIME_MS) } });
  const tradePanelDrawer = await openTradePanel(page);

  await expect.poll(() => widthOf(tradePanelDrawer)).toBe(SIDE_DRAWER_MIN_WIDTH_PX);
  const sizes = await contentVersusBoxWidth(tradePanelDrawer);
  expect(sizes.contentWidth).toBeLessThanOrEqual(sizes.boxWidth + 1);
});

test.describe('a window too narrow for both panels beside the chart', () => {
  test.use({ viewport: { width: NARROW_TWO_PANEL_VIEWPORT_WIDTH_PX, height: VIEWPORT_HEIGHT_PX } });

  /* The companion stands beside the trade panel over the chart, which keeps the room it has alone. */
  test('the companion overlays the chart while the trade panel keeps its gap to it', async ({ page }) => {
    await gotoWithStub(page);
    const chart = page.locator(CHART_SECTION);
    await openTradePanel(page);
    const objectTreeDrawer = await openDrawer(page, OBJECT_TREE_LABEL, OBJECT_TREE_DRAWER);
    const tradePanelDrawer = page.locator(TRADE_PANEL_DRAWER);

    const onePanelRightEdge = chartRightEdgeBesideOnePanel(NARROW_TWO_PANEL_VIEWPORT_WIDTH_PX);
    await expect.poll(() => chartRightEdge(page)).toBe(onePanelRightEdge);
    await expectGapBetween(chart, tradePanelDrawer, CHART_TO_DRAWER_GAP_PX);
    await expectOpaqueBackground(objectTreeDrawer);
    await expectGapBetween(objectTreeDrawer, tradePanelDrawer, DRAWER_TO_DRAWER_GAP_PX);
    await expect.poll(async () => (await gapBetween(chart, objectTreeDrawer)) < 0).toBe(true);
  });
});

test.describe('a window narrow enough for the open drawer to overlay the chart', () => {
  test.use({ viewport: { width: OVERLAY_VIEWPORT_WIDTH_PX, height: OVERLAY_VIEWPORT_HEIGHT_PX } });

  /* The overlay reserves no chart space, so the drawer keeps the default width and stops at its fixed
     maximum instead of at the chart-reserving bound, which would pin it to the minimum here. */
  test('the trade panel opens at the default width rather than the chart-reserving one', async ({ page }) => {
    await gotoWithStub(page);
    const tradePanelDrawer = await openDrawer(page, TRADE_PANEL_LABEL, TRADE_PANEL_DRAWER);

    await expect.poll(() => widthOf(tradePanelDrawer)).toBe(SIDE_DRAWER_DEFAULT_WIDTH_PX);
    await expect(resizeHandle(page, TRADE_PANEL_HANDLE)).toHaveAttribute('aria-valuemax', `${OVERLAY_WIDEST_WIDTH_PX}`);
  });

  /* Both places stand at the strip here, the companion on top of the trade panel. */
  test('both panels open at the strip and closing the companion shows the trade panel', async ({ page }) => {
    await gotoWithStub(page);
    const tradePanelDrawer = await openDrawer(page, TRADE_PANEL_LABEL, TRADE_PANEL_DRAWER);
    const objectTreeDrawer = await openDrawer(page, OBJECT_TREE_LABEL, OBJECT_TREE_DRAWER);

    await expect(tradePanelDrawer).toBeVisible();
    await expectGapBetween(tradePanelDrawer, page.locator(SIDE_DRAWER_STRIP), DRAWER_TO_STRIP_GAP_PX);
    await expectGapBetween(objectTreeDrawer, page.locator(SIDE_DRAWER_STRIP), DRAWER_TO_STRIP_GAP_PX);
    await expectOpaqueBackground(objectTreeDrawer);
    await expect.poll(() => isTopmostAtCentreOf(objectTreeDrawer, tradePanelDrawer)).toBe(true);

    await stripButton(page, OBJECT_TREE_LABEL).click();

    await expect(objectTreeDrawer).toBeHidden();
    await expect(tradePanelDrawer).toBeVisible();
    await expect.poll(() => isTopmostAtCentreOf(tradePanelDrawer, tradePanelDrawer)).toBe(true);
  });
});
