import { expect, test, type Page } from '@playwright/test';
import { INITIAL_TICK_BARS } from '../src/features/bridge/market/chartTickBars';
import { tickBarTimeline, type FoldGrouping } from '../src/features/chart/engine/bars/tickBarTimeline';
import type { IndicatorTick } from '../src/shared/bridge/types';
import { clearPriceAxisPaints, priceAxisPaints, recordPriceAxisText } from './helpers/canvasText';
import { openChart } from './helpers/openChart';
import {
  chartBars,
  chooseInterval,
  chooseTypedInterval,
  countdownTexts,
  intervalButton,
  invocationsOf,
  openIntervalMenu,
  quote,
  tickAt,
  tickReads,
} from './helpers/tickChartPage';
import {
  STUB_NOW,
  brokerSymbolFixture,
  eurusdFormingBar,
  gotoWithStub,
  pushEvent,
  type RecordedTicks,
} from './helpers/tauriStub';
import { MS_PER_SECOND } from '../src/shared/time/units';

/**
 * The chart's range intervals: bars of N ticks of price, which the host groups from the chart symbol's raw
 * ticks, which the chart keeps live from the quotes, and whose older pages a scroll reads back to.
 */

/** The ticks of price one R10 bar spans, and the tick size the stub's EURUSD trades in. */
const RANGE_TICKS = 10;
const TICK_SIZE = Number('0.00001');
/** The price one R10 bar spans: the ticks it counts, each as wide as the symbol's own tick size. */
const RANGE_SPAN = RANGE_TICKS * TICK_SIZE;
/** The grouping the chart folds an R10 bar with, which carries the tick size the interval itself does not. */
const RANGE_GROUPING: FoldGrouping = { kind: 'range', rangeTicks: RANGE_TICKS, tickSize: TICK_SIZE };
/** The ticks of price a tick steps past a bar's edge to break it: one whole range and a tick. */
const RANGE_BREAK_TICKS = 11;
/** The interval a typed `10R` names, and the label the chart's own button carries for it. */
const RANGE_INTERVAL = 'R10';
const RANGE_LABEL = '10R';
/** The symbol spec the chart reads a range's tick size from, which the stub reports with its history. */
const eurusd = brokerSymbolFixture('EURUSD', 'Euro vs US Dollar');

/** The instant the first of the three ticks quotes at. */
const FIRST_TICK_MS = STUB_NOW - 3 * MS_PER_SECOND;
const FIRST_TICK_SECONDS = FIRST_TICK_MS / MS_PER_SECOND;
/** Three ticks that build two R10 bars: the second reaches the bar's far edge, the third breaks it. */
const SMALL_TICKS = [
  tickAt(FIRST_TICK_MS, '1.0850'),
  tickAt(FIRST_TICK_MS + MS_PER_SECOND, '1.0851'),
  tickAt(FIRST_TICK_MS + 2 * MS_PER_SECOND, '1.0852'),
];
const SMALL_FEED: RecordedTicks[] = [{ symbol: 'EURUSD', ticks: SMALL_TICKS }];
/** The price a bar closes on when a tick breaks its range: the bar's far edge and one range past it. */
const FIRST_BOUND = 1.085 + RANGE_SPAN;
const SECOND_BOUND = FIRST_BOUND + RANGE_SPAN;

/** The quote that jumps several ranges: three and a half ranges above the forming bar's edge. */
const JUMP_MS = STUB_NOW + MS_PER_SECOND;
const JUMP_PRICE = '1.08555';
/** The bars that jump draws: the bar it closes on its edge, one filler per range it skipped, and its own bar. */
const JUMPED_BAR_COUNT = 6;
/** The fillers the jump appends, one per range it skipped over and no tick quoted in. */
const SKIPPED_BAR_INDICES = [2, 3, 4];
/** The volume a bar holding no tick of its own carries. */
const FILLER_VOLUME = 0;

/** The instant a rebuild test's feed starts at, which its ticks then walk a second at a time. */
const FEED_START_MS = STUB_NOW - 3000 * MS_PER_SECOND;
/** The price the ticks before the opening pane quote at, which a rebuilt first bar opens on. */
const OLDER_TICK_PRICE = 1.0845;
/** The price the ticks of the opening pane quote at. */
const READ_TICK_PRICE = 1.085;

/**
 * `count` ticks a second apart from `firstMs`, each a whole range and a tick above the one before: every tick
 * breaks the bar it meets and opens the next, so a feed builds one bar per tick and no bar's open leaves the
 * range it opened in.
 */
function risingRangeTicks(firstMs: number, count: number, basePrice: number): IndicatorTick[] {
  return Array.from({ length: count }, (_, index) =>
    tickAt(firstMs + index * MS_PER_SECOND, (basePrice + index * RANGE_BREAK_TICKS * TICK_SIZE).toFixed(5)),
  );
}

/** A feed of `olderCount` ticks at a price of their own, then the `readCount` ticks the opening pane is built from. */
function rangeFeed(olderCount: number, readCount: number): RecordedTicks[] {
  return [
    {
      symbol: 'EURUSD',
      ticks: [
        ...risingRangeTicks(FEED_START_MS, olderCount, OLDER_TICK_PRICE),
        ...risingRangeTicks(FEED_START_MS + olderCount * MS_PER_SECOND, readCount, READ_TICK_PRICE),
      ],
    },
  ];
}

/** A feed whose older ticks still fit one page, so the first scroll rebuilds the whole series. */
const REBUILT_FEED = rangeFeed(200, 500);
/** The whole series that feed builds, which the chart opens on one pane of and a rebuilt draw replaces. */
const REBUILT_SERIES = tickBarTimeline(REBUILT_FEED[0].ticks, RANGE_GROUPING).bars;
/** A feed whose older ticks need more than one page, so a scroll that rebuilt once can ask for another. */
const PAGED_FEED = rangeFeed(200, 1400);

/** Scrolls the pane to the bars before its oldest one, which is what asks the host for an older page. */
async function scrollToOldestBar(page: Page): Promise<void> {
  await page.evaluate(() => window.__chartTest?.scrollToRange({ from: -2, to: 14 }));
}

/** The price the feed's tick at `barSeconds` quoted, which the first bar of a rebuilt series opens on. */
function tickPriceAt(barSeconds: number): number {
  const tick = PAGED_FEED[0].ticks.find((entry) => entry.timeMs === barSeconds * MS_PER_SECOND);
  if (tick === undefined) {
    throw new Error('No recorded tick opened that bar.');
  }
  return Number(tick.bid);
}

/** Opens EURUSD on R10 over `recordedTicks` and waits for the `bars` the host's first draw holds. */
/** Scrolls past the oldest bar and waits for the older tick read the scroll asks for. */
async function scrollUntilOlderRead(page: Page): Promise<void> {
  const readsBefore = await tickReads(page);
  await scrollToOldestBar(page);
  await expect.poll(() => tickReads(page), { timeout: 15_000 }).toBeGreaterThan(readsBefore);
}

async function openRangeChart(page: Page, recordedTicks: RecordedTicks[], bars: number): Promise<void> {
  await gotoWithStub(page, { recordedTicks, symbolInfo: eurusd });
  await openChart(page);
  await chooseTypedInterval(page, RANGE_LABEL);
  await expect.poll(async () => (await chartBars(page)).length, { timeout: 20_000 }).toBe(bars);
}

test('picking R10 asks the host for its range bars, which draw two bars of ten ticks of price', async ({ page }) => {
  await openRangeChart(page, SMALL_FEED, 2);
  const shows = await invocationsOf(page, 'show_chart_tick_bars');
  expect(shows).toHaveLength(1);
  expect(shows[0].args).toMatchObject({
    symbol: 'EURUSD',
    interval: RANGE_INTERVAL,
    grouping: { kind: 'range', count: RANGE_TICKS },
  });
  expect(await chartBars(page)).toEqual([
    { time: FIRST_TICK_SECONDS, open: 1.085, high: FIRST_BOUND, low: 1.085, close: FIRST_BOUND, volume: 2 },
    {
      time: FIRST_TICK_SECONDS + 2,
      open: FIRST_BOUND,
      high: 1.0852,
      low: FIRST_BOUND,
      close: 1.0852,
      volume: 1,
    },
  ]);
  await expect(intervalButton(page, RANGE_LABEL)).toHaveAttribute('aria-pressed', 'true');
});

test('a quote that breaks the range closes the bar on its bound and opens the next on it', async ({ page }) => {
  await openRangeChart(page, SMALL_FEED, 2);

  await pushEvent(page, 'quote-update', quote(STUB_NOW + MS_PER_SECOND, '1.0853'));

  await expect.poll(async () => (await chartBars(page)).length).toBe(3);
  const bars = await chartBars(page);
  expect(bars[1]).toMatchObject({ close: SECOND_BOUND, high: SECOND_BOUND });
  expect(bars[2]).toMatchObject({ open: SECOND_BOUND, low: SECOND_BOUND, close: 1.0853, volume: 1 });
});

test('a quote that jumps several ranges draws the closed bar, a filler for every range it skipped and its own bar', async ({
  page,
}) => {
  await openRangeChart(page, SMALL_FEED, 2);

  await pushEvent(page, 'quote-update', quote(JUMP_MS, JUMP_PRICE));

  await expect.poll(async () => (await chartBars(page)).length).toBe(JUMPED_BAR_COUNT);
  const bars = await chartBars(page);
  expect(bars).toEqual(tickBarTimeline([...SMALL_TICKS, tickAt(JUMP_MS, JUMP_PRICE)], RANGE_GROUPING).bars);
  // The ranges the jump skipped hold no tick, so the bars filling them carry no volume.
  const fillerVolumes = SKIPPED_BAR_INDICES.map((index) => bars[index].volume);
  expect(fillerVolumes).toEqual(SKIPPED_BAR_INDICES.map(() => FILLER_VOLUME));
});

test('an R10 chart draws no bar countdown', async ({ page }) => {
  await recordPriceAxisText(page);
  await gotoWithStub(page, { recordedTicks: SMALL_FEED, symbolInfo: eurusd });
  await openChart(page);
  await scrollToOldestBar(page);
  // Light the countdown on the M5 window first, so its absence afterwards is the range interval's doing.
  await pushEvent(page, 'bar-update', { symbol: 'EURUSD', timeframe: 'M5', candle: eurusdFormingBar });
  await pushEvent(page, 'quote-update', quote(STUB_NOW + 14_500));
  await pushEvent(page, 'quote-update', quote(STUB_NOW + 15_500));
  await expect.poll(async () => (await countdownTexts(page)).length).toBeGreaterThan(0);

  await chooseTypedInterval(page, RANGE_LABEL);
  await expect.poll(async () => (await chartBars(page)).length).toBe(2);
  await clearPriceAxisPaints(page);
  // A quote repaints the axis; the tag it carried on the M5 window must not come back.
  await pushEvent(page, 'quote-update', quote(STUB_NOW + 16_500, '1.0853'));
  await expect.poll(async () => (await priceAxisPaints(page)).length).toBeGreaterThan(0);
  expect(await countdownTexts(page)).toEqual([]);
});

test('scrolling past the oldest range bar rebuilds the series from the older ticks', async ({ page }) => {
  await openRangeChart(page, REBUILT_FEED, INITIAL_TICK_BARS);
  // The host's own grouping of the recorded ticks reaches the chart whole, a pane of it at a time.
  expect(await chartBars(page)).toEqual(REBUILT_SERIES.slice(-INITIAL_TICK_BARS));
  const drawnBefore = await chartBars(page);

  await scrollUntilOlderRead(page);
  await expect.poll(async () => (await chartBars(page)).length, { timeout: 15_000 }).toBe(REBUILT_SERIES.length);
  const drawnAfter = await chartBars(page);
  // The rebuilt series replaces the pane instead of standing in front of it, from the oldest tick of the feed...
  expect(drawnAfter).toEqual(REBUILT_SERIES);
  // ...whose price is what its first bar opens on.
  expect(drawnAfter[0].open).toBe(OLDER_TICK_PRICE);
  expect(drawnAfter[0].time).toBeLessThan(drawnBefore[0].time);
});

test('a rebuilt range draw settles the older ask, so the next scroll asks for the page before it', async ({ page }) => {
  await openRangeChart(page, PAGED_FEED, INITIAL_TICK_BARS);
  const paneBefore = await chartBars(page);

  await scrollUntilOlderRead(page);
  await expect.poll(async () => (await chartBars(page)).length, { timeout: 15_000 }).toBeGreaterThan(INITIAL_TICK_BARS);
  const rebuilt = await chartBars(page);
  const readsAfterRebuild = await tickReads(page);
  // The rebuilt series reaches further back, and its first bar opens on the price of the tick it covers.
  expect(rebuilt[0].time).toBeLessThan(paneBefore[0].time);
  expect(rebuilt[0].open).toBe(tickPriceAt(rebuilt[0].time));

  await scrollToOldestBar(page);

  // The rebuilt draw settled the ask in flight: this scroll reads the page before the one it drew.
  await expect.poll(() => tickReads(page), { timeout: 15_000 }).toBeGreaterThan(readsAfterRebuild);
});

test.describe('the range intervals in the interval menu', () => {
  /** The preset the section's second row offers, which a menu choice of it asks the host to fold. */
  const MENU_RANGE_TICKS = 50;
  const MENU_RANGE_CODE = 'R50';
  const MENU_RANGE_ROW = 'Range 50';
  const MENU_RANGE_LABEL = '50R';
  /** Text that names no interval, which the input answers with the examples it does take. */
  const UNREADABLE_INPUT = 'no interval';

  test('the menu lists a Range section after Ticks with its four choices', async ({ page }) => {
    await gotoWithStub(page);
    const menu = await openIntervalMenu(page);
    const headings = menu.locator('.timeframe-menu-heading');
    const rows = menu.locator('.timeframe-menu-select');

    await expect(headings.nth(0)).toHaveText('Ticks');
    await expect(headings.nth(1)).toHaveText('Range');
    await expect(rows.nth(4)).toHaveText('Range 10');
    await expect(rows.nth(5)).toHaveText(MENU_RANGE_ROW);
    await expect(rows.nth(6)).toHaveText('Range 100');
    await expect(rows.nth(7)).toHaveText('Range 500');
    // The MT5 sections follow the range presets, as they followed the tick ones.
    await expect(rows.nth(8)).toHaveText('1 minute');
  });

  test('choosing Range 50 from the menu asks the host for its fifty-tick bars', async ({ page }) => {
    await gotoWithStub(page, { recordedTicks: SMALL_FEED, symbolInfo: eurusd });
    await openChart(page);

    await chooseInterval(page, MENU_RANGE_ROW);

    await expect.poll(async () => (await invocationsOf(page, 'show_chart_tick_bars')).length).toBe(1);
    const shows = await invocationsOf(page, 'show_chart_tick_bars');
    expect(shows[0].args).toMatchObject({
      symbol: 'EURUSD',
      interval: MENU_RANGE_CODE,
      grouping: { kind: 'range', count: MENU_RANGE_TICKS },
    });
    await expect(intervalButton(page, MENU_RANGE_LABEL)).toHaveAttribute('aria-pressed', 'true');
  });

  test('typing 50R selects the preset the menu lists and adds no interval of its own', async ({ page }) => {
    await gotoWithStub(page, { recordedTicks: SMALL_FEED, symbolInfo: eurusd });
    await openChart(page);

    await chooseTypedInterval(page, MENU_RANGE_LABEL);

    await expect(intervalButton(page, MENU_RANGE_LABEL)).toHaveAttribute('aria-pressed', 'true');
    const menu = await openIntervalMenu(page);
    await expect(menu.getByRole('button', { name: MENU_RANGE_ROW, exact: true })).toBeVisible();
    // Only an interval the user's own input brings carries the menu's remove button.
    await expect(menu.locator('.timeframe-menu-remove')).toHaveCount(0);
  });

  test('the interval input names the range form beside its other examples', async ({ page }) => {
    await gotoWithStub(page);
    const menu = await openIntervalMenu(page);
    const input = menu.getByLabel('Custom interval', { exact: true });

    await expect(input).toHaveAttribute('placeholder', /10R/);

    await input.fill(UNREADABLE_INPUT);
    await input.press('Enter');

    await expect(menu.getByRole('alert')).toContainText('10R');
  });
});
