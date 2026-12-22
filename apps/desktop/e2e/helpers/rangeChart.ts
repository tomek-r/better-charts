import { expect, type Page } from '@playwright/test';
import type { IndicatorTick } from '../../src/shared/bridge/types';
import { LENGTH_INPUT } from '../../src/features/indicators/ema/emaIndicator';
import { MS_PER_SECOND } from '../../src/shared/time/units';
import { openChart } from './openChart';
import { EURUSD_CHART } from './savedIndicators';
import { tickBarTimeline, type FoldGrouping } from './tickBarTimeline';
import { chartBars, chooseTypedInterval, invocationsOf, openingPaneBars, tickAt, tickReads } from './tickChartPage';
import { STUB_NOW, brokerSymbolFixture, gotoWithStub, type RecordedHistory, type RecordedTicks } from './tauriStub';

/** The ticks of price one R10 bar spans, and the tick size the stub's EURUSD trades in. */
export const RANGE_TICKS = 10;
const TICK_SIZE = Number('0.00001');
/** The price one R10 bar spans: the ticks it counts, each as wide as the symbol's own tick size. */
const RANGE_SPAN = RANGE_TICKS * TICK_SIZE;
/** The grouping the chart folds an R10 bar with, which carries the tick size the interval itself does not. */
export const RANGE_GROUPING: FoldGrouping = { kind: 'range', rangeTicks: RANGE_TICKS, tickSize: TICK_SIZE };
/** The ticks of price a tick steps past a bar's edge to break it: one whole range and a tick. */
const RANGE_BREAK_TICKS = 11;
/** The interval a typed `10R` names, and the label the chart's own button carries for it. */
export const RANGE_INTERVAL = 'R10';
export const RANGE_LABEL = '10R';
/** The symbol spec the chart reads a range's tick size from, which the stub reports with its history. */
export const eurusd = brokerSymbolFixture('EURUSD', 'Euro vs US Dollar');

/** The instant the first of the three ticks quotes at. */
const FIRST_TICK_MS = STUB_NOW - 3 * MS_PER_SECOND;
export const FIRST_TICK_SECONDS = FIRST_TICK_MS / MS_PER_SECOND;
/** Three ticks that build two R10 bars: the second reaches the bar's far edge, the third breaks it. */
const SMALL_TICKS = [
  tickAt(FIRST_TICK_MS, '1.0850'),
  tickAt(FIRST_TICK_MS + MS_PER_SECOND, '1.0851'),
  tickAt(FIRST_TICK_MS + 2 * MS_PER_SECOND, '1.0852'),
];
export const SMALL_FEED: RecordedTicks[] = [{ symbol: 'EURUSD', ticks: SMALL_TICKS }];
/** The price a bar closes on when a tick breaks its range: the bar's far edge and one range past it. */
export const FIRST_BOUND = 1.085 + RANGE_SPAN;
export const SECOND_BOUND = FIRST_BOUND + RANGE_SPAN;
/** The tick MT5 records after the stub clock, which the quoted read takes: it breaks the newest bar's range. */
export const BREAKING_TICKS = [tickAt(STUB_NOW + MS_PER_SECOND, '1.0853')];
export const BREAKING_FEED: RecordedTicks[] = [{ symbol: 'EURUSD', ticks: [...SMALL_TICKS, ...BREAKING_TICKS] }];
/** The ticks MT5 records after the clock, each a range and a tick above the one before: a bar with a tick of its own. */
const JUMP_TICK_COUNT = 5;
export const JUMP_TICKS = risingRangeTicks(STUB_NOW + MS_PER_SECOND, JUMP_TICK_COUNT, SECOND_BOUND + TICK_SIZE);
export const JUMP_FEED: RecordedTicks[] = [{ symbol: 'EURUSD', ticks: [...SMALL_TICKS, ...JUMP_TICKS] }];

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
export const REBUILT_FEED = rangeFeed(200, 500);
/** The whole series that feed builds, which the chart opens on a pane of and a rebuild to its first tick replaces. */
export const REBUILT_SERIES = tickBarTimeline(REBUILT_FEED[0].ticks, RANGE_GROUPING).bars;
/** A feed whose older ticks need more than one page, so a scroll that rebuilt once can ask for another. */
export const PAGED_FEED = rangeFeed(200, 1400);
/** A feed whose ticks build far more range bars than the EMA's warm-up needs before the pane. */
export const EMA_RANGE_FEED = rangeFeed(2000, 500);
const EMA_LENGTH = 200;
/** The bars the EMA's warm-up wants before the pane's first visible bar, which the chart reads older bars for. */
export const EMA_MIN_BARS_BEFORE_PANE = 600;
/** The most older asks that fill may take: each chunk of bars grows with the series the chart draws. */
export const EMA_MAX_OLDER_ASKS = 12;
export const EMA_CHART_SETTINGS = {
  [EURUSD_CHART]: {
    indicators: [{ instanceId: 'ema-1', definitionId: 'ema', settings: { [LENGTH_INPUT]: EMA_LENGTH } }],
  },
};
/** The price the ticks after the clock continue the rebuilt feed's rise from: one break step above its newest tick. */
const LATER_TICK_PRICE =
  Number(REBUILT_FEED[0].ticks[REBUILT_FEED[0].ticks.length - 1].bid) + RANGE_BREAK_TICKS * TICK_SIZE;
/** The ticks MT5 records after the stub clock, each a whole range and a tick above the one before. */
const LATER_TICK_COUNT = 3;
export const LATER_TICKS = risingRangeTicks(STUB_NOW + MS_PER_SECOND, LATER_TICK_COUNT, LATER_TICK_PRICE);
/** The rebuilt feed, plus the ticks only a quote after the clock makes the chart draw. */
export const REBUILT_LIVE_FEED: RecordedTicks[] = [
  { symbol: 'EURUSD', ticks: [...REBUILT_FEED[0].ticks, ...LATER_TICKS] },
];
/** Bars the opening draw is capped at, so the load fills the rest of the pane a page at a time. */
export const SHORT_OPENING_BARS = 10;

/** A logical range of bars the chart shows. */
export interface ChartVisibleRange {
  readonly from: number;
  readonly to: number;
}

/** How far an end of the shown range may sit from the range asked for, in bars. */
const RANGE_TOLERANCE_BARS = 0.01;

/** Reads in a row that have to agree before a range counts as held. */
const HELD_RANGE_READS = 2;

/** The range that keeps a bar window on screen with margin either side. */
export const WINDOW_MARGIN_RANGE: ChartVisibleRange = { from: -2, to: 14 };

/** Whether both ends of `shown` sit within the bar tolerance of `wanted`. */
function rangeHolds(shown: ChartVisibleRange, wanted: ChartVisibleRange): boolean {
  return (
    Math.abs(shown.from - wanted.from) <= RANGE_TOLERANCE_BARS && Math.abs(shown.to - wanted.to) <= RANGE_TOLERANCE_BARS
  );
}

/** Asks the chart to show `range`; it applies the request on a later frame. */
async function requestRange(page: Page, range: ChartVisibleRange): Promise<void> {
  await page.evaluate((requested) => window.__chartTest?.scrollToRange(requested), range);
}

/**
 * Scrolls the chart to `range` and waits until two reads in a row show it: the chart applies a range on a
 * later frame, and the app's own first scroll may still replace it after this one lands.
 */
export async function scrollToRangeAndWait(page: Page, range: ChartVisibleRange): Promise<void> {
  await requestRange(page, range);
  let matchingReads = 0;
  await expect
    .poll(async () => {
      const shown = await paneVisibleRange(page);
      if (shown === null || !rangeHolds(shown, range)) {
        matchingReads = 0;
        await requestRange(page, range);
        return false;
      }
      matchingReads += 1;
      return matchingReads >= HELD_RANGE_READS;
    })
    .toBe(true);
}

/** Asks the pane to scroll to the bars before its oldest one, which is what asks the host for an older page. */
export async function scrollToOldestBar(page: Page): Promise<void> {
  // The bars that load then move the shown range again, so waiting for the range to hold cannot settle here.
  await requestRange(page, WINDOW_MARGIN_RANGE);
}

/** The price the feed's tick at `barSeconds` quoted, which the first bar of a rebuilt series opens on. */
export function tickPriceAt(barSeconds: number): number {
  const tick = PAGED_FEED[0].ticks.find((entry) => entry.timeMs === barSeconds * MS_PER_SECOND);
  if (tick === undefined) {
    throw new Error('No recorded tick opened that bar.');
  }
  return Number(tick.bid);
}

/** The pane's visible logical range, which the short-opening tests read while older pages are arriving. */
async function paneVisibleRange(page: Page): Promise<{ from: number; to: number } | null> {
  return page.evaluate(() => window.__chartTest!.visibleRange());
}

/** The bars the pane holds before its first visible bar. */
export async function barsBeforePane(page: Page): Promise<number> {
  const range = await paneVisibleRange(page);
  return range === null ? 0 : Math.floor(range.from);
}

/** Lets `frames` animation frames pass, so a scheduled fill check has run before a test counts asks. */
export async function waitForAnimationFrames(page: Page, frames: number): Promise<void> {
  await page.evaluate(async (count) => {
    for (let frame = 0; frame < count; frame += 1) {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    }
  }, frames);
}

/** Whether every ask of `asks` reaches at least as far as the one before it, the last ask aside. */
export function chunksNeverShrink(asks: readonly number[]): boolean {
  return asks.every((ask, index) => index === 0 || index === asks.length - 1 || ask >= asks[index - 1]);
}

/** Waits until the pages filling a short opening have consumed the empty space before the oldest bar. */
export async function waitForOpeningFill(page: Page): Promise<void> {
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
export async function visibleBarsPriceSpan(page: Page): Promise<{ low: number; high: number }> {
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

/** Scrolls past the oldest bar and waits for the older tick read the scroll asks for. */
export async function scrollUntilOlderRead(page: Page): Promise<void> {
  const readsBefore = await tickReads(page);
  await scrollToOldestBar(page);
  await expect.poll(() => tickReads(page), { timeout: 15_000 }).toBeGreaterThan(readsBefore);
}

/**
 * Pages back one screen of older ticks at a time until the chart holds the whole record's series, and returns
 * once it does. A scroll reads one screen of older ticks, and a range series is folded from its oldest tick, so
 * only a read that reaches the record's first tick draws the series the whole record builds.
 */
export async function scrollUntilWholeRecordRead(page: Page, expectedBars: number): Promise<void> {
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

/** Options for opening EURUSD on a range interval over recorded ticks. */
export interface OpenRangeChartOptions {
  /** Bars the opening draw is capped at, leaving the load to fill the rest of the pane a page at a time. */
  readonly openingBarsCap?: number;
  /** Chart setting overrides seeded for the chart, e.g. the EMA attached to it. */
  readonly chartSettingOverrides?: Record<string, object>;
  /** Delay the stub answers its history and tick asks with, for a load a test observes while it runs. */
  readonly historyDelayMs?: number;
  /** Candles of other timeframes the stub answers indicator series reads with. */
  readonly recordedHistory?: RecordedHistory[];
  /** Runs once the chart draws its first bars and before the range interval is picked. */
  readonly beforePick?: () => Promise<void>;
}

/**
 * Opens EURUSD on R10 over `recordedTicks`, with the chart settings and timing `options` name, and answers the
 * bars its opening draw holds: the pane the chart asked the host for, or every bar the feed's ticks before its
 * clock build. `openingBarsCap` opens the chart on fewer bars than the pane holds, leaving the load to fill the
 * rest of the pane a page at a time: those pages can rebuild the pane past the opening's count before the wait
 * reads it, so a capped opening waits for at least that many bars rather than exactly them.
 */
export async function openRangeChart(
  page: Page,
  recordedTicks: RecordedTicks[],
  options: OpenRangeChartOptions = {},
): Promise<number> {
  await gotoWithStub(page, {
    recordedTicks,
    symbolInfo: eurusd,
    ...(options.chartSettingOverrides === undefined ? {} : { chartSettingOverrides: options.chartSettingOverrides }),
    ...(options.openingBarsCap === undefined ? {} : { chartTickOpeningBars: options.openingBarsCap }),
    ...(options.historyDelayMs === undefined ? {} : { historyDelayMs: options.historyDelayMs }),
    ...(options.recordedHistory === undefined ? {} : { recordedHistory: options.recordedHistory }),
  });
  await openChart(page);
  if (options.beforePick !== undefined) {
    await options.beforePick();
  }
  await chooseTypedInterval(page, RANGE_LABEL);
  const paneBars = await openingPaneBars(page);
  const [show] = await invocationsOf(page, 'show_chart_tick_bars');
  const drawnTicks = recordedTicks[0].ticks.filter((tick) => tick.timeMs <= Number(show.args.newestMs));
  const drawnBars = tickBarTimeline(drawnTicks, RANGE_GROUPING).bars.length;
  const openingBars = Math.min(paneBars, drawnBars, options.openingBarsCap ?? drawnBars);
  // The pages filling a capped opening rebuild the pane past its draw, so the exact count is already gone by
  // the time the poll reads it; an uncapped opening draws the whole pane at once, so its count stays exact.
  const shown = expect.poll(async () => (await chartBars(page)).length, { timeout: 20_000 });
  await (options.openingBarsCap === undefined ? shown.toBe(openingBars) : shown.toBeGreaterThanOrEqual(openingBars));
  return openingBars;
}
