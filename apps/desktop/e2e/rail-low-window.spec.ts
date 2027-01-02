import { expect, test, type Locator, type Page } from '@playwright/test';
import { openDeskOnChart, openRailMenu, railHead, type RailSwitch } from './helpers/railModeSwitchPage';

/** The remove entry's group id and name, whose menu the low-window cases keep inside the window. */
const REMOVE_SWITCH: RailSwitch = { groupId: 'remove', label: 'Remove objects' };

/** The windows whose height must leave the rail's last button and the remove menu's rows inside the window. */
const LOW_WINDOWS = [
  { width: 1280, height: 720 },
  { width: 1280, height: 600 },
] as const;

/** The height the drawer strip's buttons keep outside the rail, whose buttons shrink in low windows. */
const DRAWER_STRIP_BUTTON_HEIGHT_PX = 40;

/** The Trade panel, Watchlist and Object tree buttons the right side's drawer strip carries. */
const DRAWER_STRIP_BUTTON_COUNT = 3;

/** The low window whose height must leave the drawer strip's buttons at their full height. */
const DRAWER_STRIP_WINDOW = LOW_WINDOWS[0];

/** Every button sharing the rail's button class, minus the ones inside the fixed rail itself. */
const DRAWER_STRIP_BUTTON_XPATH =
  '//*[contains(concat(" ", normalize-space(@class), " "), " tool-rail-btn ") ' +
  'and not(ancestor::*[contains(concat(" ", normalize-space(@class), " "), " tool-rail ")])]';

/** The window height where the menu has room to stay at its stylesheet position above its head button. */
const TALL_WINDOW_HEIGHT = 900;

/** How far above its head button the unfitted menu's top sits, as the rail stylesheet places it. */
const MENU_TOP_ABOVE_HEAD_PX = 4;

/** The element's laid-out box in the window, which a missing box cannot answer. */
async function elementBounds(locator: Locator): Promise<{
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}> {
  const box = await locator.boundingBox();
  if (box === null) {
    throw new Error('Expected the element to be laid out');
  }
  return { left: box.x, top: box.y, right: box.x + box.width, bottom: box.y + box.height };
}

/** Asserts that every edge of the element lies inside the window of the given size. */
async function expectInsideWindow(
  locator: Locator,
  viewport: { readonly width: number; readonly height: number },
): Promise<void> {
  const bounds = await elementBounds(locator);
  expect(bounds.left).toBeGreaterThanOrEqual(0);
  expect(bounds.top).toBeGreaterThanOrEqual(0);
  expect(bounds.right).toBeLessThanOrEqual(viewport.width);
  expect(bounds.bottom).toBeLessThanOrEqual(viewport.height);
}

/** The drawer strip's buttons, which sit outside the fixed rail and share its button styling. */
function drawerStripButtons(page: Page): Locator {
  return page.locator(`xpath=${DRAWER_STRIP_BUTTON_XPATH}`);
}

for (const windowSize of LOW_WINDOWS) {
  test(`the rail's last button and the remove menu's rows fit a ${windowSize.height}px-high window`, async ({
    page,
  }) => {
    await page.setViewportSize(windowSize);
    await openDeskOnChart(page);
    const lastRailButton = page.locator('.tool-rail .tool-rail-btn').last();
    await expect(lastRailButton).toBeVisible();
    await expectInsideWindow(lastRailButton, windowSize);

    const menu = await openRailMenu(page, REMOVE_SWITCH);
    const rows = menu.locator('.tool-flyout-row');
    await expect(rows.first()).toBeVisible();
    for (const row of await rows.all()) {
      await expectInsideWindow(row, windowSize);
    }
  });
}

test('a tall window leaves the remove menu four pixels above its head button', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: TALL_WINDOW_HEIGHT });
  await openDeskOnChart(page);
  const head = railHead(page, REMOVE_SWITCH);
  const menu = await openRailMenu(page, REMOVE_SWITCH);
  const headBounds = await elementBounds(head);
  const menuBounds = await elementBounds(menu);
  expect(menuBounds.top).toBeCloseTo(headBounds.top - MENU_TOP_ABOVE_HEAD_PX, 0);
});

test('the drawer strip keeps its buttons 40px high in a 720px-high window', async ({ page }) => {
  await page.setViewportSize(DRAWER_STRIP_WINDOW);
  await openDeskOnChart(page);
  const buttons = drawerStripButtons(page);
  await expect(buttons).toHaveCount(DRAWER_STRIP_BUTTON_COUNT);
  await expect(buttons.first()).toBeVisible();
  for (const button of await buttons.all()) {
    const bounds = await elementBounds(button);
    expect(bounds.bottom - bounds.top).toBe(DRAWER_STRIP_BUTTON_HEIGHT_PX);
  }
});
