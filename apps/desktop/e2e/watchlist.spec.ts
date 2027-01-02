import { expect, test, type Locator, type Page } from '@playwright/test';
import { detachedElementCount, openDomProbe, windowListenerCounts } from './helpers/detachedElements';
import { openTradePanel } from './helpers/panel';
import { waitForLiveChart } from './helpers/savedBarsPage';
import { gotoWithStub, pushEvent } from './helpers/tauriStub';
import {
  activateList,
  addSymbolToActiveList,
  clearActiveList,
  closeWatchlistDrawer,
  copyActiveList,
  createList,
  currentListButton,
  deleteActiveList,
  drawerStripButton,
  openListMenu,
  openWatchlistDrawer,
  pickFromOpenSearch,
  renameActiveList,
  switchToWatchlistAccount,
  symbolSearchDialog,
  watchlistDrawer,
} from './helpers/watchlistPage';

/** The account the stub's bridge connects to, named on the menu's first line by login, server and holder. */
const ACCOUNT_LINE = '50123456, Broker-Demo, Demo Trader';

/** The open, switch and close cycles a case runs before it takes its detached-panel baseline. */
const CYCLES_BEFORE_BASELINE = 2;

/** The open, switch and close cycles a case runs after that baseline, before it counts the leaks. */
const OPEN_CLOSE_CYCLES = 20;

/** The window events the panel listens to, whose counts the cycles must leave as they found them. */
const WINDOW_EVENTS = ['keydown', 'pointerdown', 'resize'] as const;

/** The prototype whose instances the detached-panel count gathers. */
const PANEL_PROTOTYPE = 'HTMLDivElement.prototype';

/** The panel the drawer draws, which a leaked exit would keep off the page. */
const PANEL_SELECTOR = '.watchlist-panel';

/** The time the final probes may take to see the window listeners and the detached panels settle. */
const POLL_TIMEOUT_MS = 20_000;

/** The symbols the removal case lists, in list order. */
const REMOVAL_SYMBOLS: readonly string[] = ['EURUSD', 'GBPUSD', 'USDJPY'];

/** The selector of the heading that names the symbol the live chart shows. */
const CHART_SYMBOL = '.chart-heading h1';

/** What a pick of the open search answers once its account changed: the symbol stays out of the list. */
const ACCOUNT_CHANGED_MESSAGE = 'The account changed, so the symbol was not added to the watchlist';

/** The menu's box against the window, which a menu clipped by the drawer or pushed off-screen fails. */
async function expectMenuInsideWindow(page: Page, menu: Locator): Promise<void> {
  const box = await menu.boundingBox();
  const viewport = page.viewportSize();
  expect(box).not.toBeNull();
  expect(viewport).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(viewport!.width);
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport!.height);
  // A menu the drawer clips stays in the document but takes no pointer, so the middle of it must be reached.
  const reached = await menu.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const underPointer = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    return underPointer !== null && element.contains(underPointer);
  });
  expect(reached).toBe(true);
}

/** What every tab shows and whether it is selected, so a case can prove an action left the tabs alone. */
async function tabStates(page: Page): Promise<string[]> {
  const tabs = page.getByRole('tab');
  const count = await tabs.count();
  const states: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const tab = tabs.nth(index);
    states.push(`${await tab.innerText()}|${await tab.getAttribute('aria-selected')}`);
  }
  return states;
}

/** One open of the panel, a switch to the Watchlist and back to Forex, and a close. */
async function runPanelCycle(page: Page): Promise<void> {
  await openWatchlistDrawer(page);
  await activateList(page, 'Watchlist');
  await activateList(page, 'Forex');
  await closeWatchlistDrawer(page);
}

/** Runs `cycles` open, switch and close cycles in a row. */
async function runPanelCycles(page: Page, cycles: number): Promise<void> {
  for (let cycle = 0; cycle < cycles; cycle += 1) {
    await runPanelCycle(page);
  }
}

test('a new account starts with the empty list named Watchlist', async ({ page }) => {
  await gotoWithStub(page);

  const drawer = await openWatchlistDrawer(page);

  await expect(currentListButton(page, 'Watchlist')).toBeVisible();
  await expect(drawer.getByText('This list is empty.')).toBeVisible();
  // The header's add button beside the empty list's own.
  await expect(drawer.getByRole('button', { name: 'Add symbol', exact: true })).toHaveCount(2);
});

test('the list menu opens inside the window and names the account', async ({ page }) => {
  await gotoWithStub(page);

  const menu = await openListMenu(page);

  await expect(menu).toBeVisible();
  await expect(menu.getByText(ACCOUNT_LINE)).toBeVisible();
  await expectMenuInsideWindow(page, menu);
});

test('the menu creates, renames, copies, clears and deletes lists', async ({ page }) => {
  await gotoWithStub(page);
  await openWatchlistDrawer(page);

  await createList(page, 'Forex');
  await addSymbolToActiveList(page, 'NAS100');
  await renameActiveList(page, 'Spot');
  await copyActiveList(page, 'Spot');
  await expect(watchlistDrawer(page).getByRole('button', { name: 'NAS100', exact: true })).toBeVisible();

  await clearActiveList(page);
  await expect(watchlistDrawer(page).getByText('This list is empty.')).toBeVisible();

  await deleteActiveList(page);
  await deleteActiveList(page);

  const menu = await openListMenu(page);
  await expect(menu.getByRole('menuitemradio', { name: 'Watchlist', exact: true })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Delete list' })).toBeDisabled();
});

test('a symbol added through the search lands in the list alone', async ({ page }) => {
  await gotoWithStub(page);
  await waitForLiveChart(page);
  const drawer = await openWatchlistDrawer(page);
  const tabsBefore = await tabStates(page);
  await expect(page.locator(CHART_SYMBOL)).toHaveText('EURUSD');

  await addSymbolToActiveList(page, 'NAS100');

  await expect(drawer.getByRole('button', { name: 'NAS100', exact: true })).toBeVisible();
  // The pick belongs to the list alone: the chart keeps its symbol and the tabs stay as they stood.
  await expect(page.locator(CHART_SYMBOL)).toHaveText('EURUSD');
  expect(await tabStates(page)).toEqual(tabsBefore);
});

test('a click on a row opens its symbol on the chart and marks the row current', async ({ page }) => {
  await gotoWithStub(page);
  await waitForLiveChart(page);
  await addSymbolToActiveList(page, 'NAS100');
  const row = watchlistDrawer(page).getByRole('button', { name: 'NAS100', exact: true });
  const tabCount = await page.getByRole('tab').count();
  await expect(row).not.toHaveAttribute('aria-current', 'true');

  await row.click();

  await expect(page.locator(CHART_SYMBOL)).toHaveText('NAS100', { timeout: 10_000 });
  await expect(row).toHaveAttribute('aria-current', 'true');
  // The click puts the row's symbol on the chart a tab already shows, so no tab is added.
  await expect(page.getByRole('tab')).toHaveCount(tabCount);
});

test('× and Delete remove a row and hand the focus to the next one', async ({ page }) => {
  await gotoWithStub(page);
  await openWatchlistDrawer(page);
  for (const symbol of REMOVAL_SYMBOLS) {
    await addSymbolToActiveList(page, symbol);
  }
  const drawer = watchlistDrawer(page);

  await drawer.getByRole('button', { name: 'Remove EURUSD', exact: true }).click();
  await expect(drawer.getByRole('button', { name: 'EURUSD', exact: true })).toHaveCount(0);
  await expect(drawer.getByRole('button', { name: 'GBPUSD', exact: true })).toBeFocused();

  await page.keyboard.press('Delete');
  await expect(drawer.getByRole('button', { name: 'GBPUSD', exact: true })).toHaveCount(0);
  await expect(drawer.getByRole('button', { name: 'USDJPY', exact: true })).toBeFocused();
});

test('lists, the active list and the rows survive a reload', async ({ page }) => {
  await gotoWithStub(page);
  await openWatchlistDrawer(page);
  await createList(page, 'Forex');
  await addSymbolToActiveList(page, 'NAS100');
  await addSymbolToActiveList(page, 'EURUSD');
  await createList(page, 'Ideas');

  await page.reload();
  await waitForLiveChart(page);
  await openWatchlistDrawer(page);

  await expect(currentListButton(page, 'Ideas')).toBeVisible();
  await activateList(page, 'Forex');
  await expect(watchlistDrawer(page).getByRole('button', { name: 'NAS100', exact: true })).toBeVisible();
  await expect(watchlistDrawer(page).getByRole('button', { name: 'EURUSD', exact: true })).toBeVisible();
  const menu = await openListMenu(page);
  await expect(menu.getByRole('menuitemradio')).toHaveCount(3);
});

test("an account switch shows the other account's lists and none of the first one's rows", async ({ page }) => {
  await gotoWithStub(page);
  await openWatchlistDrawer(page);
  await createList(page, 'Forex');
  await addSymbolToActiveList(page, 'NAS100');

  await switchToWatchlistAccount(page, '70009999', 'Broker-Demo');

  const drawer = await openWatchlistDrawer(page);
  await expect(currentListButton(page, 'Watchlist')).toBeVisible();
  await expect(drawer.getByRole('button', { name: 'NAS100', exact: true })).toHaveCount(0);
  const menu = await openListMenu(page);
  await expect(menu.getByRole('menuitemradio')).toHaveCount(1);
  await expect(menu.getByRole('menuitemradio', { name: 'Watchlist', exact: true })).toBeVisible();
});

test('a pick made after the account changed under the open search adds no row', async ({ page }) => {
  await gotoWithStub(page);
  const drawer = await openWatchlistDrawer(page);
  await drawer.getByRole('button', { name: 'Add symbol', exact: true }).first().click();
  const dialog = symbolSearchDialog(page);
  await expect(dialog).toBeVisible();

  await switchToWatchlistAccount(page, '70009999', 'Broker-Demo');
  await pickFromOpenSearch(page, dialog, 'NAS100');

  await expect(page.getByText(ACCOUNT_CHANGED_MESSAGE)).toBeVisible();
  const switchedDrawer = await openWatchlistDrawer(page);
  await expect(switchedDrawer.getByRole('button', { name: 'NAS100', exact: true })).toHaveCount(0);
});

test('offline the lists stay readable and the add buttons stay disabled', async ({ page }) => {
  await gotoWithStub(page);
  const drawer = await openWatchlistDrawer(page);

  await pushEvent(page, 'bridge-status', { state: 'disconnected', message: 'bridge offline' });

  await expect(currentListButton(page, 'Watchlist')).toBeVisible();
  await expect(drawer.getByText('This list is empty.')).toBeVisible();
  const addButtons = drawer.getByRole('button', { name: 'Add symbol', exact: true });
  await expect(addButtons).toHaveCount(2);
  await expect(addButtons.nth(0)).toBeDisabled();
  await expect(addButtons.nth(1)).toBeDisabled();
});

test('opening the object tree closes the watchlist and leaves the trade panel open', async ({ page }) => {
  await gotoWithStub(page);
  await openTradePanel(page);
  await openWatchlistDrawer(page);

  await drawerStripButton(page, 'Object tree').click();

  await expect(page.getByRole('complementary', { name: 'Object tree' })).toBeVisible();
  await expect(watchlistDrawer(page)).toBeHidden();
  await expect(page.locator('aside.trade-panel')).toBeVisible();
});

test('opening, switching and closing the panel leaks no window listener and no detached panel', async ({ page }) => {
  test.slow();
  await gotoWithStub(page);
  await openWatchlistDrawer(page);
  await createList(page, 'Forex');
  await closeWatchlistDrawer(page);
  const cdp = await openDomProbe(page);
  const listenersBefore = await windowListenerCounts(cdp, WINDOW_EVENTS);

  await runPanelCycles(page, CYCLES_BEFORE_BASELINE);
  const detachedPanelsAtBaseline = await detachedElementCount(cdp, PANEL_PROTOTYPE, PANEL_SELECTOR);
  await runPanelCycles(page, OPEN_CLOSE_CYCLES);

  await expect
    .poll(() => windowListenerCounts(cdp, WINDOW_EVENTS), { timeout: POLL_TIMEOUT_MS })
    .toEqual(listenersBefore);
  await expect
    .poll(() => detachedElementCount(cdp, PANEL_PROTOTYPE, PANEL_SELECTOR), { timeout: POLL_TIMEOUT_MS })
    .toBeLessThanOrEqual(detachedPanelsAtBaseline);
});
