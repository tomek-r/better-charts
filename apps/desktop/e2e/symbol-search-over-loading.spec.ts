import { expect, test, type Locator, type Page } from '@playwright/test';
import { answerSymbolSearch, chooseSearchResult } from './helpers/panel';
import { brokerSymbolFixture, gotoWithStub, type StubInternals } from './helpers/tauriStub';

const HUNG_SYMBOL = 'OLD';
const PICKED_SYMBOL = 'NEW';
const HUNG_DESCRIPTION = 'Old slow symbol';
const PICKED_DESCRIPTION = 'New picked symbol';
const HISTORY_COMMAND = 'request_history';
const SEARCH_OPEN_KEY = 'Control+k';
const SECOND_SEARCH_REQUEST = 2;

const hangHistoryForSymbol = async (page: Page, symbol: string) => {
  await page.evaluate(
    ({ command, hungSymbol }) => {
      const internals = window as unknown as StubInternals;
      const invoke = internals.__TAURI_INTERNALS__.invoke;
      internals.__TAURI_INTERNALS__.invoke = (cmd, args) => {
        if (cmd === command && args?.symbol === hungSymbol) {
          return new Promise<never>(() => {
            // Deliberately never settles, so the chart keeps loading behind the search.
          });
        }
        return invoke(cmd, args);
      };
    },
    { command: HISTORY_COMMAND, hungSymbol: symbol },
  );
};

const openSearch = async (page: Page) => {
  await page.keyboard.press(SEARCH_OPEN_KEY);
  const dialog = page.locator('.search-panel');
  await expect(dialog).toBeVisible();
  return { dialog, input: dialog.locator('input').first() };
};

const pointIsInsideSearchPanel = async (page: Page, target: Locator) => {
  const box = await target.boundingBox();
  expect(box).not.toBeNull();
  return page.evaluate(({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest('.search-panel')), {
    x: box!.x + box!.width / 2,
    y: box!.y + box!.height / 2,
  });
};

test('a search opened over the load screen can be clicked', async ({ page }) => {
  await gotoWithStub(page);
  await hangHistoryForSymbol(page, HUNG_SYMBOL);

  const loadScreen = page.getByRole('region', { name: 'Loading market data' });

  const firstSearch = await openSearch(page);
  await answerSymbolSearch(page, firstSearch.input, HUNG_SYMBOL, [brokerSymbolFixture(HUNG_SYMBOL, HUNG_DESCRIPTION)]);
  await chooseSearchResult(firstSearch.dialog, HUNG_SYMBOL);
  await expect(firstSearch.dialog).toBeHidden();
  await expect(loadScreen).toBeVisible();

  const secondSearch = await openSearch(page);
  await answerSymbolSearch(
    page,
    secondSearch.input,
    PICKED_SYMBOL,
    [brokerSymbolFixture(PICKED_SYMBOL, PICKED_DESCRIPTION)],
    SECOND_SEARCH_REQUEST,
  );
  await expect(loadScreen).toBeVisible();

  const pickedResult = secondSearch.dialog.locator('button', { hasText: PICKED_DESCRIPTION });
  expect(await pointIsInsideSearchPanel(page, pickedResult)).toBe(true);

  await chooseSearchResult(secondSearch.dialog, PICKED_SYMBOL);
  await expect(page.locator('.chart-heading h1')).toHaveText(PICKED_SYMBOL);
});
