import { expect, test } from '@playwright/test';
import { MIN_OLDER_CHUNK_BARS, olderChunkBars } from '../src/features/bridge/market/chartTickBars';
import { clearPriceAxisPaints, recordPriceAxisText } from './helpers/canvasText';
import { holdPriceScale } from './helpers/libraryPriceScale';
import { openChart } from './helpers/openChart';
import {
  BREAKING_FEED,
  BREAKING_TICKS,
  EMA_CHART_SETTINGS,
  EMA_MAX_OLDER_ASKS,
  EMA_MIN_BARS_BEFORE_PANE,
  EMA_RANGE_FEED,
  FIRST_BOUND,
  FIRST_TICK_SECONDS,
  JUMP_FEED,
  JUMP_TICKS,
  LATER_TICKS,
  PAGED_FEED,
  RANGE_GROUPING,
  RANGE_INTERVAL,
  RANGE_LABEL,
  RANGE_TICKS,
  REBUILT_FEED,
  REBUILT_LIVE_FEED,
  REBUILT_SERIES,
  SECOND_BOUND,
  SHORT_OPENING_BARS,
  SMALL_FEED,
  barsBeforePane,
  chunksNeverShrink,
  eurusd,
  openRangeChart,
  scrollToOldestBar,
  scrollUntilOlderRead,
  scrollUntilWholeRecordRead,
  tickPriceAt,
  waitForAnimationFrames,
  waitForOpeningFill,
  visibleBarsPriceSpan,
} from './helpers/rangeChart';
import { tickBarTimeline } from './helpers/tickBarTimeline';
import {
  chartBars,
  chooseInterval,
  chooseTypedInterval,
  countdownTexts,
  intervalButton,
  invocationsOf,
  openIntervalMenu,
  quote,
  rangeCountdownTexts,
  tickAt,
  tickReads,
} from './helpers/tickChartPage';
import { STUB_NOW, eurusdFormingBar, gotoWithStub, pushEvent, type RecordedTicks } from './helpers/tauriStub';

/**
 * The chart's range intervals: bars of N ticks of price, which the host groups from the chart symbol's raw ticks.
 * The host reads MT5's ticks again after each quote and publishes the bars they changed, so a quote's ticks
 * extend the bars on screen while a quote of its own changes none; a scroll reads one screen of older ticks back.
 */

/** The ticks the record holds before the stub's now: one whole ten-tick bar, then a bar three ticks in. */
const COUNTDOWN_TICKS_BEFORE_NOW = [
  tickAt(STUB_NOW - 4_000, '1.08490'),
  tickAt(STUB_NOW - 3_000, '1.08500'),
  tickAt(STUB_NOW - 2_000, '1.08530'),
  tickAt(STUB_NOW - 1_000, '1.08517'),
];

/**
 * The ticks the countdown test's later quotes read: one that spans six ticks of the forming bar, one that reaches
 * all ten, and one that breaks the bar it found. They lie after the quotes that light the M5 clock countdown, so
 * the read that opens the range chart sees only the ticks before now.
 */
const COUNTDOWN_TICKS_AFTER_NOW = [
  tickAt(STUB_NOW + 20_000, '1.08514'),
  tickAt(STUB_NOW + 21_000, '1.08510'),
  tickAt(STUB_NOW + 22_000, '1.08508'),
];

/** The EURUSD tick record the range countdown is read against. */
const COUNTDOWN_FEED: RecordedTicks[] = [
  { symbol: 'EURUSD', ticks: [...COUNTDOWN_TICKS_BEFORE_NOW, ...COUNTDOWN_TICKS_AFTER_NOW] },
];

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

test('an R10 chart counts the range ticks its forming bar still needs and draws no clock countdown', async ({
  page,
}) => {
  await recordPriceAxisText(page);
  await gotoWithStub(page, { recordedTicks: COUNTDOWN_FEED, symbolInfo: eurusd });
  await openChart(page);
  await scrollToOldestBar(page);
  // Light the countdown on the M5 window first, so its absence afterwards is the range interval's doing.
  await pushEvent(page, 'bar-update', { symbol: 'EURUSD', timeframe: 'M5', candle: eurusdFormingBar });
  await pushEvent(page, 'quote-update', quote(STUB_NOW + 14_500));
  await pushEvent(page, 'quote-update', quote(STUB_NOW + 15_500));
  await expect.poll(async () => (await countdownTexts(page)).length).toBeGreaterThan(0);

  await chooseTypedInterval(page, RANGE_LABEL);
  await expect.poll(async () => (await chartBars(page)).length).toBe(3);
  await clearPriceAxisPaints(page);
  // A quote inside the bars' own prices repaints the axis, so the tag of the forming bar is read afresh.
  const newestTickSoFar = COUNTDOWN_TICKS_BEFORE_NOW[COUNTDOWN_TICKS_BEFORE_NOW.length - 1];
  await pushEvent(page, 'quote-update', quote(STUB_NOW + 16_500, newestTickSoFar.bid));
  await expect.poll(() => rangeCountdownTexts(page)).toContain('7R');
  // The `mm:ss` the M5 window drew never comes back: a range bar closes on its ticks, not on the clock.
  expect(await countdownTexts(page)).toEqual([]);

  const [risingTick, reachingTick, breakingTick] = COUNTDOWN_TICKS_AFTER_NOW;
  await pushEvent(page, 'quote-update', quote(risingTick.timeMs, risingTick.bid));
  await expect.poll(() => rangeCountdownTexts(page)).toContain('4R');
  await pushEvent(page, 'quote-update', quote(reachingTick.timeMs, reachingTick.bid));
  await expect.poll(() => rangeCountdownTexts(page)).toContain('0R');
  await pushEvent(page, 'quote-update', quote(breakingTick.timeMs, breakingTick.bid));
  await expect.poll(() => rangeCountdownTexts(page)).toContain('8R');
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
  await holdPriceScale(page);
  const priceScaleBefore = await page.evaluate(() => window.__chartTest!.priceScale());

  await scrollUntilOlderRead(page);
  await expect.poll(async () => (await chartBars(page)).length, { timeout: 15_000 }).toBeGreaterThan(openingBars);

  const priceScaleAfter = await page.evaluate(() => window.__chartTest!.priceScale());
  expect(priceScaleAfter).toEqual(priceScaleBefore);
});

// The short opening fits the scale as the pages fill the pane whether auto scale holds it or a hand does.
for (const { state, beforePick } of [
  { state: 'auto scale on', beforePick: null },
  { state: 'the scale held by hand', beforePick: holdPriceScale },
] as const) {
  test(`a short range opening keeps fitting the price scale while older pages fill the pane, with ${state}`, async ({
    page,
  }) => {
    await openRangeChart(page, REBUILT_FEED, {
      openingBarsCap: SHORT_OPENING_BARS,
      ...(beforePick === null ? {} : { beforePick: () => beforePick(page) }),
    });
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
}

test('once older pages have filled a short opening, an older scroll keeps the price scale steady', async ({ page }) => {
  await openRangeChart(page, REBUILT_FEED, { openingBarsCap: SHORT_OPENING_BARS });
  await waitForOpeningFill(page);
  await holdPriceScale(page);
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
  await openRangeChart(page, EMA_RANGE_FEED, {
    openingBarsCap: SHORT_OPENING_BARS,
    chartSettingOverrides: EMA_CHART_SETTINGS,
  });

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
