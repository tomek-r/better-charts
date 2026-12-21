import { expect, test, type Page } from '@playwright/test';
import type { IndicatorTick } from '../src/shared/bridge/types';
import { MIN_OLDER_CHUNK_BARS, olderChunkBars } from '../src/features/bridge/market/chartTickBars';
import { LENGTH_INPUT } from '../src/features/indicators/ema/emaIndicator';
import { clearPriceAxisPaints, priceAxisPaints, recordPriceAxisText } from './helpers/canvasText';
import { openChart } from './helpers/openChart';
import { EURUSD_CHART } from './helpers/savedIndicators';
import { tickBarTimeline, type FoldGrouping } from './helpers/tickBarTimeline';
import {
  chartBars,
  chooseInterval,
  chooseTypedInterval,
  countdownTexts,
  intervalButton,
  invocationsOf,
  openIntervalMenu,
  openingPaneBars,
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
 * The chart's range intervals: bars of N ticks of price, which the host groups from the chart symbol's raw ticks.
 * The host reads MT5's ticks again after each quote and publishes the bars they changed, so a quote's ticks
 * extend the bars on screen while a quote of its own changes none; a scroll reads one screen of older ticks back.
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
/** The tick MT5 records after the stub clock, which the quoted read takes: it breaks the newest bar's range. */
const BREAKING_TICKS = [tickAt(STUB_NOW + MS_PER_SECOND, '1.0853')];
const BREAKING_FEED: RecordedTicks[] = [{ symbol: 'EURUSD', ticks: [...SMALL_TICKS, ...BREAKING_TICKS] }];
/** The ticks MT5 records after the clock, each a range and a tick above the one before: a bar with a tick of its own. */
const JUMP_TICK_COUNT = 5;
const JUMP_TICKS = risingRangeTicks(STUB_NOW + MS_PER_SECOND, JUMP_TICK_COUNT, SECOND_BOUND + TICK_SIZE);
const JUMP_FEED: RecordedTicks[] = [{ symbol: 'EURUSD', ticks: [...SMALL_TICKS, ...JUMP_TICKS] }];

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

/** A feed the rebuild tests page back through to its first tick, one screen of older ticks at a time. */
const REBUILT_FEED = rangeFeed(200, 500);
/** The whole series that feed builds, which the chart opens on a pane of and a rebuild to its first tick replaces. */
const REBUILT_SERIES = tickBarTimeline(REBUILT_FEED[0].ticks, RANGE_GROUPING).bars;
/** A feed whose older ticks need more than one page, so a scroll that rebuilt once can ask for another. */
const PAGED_FEED = rangeFeed(200, 1400);
/** A feed whose ticks build far more range bars than the EMA's warm-up needs before the pane. */
const EMA_RANGE_FEED = rangeFeed(2000, 500);
const EMA_LENGTH = 200;
/** The bars the EMA's warm-up wants before the pane's first visible bar, which the chart reads older bars for. */
const EMA_MIN_BARS_BEFORE_PANE = 600;
/** The most older asks that fill may take: each chunk of bars grows with the series the chart draws. */
const EMA_MAX_OLDER_ASKS = 12;
const EMA_CHART_SETTINGS = {
  [EURUSD_CHART]: {
    indicators: [{ instanceId: 'ema-1', definitionId: 'ema', settings: { [LENGTH_INPUT]: EMA_LENGTH } }],
  },
};
/** The price the ticks after the clock continue the rebuilt feed's rise from: one break step above its newest tick. */
const LATER_TICK_PRICE =
  Number(REBUILT_FEED[0].ticks[REBUILT_FEED[0].ticks.length - 1].bid) + RANGE_BREAK_TICKS * TICK_SIZE;
/** The ticks MT5 records after the stub clock, each a whole range and a tick above the one before. */
const LATER_TICK_COUNT = 3;
const LATER_TICKS = risingRangeTicks(STUB_NOW + MS_PER_SECOND, LATER_TICK_COUNT, LATER_TICK_PRICE);
/** The rebuilt feed, plus the ticks only a quote after the clock makes the chart draw. */
const REBUILT_LIVE_FEED: RecordedTicks[] = [{ symbol: 'EURUSD', ticks: [...REBUILT_FEED[0].ticks, ...LATER_TICKS] }];
/** Bars the opening draw is capped at, so the load fills the rest of the pane a page at a time. */
const SHORT_OPENING_BARS = 10;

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

/** Scrolls past the oldest bar and waits for the older tick read the scroll asks for. */
async function scrollUntilOlderRead(page: Page): Promise<void> {
  const readsBefore = await tickReads(page);
  await scrollToOldestBar(page);
  await expect.poll(() => tickReads(page), { timeout: 15_000 }).toBeGreaterThan(readsBefore);
}

/**
 * Pages back one screen of older ticks at a time until the chart holds the whole record's series, and returns
 * once it does. A scroll reads one screen of older ticks, and a range series is folded from its oldest tick, so
 * only a read that reaches the record's first tick draws the series the whole record builds.
 */
async function scrollUntilWholeRecordRead(page: Page, expectedBars: number): Promise<void> {
  await expect
    .poll(
      async () => {
        await scrollUntilOlderRead(page);
        return (await chartBars(page)).length;
      },
      // The whole record can need many pages, so retry quickly enough for all of them to fit the timeout.
      { intervals: [100], timeout: 15_000 },
    )
    .toBe(expectedBars);
}

/**
 * Opens EURUSD on R10 over `recordedTicks`, with `chartSettingOverrides` seeded when given, and answers
 * the bars its opening draw holds: the pane the chart asked the host for, or every bar the feed's ticks
 * before its clock build. `openingBarsCap` opens the chart on fewer bars than the pane holds, leaving the
 * load to fill the rest of the pane a page at a time: those pages can rebuild the pane past the opening's
 * count before the wait reads it, so a capped opening waits for at least that many bars rather than exactly
 * them.
 */
async function openRangeChart(
  page: Page,
  recordedTicks: RecordedTicks[],
  openingBarsCap?: number,
  chartSettingOverrides?: Record<string, object>,
): Promise<number> {
  await gotoWithStub(page, {
    recordedTicks,
    symbolInfo: eurusd,
    ...(chartSettingOverrides === undefined ? {} : { chartSettingOverrides }),
    ...(openingBarsCap === undefined ? {} : { chartTickOpeningBars: openingBarsCap }),
  });
  await openChart(page);
  await chooseTypedInterval(page, RANGE_LABEL);
  const paneBars = await openingPaneBars(page);
  const [show] = await invocationsOf(page, 'show_chart_tick_bars');
  const drawnTicks = recordedTicks[0].ticks.filter((tick) => tick.timeMs <= Number(show.args.newestMs));
  const drawnBars = tickBarTimeline(drawnTicks, RANGE_GROUPING).bars.length;
  const openingBars = Math.min(paneBars, drawnBars, openingBarsCap ?? drawnBars);
  // The pages filling a capped opening rebuild the pane past its draw, so the exact count is already gone by
  // the time the poll reads it; an uncapped opening draws the whole pane at once, so its count stays exact.
  const shown = expect.poll(async () => (await chartBars(page)).length, { timeout: 20_000 });
  await (openingBarsCap === undefined ? shown.toBe(openingBars) : shown.toBeGreaterThanOrEqual(openingBars));
  return openingBars;
}

/** The pane's visible logical range, which the short-opening tests read while older pages are arriving. */
async function paneVisibleRange(page: Page): Promise<{ from: number; to: number } | null> {
  return page.evaluate(() => window.__chartTest!.visibleRange());
}

/** The bars the pane holds before its first visible bar. */
async function barsBeforePane(page: Page): Promise<number> {
  const range = await paneVisibleRange(page);
  return range === null ? 0 : Math.floor(range.from);
}

/** Lets `frames` animation frames pass, so a scheduled fill check has run before a test counts asks. */
async function waitForAnimationFrames(page: Page, frames: number): Promise<void> {
  await page.evaluate(async (count) => {
    for (let frame = 0; frame < count; frame += 1) {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    }
  }, frames);
}

/** Whether every ask of `asks` reaches at least as far as the one before it, the last ask aside. */
function chunksNeverShrink(asks: readonly number[]): boolean {
  return asks.every((ask, index) => index === 0 || index === asks.length - 1 || ask >= asks[index - 1]);
}

/** Waits until the pages filling a short opening have consumed the empty space before the oldest bar. */
async function waitForOpeningFill(page: Page): Promise<void> {
  await expect
    .poll(
      async () => {
        const range = await paneVisibleRange(page);
        return range !== null && range.from >= 0;
      },
      { timeout: 15_000 },
    )
    .toBe(true);
}

/** The lowest low and highest high of the bars the pane shows, which the price scale has to cover. */
async function visibleBarsPriceSpan(page: Page): Promise<{ low: number; high: number }> {
  const range = await paneVisibleRange(page);
  if (range === null) {
    throw new Error('The chart shows no visible range.');
  }
  const bars = await chartBars(page);
  const firstIndex = Math.max(0, Math.ceil(range.from));
  const lastIndex = Math.min(bars.length - 1, Math.floor(range.to));
  const shown = bars.slice(firstIndex, lastIndex + 1);
  return {
    low: Math.min(...shown.map((bar) => bar.low)),
    high: Math.max(...shown.map((bar) => bar.high)),
  };
}

test('picking R10 asks the host for its range bars, which draw two bars of ten ticks of price', async ({ page }) => {
  await openRangeChart(page, SMALL_FEED);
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
  await openRangeChart(page, BREAKING_FEED);

  // The quote's own instant carries the tick MT5 recorded for it, which the host reads after accepting it.
  await pushEvent(page, 'quote-update', quote(BREAKING_TICKS[0].timeMs, '1.0853'));

  await expect.poll(async () => (await chartBars(page)).length).toBe(3);
  const bars = await chartBars(page);
  expect(bars[1]).toMatchObject({ close: SECOND_BOUND, high: SECOND_BOUND });
  expect(bars[2]).toMatchObject({ open: SECOND_BOUND, low: SECOND_BOUND, close: 1.0853, volume: 1 });
});

test('a quote after a jump draws every range bar the recorded ticks build, each with ticks of its own', async ({
  page,
}) => {
  await openRangeChart(page, JUMP_FEED);

  // One quote at the last of the ticks MT5 recorded after the read opened: the host reads the whole jump at once.
  const newestTick = JUMP_TICKS[JUMP_TICKS.length - 1];
  await pushEvent(page, 'quote-update', quote(newestTick.timeMs, newestTick.bid));

  const recordedBars = tickBarTimeline(JUMP_FEED[0].ticks, RANGE_GROUPING).bars;
  await expect.poll(async () => (await chartBars(page)).length).toBe(recordedBars.length);
  expect(await chartBars(page)).toEqual(recordedBars);
  // Every bar the jump drew groups a tick of its own: none of them was stepped over without one.
  const jumpedBars = (await chartBars(page)).slice(2);
  expect(jumpedBars.every((bar) => bar.volume >= 1)).toBe(true);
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
  const openingBars = await openRangeChart(page, REBUILT_FEED);
  // The host's own grouping of the recorded ticks reaches the chart whole, a pane of it at a time.
  expect(await chartBars(page)).toEqual(REBUILT_SERIES.slice(-openingBars));
  const drawnBefore = await chartBars(page);

  // A scroll reads one screen of older ticks, and a range series is folded from its oldest tick, so the test
  // pages back to the record's first tick before comparing: only then does the chart hold the whole series.
  await scrollUntilWholeRecordRead(page, REBUILT_SERIES.length);
  const drawnAfter = await chartBars(page);
  // The rebuilt series replaces the pane instead of standing in front of it, covering every tick of the record.
  expect(drawnAfter).toEqual(REBUILT_SERIES);
  expect(drawnAfter[0].time).toBeLessThan(drawnBefore[0].time);
  // ...and ending on the newest bars, which the rebuild drew again exactly as they stood.
  expect(drawnAfter.slice(-drawnBefore.length)).toEqual(drawnBefore);
});

test('a rebuilt range draw settles the older ask, so the next scroll asks for the page before it', async ({ page }) => {
  const openingBars = await openRangeChart(page, PAGED_FEED);
  const paneBefore = await chartBars(page);

  await scrollUntilOlderRead(page);
  await expect.poll(async () => (await chartBars(page)).length, { timeout: 15_000 }).toBeGreaterThan(openingBars);
  const rebuilt = await chartBars(page);
  const readsAfterRebuild = await tickReads(page);
  // The rebuilt series reaches further back, and its first bar opens on the price of the tick it covers.
  expect(rebuilt[0].time).toBeLessThan(paneBefore[0].time);
  expect(rebuilt[0].open).toBe(tickPriceAt(rebuilt[0].time));

  await scrollToOldestBar(page);

  // The rebuilt draw settled the ask in flight: this scroll reads the page before the one it drew.
  await expect.poll(() => tickReads(page), { timeout: 15_000 }).toBeGreaterThan(readsAfterRebuild);
});

test('rebuilding range bars on an older scroll keeps the price scale steady', async ({ page }) => {
  const openingBars = await openRangeChart(page, REBUILT_FEED);
  const priceScaleBefore = await page.evaluate(() => window.__chartTest!.priceScale());

  await scrollUntilOlderRead(page);
  await expect.poll(async () => (await chartBars(page)).length, { timeout: 15_000 }).toBeGreaterThan(openingBars);

  const priceScaleAfter = await page.evaluate(() => window.__chartTest!.priceScale());
  expect(priceScaleAfter).toEqual(priceScaleBefore);
});

test('a short range opening keeps fitting the price scale while older pages fill the pane', async ({ page }) => {
  await openRangeChart(page, REBUILT_FEED, SHORT_OPENING_BARS);
  await waitForOpeningFill(page);
  const visibleSpan = await visibleBarsPriceSpan(page);

  // The pages that fill the pane end on the newest bars, whose prices sit far above the opening's few: the scale
  // has to cover every bar the pane shows, not the narrow band the opening fitted it to.
  await expect
    .poll(
      async () => {
        const priceRange = (await page.evaluate(() => window.__chartTest!.priceScale())).range;
        return priceRange !== null && priceRange.from <= visibleSpan.low && priceRange.to >= visibleSpan.high;
      },
      { timeout: 15_000 },
    )
    .toBe(true);
});

test('once older pages have filled a short opening, an older scroll keeps the price scale steady', async ({ page }) => {
  await openRangeChart(page, REBUILT_FEED, SHORT_OPENING_BARS);
  await waitForOpeningFill(page);
  const barsOnceFilled = await chartBars(page);
  const priceScaleOnceFilled = await page.evaluate(() => window.__chartTest!.priceScale());

  await scrollUntilOlderRead(page);
  await expect
    .poll(async () => (await chartBars(page)).length, { timeout: 15_000 })
    .toBeGreaterThan(barsOnceFilled.length);

  // The pane the opening left short is full, so the user's scroll is the only one moving the view: the scale stays
  // where it was fitted, as it does after any other older scroll of a full pane.
  expect(await page.evaluate(() => window.__chartTest!.priceScale())).toEqual(priceScaleOnceFilled);
});

test('scrolling left after live bars keeps them', async ({ page }) => {
  const openingBars = await openRangeChart(page, REBUILT_LIVE_FEED);
  const newestTick = LATER_TICKS[LATER_TICKS.length - 1];
  await pushEvent(page, 'quote-update', quote(newestTick.timeMs, newestTick.bid));

  // A break can step over a whole range, so the oracle decides how many bars the live read adds.
  const recordedBars = tickBarTimeline(REBUILT_LIVE_FEED[0].ticks, RANGE_GROUPING).bars;
  const addedBars = recordedBars.length - REBUILT_SERIES.length;
  await expect.poll(async () => (await chartBars(page)).length, { timeout: 15_000 }).toBe(openingBars + addedBars);
  // The live read replaced the newest bar and added the rest, which reach the chart as the oracle groups them.
  const liveBars = (await chartBars(page)).slice(-(addedBars + 1));
  expect(liveBars).toEqual(recordedBars.slice(-(addedBars + 1)));

  // A scroll reads one screen of older ticks, and a range series is folded from its oldest tick, so the test
  // pages back to the record's first tick before comparing: only then does the chart hold the whole series.
  await scrollUntilWholeRecordRead(page, recordedBars.length);
  const rebuilt = await chartBars(page);
  // The rebuilt series covers every tick of the record, the live ones included, and still ends on the live bars.
  expect(rebuilt).toEqual(recordedBars);
  expect(rebuilt.slice(-(addedBars + 1))).toEqual(liveBars);
});

test('a range chart opened with a long EMA fills its older bars in a few growing chunks', async ({ page }) => {
  await openRangeChart(page, EMA_RANGE_FEED, SHORT_OPENING_BARS, EMA_CHART_SETTINGS);

  await expect.poll(() => barsBeforePane(page), { timeout: 15_000 }).toBeGreaterThanOrEqual(EMA_MIN_BARS_BEFORE_PANE);
  await waitForAnimationFrames(page, 2);
  const olderAsks = await invocationsOf(page, 'request_older_chart_tick_bars');
  const asks = olderAsks.map((ask) => Number(ask.args.olderBars));

  // No single ask reaches for every bar the chart misses: it asks again once a chunk is drawn.
  expect(asks.length).toBeGreaterThan(1);
  expect(asks.length).toBeLessThanOrEqual(EMA_MAX_OLDER_ASKS);
  expect(asks.every((ask) => ask >= MIN_OLDER_CHUNK_BARS)).toBe(true);
  expect(chunksNeverShrink(asks)).toBe(true);
});

test('an older ask takes at least fifty bars and a quarter of the bars drawn, never more than are missing', () => {
  expect(olderChunkBars(20, 680)).toBe(MIN_OLDER_CHUNK_BARS);
  expect(olderChunkBars(400, 280)).toBe(100);
  expect(olderChunkBars(2000, 120)).toBe(120);
  expect(olderChunkBars(400, 0)).toBe(MIN_OLDER_CHUNK_BARS);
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
