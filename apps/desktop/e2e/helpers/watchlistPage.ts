import { expect, type Locator, type Page } from '@playwright/test';
import { accountSnapshotFixture, connectBridgeSession } from './bridgeConnect';
import { answerSymbolSearch, chooseSearchResult } from './panel';
import { brokerSymbolFixture, pushEvent, stubInvocations } from './tauriStub';

/** The drawers' strip, which holds the buttons that open and close every drawer. */
const STRIP_SELECTOR = '.side-drawer-strip';

/** The watchlist drawer: the complementary region the strip opens and closes. */
export function watchlistDrawer(page: Page): Locator {
  return page.getByRole('complementary', { name: 'Watchlist' });
}

/** The list button of the panel's header, which names the list the account shows. */
export function currentListButton(page: Page, name: string): Locator {
  return page.getByRole('button', { name: `Current list: ${name}`, exact: true });
}

/** The drawers' strip button that opens the drawer named `name`. */
export function drawerStripButton(page: Page, name: string): Locator {
  return page.locator(STRIP_SELECTOR).getByRole('button', { name });
}

/** The strip's watchlist button, which reads apart from the list button's `Current list: <name>`. */
function watchlistStripButton(page: Page): Locator {
  return drawerStripButton(page, 'Watchlist');
}

/** Opens the watchlist drawer from the strip when it is closed and hands back its region. */
export async function openWatchlistDrawer(page: Page): Promise<Locator> {
  const drawer = watchlistDrawer(page);
  if (await drawer.isVisible()) {
    return drawer;
  }
  await watchlistStripButton(page).click();
  await expect(drawer).toBeVisible();
  return drawer;
}

/** Closes the watchlist drawer from the strip when it stands open. */
export async function closeWatchlistDrawer(page: Page): Promise<void> {
  if (!(await watchlistDrawer(page).isVisible())) {
    return;
  }
  await watchlistStripButton(page).click();
  await expect(watchlistDrawer(page)).toBeHidden();
}

/** Opens the list menu of the panel's header and hands it back. */
export async function openListMenu(page: Page): Promise<Locator> {
  await openWatchlistDrawer(page);
  await page.getByRole('button', { name: /^Current list: / }).click();
  const menu = page.getByRole('menu', { name: 'Watchlists' });
  await expect(menu).toBeVisible();
  return menu;
}

/** Types `name` into the open name dialog and saves it. */
async function saveName(dialog: Locator, name: string): Promise<void> {
  await dialog.getByRole('textbox', { name: 'Name' }).fill(name);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
}

/** Runs the command `command` of the menu and hands back the dialog titled `title` it opened. */
async function openCommandDialog(page: Page, command: string, title: string): Promise<Locator> {
  await openListMenu(page);
  await page.getByRole('menuitem', { name: command }).click();
  const dialog = page.getByRole('dialog', { name: title });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Runs the command `command`, then the button `confirm` of the dialog that names the list it changes. */
async function runListCommand(page: Page, command: string, confirm: string): Promise<void> {
  // Clear list and Delete list title their confirmation dialog after the command itself.
  const dialog = await openCommandDialog(page, command, command);
  await dialog.getByRole('button', { name: confirm }).click();
  await expect(dialog).toBeHidden();
}

/** Makes `name` the list the account shows. */
export async function activateList(page: Page, name: string): Promise<void> {
  await openListMenu(page);
  await page.getByRole('menuitemradio', { name, exact: true }).click();
  await expect(currentListButton(page, name)).toBeVisible();
}

/** Creates a list of `name` through the menu, which the account then shows. */
export async function createList(page: Page, name: string): Promise<void> {
  await saveName(await openCommandDialog(page, 'Create new list…', 'New list'), name);
  await expect(currentListButton(page, name)).toBeVisible();
}

/** Renames the active list through the menu. */
export async function renameActiveList(page: Page, name: string): Promise<void> {
  await saveName(await openCommandDialog(page, 'Rename…', 'Rename list'), name);
  await expect(currentListButton(page, name)).toBeVisible();
}

/** Copies the active list `name` as `<name> copy`, rows included, which the account then shows. */
export async function copyActiveList(page: Page, name: string): Promise<void> {
  const dialog = await openCommandDialog(page, 'Make a copy…', 'Copy list');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(currentListButton(page, `${name} copy`)).toBeVisible();
}

/** Clears the active list, confirming the command that names the list. */
export async function clearActiveList(page: Page): Promise<void> {
  await runListCommand(page, 'Clear list', 'Clear');
}

/** Deletes the active list, confirming the command that names the list. */
export async function deleteActiveList(page: Page): Promise<void> {
  await runListCommand(page, 'Delete list', 'Delete');
}

/** How many searches the stub's symbol search has answered, so the next one is awaited by its own count. */
async function searchCount(page: Page): Promise<number> {
  return (await stubInvocations(page)).filter((entry) => entry.cmd === 'search_symbols').length;
}

/** Adds `symbol` to the active list through the panel's own add button and its symbol search. */
export async function addSymbolToActiveList(page: Page, symbol: string): Promise<void> {
  const drawer = await openWatchlistDrawer(page);
  await drawer.getByRole('button', { name: 'Add symbol', exact: true }).first().click();
  const dialog = page.getByRole('dialog');
  const expectedSearches = (await searchCount(page)) + 1;
  const input = dialog.getByPlaceholder('Search symbol — e.g. NAS100');
  await answerSymbolSearch(
    page,
    input,
    symbol,
    [brokerSymbolFixture(symbol, `${symbol} description`)],
    expectedSearches,
  );
  await chooseSearchResult(dialog, symbol);
  // The pick dismisses the search dialog itself, its exit animation included.
  await expect(dialog).toBeHidden();
  await expect(drawer.getByRole('button', { name: symbol, exact: true })).toBeVisible();
}

/** Reconnects the stub bridge to another account and dismisses the notice that announces the switch. */
export async function switchToWatchlistAccount(page: Page, login: string, server: string): Promise<void> {
  const switchNotice = page.getByRole('dialog', { name: `Account was switched to Demo ${login}` });
  await pushEvent(page, 'bridge-status', { state: 'disconnected', message: 'account identity changed' });
  await connectBridgeSession(page, accountSnapshotFixture({ accountLogin: login, brokerServer: server }));
  await switchNotice.getByRole('button', { name: 'Dismiss' }).click();
  await expect(switchNotice).toBeHidden();
}
