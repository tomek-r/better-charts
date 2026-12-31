import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectChartsDrawn } from './helpers/chartGridPage';
import { chartSettingsDialog } from './helpers/chartSettingsDialog';
import { savedGroupOf } from './helpers/savedChartGroups';
import { expectNoErrors, gotoWithStub, STUB_CHART_ID } from './helpers/tauriStub';

/** The layout the window draws four charts in, two by two. */
const FOUR_CHART_LAYOUT_ID = 'rows-2-2';
/** A window short enough for four charts to be shorter than the menu hanging in one of them. */
const VIEWPORT = { width: 1280, height: 560 };
const CHART_COUNT = 4;
const FIRST_PANE_INDEX = 0;
const SECOND_PANE_INDEX = 1;
const GEAR_NAME = 'Chart settings';
const SCALES_AND_LINES_MENU_NAME = 'Scales and lines';
const LABELS_MENU_NAME = 'Labels';
const LINES_MENU_NAME = 'Lines';
const MORE_SETTINGS_ROW_NAME = 'More settings';
const COUNTDOWN_ROW_NAME = 'Countdown to bar close';
const LAST_PRICE_LINE_ROW_NAME = 'Last price line';
const PANE_CLOSE_SELECTOR = '.chart-pane-close';
const FRAME_SELECTOR = '.chart-frame';
const SEPARATOR_SELECTOR = '.chart-context-menu-separator';
const SEPARATOR_HEIGHT = 1;
/** One wheel step past the menu's own height, so one step reaches its last row. */
const WHEEL_STEP = 600;
/** Boxes carry sub-pixel parts the browser may round; this keeps their comparison honest. */
const BOX_TOLERANCE = 1;

/** A rectangle the browser laid an element out in, in the page's pixels. */
interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

type CollectedErrors = Awaited<ReturnType<typeof gotoWithStub>>;

/** The pane holding the chart at `index`, in the order the window lays the charts out. */
function paneAt(page: Page, index: number): Locator {
  return page.locator('.chart-pane').nth(index);
}

/** The Scales and lines menu the gear opens, wherever the window hangs it. */
function scalesAndLinesMenu(page: Page): Locator {
  return page.getByRole('menu', { name: SCALES_AND_LINES_MENU_NAME, exact: true });
}

/** The box `locator` occupies on the page; fails when the element is gone or has no box. */
async function boxOf(locator: Locator, description: string): Promise<Box> {
  const box = await locator.boundingBox();
  if (box === null) {
    throw new Error(`The ${description} has no box.`);
  }
  return box;
}

/** Fails unless `inner` lies wholly inside `outer`, up to the pixel a box may be rounded by. */
function expectBoxInside(inner: Box, outer: Box): void {
  expect(inner.x).toBeGreaterThanOrEqual(outer.x - BOX_TOLERANCE);
  expect(inner.y).toBeGreaterThanOrEqual(outer.y - BOX_TOLERANCE);
  expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width + BOX_TOLERANCE);
  expect(inner.y + inner.height).toBeLessThanOrEqual(outer.y + outer.height + BOX_TOLERANCE);
}

/** Opens the four-chart layout in the short window and returns the errors the stub collected. */
async function openShortChartLayout(page: Page): Promise<CollectedErrors> {
  await page.setViewportSize(VIEWPORT);
  const errors = await gotoWithStub(page, {
    chartGroups: [
      savedGroupOf({
        layoutId: FOUR_CHART_LAYOUT_ID,
        charts: [STUB_CHART_ID],
        activeChartId: STUB_CHART_ID,
      }),
    ],
  });
  await expectChartsDrawn(page, CHART_COUNT);
  return errors;
}

/** Opens the Scales and lines menu of the chart at `paneIndex` and returns it. */
async function openPaneMenu(page: Page, paneIndex: number): Promise<Locator> {
  await paneAt(page, paneIndex).getByRole('button', { name: GEAR_NAME, exact: true }).click();
  const menu = scalesAndLinesMenu(page);
  await expect(menu).toBeVisible();
  return menu;
}

/** Opens the layout and the first pane's menu, which is taller than the chart it hangs in. */
async function openMenuTallerThanChart(page: Page): Promise<{ menu: Locator; errors: CollectedErrors }> {
  const errors = await openShortChartLayout(page);
  const menu = await openPaneMenu(page, FIRST_PANE_INDEX);
  return { menu, errors };
}

/** Turns the wheel over `menu` and waits until the menu has scrolled away from its first row. */
async function wheelOverMenu(page: Page, menu: Locator): Promise<void> {
  const box = await boxOf(menu, 'menu');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, WHEEL_STEP);
  await expect.poll(() => menu.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
}

test('a menu taller than its chart stays inside it and scrolls to its last row', async ({ page }) => {
  const { menu, errors } = await openMenuTallerThanChart(page);

  const metrics = await menu.evaluate((element) => ({
    scrollHeight: element.scrollHeight,
    clientHeight: element.clientHeight,
  }));
  expect(metrics.scrollHeight).toBeGreaterThan(metrics.clientHeight);

  const menuBox = await boxOf(menu, 'menu');
  expectBoxInside(menuBox, await boxOf(paneAt(page, FIRST_PANE_INDEX).locator(FRAME_SELECTOR), 'chart frame'));

  const separatorHeights = await menu
    .locator(SEPARATOR_SELECTOR)
    .evaluateAll((separators) => separators.map((separator) => separator.getBoundingClientRect().height));
  expect(separatorHeights.length).toBeGreaterThan(0);
  for (const height of separatorHeights) {
    expect(height).toBeCloseTo(SEPARATOR_HEIGHT, 1);
  }

  await wheelOverMenu(page, menu);

  const moreSettings = menu.getByRole('menuitem', { name: MORE_SETTINGS_ROW_NAME, exact: true });
  expectBoxInside(await boxOf(moreSettings, 'More settings row'), menuBox);
  await moreSettings.click();
  await expect(chartSettingsDialog(page)).toBeVisible();

  expectNoErrors(errors);
});

test('a submenu of a scrolled menu is not cut off by it', async ({ page }) => {
  const { menu, errors } = await openMenuTallerThanChart(page);
  await wheelOverMenu(page, menu);

  await menu.getByRole('menuitem', { name: LABELS_MENU_NAME, exact: true }).click();
  const submenu = page.getByRole('menu', { name: LABELS_MENU_NAME, exact: true });
  await expect(submenu).toBeVisible();

  const countdownRow = submenu.getByRole('menuitemcheckbox', { name: COUNTDOWN_ROW_NAME, exact: true });
  await expect(countdownRow).toBeVisible();

  const rowBox = await boxOf(countdownRow, 'Countdown to bar close row');
  const topmostRowText = await page.evaluate(
    ({ x, y }) => document.elementFromPoint(x, y)?.closest('[role="menuitemcheckbox"]')?.textContent ?? null,
    { x: rowBox.x + rowBox.width / 2, y: rowBox.y + rowBox.height / 2 },
  );
  expect(topmostRowText).toContain(COUNTDOWN_ROW_NAME);

  expectNoErrors(errors);
});

test('a submenu of a scrolled menu hangs from the panel, clear of the menu scroll', async ({ page }) => {
  const { menu, errors } = await openMenuTallerThanChart(page);
  await wheelOverMenu(page, menu);

  await menu.getByRole('menuitem', { name: LINES_MENU_NAME, exact: true }).hover();
  const submenu = page.getByRole('menu', { name: LINES_MENU_NAME, exact: true });
  await expect(submenu).toBeVisible();

  const submenuBox = await boxOf(submenu, 'Lines submenu');
  expectBoxInside(submenuBox, await boxOf(paneAt(page, FIRST_PANE_INDEX).locator(FRAME_SELECTOR), 'chart frame'));

  // Nothing between the submenu and the chart frame may scroll its overflow, or it would cut the submenu off.
  const scrollingAncestors = await submenu.evaluate((element, frameSelector) => {
    const scrollOverflows: string[] = [];
    let ancestor = element.parentElement;
    while (ancestor !== null && !ancestor.matches(frameSelector)) {
      const overflowY = getComputedStyle(ancestor).overflowY;
      if (overflowY !== 'visible') {
        scrollOverflows.push(overflowY);
      }
      ancestor = ancestor.parentElement;
    }
    return scrollOverflows;
  }, FRAME_SELECTOR);
  expect(scrollingAncestors).toEqual([]);

  await submenu.getByRole('menuitemcheckbox', { name: LAST_PRICE_LINE_ROW_NAME, exact: true }).hover();
  await expect(submenu).toBeVisible();

  expectNoErrors(errors);
});

test('the close button of the chart steps aside while a menu is open', async ({ page }) => {
  const errors = await openShortChartLayout(page);
  const firstPaneClose = paneAt(page, FIRST_PANE_INDEX).locator(PANE_CLOSE_SELECTOR);
  const secondPaneClose = paneAt(page, SECOND_PANE_INDEX).locator(PANE_CLOSE_SELECTOR);

  await expect(firstPaneClose).toBeVisible();
  await expect(secondPaneClose).toBeVisible();

  await openPaneMenu(page, FIRST_PANE_INDEX);
  await expect(firstPaneClose).toBeHidden();
  await expect(secondPaneClose).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(firstPaneClose).toBeVisible();

  expectNoErrors(errors);
});
