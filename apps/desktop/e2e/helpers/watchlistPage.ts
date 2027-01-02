import { expect, type Locator, type Page } from '@playwright/test';
import { accountSnapshotFixture, connectBridgeSession } from './bridgeConnect';
import { answerSymbolSearch, chooseSearchResult } from './panel';
import { brokerSymbolFixture, pushEvent, stubInvocations } from './tauriStub';

/** The drawers' strip, which holds the buttons that open and close every drawer. */
const STRIP_SELECTOR = '.side-drawer-strip';

/** The rows the panel lists: a section's heading row and a symbol's row. */
const ROW_SELECTOR = 'li.watchlist-row';

/** The label the name field of every dialog that names a list or a section wears. */
const NAME_FIELD_LABEL = 'Name';

/** The placeholder the field of the open symbol search wears, which no other dialog wears. */
const SEARCH_FIELD_PLACEHOLDER = 'Search symbol — e.g. NAS100';

/** The pointer a drop lands at: across a row, 4px down it lands above the row and 27px down it lands below. */
const DROP_X = 40;
const DROP_ABOVE_Y = 4;
const DROP_BELOW_Y = 27;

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

/** The name dialog the panel opened, which asks for the name of the list or section it names. */
export function nameDialog(page: Page): Locator {
  return page.getByRole('dialog').filter({ has: page.getByRole('textbox', { name: NAME_FIELD_LABEL }) });
}

/** The field of the open name dialog, where its name is typed. */
export function nameField(dialog: Locator): Locator {
  return dialog.getByRole('textbox', { name: NAME_FIELD_LABEL });
}

/** Clicks Save in the open name dialog, which either saves the name or refuses it. */
export async function saveNameDialog(dialog: Locator): Promise<void> {
  await dialog.getByRole('button', { name: 'Save' }).click();
}

/** Types `name` into the open name dialog and clicks Save, leaving the answer to the caller. */
async function submitName(dialog: Locator, name: string): Promise<void> {
  await nameField(dialog).fill(name);
  await saveNameDialog(dialog);
}

/** Types `name` into the open name dialog and saves it. */
async function saveName(dialog: Locator, name: string): Promise<void> {
  await submitName(dialog, name);
  await expect(dialog).toBeHidden();
}

/** Runs the command `command` of the list menu. */
async function runMenuCommand(page: Page, command: string): Promise<void> {
  await openListMenu(page);
  await page.getByRole('menuitem', { name: command }).click();
}

/** Runs the command `command` of the menu and hands back the dialog titled `title` it opened. */
async function openCommandDialog(page: Page, command: string, title: string): Promise<Locator> {
  await runMenuCommand(page, command);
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

/** Adds a section titled `title` at the end of the active list through the menu. */
export async function addSection(page: Page, title: string): Promise<void> {
  await runMenuCommand(page, 'Add section…');
  await saveName(nameDialog(page), title);
  await expect(sectionButton(page, title)).toBeVisible();
}

/** Renames the active list through the menu. */
export async function renameActiveList(page: Page, name: string): Promise<void> {
  await saveName(await openCommandDialog(page, 'Rename…', 'Rename list'), name);
  await expect(currentListButton(page, name)).toBeVisible();
}

/** Copies the active list `name` as `<name> copy`, rows included, which the account then shows. */
export async function copyActiveList(page: Page, name: string): Promise<void> {
  const dialog = await openCommandDialog(page, 'Make a copy…', 'Copy list');
  await saveNameDialog(dialog);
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

/** The symbol search dialog, told apart from the notice an account switch raises beside it. */
export function symbolSearchDialog(page: Page): Locator {
  return page.getByRole('dialog').filter({ has: page.getByPlaceholder(SEARCH_FIELD_PLACEHOLDER) });
}

/** Answers the open search `dialog` with the one result of `symbol` and picks that result. */
export async function pickFromOpenSearch(page: Page, dialog: Locator, symbol: string): Promise<void> {
  const input = dialog.getByPlaceholder(SEARCH_FIELD_PLACEHOLDER);
  const expectedSearches = (await searchCount(page)) + 1;
  await answerSymbolSearch(
    page,
    input,
    symbol,
    [brokerSymbolFixture(symbol, `${symbol} description`)],
    expectedSearches,
  );
  await chooseSearchResult(dialog, symbol);
}

/** Adds `symbol` to the active list through the panel's own add button and its symbol search. */
export async function addSymbolToActiveList(page: Page, symbol: string): Promise<void> {
  const drawer = await openWatchlistDrawer(page);
  await drawer.getByRole('button', { name: 'Add symbol', exact: true }).first().click();
  const dialog = page.getByRole('dialog');
  await pickFromOpenSearch(page, dialog, symbol);
  // The pick dismisses the search dialog itself, its exit animation included.
  await expect(dialog).toBeHidden();
  await expect(drawer.getByRole('button', { name: symbol, exact: true })).toBeVisible();
}

/** Adds every symbol of `symbols` to the active list, in order. */
export async function addSymbolsToActiveList(page: Page, symbols: readonly string[]): Promise<void> {
  for (const symbol of symbols) {
    await addSymbolToActiveList(page, symbol);
  }
}

/** Reconnects the stub bridge to another account and dismisses the notice that announces the switch. */
export async function switchToWatchlistAccount(page: Page, login: string, server: string): Promise<void> {
  const switchNotice = page.getByRole('dialog', { name: `Account was switched to Demo ${login}` });
  await pushEvent(page, 'bridge-status', { state: 'disconnected', message: 'account identity changed' });
  await connectBridgeSession(page, accountSnapshotFixture({ accountLogin: login, brokerServer: server }));
  await switchNotice.getByRole('button', { name: 'Dismiss' }).click();
  await expect(switchNotice).toBeHidden();
}

/** The label of every row the panel lists, in list order: a section's title or a symbol's name. */
export async function rowTexts(page: Page): Promise<string[]> {
  return watchlistDrawer(page).locator('.watchlist-row-label, .watchlist-section-title').allInnerTexts();
}

/** The button of the symbol `symbol`: it opens the symbol on the active chart and takes the row's focus. */
export function symbolButton(page: Page, symbol: string): Locator {
  return watchlistDrawer(page).getByRole('button', { name: symbol, exact: true });
}

/** The row the list holds for `symbol`, which drags to a place of its own in the list. */
export function symbolRow(page: Page, symbol: string): Locator {
  return watchlistDrawer(page)
    .locator(ROW_SELECTOR)
    .filter({ has: page.getByRole('button', { name: symbol, exact: true }) });
}

/** The row the list holds for the section `title`, which drags its symbols along with it. */
export function sectionRow(page: Page, title: string): Locator {
  return watchlistDrawer(page)
    .locator(ROW_SELECTOR)
    .filter({ has: page.getByRole('button', { name: `Remove section ${title}`, exact: true }) });
}

/** The heading button of the section `title`, which folds and unfolds its section. */
export function sectionButton(page: Page, title: string): Locator {
  return sectionRow(page, title).locator('.watchlist-section-button');
}

/** The heading button of one column, named by the sort it carries: 'Last' or 'Last, sorted ascending'. */
export function headingButton(page: Page, name: string): Locator {
  return watchlistDrawer(page).getByRole('button', { name, exact: true });
}

/** The price cells of the row of `symbol`, in the order the row draws them. */
export function priceCells(page: Page, symbol: string): Locator {
  return symbolRow(page, symbol).locator('.watchlist-row-price');
}

/** The market dot of the row of `symbol`, whose label names the market it reports. */
export function marketDot(page: Page, symbol: string): Locator {
  return symbolRow(page, symbol).getByRole('img');
}

/** The symbols of the newest quote feed request the panel sent, or undefined while it sent none. */
export async function lastQuotedSymbols(page: Page): Promise<unknown> {
  const requests = (await stubInvocations(page)).filter((entry) => entry.cmd === 'watch_quotes');
  return requests.at(-1)?.args.symbols;
}

/** Turns one price column on or off through the settings menu of the panel's header, closing the menu after. */
export async function toggleColumn(page: Page, column: string): Promise<void> {
  const drawer = await openWatchlistDrawer(page);
  await drawer.getByRole('button', { name: 'Settings', exact: true }).click();
  const menu = page.getByRole('menu', { name: 'Columns' });
  await expect(menu).toBeVisible();
  await menu.getByRole('menuitemcheckbox', { name: column, exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
}

/** Drags `dragged` so that it lands just above `target`. */
export async function dragAbove(dragged: Locator, target: Locator): Promise<void> {
  await dragged.dragTo(target, { targetPosition: { x: DROP_X, y: DROP_ABOVE_Y } });
}

/** Drags `dragged` so that it lands just below `target`. */
export async function dragBelow(dragged: Locator, target: Locator): Promise<void> {
  await dragged.dragTo(target, { targetPosition: { x: DROP_X, y: DROP_BELOW_Y } });
}

/** Opens the rename dialog of the section `title`. */
export async function openSectionRename(page: Page, title: string): Promise<void> {
  await sectionRow(page, title)
    .getByRole('button', { name: `Rename section ${title}`, exact: true })
    .click();
  await expect(nameDialog(page)).toBeVisible();
}

/** Saves `nextTitle` in the rename dialog of the section `title`, which the panel may refuse. */
export async function submitSectionRename(page: Page, title: string, nextTitle: string): Promise<void> {
  await openSectionRename(page, title);
  await submitName(nameDialog(page), nextTitle);
}
