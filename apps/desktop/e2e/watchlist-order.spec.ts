import { expect, test, type Page } from '@playwright/test';
import { openDomProbe, windowListenerCount } from './helpers/detachedElements';
import { waitForLiveChart } from './helpers/savedBarsPage';
import { gotoWithStub } from './helpers/tauriStub';
import {
  addSection,
  addSymbolToActiveList,
  addSymbolsToActiveList,
  dragAbove,
  dragBelow,
  nameDialog,
  nameField,
  openSectionRename,
  openWatchlistDrawer,
  rowTexts,
  saveNameDialog,
  sectionButton,
  sectionRow,
  submitSectionRename,
  symbolButton,
  symbolRow,
} from './helpers/watchlistPage';

/** The symbols the drag and key cases list, in list order. */
const LISTED_SYMBOLS: readonly string[] = ['EURUSD', 'GBPUSD', 'USDJPY'];

/** The symbol the Alt+Arrow case moves: it walks one row down and then back up again. */
const MOVED_SYMBOL = 'EURUSD';

/** The refusal the panel shows for a section title the list already heads. */
const ALREADY_A_SECTION = 'is already a section of this watchlist';

/** The Alt+ArrowDown and Alt+ArrowUp pairs the listener case presses: twenty moves in all. */
const ALT_ARROW_PAIRS = 10;

/** How long the window listener count may take to settle once the moves are done. */
const LISTENER_POLL_TIMEOUT_MS = 20_000;

/** Loads the stubbed app and opens its watchlist drawer, which every case here starts from. */
async function openWatchlistOfStubbedApp(page: Page): Promise<void> {
  await gotoWithStub(page);
  await openWatchlistDrawer(page);
}

/** Lists EURUSD, then the Majors section, then `symbol` under it. */
async function addMajorsSectionHolding(page: Page, symbol: string): Promise<void> {
  await addSymbolToActiveList(page, 'EURUSD');
  await addSection(page, 'Majors');
  await addSymbolToActiveList(page, symbol);
}

/** Reloads the page the live chart fills and opens the watchlist drawer the reload closes. */
async function reloadAndOpenWatchlist(page: Page): Promise<void> {
  await page.reload();
  await waitForLiveChart(page);
  await openWatchlistDrawer(page);
}

test('the menu adds a section at the end and the next symbol lands under it', async ({ page }) => {
  await openWatchlistOfStubbedApp(page);
  await addMajorsSectionHolding(page, 'NAS100');

  await expect.poll(() => rowTexts(page)).toEqual(['EURUSD', 'Majors', 'NAS100']);
});

test('a section folds and unfolds and stays folded after a reload', async ({ page }) => {
  await openWatchlistOfStubbedApp(page);
  await addSection(page, 'Majors');
  await addSymbolToActiveList(page, 'EURUSD');
  const section = sectionButton(page, 'Majors');

  await expect(section).toHaveAttribute('aria-expanded', 'true');
  await section.click();
  await expect(section).toHaveAttribute('aria-expanded', 'false');
  await expect(symbolRow(page, 'EURUSD')).toBeHidden();

  await section.click();
  await expect(section).toHaveAttribute('aria-expanded', 'true');
  await expect(symbolRow(page, 'EURUSD')).toBeVisible();

  await section.click();
  await expect(section).toHaveAttribute('aria-expanded', 'false');

  await reloadAndOpenWatchlist(page);

  await expect(sectionButton(page, 'Majors')).toHaveAttribute('aria-expanded', 'false');
  await expect(symbolRow(page, 'EURUSD')).toBeHidden();
});

test('a symbol dragged above another row moves there and keeps its place after a reload', async ({ page }) => {
  await openWatchlistOfStubbedApp(page);
  await addSymbolsToActiveList(page, LISTED_SYMBOLS);

  await dragAbove(symbolRow(page, 'USDJPY'), symbolRow(page, 'EURUSD'));

  await expect.poll(() => rowTexts(page)).toEqual(['USDJPY', 'EURUSD', 'GBPUSD']);

  await reloadAndOpenWatchlist(page);

  await expect.poll(() => rowTexts(page)).toEqual(['USDJPY', 'EURUSD', 'GBPUSD']);
});

test('a symbol dropped under a folded heading opens the section and stands first in it', async ({ page }) => {
  await openWatchlistOfStubbedApp(page);
  await addMajorsSectionHolding(page, 'GBPUSD');
  await sectionButton(page, 'Majors').click();
  await expect(sectionButton(page, 'Majors')).toHaveAttribute('aria-expanded', 'false');

  await dragBelow(symbolRow(page, 'EURUSD'), sectionRow(page, 'Majors'));

  await expect(sectionButton(page, 'Majors')).toHaveAttribute('aria-expanded', 'true');
  await expect.poll(() => rowTexts(page)).toEqual(['Majors', 'EURUSD', 'GBPUSD']);
});

test('a section dragged above the section before it takes its symbols along', async ({ page }) => {
  await openWatchlistOfStubbedApp(page);
  await addSection(page, 'Majors');
  await addSymbolToActiveList(page, 'EURUSD');
  await addSection(page, 'Minors');
  await addSymbolToActiveList(page, 'GBPUSD');

  await dragAbove(sectionRow(page, 'Minors'), sectionRow(page, 'Majors'));

  await expect.poll(() => rowTexts(page)).toEqual(['Minors', 'GBPUSD', 'Majors', 'EURUSD']);
});

test('Alt+ArrowDown moves the focused symbol one row on and keeps the focus on it', async ({ page }) => {
  await openWatchlistOfStubbedApp(page);
  await addSymbolsToActiveList(page, LISTED_SYMBOLS);
  await symbolButton(page, MOVED_SYMBOL).focus();

  await page.keyboard.press('Alt+ArrowDown');

  await expect.poll(() => rowTexts(page)).toEqual(['GBPUSD', 'EURUSD', 'USDJPY']);
  await expect(symbolButton(page, MOVED_SYMBOL)).toBeFocused();

  await page.keyboard.press('Alt+ArrowDown');

  await expect.poll(() => rowTexts(page)).toEqual(['GBPUSD', 'USDJPY', 'EURUSD']);
  await expect(symbolButton(page, MOVED_SYMBOL)).toBeFocused();
});

test('a Backspace typed in the rename field renames the section and removes nothing', async ({ page }) => {
  await openWatchlistOfStubbedApp(page);
  await addSection(page, 'Majors');
  await addSymbolToActiveList(page, 'EURUSD');

  await openSectionRename(page, 'Majors');
  const dialog = nameDialog(page);
  const field = nameField(dialog);
  await field.press('End');
  await field.press('Backspace');
  await saveNameDialog(dialog);

  await expect(dialog).toBeHidden();
  await expect.poll(() => rowTexts(page)).toEqual(['Major', 'EURUSD']);
});

test('a rename to a title the list already heads is refused and keeps both sections', async ({ page }) => {
  await openWatchlistOfStubbedApp(page);
  await addSection(page, 'Majors');
  await addSection(page, 'Minors');

  await submitSectionRename(page, 'Minors', 'Majors');

  await expect(page.getByText(ALREADY_A_SECTION)).toBeVisible();
  await expect.poll(() => rowTexts(page)).toEqual(['Majors', 'Minors']);
});

test('removing a section keeps the symbols it held', async ({ page }) => {
  await openWatchlistOfStubbedApp(page);
  await addSection(page, 'Majors');
  await addSymbolToActiveList(page, 'EURUSD');

  await sectionRow(page, 'Majors').getByRole('button', { name: 'Remove section Majors', exact: true }).click();

  await expect(sectionButton(page, 'Majors')).toHaveCount(0);
  await expect.poll(() => rowTexts(page)).toEqual(['EURUSD']);
});

test('twenty Alt+Arrow moves leave the window keydown listener count unchanged', async ({ page }) => {
  test.slow();
  await openWatchlistOfStubbedApp(page);
  await addSymbolsToActiveList(page, LISTED_SYMBOLS);
  await symbolButton(page, MOVED_SYMBOL).focus();
  const cdp = await openDomProbe(page);
  const listenersBefore = await windowListenerCount(cdp, 'keydown');

  for (let pair = 0; pair < ALT_ARROW_PAIRS; pair += 1) {
    await page.keyboard.press('Alt+ArrowDown');
    await page.keyboard.press('Alt+ArrowUp');
  }

  await expect
    .poll(() => windowListenerCount(cdp, 'keydown'), { timeout: LISTENER_POLL_TIMEOUT_MS })
    .toBe(listenersBefore);
});
