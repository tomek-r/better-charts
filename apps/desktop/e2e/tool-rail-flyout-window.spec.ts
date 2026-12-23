import { expect, test, type Locator, type Page } from '@playwright/test';
import { ready } from './helpers/fixedRangeProfilePage';
import { gotoWithStub } from './helpers/tauriStub';

/**
 * The Text and notes menu of the tool rail, the longest menu the rail opens: in a window too short to
 * hold all of it the menu rises so that its last row, Flag mark, stays inside the window, and in a window
 * with room to spare it keeps the place its group gives it, 4 px above the group.
 */

/** The group whose menu the cases open, and the name that group gives its menu. */
const TEXT_NOTES_GROUP = 'text-notes';
const TEXT_NOTES_MENU_LABEL = 'Text and notes';

/** The menu's last row: the row a menu running off the window's bottom loses. */
const LAST_ROW_LABEL = 'Flag mark';

/** The gap the menu keeps from the window's edges, in CSS px. */
const WINDOW_MARGIN_PX = 8;

/** How far the menu hangs above its group, from the `top` the menu's stylesheet gives it, in CSS px. */
const MENU_ABOVE_GROUP_PX = 4;

/** The short window whose bottom the menu would otherwise run off, in CSS px. */
const SHORT_WINDOW = { width: 1280, height: 720 };

/** The window with room for the whole menu, in CSS px. */
const TALL_WINDOW = { width: 1280, height: 1000 };

test.use({ viewport: SHORT_WINDOW });

/** The box a locator covers, in viewport CSS px. */
interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** The box of a locator the case has already seen, failing the case when it covers none. */
async function boxOf(locator: Locator, name: string): Promise<Box> {
  const box = await locator.boundingBox();
  if (box === null) {
    throw new Error(`${name} has no box to measure.`);
  }
  return box;
}

/** The rail group that opens the Text and notes menu. */
function textNotesGroup(page: Page): Locator {
  return page.locator(`[data-tool-group="${TEXT_NOTES_GROUP}"]`);
}

/** The button the rail group shows to open its menu while the pointer rests over the group. */
const OPEN_MENU_BUTTON_LABEL = 'Open text and notes';

/**
 * Opens the Text and notes menu the way the rail shows it: the pointer rests over the group's button,
 * whose name is the menu's, then the button the group shows is clicked, which leaves the menu open for
 * its rows to be read, and answers the menu.
 */
async function openTextNotesMenu(page: Page): Promise<Locator> {
  await page.locator(`.tool-rail button[aria-label="${TEXT_NOTES_MENU_LABEL}"]`).first().hover();
  await page.locator(`button[aria-label="${OPEN_MENU_BUTTON_LABEL}"]`).click();
  const menu = page.getByRole('menu', { name: TEXT_NOTES_MENU_LABEL });
  await expect(menu).toBeVisible();
  return menu;
}

test('at 720 px high the menu rises so its last row stays inside the window', async ({ page }) => {
  await gotoWithStub(page);
  await ready(page);
  const menu = await openTextNotesMenu(page);
  const lastRow = menu.getByRole('menuitemradio', { name: LAST_ROW_LABEL });

  await expect(lastRow).toBeInViewport();
  const lastRowBox = await boxOf(lastRow, 'The Flag mark row');
  expect(lastRowBox.y + lastRowBox.height).toBeLessThanOrEqual(SHORT_WINDOW.height - WINDOW_MARGIN_PX);
  const menuBox = await boxOf(menu, 'The Text and notes menu');
  expect(menuBox.y).toBeGreaterThanOrEqual(WINDOW_MARGIN_PX);
  expect(menuBox.y + menuBox.height).toBeLessThanOrEqual(SHORT_WINDOW.height - WINDOW_MARGIN_PX);
});

test('at 1000 px high the menu stands 4 px above its group', async ({ page }) => {
  await page.setViewportSize(TALL_WINDOW);
  await gotoWithStub(page);
  await ready(page);
  const menu = await openTextNotesMenu(page);

  const groupBox = await boxOf(textNotesGroup(page), 'The Text and notes group');
  const menuBox = await boxOf(menu, 'The Text and notes menu');
  expect(groupBox.y - menuBox.y).toBeCloseTo(MENU_ABOVE_GROUP_PX, 0);
});
