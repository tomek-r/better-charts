import { expect, test, type Page } from '@playwright/test';
import { TREND_LINE_GROUP, TREND_LINE_LABEL, chartDrawingCounts } from './helpers/chartGridPage';
import { EURUSD_CHART_ID, chartTab, pickInSearch } from './helpers/chartTabsPage';
import { openTradePanel } from './helpers/panel';
import {
  type SavedBar,
  type StoredBar,
  drawnBars,
  editSavedBars,
  leaveAndEvictEurUsd,
  openLiveTabsWithEviction,
  raisedClose,
  savedBarsLabel,
  savedEntry,
} from './helpers/savedBarsPage';
import { stubInvocations } from './helpers/tauriStub';
import { pickRailTool } from './helpers/toolRailPage';

// A chart that still draws its saved bars until its live window arrives: the ticket, the drawing
// tools and the symbol search must treat that picture as stale.

const MARKET_CHART_LABEL = 'Market chart';
const EURUSD_TAB = 'EURUSD';
const NAS100_SYMBOL = 'NAS100';
const SYMBOL_HEADING_LEVEL = 1;
const SYMBOL_SEARCH_BUTTON = 'Search symbols';

const ORDER_TICKET = 'section.order-ticket';
const TICKET_PRICE_SIDES = '.ticket-quote-side.buy, .ticket-quote-side.sell';

/** The commands a gesture on a live chart sends, and of which an inert chart sends none. */
const CHART_ACTION_COMMANDS = ['submit_order', 'request_order_check', 'request_risk_preview', 'request_history_page'];

const NUMBER_PATTERN = /\d+(?:\.\d+)?/g;

/** Where a gesture lands: inside the chart's left and right halves, at its middle height. */
const LEFT_FRACTION = 0.25;
const RIGHT_FRACTION = 0.75;
const MIDDLE_FRACTION = 0.5;

/** A wheel gesture scrolls one notch straight down. */
const WHEEL_HORIZONTAL_DELTA = 0;
const WHEEL_VERTICAL_DELTA = 120;

/** How many elements or drawings the waits expect when there should be none. */
const NONE = 0;

/** How many bars a chart holds once its live window has arrived. */
const ONE_BAR = 1;

/** A point on the chart's surface. */
interface ChartPoint {
  x: number;
  y: number;
}

/** The saved picture of EURUSD, with its stored bars raised off every live quote. */
async function raisedSavedPicture(page: Page): Promise<SavedBar[]> {
  await editSavedBars(page, EURUSD_CHART_ID, (entry) => ({
    ...entry,
    bars: (entry.bars as StoredBar[]).map(raisedClose),
  }));
  const entry = await savedEntry(page, EURUSD_CHART_ID);
  if (entry === undefined) {
    throw new Error(`No saved bars for ${EURUSD_CHART_ID}`);
  }
  return drawnBars(entry);
}

/** How many bars every live chart on screen holds. */
async function liveBarCount(page: Page): Promise<number> {
  return page.evaluate(() => {
    const charts = (window as unknown as { __chartTests?: { data(): SavedBar[] }[] }).__chartTests ?? [];
    return charts.flatMap((chart) => chart.data()).length;
  });
}

/** The ticket quotes none of the newest bar's prices of the saved picture. */
async function expectTicketQuotesNoPicturePrice(page: Page, pictureBars: SavedBar[]): Promise<void> {
  const newest = pictureBars.at(-1);
  if (newest === undefined) {
    throw new Error('The saved picture holds no bars');
  }
  const picture = [newest.open, newest.high, newest.low, newest.close];
  const quoted = (await page.locator(TICKET_PRICE_SIDES).allTextContents())
    .flatMap((text) => (text.match(NUMBER_PATTERN) ?? []).map(Number))
    .filter((price) => picture.includes(price));
  expect(quoted, 'The ticket quotes the saved picture').toEqual([]);
}

/** Opens live EURUSD, applies `prepareLiveChart`, then leaves for an eight-pane tab to evict EURUSD. */
async function leaveLiveEurUsd(page: Page, prepareLiveChart?: (page: Page) => Promise<void>): Promise<void> {
  await openLiveTabsWithEviction(page);
  await prepareLiveChart?.(page);
  await leaveAndEvictEurUsd(page);
}

/** Reopens the EURUSD tab, which draws its saved picture and turns inert until live bars land. */
async function reopenEurUsdSavedPicture(page: Page): Promise<void> {
  await chartTab(page, EURUSD_TAB).click();
  await expect(savedBarsLabel(page)).toBeVisible();
  await expect(page.getByLabel(MARKET_CHART_LABEL)).toHaveJSProperty('inert', true);
}

async function waitForLiveBars(page: Page): Promise<void> {
  await expect(savedBarsLabel(page)).toBeHidden();
  await expect.poll(async () => liveBarCount(page)).toBeGreaterThanOrEqual(ONE_BAR);
}

/** The two points on the chart that a gesture lands between. */
async function chartGesturePoints(page: Page): Promise<[ChartPoint, ChartPoint]> {
  const box = await page.getByLabel(MARKET_CHART_LABEL).boundingBox();
  if (box === null) {
    throw new Error('The market chart has no box to press');
  }
  const middleY = box.y + box.height * MIDDLE_FRACTION;
  return [
    { x: box.x + box.width * LEFT_FRACTION, y: middleY },
    { x: box.x + box.width * RIGHT_FRACTION, y: middleY },
  ];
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

/** Presses the chart twice, where a trend line starts and ends. */
async function pressChartTwice(page: Page): Promise<void> {
  const [left, right] = await chartGesturePoints(page);
  await page.mouse.click(left.x, left.y);
  await page.mouse.click(right.x, right.y);
}

/** The chart shows NAS100 with live bars. */
async function expectNas100WithBars(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { level: SYMBOL_HEADING_LEVEL })).toHaveText(NAS100_SYMBOL);
  await expect.poll(async () => liveBarCount(page)).toBeGreaterThanOrEqual(ONE_BAR);
}

test('the ticket and an inert chart answer nothing while the saved picture is shown', async ({ page }) => {
  await leaveLiveEurUsd(page, openTradePanel);
  const pictureBars = await raisedSavedPicture(page);
  await reopenEurUsdSavedPicture(page);

  await expect(page.locator(ORDER_TICKET)).toBeVisible();
  await expectTicketQuotesNoPicturePrice(page, pictureBars);
  await expect(savedBarsLabel(page)).toBeVisible();

  const commandsBefore = (await stubInvocations(page)).length;
  await gestureChart(page);
  await expect(savedBarsLabel(page)).toBeVisible();
  const sentCommands = (await stubInvocations(page)).slice(commandsBefore).map((command) => command.cmd);
  expect(sentCommands.filter((command) => CHART_ACTION_COMMANDS.includes(command))).toEqual([]);
  await expect(page.getByRole('menu')).toHaveCount(NONE);
  await expect(savedBarsLabel(page)).toBeVisible();
});

test('the trend line draws nothing on the saved picture, also after live bars land', async ({ page }) => {
  await leaveLiveEurUsd(page, (chartPage) => pickRailTool(chartPage, TREND_LINE_GROUP, TREND_LINE_LABEL));
  await reopenEurUsdSavedPicture(page);

  await pressChartTwice(page);
  await expect(savedBarsLabel(page)).toBeVisible();
  await expect.poll(async () => chartDrawingCounts(page)).toEqual([NONE]);

  await waitForLiveBars(page);
  await expect.poll(async () => chartDrawingCounts(page)).toEqual([NONE]);
});

test('picking NAS100 with the search button while the picture is shown ends on it with bars', async ({ page }) => {
  await leaveLiveEurUsd(page);
  await reopenEurUsdSavedPicture(page);

  await page.getByRole('button', { name: SYMBOL_SEARCH_BUTTON }).click();
  await expect(savedBarsLabel(page)).toBeVisible();
  await pickInSearch(page, NAS100_SYMBOL);

  await expect(savedBarsLabel(page)).toHaveCount(NONE);
  await expectNas100WithBars(page);
});

test('picking NAS100 after live bars landed ends on it with bars', async ({ page }) => {
  await leaveLiveEurUsd(page);
  await reopenEurUsdSavedPicture(page);
  await waitForLiveBars(page);

  await page.getByRole('button', { name: SYMBOL_SEARCH_BUTTON }).click();
  await pickInSearch(page, NAS100_SYMBOL);

  await expectNas100WithBars(page);
});
