import { expect, test, type Locator, type Page } from '@playwright/test';
import { MISSING_VALUE_TEXT } from '../src/features/watchlist/watchQuoteText';
import { waitForLiveChart } from './helpers/savedBarsPage';
import { gotoWithStub, listenerCount, pushEvent, STUB_NOW } from './helpers/tauriStub';
import {
  addSymbolsToActiveList,
  closeWatchlistDrawer,
  dragAbove,
  headingButton,
  lastQuotedSymbols,
  marketDot,
  openWatchlistDrawer,
  priceCells,
  rowTexts,
  symbolButton,
  symbolRow,
  toggleColumn,
  watchlistDrawer,
} from './helpers/watchlistPage';

/** The minus sign a fall wears, U+2212, as the panel writes it. */
const MINUS = '\u2212';

/** The three price cells of a row MT5 has said nothing of. */
const NO_PRICES = [MISSING_VALUE_TEXT, MISSING_VALUE_TEXT, MISSING_VALUE_TEXT];

/** How far behind the stub's broker clock a quote of an open market stops being recent. */
const STALE_BEHIND_MS = 31 * 60_000;

/** The columns whose values stand under their own heading, in the order the table draws them. */
const PRICE_HEADINGS: readonly string[] = ['Last', 'Change', 'Change %'];

/** The open and close cycles the listener case runs before it counts what the panel left behind. */
const OPEN_CLOSE_CYCLES = 10;

/** How long the quote listener count may take to settle once the drawer is closed. */
const LISTENER_POLL_TIMEOUT_MS = 20_000;

/** The quote values a case scripts of one symbol; the rest of its quote is a fresh open market. */
type QuoteValues = Partial<{ last: string; change: string; changePercent: string; isOpen: boolean; timeMs: number }>;

/** A quote the feed pushes for `symbol`, a fresh open market unless `values` says otherwise. */
function quoteOf(symbol: string, values: QuoteValues = {}): Record<string, unknown> {
  return {
    symbol,
    lastPrice: values.last ?? '1.10000',
    change: values.change ?? '0.00100',
    changePercent: values.changePercent ?? '0.10',
    isOpen: values.isOpen ?? true,
    timeMs: values.timeMs ?? STUB_NOW,
  };
}

/** Pushes one watch-quotes event: the quotes MT5 reported and the symbols this broker does not offer. */
async function pushQuotes(
  page: Page,
  quotes: readonly Record<string, unknown>[],
  unavailable: readonly string[] = [],
): Promise<void> {
  await pushEvent(page, 'watch-quotes', { quotes, unavailable });
}

/** The symbols of a list as the feed receives them: sorted, since their order does not matter to it. */
function feedOrder(symbols: readonly string[]): string[] {
  return [...symbols].sort();
}

/** Opens the stubbed app on a list of `symbols` and waits for the feed to ask for them all. */
async function openListOf(page: Page, symbols: readonly string[]): Promise<void> {
  await openWatchlistDrawer(page);
  await addSymbolsToActiveList(page, symbols);
  await expect.poll(() => lastQuotedSymbols(page)).toEqual(feedOrder(symbols));
}

/** The right edge of the glyphs one element draws, measured over the text boxes a range finds in it. */
async function textRightEdge(locator: Locator): Promise<number> {
  return locator.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    // An empty mark beside the text draws no box, so only the boxes that hold a glyph decide the edge.
    const rightEdges = [...range.getClientRects()].filter((box) => box.width > 0).map((box) => box.right);
    return Math.max(...rightEdges);
  });
}

/** How far the drawer's own content reaches past the width it shows. */
async function drawerOverflow(page: Page): Promise<number> {
  return watchlistDrawer(page).evaluate((element) => element.scrollWidth - element.clientWidth);
}

/** Whether every price value of the rows of `symbols` stands whole inside its cell and inside the drawer. */
async function expectValuesWhole(page: Page, symbols: readonly string[]): Promise<void> {
  const drawer = await watchlistDrawer(page).boundingBox();
  if (drawer === null) {
    throw new Error('the watchlist drawer draws no box to measure its values in');
  }
  for (const symbol of symbols) {
    const values = await priceCells(page, symbol).evaluateAll((cells) =>
      cells.map((cell) => {
        const range = document.createRange();
        range.selectNodeContents(cell);
        const glyphs = range.getBoundingClientRect();
        const box = cell.getBoundingClientRect();
        return { left: glyphs.left, right: glyphs.right, from: box.left, to: box.right };
      }),
    );
    for (const value of values) {
      expect(value.left).toBeGreaterThanOrEqual(Math.max(value.from, drawer.x));
      expect(value.right).toBeLessThanOrEqual(Math.min(value.to, drawer.x + drawer.width));
    }
  }
}

test('the panel asks the feed for the shown list on opening and a pushed quote fills the row', async ({ page }) => {
  const symbols = ['EURUSD', 'GBPUSD', 'USDJPY'];
  await gotoWithStub(page);
  await openListOf(page, symbols);

  // Whatever the panel showed before, opening it asks the feed for the symbols of the list it shows.
  await closeWatchlistDrawer(page);
  await openWatchlistDrawer(page);
  await expect.poll(() => lastQuotedSymbols(page)).toEqual(feedOrder(symbols));

  await pushQuotes(page, [
    quoteOf('EURUSD', { last: '1.10010', change: '0.00120', changePercent: '0.11' }),
    quoteOf('GBPUSD', { last: '1.20000', change: '-0.00200', changePercent: '-0.17' }),
  ]);

  await expect(priceCells(page, 'EURUSD')).toHaveText(['1.10010', '0.00120', '0.11%']);
  await expect(priceCells(page, 'GBPUSD')).toHaveText(['1.20000', `${MINUS}0.00200`, `${MINUS}0.17%`]);
  await expect(priceCells(page, 'USDJPY')).toHaveText(NO_PRICES);
});

test('the dot reads the market of every row the feed reports and of the one it does not offer', async ({ page }) => {
  await gotoWithStub(page);
  await openListOf(page, ['EURUSD', 'GBPUSD', 'USDJPY', 'NAS100']);

  await pushQuotes(
    page,
    [
      quoteOf('EURUSD'),
      quoteOf('GBPUSD', { isOpen: false }),
      quoteOf('USDJPY', { timeMs: STUB_NOW - STALE_BEHIND_MS }),
    ],
    ['NAS100'],
  );

  await expect(marketDot(page, 'EURUSD')).toHaveAccessibleName('Market open');
  await expect(marketDot(page, 'GBPUSD')).toHaveAccessibleName('Market closed');
  await expect(marketDot(page, 'USDJPY')).toHaveAccessibleName('Market closed (no recent quotes)');
  await expect(marketDot(page, 'NAS100')).toHaveAccessibleName('Not offered by this broker');
});

test('a click on Last sorts, the next reverses and the third restores the own order', async ({ page }) => {
  const ownOrder = ['EURUSD', 'GBPUSD', 'USDJPY'];
  await gotoWithStub(page);
  await openListOf(page, ownOrder);
  await pushQuotes(page, [
    quoteOf('EURUSD', { last: '1.10000' }),
    quoteOf('GBPUSD', { last: '1.20000' }),
    quoteOf('USDJPY', { last: '1.15000' }),
  ]);

  await headingButton(page, 'Last').click();
  await expect.poll(() => rowTexts(page)).toEqual(['EURUSD', 'USDJPY', 'GBPUSD']);
  await expect(headingButton(page, 'Last, sorted ascending')).toBeVisible();

  await headingButton(page, 'Last, sorted ascending').click();
  await expect.poll(() => rowTexts(page)).toEqual(['GBPUSD', 'USDJPY', 'EURUSD']);
  await expect(headingButton(page, 'Last, sorted descending')).toBeVisible();

  // The sort rules the order, so a drag while it stands moves nothing.
  await dragAbove(symbolRow(page, 'EURUSD'), symbolRow(page, 'GBPUSD'));
  expect(await rowTexts(page)).toEqual(['GBPUSD', 'USDJPY', 'EURUSD']);

  await headingButton(page, 'Last, sorted descending').click();
  await expect.poll(() => rowTexts(page)).toEqual(ownOrder);
  await expect(headingButton(page, 'Last')).toBeVisible();
});

test('every value ends under its heading at the default drawer width, whole and without overflow', async ({ page }) => {
  const symbols = ['NAS100', 'EURUSD', 'XAUUSD'];
  await gotoWithStub(page);
  // Nothing here resizes the drawer, so the values stand at its own default width.
  await openListOf(page, symbols);
  await pushQuotes(page, [
    quoteOf('NAS100', { last: '105234.50', change: '-1234.50', changePercent: '-1.17' }),
    quoteOf('EURUSD', { last: '1.10010', change: '0.00120', changePercent: '0.11' }),
    quoteOf('XAUUSD', { last: '2400.00', change: '1.500', changePercent: '0.06' }),
  ]);
  await expect(priceCells(page, 'NAS100')).toHaveText(['105234.50', `${MINUS}1234.50`, `${MINUS}1.17%`]);

  for (const symbol of symbols) {
    const label = symbolRow(page, symbol).locator('.watchlist-row-label');
    const isCutOff = await label.evaluate((element) => element.scrollWidth > element.clientWidth);
    expect(isCutOff, `${symbol} keeps its whole name at the drawer's default width`).toBe(false);
  }

  const headingEdges = await Promise.all(PRICE_HEADINGS.map((name) => textRightEdge(headingButton(page, name))));
  for (const symbol of symbols) {
    const cells = priceCells(page, symbol);
    await expect(cells).toHaveCount(PRICE_HEADINGS.length);
    for (let index = 0; index < headingEdges.length; index += 1) {
      const valueEdge = await textRightEdge(cells.nth(index));
      expect(Math.abs(valueEdge - headingEdges[index])).toBeLessThanOrEqual(1);
    }
  }

  await expectValuesWhole(page, symbols);
  expect(await drawerOverflow(page)).toBeLessThanOrEqual(1);
});

test('the remove button leaves the last value readable until the row is hovered', async ({ page }) => {
  await gotoWithStub(page);
  await waitForLiveChart(page);
  await openListOf(page, ['EURUSD']);
  await pushQuotes(page, [quoteOf('EURUSD', { last: '1.10010' })]);
  await expect(priceCells(page, 'EURUSD').first()).toHaveText('1.10010');

  await symbolButton(page, 'EURUSD').click();
  await page.mouse.move(0, 0);

  const row = symbolRow(page, 'EURUSD');
  const remove = row.getByRole('button', { name: 'Remove EURUSD', exact: true });
  await expect(remove).toHaveCSS('opacity', '0');
  await expect(priceCells(page, 'EURUSD').first()).toBeVisible();

  await row.hover();
  await expect(remove).toHaveCSS('opacity', '1');
});

test('the settings menu hides the change column and a reload keeps it hidden', async ({ page }) => {
  await gotoWithStub(page);
  await openListOf(page, ['EURUSD']);
  await toggleColumn(page, 'Change');

  await expect(headingButton(page, 'Change')).toHaveCount(0);
  await expect(priceCells(page, 'EURUSD')).toHaveCount(2);

  await page.reload();
  await waitForLiveChart(page);
  await openWatchlistDrawer(page);

  await expect(headingButton(page, 'Last')).toBeVisible();
  await expect(headingButton(page, 'Change %')).toBeVisible();
  await expect(headingButton(page, 'Change')).toHaveCount(0);
  await expect(priceCells(page, 'EURUSD')).toHaveCount(2);
});

test('ten open and close cycles leave no quote listener and an empty last request', async ({ page }) => {
  test.slow();
  await gotoWithStub(page);
  await openListOf(page, ['EURUSD']);

  for (let cycle = 0; cycle < OPEN_CLOSE_CYCLES; cycle += 1) {
    await closeWatchlistDrawer(page);
    await openWatchlistDrawer(page);
  }
  await closeWatchlistDrawer(page);

  await expect.poll(() => listenerCount(page, 'watch-quotes'), { timeout: LISTENER_POLL_TIMEOUT_MS }).toBe(0);
  expect(await lastQuotedSymbols(page)).toEqual([]);
});

test('a bridge disconnect leaves a dash where every price stood', async ({ page }) => {
  const symbols = ['EURUSD', 'GBPUSD'];
  await gotoWithStub(page);
  await openListOf(page, symbols);
  await pushQuotes(page, [quoteOf('EURUSD', { last: '1.10010' }), quoteOf('GBPUSD', { last: '1.20000' })]);
  await expect(priceCells(page, 'EURUSD')).toHaveText(['1.10010', '0.00100', '0.10%']);

  await pushEvent(page, 'bridge-status', { state: 'disconnected', message: 'bridge offline' });

  for (const symbol of symbols) {
    await expect(priceCells(page, symbol)).toHaveText(NO_PRICES);
  }
});
