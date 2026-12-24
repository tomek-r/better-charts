import { expect, test, type Locator, type Page } from '@playwright/test';
import { TREND_LINE_GROUP, TREND_LINE_LABEL, chartDrawingCounts } from './helpers/chartGridPage';
import { EURUSD_CHART_ID, chartTab, pickInSearch } from './helpers/chartTabsPage';
import { openTradePanel } from './helpers/panel';
import {
  type SavedBar,
  type StoredBar,
  drawnBars,
  editSavedBars,
  leaveForGbpUsd,
  openLiveTabs,
  raisedClose,
  savedBarsLabel,
  savedEntry,
} from './helpers/savedBarsPage';
import { stubInvocations } from './helpers/tauriStub';
import { pickRailTool } from './helpers/toolRailPage';

// A chart that still draws its saved bars until its live window arrives: the ticket, the drawing
// tools and the symbol search must treat that picture as stale.

/** The label of the chart the page marks as its market chart, which turns inert on saved bars. */
const MARKET_CHART_LABEL = 'Market chart';

/** The tab whose chart saves its bars when another tab is selected, then draws them on return. */
const EURUSD_TAB = 'EURUSD';

/** The symbol the specs pick over the saved picture or over the live bars that replace it. */
const NAS100_SYMBOL = 'NAS100';

/** The heading level that carries the chart header's symbol. */
const SYMBOL_HEADING_LEVEL = 1;

/** The accessible name of the button that opens the symbol search. */
const SYMBOL_SEARCH_BUTTON = 'Search symbols';

/** The order ticket and the price buttons that would quote the chart's prices. */
const ORDER_TICKET = 'section.order-ticket';
const TICKET_BUY_PRICE = '.ticket-quote-side.buy';
const TICKET_SELL_PRICE = '.ticket-quote-side.sell';

/** The commands a gesture on a live chart sends, and of which an inert chart sends none. */
const CHART_ACTION_COMMANDS = ['submit_order', 'request_order_check', 'request_risk_preview', 'request_history_page'];

/** The numbers a text carries, such as the prices of the ticket's buy and sell buttons. */
const NUMBER_PATTERN = /\d+(?:\.\d+)?/g;

/** Where a gesture lands on the chart: well inside its left and right halves, at its middle height. */
const LEFT_FRACTION = 0.25;
const RIGHT_FRACTION = 0.75;
const MIDDLE_FRACTION = 0.5;

/** A wheel gesture scrolls one notch straight down. */
const WHEEL_HORIZONTAL_DELTA = 0;
const WHEEL_VERTICAL_DELTA = 120;

/** How many matching elements a locator shows when the expected element is absent. */
const NO_ELEMENTS = 0;

/** How many trend lines a pane holds when nothing was drawn on it. */
const NO_DRAWING = 0;

/** How many bars a chart holds once a live window has arrived. */
const ONE_BAR = 1;

/** A point on the chart's surface. */
interface ChartPoint {
  x: number;
  y: number;
}

/** The chart the page marks as its market chart. */
function chartSurface(page: Page): Locator {
  return page.getByLabel(MARKET_CHART_LABEL);
}

/** The symbol the chart header shows. */
function symbolHeading(page: Page): Locator {
  return page.getByRole('heading', { level: SYMBOL_HEADING_LEVEL });
}

/** The bars stored for EURUSD, which its chart draws as the saved picture when its tab reopens. */
async function storedEurUsdBars(page: Page): Promise<SavedBar[]> {
  const entry = await savedEntry(page, EURUSD_CHART_ID);
  if (entry === undefined) {
    throw new Error(`No saved bars for ${EURUSD_CHART_ID}`);
  }
  return drawnBars(entry);
}

/** Raises the stored EURUSD bars so their prices appear in no live quote. */
async function raiseEurUsdBars(page: Page): Promise<void> {
  await editSavedBars(page, EURUSD_CHART_ID, (entry) => ({
    ...entry,
    bars: (entry.bars as StoredBar[]).map(raisedClose),
  }));
}

/** How many bars every live chart on screen holds. */
async function liveBarCount(page: Page): Promise<number> {
  return page.evaluate(() => {
    const charts = (window as unknown as { __chartTests?: { data(): SavedBar[] }[] }).__chartTests ?? [];
    return charts.flatMap((chart) => chart.data()).length;
  });
}

/** The prices of the newest bar of the saved picture, any of which a stale ticket could quote. */
function newestBarPrices(bars: SavedBar[]): number[] {
  const newest = bars.at(-1);
  if (newest === undefined) {
    throw new Error('The saved picture holds no bars');
  }
  return [newest.open, newest.high, newest.low, newest.close];
}

/** Every number written in `text`. */
function numbersIn(text: string): number[] {
  return (text.match(NUMBER_PATTERN) ?? []).map(Number);
}

/** The numbers the ticket's price buttons show. */
async function ticketPrices(page: Page): Promise<number[]> {
  const sides = page.locator(`${TICKET_BUY_PRICE}, ${TICKET_SELL_PRICE}`);
  return (await sides.allTextContents()).flatMap(numbersIn);
}

/** The ticket quotes none of the prices the saved picture holds. */
async function expectTicketQuotesNoPicturePrice(page: Page, pictureBars: SavedBar[]): Promise<void> {
  const picture = newestBarPrices(pictureBars);
  const quoted = (await ticketPrices(page)).filter((price) => picture.includes(price));
  expect(quoted, 'The ticket quotes the saved picture').toEqual([]);
}

/** Opens live EURUSD, applies `prepareLiveChart`, then leaves it so its chart saves its bars. */
async function leaveLiveEurUsd(page: Page, prepareLiveChart?: (page: Page) => Promise<void>): Promise<void> {
  await openLiveTabs(page);
  if (prepareLiveChart !== undefined) {
    await prepareLiveChart(page);
  }
  await leaveForGbpUsd(page);
}

/** Reopens the EURUSD tab and waits for the saved picture it draws. */
async function reopenEurUsdSavedPicture(page: Page): Promise<void> {
  await chartTab(page, EURUSD_TAB).click();
  await expect(savedBarsLabel(page)).toBeVisible();
  await expect(chartSurface(page)).toHaveJSProperty('inert', true);
}

/** Waits until the live window replaces the saved picture with bars. */
async function waitForLiveBars(page: Page): Promise<void> {
  await expect(savedBarsLabel(page)).toBeHidden();
  await expect.poll(async () => liveBarCount(page)).toBeGreaterThanOrEqual(ONE_BAR);
}

/** Picks the trend line on the live chart's tool rail. */
async function pickTrendLine(page: Page): Promise<void> {
  await pickRailTool(page, TREND_LINE_GROUP, TREND_LINE_LABEL);
}

/** The point `fractionX` across the middle of the chart's box. */
async function chartPoint(page: Page, fractionX: number): Promise<ChartPoint> {
  const box = await chartSurface(page).boundingBox();
  if (box === null) {
    throw new Error('The market chart has no box to press');
  }
  return { x: box.x + box.width * fractionX, y: box.y + box.height * MIDDLE_FRACTION };
}

/** The two points on the chart that a gesture lands between. */
async function chartGesturePoints(page: Page): Promise<[ChartPoint, ChartPoint]> {
  return [await chartPoint(page, LEFT_FRACTION), await chartPoint(page, RIGHT_FRACTION)];
}

/** The commands the window sent after `since`, limited to the ones a gesture on a chart would send. */
async function chartActionCommands(page: Page, since: number): Promise<string[]> {
  const commands = await stubInvocations(page);
  const sent = commands.slice(since).map((command) => command.cmd);
  return sent.filter((command) => CHART_ACTION_COMMANDS.includes(command));
}

/** Presses, drags, wheels and right-clicks the chart, the gestures a live chart answers. */
async function gestureChart(page: Page): Promise<void> {
  const [left, right] = await chartGesturePoints(page);
  await page.mouse.click(left.x, left.y);
  await page.mouse.move(left.x, left.y);
  await page.mouse.down();
  await page.mouse.move(right.x, right.y);
  await page.mouse.up();
  await page.mouse.move(left.x, left.y);
  await page.mouse.wheel(WHEEL_HORIZONTAL_DELTA, WHEEL_VERTICAL_DELTA);
  await page.mouse.click(right.x, right.y, { button: 'right' });
}

/** Presses the chart twice, at the two points where a trend line starts and ends. */
async function pressChartTwice(page: Page): Promise<void> {
  const [left, right] = await chartGesturePoints(page);
  await page.mouse.click(left.x, left.y);
  await page.mouse.click(right.x, right.y);
}

/** Opens the symbol search with the search button. */
async function openSymbolSearch(page: Page): Promise<void> {
  await page.getByRole('button', { name: SYMBOL_SEARCH_BUTTON }).click();
}

/** No pane holds a drawing. */
async function expectNoDrawing(page: Page): Promise<void> {
  await expect.poll(async () => chartDrawingCounts(page)).toEqual([NO_DRAWING]);
}

/** The chart is on NAS100 and holds live bars. */
async function expectNas100WithBars(page: Page): Promise<void> {
  await expect(symbolHeading(page)).toHaveText(NAS100_SYMBOL);
  await expect.poll(async () => liveBarCount(page)).toBeGreaterThanOrEqual(ONE_BAR);
}

test('the ticket and an inert chart answer nothing while the saved picture is shown', async ({ page }) => {
  await leaveLiveEurUsd(page, openTradePanel);
  await raiseEurUsdBars(page);
  const pictureBars = await storedEurUsdBars(page);
  await reopenEurUsdSavedPicture(page);

  await expect(page.locator(ORDER_TICKET)).toBeVisible();
  await expectTicketQuotesNoPicturePrice(page, pictureBars);
  await expect(savedBarsLabel(page)).toBeVisible();

  const commandsBefore = (await stubInvocations(page)).length;
  await gestureChart(page);
  await expect(savedBarsLabel(page)).toBeVisible();
  expect(await chartActionCommands(page, commandsBefore)).toEqual([]);
  await expect(page.getByRole('menu')).toHaveCount(NO_ELEMENTS);
  await expect(savedBarsLabel(page)).toBeVisible();
});

test('the trend line draws nothing on the saved picture, also after live bars land', async ({ page }) => {
  await leaveLiveEurUsd(page, pickTrendLine);
  await reopenEurUsdSavedPicture(page);

  await pressChartTwice(page);
  await expect(savedBarsLabel(page)).toBeVisible();
  await expectNoDrawing(page);

  await waitForLiveBars(page);
  await expectNoDrawing(page);
});

test('picking NAS100 with the search button while the picture is shown ends on it with bars', async ({ page }) => {
  await leaveLiveEurUsd(page);
  await reopenEurUsdSavedPicture(page);

  await openSymbolSearch(page);
  await expect(savedBarsLabel(page)).toBeVisible();
  await pickInSearch(page, NAS100_SYMBOL);

  await expect(savedBarsLabel(page)).toHaveCount(NO_ELEMENTS);
  await expectNas100WithBars(page);
});

test('picking NAS100 after live bars landed ends on it with bars', async ({ page }) => {
  await leaveLiveEurUsd(page);
  await reopenEurUsdSavedPicture(page);
  await waitForLiveBars(page);

  await openSymbolSearch(page);
  await pickInSearch(page, NAS100_SYMBOL);

  await expectNas100WithBars(page);
});
