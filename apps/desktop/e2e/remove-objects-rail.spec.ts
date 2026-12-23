import { expect, test, type Locator, type Page } from '@playwright/test';
import { chartDrawings } from './helpers/drawingToolbarPage';
import { attachedDefinitions } from './helpers/indicatorsDialog';
import { expectMenuSwitch, menuSwitchTrackColor } from './helpers/menuSwitchPage';
import { openChart } from './helpers/openChart';
import {
  PRICE_DRAWING_ID,
  PRICE_PANE_LINE,
  RSI_DRAWING_ID,
  RSI_PANE_LINE,
  bootWithDrawings,
  savedDrawingIds,
  savedHorizontalLine,
} from './helpers/paneDrawings';
import { openDeskOnChart, openRailMenu, railHead, type RailSwitch } from './helpers/railModeSwitchPage';
import { EURUSD_CHART } from './helpers/savedIndicators';
import { gotoWithStub } from './helpers/tauriStub';

/**
 * The remove objects rail entry: its head and arrow tab open a menu of the drawings, the saved indicators or
 * both, with the counts each row would remove, the remembered switch for locked drawings, and one undo step for
 * what a row took.
 */

/** The remove entry's group id, its name and the menu it opens. */
const REMOVE_SWITCH: RailSwitch = { groupId: 'remove', label: 'Remove objects' };

/** The switch row that lets removing drawings take the locked ones too. */
const ALWAYS_REMOVE_LOCKED = 'Always remove locked drawings';

/** The rows an empty chart shows, each disabled and without a count. */
const EMPTY_ROWS = ['Remove drawings', 'Remove indicators', 'Remove drawings and indicators'] as const;

/** The locked line the locked-drawing case seeds, in the shape the stub's backend holds it. */
const LOCKED_DRAWING_ID = 'locked-line';
const LOCKED_LINE_Z_ORDER = 1024;
const LOCKED_LINE_PRICE = '1.08';

/** The remove entry's head button. */
function removeHead(page: Page): Locator {
  return railHead(page, REMOVE_SWITCH);
}

/** The remove menu while it is open. */
function removeMenu(page: Page): Locator {
  return page.getByRole('menu', { name: REMOVE_SWITCH.label });
}

/** One remove row of the open menu, by its whole label. */
function removeRow(menu: Locator, label: string): Locator {
  return menu.getByRole('menuitem', { name: label, exact: true });
}

/** The always-remove-locked switch of the open menu. */
function alwaysRemoveLockedSwitch(menu: Locator): Locator {
  return menu.getByRole('menuitemcheckbox', { name: ALWAYS_REMOVE_LOCKED });
}

/**
 * Turns the always-remove-locked switch on and answers the toggle once the menu has taken the change and stayed
 * open, so a caller reads the new state and the rows the switch refreshes off the same element.
 */
async function switchOnAlwaysRemoveLocked(menu: Locator): Promise<Locator> {
  const toggle = alwaysRemoveLockedSwitch(menu);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await expect(menu).toBeVisible();
  return toggle;
}

/** Opens the remove menu from the arrow tab, which the pointer reveals, and answers the menu. */
function openRemoveMenu(page: Page): Promise<Locator> {
  return openRailMenu(page, REMOVE_SWITCH);
}

/** Boots a chart holding the seeded RSI indicator with one drawing on its pane and one on the price pane. */
async function openSeededRemoveMenu(page: Page): Promise<Locator> {
  await bootWithDrawings(page, [RSI_PANE_LINE, PRICE_PANE_LINE]);
  return openRemoveMenu(page);
}

/** The drawings and the saved indicators the chart still holds once a remove row has run. */
interface KeptDrawingsAndIndicators {
  readonly drawings: readonly string[];
  readonly indicators: readonly string[];
}

/**
 * Boots the seeded chart, clicks the remove row with the given whole label, and expects the menu to close with the
 * chart holding exactly those drawings and indicators.
 */
async function removeSeededRow(page: Page, label: string, kept: KeptDrawingsAndIndicators): Promise<void> {
  const menu = await openSeededRemoveMenu(page);
  await removeRow(menu, label).click();
  await expect(removeMenu(page)).toHaveCount(0);
  await expect.poll(() => savedDrawingIds(page)).toEqual(kept.drawings);
  await expect.poll(() => attachedDefinitions(page)).toEqual(kept.indicators);
}

/** The chart's Undo button in the header. */
function undoButton(page: Page): Locator {
  return page.locator('.chart-header-tools').getByRole('button', { name: 'Undo', exact: true });
}

test('the remove head opens a menu whose rows are disabled on an empty chart', async ({ page }) => {
  await openDeskOnChart(page);
  const head = removeHead(page);
  await expect(head).toHaveAttribute('title', REMOVE_SWITCH.label);
  await expect(head).toHaveAttribute('aria-haspopup', 'menu');
  await expect(head).not.toHaveAttribute('aria-pressed');
  await expect(removeMenu(page)).toHaveCount(0);

  await head.click();
  const menu = removeMenu(page);
  await expect(menu).toBeVisible();
  for (const label of EMPTY_ROWS) {
    await expect(removeRow(menu, label)).toBeDisabled();
  }
  await expect(alwaysRemoveLockedSwitch(menu)).toHaveAttribute('aria-checked', 'false');

  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(head).toBeFocused();
});

test('the menu counts the drawings and the saved indicators, singular and plural', async ({ page }) => {
  const menu = await openSeededRemoveMenu(page);
  await expect(removeRow(menu, 'Remove 2 drawings')).toBeEnabled();
  await expect(removeRow(menu, 'Remove 1 indicator')).toBeEnabled();
  await expect(removeRow(menu, 'Remove 2 drawings and 1 indicator')).toBeEnabled();
});

test('the drawings row removes every drawing and leaves the indicators', async ({ page }) => {
  await removeSeededRow(page, 'Remove 2 drawings', { drawings: [], indicators: ['rsi'] });
});

test('the indicators row removes the indicators and their pane drawings, leaving price-pane drawings', async ({
  page,
}) => {
  await removeSeededRow(page, 'Remove 1 indicator', { drawings: [PRICE_DRAWING_ID], indicators: [] });
});

test('the both row removes every drawing and indicator', async ({ page }) => {
  await removeSeededRow(page, 'Remove 2 drawings and 1 indicator', { drawings: [], indicators: [] });
});

test('a locked drawing stays until the switch is on, which keeps the menu open and the count fresh', async ({
  page,
}) => {
  const lockedLine = {
    ...savedHorizontalLine({ id: LOCKED_DRAWING_ID, zOrder: LOCKED_LINE_Z_ORDER, price: LOCKED_LINE_PRICE }),
    locked: true,
  };
  await gotoWithStub(page, { chartDrawings: { [EURUSD_CHART]: [lockedLine] } });
  await openChart(page);
  await expect.poll(async () => (await chartDrawings(page)).length).toBe(1);

  const menu = await openRemoveMenu(page);
  await expect(removeRow(menu, 'Remove drawings')).toBeDisabled();
  const toggle = await switchOnAlwaysRemoveLocked(menu);
  await expect(removeRow(menu, 'Remove 1 drawing')).toBeEnabled();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(removeRow(menu, 'Remove drawings')).toBeDisabled();
  await toggle.click();
  await removeRow(menu, 'Remove 1 drawing').click();
  await expect(removeMenu(page)).toHaveCount(0);
  await expect.poll(() => savedDrawingIds(page)).toEqual([]);
});

test('one undo restores the drawings and indicators a combined remove took', async ({ page }) => {
  await removeSeededRow(page, 'Remove 2 drawings and 1 indicator', { drawings: [], indicators: [] });

  const undo = undoButton(page);
  await undo.click();
  await expect.poll(() => savedDrawingIds(page)).toEqual([RSI_DRAWING_ID, PRICE_DRAWING_ID]);
  await expect.poll(() => attachedDefinitions(page)).toEqual(['rsi']);
  await expect(undo).toBeDisabled();
});

test('the always-remove-locked switch survives a page reload', async ({ page }) => {
  await openDeskOnChart(page);
  const menu = await openRemoveMenu(page);
  await switchOnAlwaysRemoveLocked(menu);

  await page.reload();
  await expect(removeHead(page)).toBeVisible();
  const reopened = await openRemoveMenu(page);
  await expect(alwaysRemoveLockedSwitch(reopened)).toHaveAttribute('aria-checked', 'true');
});

test('the always-remove-locked row shows a switch that slides over and lights up while it is on', async ({ page }) => {
  await openDeskOnChart(page);
  const menu = await openRemoveMenu(page);
  const toggle = alwaysRemoveLockedSwitch(menu);
  await expectMenuSwitch(toggle, 'off');
  const offTrackColor = await menuSwitchTrackColor(toggle);
  await toggle.click();
  await expectMenuSwitch(toggle, 'on');
  expect(await menuSwitchTrackColor(toggle)).not.toBe(offTrackColor);
  await toggle.click();
  await expectMenuSwitch(toggle, 'off');
});
