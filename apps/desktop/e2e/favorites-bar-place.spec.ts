import { expect, test, type Locator, type Page } from '@playwright/test';
import { FAVORITE_BAR_POSITION_KEY } from '../src/features/tools/favorites/favoriteDrawingTools';
import { expectChartsDrawn, openTwoSymbolCharts } from './helpers/chartGridPage';
import {
  expectGroupHeadTool,
  favoriteToolButtons,
  favoritesBar,
  openToolFlyout,
  setToolStar,
} from './helpers/drawingToolsPage';
import { ready } from './helpers/fixedRangeProfilePage';
import { gotoWithStub } from './helpers/tauriStub';

/**
 * The place the favorites bar keeps: one bar of the starred drawing tools floats over the grid of every
 * open chart, is dragged across all of them at once, follows a window resize by staying at the grid's
 * corner, and gives way to the default place when an earlier version stored a spot outside the chart.
 */

/** The tool the cases star and press again from the bar, and the id its group head then carries. */
const TRENDLINE_LABEL = 'Trendline';
const TRENDLINE_TOOL_ID = 'trendline';

/** The place an earlier version of the app stored, outside a 1100x700 window's chart. */
const EARLIER_PLACE = { left: 1408, top: 475 };

/** How far below the grid's top edge the app starts the bar, as its default place puts it. */
const DEFAULT_BAR_TOP_PX = 56;

/** A pixel of slack for boxes fractional layout rounds differently on each edge. */
const ONE_PIXEL = 1;

/** Pointer moves of one drag: enough for the bar's handler to follow the pointer into its clamp. */
const DRAG_STEPS = 12;

/** How far past the grid's corner the case drags the bar, so only the clamp decides where it stops. */
const FAR_PAST_CORNER_PX = 300;

/** How far left of and above the bar's corner the chart menu opens, so that it must cover the bar. */
const MENU_OUTSIDE_BAR_PX = 20;

/** How far down the chart pane the plain click that activates the pane lands, well clear of the bar. */
const LOW_IN_PANE_SHARE = 0.85;

/** The three window footprints the bar is watched in: wide, then narrowed, then widened again. */
const WIDE_VIEWPORT = { width: 1600, height: 900 };
const NARROW_VIEWPORT = { width: 1100, height: 700 };
const WIDENED_VIEWPORT = { width: 1500, height: 850 };

/** A box in page pixels, as Playwright measures one. */
interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** A point in page pixels. */
interface Point {
  readonly x: number;
  readonly y: number;
}

/** The box of `target`, failing the test when the page has drawn none for it. */
async function boxOf(target: Locator, name: string): Promise<Box> {
  const box = await target.boundingBox();
  if (box === null) {
    throw new Error(`The page has no box for ${name}.`);
  }
  return box;
}

/** The x of a box's right edge. */
function rightOf(box: Box): number {
  return box.x + box.width;
}

/** The y of a box's bottom edge. */
function bottomOf(box: Box): number {
  return box.y + box.height;
}

/** The middle of a box. */
function centreOf(box: Box): Point {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** The chart grid the open charts share, which the favorites bar floats over. */
function chartGrid(page: Page): Locator {
  return page.locator('.chart-grid');
}

/** The bar's box beside `bound`'s, or null while the page has not drawn both. */
async function barAndBound(page: Page, bound: Locator): Promise<{ bar: Box; bound: Box } | null> {
  const [bar, frame] = await Promise.all([favoritesBar(page).boundingBox(), bound.boundingBox()]);
  if (bar === null || frame === null) {
    return null;
  }
  return { bar, bound: frame };
}

/** Whether `bar` lies inside `grid`, each edge allowed to miss by a pixel. */
function inside(bar: Box, grid: Box): boolean {
  return (
    bar.x >= grid.x - ONE_PIXEL &&
    bar.y >= grid.y - ONE_PIXEL &&
    rightOf(bar) <= rightOf(grid) + ONE_PIXEL &&
    bottomOf(bar) <= bottomOf(grid) + ONE_PIXEL
  );
}

/** Fails unless the bar lies inside the box it must stay within. */
function expectInside(bar: Box, grid: Box): void {
  expect(inside(bar, grid), 'The favorites bar lies outside the box it must stay within.').toBe(true);
}

/** Whether `bar` stands at `grid`'s right bottom corner, its edges within a pixel of the grid's. */
function standsAtCorner(bar: Box, grid: Box): boolean {
  return Math.abs(rightOf(bar) - rightOf(grid)) <= ONE_PIXEL && Math.abs(bottomOf(bar) - bottomOf(grid)) <= ONE_PIXEL;
}

/** Whether two boxes agree on every edge within a pixel. */
function sameBox(one: Box, other: Box): boolean {
  return (
    Math.abs(one.x - other.x) <= ONE_PIXEL &&
    Math.abs(one.y - other.y) <= ONE_PIXEL &&
    Math.abs(one.width - other.width) <= ONE_PIXEL &&
    Math.abs(one.height - other.height) <= ONE_PIXEL
  );
}

/** Whether the bar stands where the app starts it: centred across the grid, 56px below its top edge. */
function atDefaultPlace(bar: Box, grid: Box): boolean {
  return (
    Math.abs(centreOf(bar).x - centreOf(grid).x) <= ONE_PIXEL &&
    Math.abs(bar.y - (grid.y + DEFAULT_BAR_TOP_PX)) <= ONE_PIXEL
  );
}

/** The part of the page two boxes share, empty when they miss each other. */
function sharedBoxOf(one: Box, other: Box): Box {
  const x = Math.max(one.x, other.x);
  const y = Math.max(one.y, other.y);
  return {
    x,
    y,
    width: Math.max(0, Math.min(rightOf(one), rightOf(other)) - x),
    height: Math.max(0, Math.min(bottomOf(one), bottomOf(other)) - y),
  };
}

/** Whether two boxes share some area of the page. */
function overlaps(one: Box, other: Box): boolean {
  const shared = sharedBoxOf(one, other);
  return shared.width > 0 && shared.height > 0;
}

/** Where the page puts the topmost element of `point`, told as whether it belongs to the chart menu. */
function pointIsOverChartMenu(page: Page, point: Point): Promise<boolean> {
  return page.evaluate(({ x, y }) => {
    const element = document.elementFromPoint(x, y);
    return element !== null && element.closest('.chart-anchored-panel') !== null;
  }, point);
}

/** Stars the trend line from its flyout, closes the flyout and waits for the bar the star fills. */
async function starTrendline(page: Page): Promise<void> {
  const flyout = await openToolFlyout(page);
  await setToolStar(page, TRENDLINE_LABEL, true);
  await page.keyboard.press('Escape');
  await expect(flyout).toBeHidden();
  await expect(favoritesBar(page)).toBeVisible();
}

/** Drags the bar by its grip with real pointer events, so the pointer lands on `point`. */
async function dragBarTo(page: Page, point: Point): Promise<void> {
  const grip = page.getByRole('button', { name: 'Move favorites bar' });
  const from = centreOf(await boxOf(grip, 'the favorites bar grip'));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(point.x, point.y, { steps: DRAG_STEPS });
  await page.mouse.up();
}

/** Waits until the window has drawn its one chart. */
async function settleSingleChart(page: Page): Promise<void> {
  await ready(page);
  await expectChartsDrawn(page, 1);
}

/** Opens the stub window on its single chart and waits until that chart has drawn. */
async function openOneChart(page: Page): Promise<void> {
  await gotoWithStub(page);
  await settleSingleChart(page);
}

/** Waits until the bar stands at the grid's right bottom corner, where a drag past it leaves it. */
async function expectBarAtGridCorner(page: Page): Promise<void> {
  await expect
    .poll(async () => {
      const pair = await barAndBound(page, chartGrid(page));
      return pair !== null && standsAtCorner(pair.bar, pair.bound);
    })
    .toBe(true);
}

test('one bar serves every open chart and can be dragged from one to the other', async ({ page }) => {
  await openTwoSymbolCharts(page);
  await expectChartsDrawn(page, 2);
  await starTrendline(page);
  await expect(favoritesBar(page)).toHaveCount(1);

  const firstPane = page.locator('.chart-pane').nth(0);
  const secondPane = page.locator('.chart-pane').nth(1);
  await dragBarTo(page, centreOf(await boxOf(secondPane, 'the second chart pane')));
  await expect
    .poll(async () => {
      const pair = await barAndBound(page, secondPane);
      return pair !== null && inside(pair.bar, pair.bound);
    })
    .toBe(true);

  const placedBox = await boxOf(favoritesBar(page), 'the favorites bar');
  const paneBox = await boxOf(secondPane, 'the second chart pane');
  await page.mouse.click(paneBox.x + paneBox.width / 2, paneBox.y + paneBox.height * LOW_IN_PANE_SHARE);
  await expect(secondPane).toHaveClass(/chart-pane-active/);
  await expect(firstPane).not.toHaveClass(/chart-pane-active/);

  await expect(favoritesBar(page)).toHaveCount(1);
  expect(sameBox(await boxOf(favoritesBar(page), 'the favorites bar'), placedBox)).toBe(true);

  await expect(favoriteToolButtons(page)).toHaveCount(1);
  await favoriteToolButtons(page).click();
  await expectGroupHeadTool(page, TRENDLINE_LABEL, TRENDLINE_TOOL_ID);
});

test('the bar follows the window when it is resized and is found there after a reload', async ({ page }) => {
  await page.setViewportSize(WIDE_VIEWPORT);
  await openOneChart(page);
  await starTrendline(page);

  const grid = await boxOf(chartGrid(page), 'the chart grid');
  await dragBarTo(page, {
    x: rightOf(grid) + FAR_PAST_CORNER_PX,
    y: bottomOf(grid) + FAR_PAST_CORNER_PX,
  });
  await expectBarAtGridCorner(page);

  await page.setViewportSize(NARROW_VIEWPORT);
  await expectBarAtGridCorner(page);
  await expect(favoritesBar(page)).toBeVisible();
  expectInside(await boxOf(favoritesBar(page), 'the favorites bar'), await boxOf(chartGrid(page), 'the chart grid'));

  await page.setViewportSize(WIDENED_VIEWPORT);
  await expectBarAtGridCorner(page);

  await page.reload();
  await settleSingleChart(page);
  await expectBarAtGridCorner(page);
});

test('a place an earlier version stored outside the chart gives way to the default place', async ({ page }) => {
  await page.setViewportSize(NARROW_VIEWPORT);
  await page.addInitScript(
    (seed: { key: string; place: { left: number; top: number } }) => {
      localStorage.setItem(seed.key, JSON.stringify(seed.place));
    },
    { key: FAVORITE_BAR_POSITION_KEY, place: EARLIER_PLACE },
  );
  await openOneChart(page);
  await starTrendline(page);

  await expect
    .poll(async () => {
      const pair = await barAndBound(page, chartGrid(page));
      return pair !== null && atDefaultPlace(pair.bar, pair.bound);
    })
    .toBe(true);

  expectInside(await boxOf(favoritesBar(page), 'the favorites bar'), await boxOf(chartGrid(page), 'the chart grid'));
});

test('a chart menu opens over the bar', async ({ page }) => {
  await openOneChart(page);
  await starTrendline(page);

  const beforeDrag = await boxOf(favoritesBar(page), 'the favorites bar');
  await dragBarTo(page, centreOf(await boxOf(chartGrid(page), 'the chart grid')));
  await expect
    .poll(async () => {
      const bar = await favoritesBar(page).boundingBox();
      return bar !== null && !sameBox(bar, beforeDrag);
    })
    .toBe(true);

  const barBox = await boxOf(favoritesBar(page), 'the favorites bar');
  await page.mouse.click(barBox.x - MENU_OUTSIDE_BAR_PX, barBox.y - MENU_OUTSIDE_BAR_PX, { button: 'right' });
  const menu = page.locator('.chart-anchored-panel');
  await expect(menu).toBeVisible();
  const menuBox = await boxOf(menu, 'the chart menu');
  expect(overlaps(menuBox, barBox), 'The chart menu and the favorites bar share no area.').toBe(true);

  expect(await pointIsOverChartMenu(page, centreOf(sharedBoxOf(menuBox, barBox)))).toBe(true);
});
