import { expect, test, type Page } from '@playwright/test';
import { TickMarkType } from 'lightweight-charts';
import { isDrawableInterval } from '../src/shared/bridge/chartIntervalModel';
import {
  TICK_INTERVALS,
  intervalLabel,
  intervalLongLabel,
  intervalSection,
  isTickBuiltInterval,
  isTickInterval,
  secondsPerBarOf,
} from '../src/shared/bridge/chartIntervals';
import { lastChartSelectionKey } from '../src/features/bridge/lastChartSelection/lastChartSelection';
import { MAX_PANE_BARS } from '../src/features/bridge/market/chartTickBars';
import { initialHistoryWindow } from '../src/features/chart/engine/bars/initialHistoryWindow';
import { indicatorSettingsSchema } from '../src/features/chart/engine/indicators/indicatorDisplaySettings';
import { resolveSettingValues } from '../src/features/chart/engine/settings/settingsSchema';
import { DEFAULT_BAR_SPACING } from '../src/features/chart/engine/timeScale/futureTimePoints';
import { DEFAULT_CHART_TIME_LABELS, createChartTimeFormat } from '../src/features/chart/timeZone/chartTimeFormat';
import { EXCHANGE_TIME_ZONE } from '../src/features/chart/timeZone/chartTimeZones';
import { isHigherTimeframe } from '../src/features/indicators/calculation/calculationChoice';
import { CalculationIndicator } from '../src/features/indicators/calculation/calculationIndicator';
import { withCalculation } from '../src/features/indicators/calculation/withCalculation';
import { smaPlugin } from '../src/features/indicators/sma/smaPlugin';
import type { IndicatorTick } from '../src/shared/bridge/types';
import { averageOf } from './helpers/averageValues';
import {
  assembleGlyphRows,
  canvasPaints,
  clearCanvasPaints,
  clearPriceAxisPaints,
  priceAxisPaints,
  recordCanvasText,
  recordPriceAxisText,
  type CanvasPaint,
} from './helpers/canvasText';
import { openChartSettingsTab } from './helpers/chartSettingsDialog';
import { openSmaSettingsFromRow } from './helpers/indicatorObjectTree';
import { openChart } from './helpers/openChart';
import { readStoredJson } from './helpers/pageStorage';
import { EURUSD_CHART } from './helpers/savedIndicators';
import { tickBarTimeline, type FoldGrouping } from './helpers/tickBarTimeline';
import {
  chartBars,
  chooseInterval,
  countdownTexts,
  intervalButton,
  invocationsOf,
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
  type RecordedInvoke,
  type RecordedTicks,
} from './helpers/tauriStub';
import { MS_PER_SECOND } from '../src/shared/time/units';

/**
 * The chart's tick intervals: the interval model the selector offers, the N-tick bars built from the
 * symbol's raw ticks, and those bars kept live from the ticks MT5 records, which the host reads after
 * each quote — a quote of its own changes no bar.
 */

/** Ten o'clock UTC, on a whole second, so every bar time of the pure cases is exact. */
const FIRST_TICK_MS = Date.UTC(2024, 4, 14, 10, 0);
const FIRST_TICK_SECONDS = FIRST_TICK_MS / MS_PER_SECOND;
/** The stub's bridge account, which owns the saved chart selection. */
const ACCOUNT_KEY = '50123456@Broker-Demo';
/** The ticks one bar of the interval these cases read groups. */
const TICKS_PER_BAR = 10;

/** The price these cases rise by, as the wire's decimal string. */
function priceOf(index: number): string {
  return (1.085 + index * 0.001).toFixed(4);
}

/** `count` ticks a second apart from `startMs`, each a step above the one before. */
function risingTicks(count: number, startMs: number): IndicatorTick[] {
  return Array.from({ length: count }, (_, index) => tickAt(startMs + index * MS_PER_SECOND, priceOf(index)));
}

/** The grouping of a bar of `ticksPerBar` ticks, as the chart asks the timeline for one. */
function ticksGrouping(ticksPerBar: number): FoldGrouping {
  return { kind: 'ticks', ticksPerBar };
}

/** The grouping of a bar of `seconds` seconds, as the chart asks the timeline for one. */
function secondsGrouping(seconds: number): FoldGrouping {
  return { kind: 'seconds', seconds };
}

/** The chart selection the app stored for the stub's account. */
async function storedSelection(page: Page): Promise<unknown> {
  const stored = (await readStoredJson(page, lastChartSelectionKey)) as Record<string, unknown>;
  return stored[ACCOUNT_KEY];
}

test.describe('the interval model', () => {
  test('the four tick intervals carry the codes, labels and section the selector shows', () => {
    expect(TICK_INTERVALS.map((interval) => interval.code)).toEqual(['T1', 'T10', 'T100', 'T1000']);
    expect(TICK_INTERVALS.map((interval) => interval.ticksPerBar)).toEqual([1, 10, 100, 1000]);
    expect(TICK_INTERVALS.map((interval) => interval.label)).toEqual(['1T', '10T', '100T', '1000T']);
    expect(TICK_INTERVALS.map((interval) => interval.longLabel)).toEqual([
      '1 tick',
      '10 ticks',
      '100 ticks',
      '1000 ticks',
    ]);
    const sections = TICK_INTERVALS.map((interval) => intervalSection(interval.code));
    expect(sections).toEqual(['ticks', 'ticks', 'ticks', 'ticks']);
    expect(['T1', 'T10', 'T100', 'T1000'].every(isTickInterval)).toBe(true);
  });

  test('an MT5 code keeps its own labels and section, and is never read as ticks', () => {
    expect(isTickInterval('M10')).toBe(false);
    expect(isTickInterval(undefined)).toBe(false);
    expect(intervalLabel('M15')).toBe('15m');
    expect(intervalLongLabel('H1')).toBe('1 hour');
    expect(intervalSection('D1')).toBe('days');
    expect(intervalSection('H4')).toBe('hours');
    expect(intervalLabel('T1000')).toBe('1000T');
    expect(intervalLongLabel('T1')).toBe('1 tick');
  });

  test('a seconds code is drawable and tick-built, while an MT5 code is neither', () => {
    expect(isDrawableInterval('S5')).toBe(true);
    expect(isTickBuiltInterval('S5')).toBe(true);
    expect(isTickBuiltInterval('T10')).toBe(true);
    expect(isTickBuiltInterval('M5')).toBe(false);
    expect(isTickBuiltInterval(undefined)).toBe(false);
    expect(secondsPerBarOf('S90')).toBe(90);
    expect(secondsPerBarOf('T90')).toBeUndefined();
  });
});

test.describe('building the chart’s N-tick bars', () => {
  test('bars whose ticks all arrive inside one second are still given strictly increasing times', () => {
    // Twenty ticks a tenth of a second apart: every group of two opens inside the same second.
    const ticks = Array.from({ length: 20 }, (_, index) => tickAt(FIRST_TICK_MS + index * 100, '1.0850'));

    const timeline = tickBarTimeline(ticks, ticksGrouping(2));

    const expectedTimes = Array.from({ length: 10 }, (_, index) => FIRST_TICK_SECONDS + index);
    expect(timeline.bars.map((bar) => bar.time)).toEqual(expectedTimes);
    expect(timeline.formingPrices).toEqual([]);
  });

  test('a bar whose ticks are seconds apart keeps the second its first tick arrived in', () => {
    const timeline = tickBarTimeline(risingTicks(4, FIRST_TICK_MS), ticksGrouping(2));

    expect(timeline.bars).toEqual([
      { time: FIRST_TICK_SECONDS, open: 1.085, high: 1.086, low: 1.085, close: 1.086, volume: 2 },
      { time: FIRST_TICK_SECONDS + 2, open: 1.087, high: 1.088, low: 1.087, close: 1.088, volume: 2 },
    ]);
  });
});

test.describe('building the chart’s seconds bars', () => {
  test('five seconds group the ticks of each block into the bar its block starts', () => {
    // Ten o'clock and one, four, six and fourteen seconds on: three blocks of five.
    const ticks = [
      tickAt(FIRST_TICK_MS + 1000, '1.0850'),
      tickAt(FIRST_TICK_MS + 4000, '1.0855'),
      tickAt(FIRST_TICK_MS + 6000, '1.0851'),
      tickAt(FIRST_TICK_MS + 14_000, '1.0860'),
    ];

    const timeline = tickBarTimeline(ticks, secondsGrouping(5));

    expect(timeline.bars).toEqual([
      { time: FIRST_TICK_SECONDS, open: 1.085, high: 1.0855, low: 1.085, close: 1.0855, volume: 2 },
      { time: FIRST_TICK_SECONDS + 5, open: 1.0851, high: 1.0851, low: 1.0851, close: 1.0851, volume: 1 },
      { time: FIRST_TICK_SECONDS + 10, open: 1.086, high: 1.086, low: 1.086, close: 1.086, volume: 1 },
    ]);
    expect(timeline.formingPrices).toEqual([]);
  });

  test('a block grid that does not divide the day restarts at the next day’s midnight', () => {
    const lastTickOfDay = tickAt(Date.UTC(2024, 4, 14, 23, 59, 59), '1.1000');
    const firstTickOfNextDay = tickAt(Date.UTC(2024, 4, 15, 0, 0, 1), '1.1001');

    const timeline = tickBarTimeline([lastTickOfDay, firstTickOfNextDay], secondsGrouping(7000));

    // Twelve blocks of 7000 seconds fit the day, so its last one opens at 23:20:00; the next day starts a new grid.
    expect(timeline.bars.map((bar) => bar.time)).toEqual([
      Date.UTC(2024, 4, 14, 23, 20) / MS_PER_SECOND,
      Date.UTC(2024, 4, 15, 0, 0) / MS_PER_SECOND,
    ]);
    expect(timeline.bars.map((bar) => bar.volume)).toEqual([1, 1]);
  });
});

/** Twenty ticks a second apart inside the newest minute, which build two whole bars of ten. */
const FEED_TICKS = risingTicks(20, STUB_NOW - 19 * MS_PER_SECOND);
const FEED: RecordedTicks[] = [{ symbol: 'EURUSD', ticks: FEED_TICKS }];
/** The chart times of the two bars the feed builds. */
const FEED_BAR_TIMES = [STUB_NOW / MS_PER_SECOND - 19, STUB_NOW / MS_PER_SECOND - 9];

/** Ten ticks MT5 records a second apart after the stub clock, which reach the chart through the quotes after them. */
const LATER_TICKS = risingTicks(TICKS_PER_BAR, STUB_NOW + MS_PER_SECOND);
/** The tick after those ten, a point above the newest: its own quote opens the eleventh tick's bar. */
const ELEVENTH_TICK = tickAt(STUB_NOW + (TICKS_PER_BAR + 1) * MS_PER_SECOND, '1.3000');
/** The feed the quote cases read: the bars the chart opens with, then the ticks a quote then draws. */
const QUOTED_FEED: RecordedTicks[] = [{ symbol: 'EURUSD', ticks: [...FEED_TICKS, ...LATER_TICKS, ELEVENTH_TICK] }];
/** Three whole bars' ticks MT5 records before the chart hears of them, which one quote then draws at once. */
const UNQUOTED_TICKS = risingTicks(3 * TICKS_PER_BAR, STUB_NOW + MS_PER_SECOND);
const UNQUOTED_FEED: RecordedTicks[] = [{ symbol: 'EURUSD', ticks: [...FEED_TICKS, ...UNQUOTED_TICKS] }];
/** The instant of a quote MT5 recorded no tick at: past the read's own last tick, before the next of the feed. */
const TICKLESS_QUOTE_MS = STUB_NOW + 500;

const eurusd = brokerSymbolFixture('EURUSD', 'Euro vs US Dollar');

test('the interval menu lists a Ticks section first with its four choices', async ({ page }) => {
  await gotoWithStub(page);
  await page.getByRole('button', { name: 'More timeframes' }).click();
  const menu = page.getByRole('dialog', { name: 'Timeframes' });
  const rows = menu.locator('.timeframe-menu-select');

  await expect(menu.locator('.timeframe-menu-heading').first()).toHaveText('Ticks');
  await expect(rows.nth(0)).toHaveText('1 tick');
  await expect(rows.nth(1)).toHaveText('10 ticks');
  await expect(rows.nth(2)).toHaveText('100 ticks');
  await expect(rows.nth(3)).toHaveText('1000 ticks');
  // The Range section and the MT5 ones follow, as the MT5 ones followed the ticks before ranges were offered.
  await expect(rows.nth(8)).toHaveText('1 minute');
});

test('choosing 10 ticks asks the host for the bars of the chart symbol’s ticks', async ({ page }) => {
  await gotoWithStub(page, { recordedTicks: FEED });
  await openChart(page);
  // The start window's own request is the last history read; a tick interval must add none.
  await expect.poll(async () => (await invocationsOf(page, 'request_history')).length).toBeGreaterThan(0);
  const historyBefore = (await invocationsOf(page, 'request_history')).length;

  await chooseInterval(page, '10 ticks');

  await expect.poll(async () => (await chartBars(page)).length).toBe(2);
  expect(await chartBars(page)).toEqual([
    { time: FEED_BAR_TIMES[0], open: 1.085, high: 1.094, low: 1.085, close: 1.094, volume: TICKS_PER_BAR },
    { time: FEED_BAR_TIMES[1], open: 1.095, high: 1.104, low: 1.095, close: 1.104, volume: TICKS_PER_BAR },
  ]);
  const shows = await invocationsOf(page, 'show_chart_tick_bars');
  expect(shows).toHaveLength(1);
  expect(shows[0].args).toMatchObject({
    symbol: 'EURUSD',
    interval: 'T10',
    grouping: { kind: 'ticks', count: TICKS_PER_BAR },
    // The chart follows the symbol's MT5 chart mode until another price is chosen for it.
    priceBasis: null,
  });
  expect(typeof shows[0].args.newestMs).toBe('number');
  // The host reads the ticks itself: the chart never asks for them under its own key.
  const chartTickReads = (await invocationsOf(page, 'request_indicator_ticks')).filter(
    (entry) => entry.args.key === 'chart-ticks',
  );
  expect(chartTickReads).toEqual([]);
  expect((await invocationsOf(page, 'request_history')).length).toBe(historyBefore);
  await expect(intervalButton(page, '10T')).toHaveAttribute('aria-pressed', 'true');
});

/** Opens EURUSD on 10 ticks over `recordedTicks` and waits for the two bars its read opens on. */
async function openTenTickChart(page: Page, recordedTicks: RecordedTicks[]): Promise<void> {
  await gotoWithStub(page, { recordedTicks });
  await openChart(page);
  await chooseInterval(page, '10 ticks');
  await expect.poll(async () => (await chartBars(page)).length).toBe(2);
}

test('choosing Last for the chart price rebuilds the shown tick interval from the last price', async ({ page }) => {
  await openTenTickChart(page, FEED);
  const showsBefore = (await invocationsOf(page, 'show_chart_tick_bars')).length;

  const dialog = await openChartSettingsTab(page, 'Symbol');
  await dialog.getByRole('button', { name: 'Chart price', exact: true }).click();
  await page.getByRole('option', { name: 'Last', exact: true }).click();
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(dialog).toHaveCount(0);

  await expect
    .poll(async () => (await invocationsOf(page, 'show_chart_tick_bars')).length)
    .toBeGreaterThan(showsBefore);
  // The same interval is read again, this time from the price the tab chose.
  expect((await invocationsOf(page, 'show_chart_tick_bars')).at(-1)?.args).toMatchObject({
    symbol: 'EURUSD',
    interval: 'T10',
    priceBasis: 'last',
  });
});

test('each quote adds a tick to the forming bar and the eleventh opens a new bar', async ({ page }) => {
  await openTenTickChart(page, QUOTED_FEED);

  // Each quote's own instant carries one recorded tick, which the host reads for it.
  await pushEvent(page, 'quote-update', quote(LATER_TICKS[0].timeMs, priceOf(0)));
  await expect.poll(async () => (await chartBars(page)).length).toBe(3);
  expect((await chartBars(page)).at(-1)).toMatchObject({ open: 1.085, high: 1.085, close: 1.085, volume: 1 });

  for (let index = 1; index < TICKS_PER_BAR; index += 1) {
    await pushEvent(page, 'quote-update', quote(LATER_TICKS[index].timeMs, priceOf(index)));
  }
  await expect.poll(async () => (await chartBars(page)).at(-1)?.volume).toBe(TICKS_PER_BAR);
  expect((await chartBars(page)).at(-1)).toMatchObject({ open: 1.085, low: 1.085, close: 1.094, volume: 10 });

  await pushEvent(page, 'quote-update', quote(ELEVENTH_TICK.timeMs, '1.3000'));
  await expect.poll(async () => (await chartBars(page)).length).toBe(4);
  expect((await chartBars(page)).at(-1)).toMatchObject({ open: 1.3, high: 1.3, low: 1.3, close: 1.3, volume: 1 });
});

test('a quote after several unsent ticks draws every bar MT5 recorded, with their real volumes', async ({ page }) => {
  await openTenTickChart(page, UNQUOTED_FEED);

  // One quote at the newest tick MT5 recorded after the read opened: the host reads all three bars' ticks at once.
  const newestTick = UNQUOTED_TICKS[UNQUOTED_TICKS.length - 1];
  await pushEvent(page, 'quote-update', quote(newestTick.timeMs, '1.1140'));

  const recordedBars = tickBarTimeline(UNQUOTED_FEED[0].ticks, ticksGrouping(TICKS_PER_BAR)).bars;
  await expect.poll(async () => (await chartBars(page)).length).toBe(recordedBars.length);
  expect(await chartBars(page)).toEqual(recordedBars);
  // The bars that quote drew hold the ticks MT5 recorded for them, ten each.
  const drawnVolumes = (await chartBars(page)).slice(2).map((bar) => bar.volume);
  expect(drawnVolumes).toEqual([TICKS_PER_BAR, TICKS_PER_BAR, TICKS_PER_BAR]);
});

test('a quote with no new tick behind it changes no bar', async ({ page }) => {
  await openTenTickChart(page, QUOTED_FEED);

  // MT5 recorded no tick at this quote's instant, so the read behind it takes none and draws no bar.
  await pushEvent(page, 'quote-update', quote(TICKLESS_QUOTE_MS, '1.3000'));
  // The whole bar recorded after the clock reaches the chart through the next quote alone.
  await pushEvent(page, 'quote-update', quote(LATER_TICKS[TICKS_PER_BAR - 1].timeMs, priceOf(TICKS_PER_BAR - 1)));

  const recordedBars = tickBarTimeline([...FEED_TICKS, ...LATER_TICKS], ticksGrouping(TICKS_PER_BAR)).bars;
  await expect.poll(async () => (await chartBars(page)).length).toBe(recordedBars.length);
  expect(await chartBars(page)).toEqual(recordedBars);
});

/** The tag of a tick interval: a bare integer, where every price carries a decimal point. */
const TICK_COUNTDOWN_TEXT = /^\d+$/;

/** Every bare integer the price axis painted since the paints were last cleared: the tick tag is one of them. */
async function tickCountdownTexts(page: Page): Promise<string[]> {
  return assembleGlyphRows(await priceAxisPaints(page))
    .map((row) => row.text)
    .filter((text) => TICK_COUNTDOWN_TEXT.test(text));
}

/** The ticks the countdown quotes stand for, recorded at the instants those quotes arrive at. */
const COUNTDOWN_TICKS = [tickAt(STUB_NOW + 16_500, '1.0900'), tickAt(STUB_NOW + 17_500, '1.0901')];
/** The feed that read opens on: the bars before the clock, and the two ticks the quotes then take. */
const COUNTDOWN_FEED: RecordedTicks[] = [{ symbol: 'EURUSD', ticks: [...FEED_TICKS, ...COUNTDOWN_TICKS] }];

test('a tick interval counts the ticks its bar still needs, and 5 minutes requests its history again', async ({
  page,
}) => {
  await recordPriceAxisText(page);
  await gotoWithStub(page, { recordedTicks: COUNTDOWN_FEED });
  await openChart(page);
  await page.evaluate(() => window.__chartTest?.scrollToRange({ from: -2, to: 14 }));
  // Light the countdown on the M5 window first, so its absence afterwards is the tick interval's doing.
  await pushEvent(page, 'bar-update', { symbol: 'EURUSD', timeframe: 'M5', candle: eurusdFormingBar });
  await pushEvent(page, 'quote-update', quote(STUB_NOW + 14_500));
  await pushEvent(page, 'quote-update', quote(STUB_NOW + 15_500));
  await expect.poll(async () => (await countdownTexts(page)).length).toBeGreaterThan(0);

  await chooseInterval(page, '10 ticks');
  await expect.poll(async () => (await chartBars(page)).length).toBe(2);
  await clearPriceAxisPaints(page);
  // The newest of the two bars is whole, so the first quote's tick opens the next bar and the tag counts it down.
  await pushEvent(page, 'quote-update', quote(COUNTDOWN_TICKS[0].timeMs, '1.0900'));
  await expect.poll(async () => tickCountdownTexts(page)).toContain('9');
  // A second recorded tick grows that same bar, so it still needs one fewer.
  await clearPriceAxisPaints(page);
  await pushEvent(page, 'quote-update', quote(COUNTDOWN_TICKS[1].timeMs, '1.0901'));
  await expect.poll(async () => tickCountdownTexts(page)).toContain('8');
  // Time has no say on a tick interval: the tag counts ticks, and the M5 window's mm:ss stays away.
  expect(await countdownTexts(page)).toEqual([]);

  const historyBefore = (await invocationsOf(page, 'request_history')).length;
  await intervalButton(page, '5m').click();
  await expect.poll(async () => (await invocationsOf(page, 'request_history')).length).toBeGreaterThan(historyBefore);
  expect((await invocationsOf(page, 'request_history')).at(-1)?.args).toMatchObject({
    symbol: 'EURUSD',
    timeframe: 'M5',
  });
  await expect.poll(async () => (await chartBars(page)).length).toBe(10);
});

test('a reload reopens the tick interval the chart was last on', async ({ page }) => {
  await gotoWithStub(page, { recordedTicks: FEED, brokerSymbols: [eurusd] });
  await openChart(page);
  await chooseInterval(page, '10 ticks');
  await expect.poll(async () => (await chartBars(page)).length).toBe(2);
  await expect.poll(() => storedSelection(page)).toEqual({ symbol: 'EURUSD', timeframe: 'T10' });

  await page.reload();

  await expect.poll(async () => (await chartBars(page)).length).toBe(2);
  await expect(intervalButton(page, '10T')).toHaveAttribute('aria-pressed', 'true');
});

/** `count` ticks a second apart from `firstMs`, each a step above the one before. */
function ticksFrom(firstMs: number, count: number, firstPrice: number): IndicatorTick[] {
  return Array.from({ length: count }, (_, index) =>
    tickAt(firstMs + index * MS_PER_SECOND, (firstPrice + index * 0.001).toFixed(4)),
  );
}

test.describe('the time labels of a tick chart', () => {
  /** Ten o'clock UTC, fourteen seconds on: what a tick bar of the first tick labels its axis with. */
  const FOURTEEN_SECONDS_LATER = FIRST_TICK_SECONDS + 14;

  test('a tick bar reads its own second, and an MT5 bar keeps the minute it always read', () => {
    const tickLabels = createChartTimeFormat(EXCHANGE_TIME_ZONE, null, DEFAULT_CHART_TIME_LABELS, 'second');
    const timeframeLabels = createChartTimeFormat(EXCHANGE_TIME_ZONE, null);

    expect(tickLabels.pointerLabel(FOURTEEN_SECONDS_LATER)).toBe("Tue 14 May '24  10:00:14");
    expect(timeframeLabels.pointerLabel(FOURTEEN_SECONDS_LATER)).toBe("Tue 14 May '24  10:00");
    expect(tickLabels.tickMarkLabel(FOURTEEN_SECONDS_LATER, TickMarkType.TimeWithSeconds)).toBe('10:00:14');
  });
});

/** The digits an average is compared at: the last bits of a rolling sum are not what a case asserts. */
const AVERAGE_DIGITS = 10;

/** `values` read at `AVERAGE_DIGITS`, so an average and the plain mean of its window compare by their digits. */
function atAverageDigits(values: readonly (number | null)[]): (number | null)[] {
  return values.map((value) => (value === null ? null : Number(value.toFixed(AVERAGE_DIGITS))));
}

test.describe('calculating on a tick chart', () => {
  /** Thirty ticks a second apart: three bars of ten, whose closes rise by a point a tick. */
  const CHART_BARS = tickBarTimeline(risingTicks(30, FIRST_TICK_MS), ticksGrouping(TICKS_PER_BAR)).bars;
  /** The window of the moving average the chart's own closes must reproduce. */
  const SMA_LENGTH = 2;
  /** The seeded moving average of the chart's own closes, which the Chart choice must reproduce. */
  const SMA_SETTINGS = resolveSettingValues(indicatorSettingsSchema(withCalculation(smaPlugin)), {
    length: SMA_LENGTH,
  });

  test('every MT5 timeframe is longer than any tick interval, and the chart choice is not', () => {
    expect(isHigherTimeframe('M1', 'T10')).toBe(true);
    expect(isHigherTimeframe('H1', 'T1000')).toBe(true);
    expect(isHigherTimeframe('M10', 'M5')).toBe(true);
    expect(isHigherTimeframe('M1', 'M5')).toBe(false);
  });

  test('the Chart choice calculates on the chart’s own tick bars', () => {
    const frame = new CalculationIndicator(smaPlugin.indicatorClass).load(CHART_BARS, SMA_SETTINGS, 'T10');
    const means = averageOf(
      CHART_BARS.map((bar) => bar.close),
      SMA_LENGTH,
    );

    expect(frame.bars.map((bar) => bar.timeMs)).toEqual(CHART_BARS.map((bar) => bar.time * MS_PER_SECOND));
    expect(atAverageDigits(frame.bars.map((bar) => bar.values[0]))).toEqual(atAverageDigits(means));
  });
});

/** The time axis canvas: as wide as the pane and only as tall as the labels on it. */
const TIME_AXIS_MAX_HEIGHT = 60;
const PANE_MIN_WIDTH = 300;

/** The ticks the chart opens on: five thousand a second apart, which build a pane of five hundred bars. */
const READ_TICK_COUNT = 5000;
const READ_TICKS = ticksFrom(STUB_NOW - READ_TICK_COUNT * MS_PER_SECOND, READ_TICK_COUNT, 1.085);
const READ_FEED: RecordedTicks[] = [{ symbol: 'EURUSD', ticks: READ_TICKS }];
/** The oldest tick the read holds, which the first older page reads before. */
const OLDEST_READ_TICK_MS = READ_TICKS[0].timeMs;
/** How far before that tick the older page's own ticks sit: past every window the opening read walks. */
const OLDER_TICKS_GAP_MS = 3_000 * MS_PER_SECOND;
/** The ticks an older page brings: twenty a second apart, two bars of ten. */
const OLDER_TICKS = ticksFrom(OLDEST_READ_TICK_MS - OLDER_TICKS_GAP_MS, 20, 1.2);
const OLDER_FEED: RecordedTicks[] = [{ symbol: 'EURUSD', ticks: [...OLDER_TICKS, ...READ_TICKS] }];

/** The pane the chart draws in, in host CSS px: the chart's host less the price axis it keeps on the right. */
async function paneWidth(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      document.querySelector('.chart-host')!.getBoundingClientRect().width - window.__chartTest!.priceScale().axisWidth,
  );
}

/** Whether the pane shows empty space before its oldest bar, which is the gap its paging fills. */
async function paneShowsEmptySpace(page: Page): Promise<boolean> {
  return page.evaluate(() => (window.__chartTest!.visibleRange()?.from ?? 0) < 0);
}

/** The texts the time axis painted, oldest first: the wide, short canvas under the pane. */
function timeAxisTexts(paints: readonly CanvasPaint[]): string[] {
  return paints
    .filter((paint) => paint.canvasHeight <= TIME_AXIS_MAX_HEIGHT && paint.canvasWidth > PANE_MIN_WIDTH)
    .map((paint) => paint.text);
}

/** Whether the time axis has painted a mark reading its own second, as a tick interval's bars are. */
async function axisReadsSeconds(page: Page): Promise<boolean> {
  return timeAxisTexts(await canvasPaints(page)).some((text) => /^\d{2}:\d{2}:\d{2}$/.test(text));
}

const pointerReadout = (page: Page) => page.evaluate(() => window.__chartTest?.pointerReadout() ?? null);

/** The pane x of a bar's own time, where the pointer reports that bar's label. */
async function barX(page: Page, barSeconds: number): Promise<number> {
  const x = await page.evaluate(
    (timeMs) => window.__chartTest?.timeToX(timeMs) ?? Number.NaN,
    barSeconds * MS_PER_SECOND,
  );
  if (!Number.isFinite(x)) {
    throw new Error('That bar has no rendered coordinate.');
  }
  return x;
}

/** Points the pointer at the bar `offsetFromNewest` bars before the newest one, and answers its time label. */
async function hoverBarLabel(page: Page, offsetFromNewest: number): Promise<string> {
  const host = (await page.locator('.chart-host').boundingBox())!;
  const bars = await chartBars(page);
  const bar = bars[bars.length - 1 - offsetFromNewest];
  await page.mouse.move(host.x + (await barX(page, bar.time)), host.y + 120);
  await expect.poll(async () => (await pointerReadout(page))?.timeLabel ?? null).not.toBeNull();
  return (await pointerReadout(page))?.timeLabel ?? '';
}

test('a tick interval labels its axis and crosshair to the second, and 5 minutes keeps its minutes', async ({
  page,
}) => {
  await recordCanvasText(page);
  await gotoWithStub(page, { recordedTicks: READ_FEED });
  await openChart(page);

  await clearCanvasPaints(page);
  await chooseInterval(page, '1 tick');
  const paneBars = await openingPaneBars(page);
  await expect.poll(async () => (await chartBars(page)).length, { timeout: 15_000 }).toBeGreaterThanOrEqual(paneBars);
  // The switch repaints the axis, whose marks then read the seconds the bars opened in.
  await expect.poll(async () => axisReadsSeconds(page), { timeout: 5_000 }).toBe(true);
  expect(await hoverBarLabel(page, 2)).toMatch(/:\d{2}:\d{2}$/);

  await intervalButton(page, '5m').click();
  await expect.poll(async () => (await chartBars(page)).length).toBe(10);
  // The marks are read from a paint after the switch, so the tick chart's own last paints are dropped and the
  // scroll repaints the axis of the window now on screen.
  await clearCanvasPaints(page);
  await page.evaluate(() => window.__chartTest?.scrollToRange({ from: -2, to: 14 }));
  await expect.poll(async () => timeAxisTexts(await canvasPaints(page)).length).toBeGreaterThan(0);
  const fiveMinuteAxis = timeAxisTexts(await canvasPaints(page));
  expect(fiveMinuteAxis.some((text) => /^\d{2}:\d{2}$/.test(text))).toBe(true);
  expect(fiveMinuteAxis.filter((text) => /^\d{2}:\d{2}:\d{2}$/.test(text))).toEqual([]);
  const fiveMinuteLabel = await hoverBarLabel(page, 2);
  expect(fiveMinuteLabel).toMatch(/\d{2}:\d{2}$/);
  expect(fiveMinuteLabel).not.toMatch(/:\d{2}:\d{2}$/);
});

test('scrolling past the oldest tick bar asks for the bars before it and prepends them', async ({ page }) => {
  await gotoWithStub(page, { recordedTicks: OLDER_FEED });
  await openChart(page);
  await chooseInterval(page, '10 ticks');
  const paneBars = await openingPaneBars(page);
  await expect.poll(async () => (await chartBars(page)).length, { timeout: 20_000 }).toBe(paneBars);
  const drawnBefore = await chartBars(page);
  const readsBefore = await tickReads(page);

  await page.evaluate(() => window.__chartTest?.scrollToRange({ from: -2, to: 14 }));

  await expect.poll(async () => tickReads(page), { timeout: 15_000 }).toBeGreaterThan(readsBefore);

  await expect
    .poll(async () => (await chartBars(page)).length, { timeout: 15_000 })
    .toBeGreaterThan(drawnBefore.length);
  const drawnAfter = await chartBars(page);
  // The page's bars are the ones its ticks group, read out of the whole feed...
  const feedBars = tickBarTimeline(OLDER_FEED[0].ticks, ticksGrouping(TICKS_PER_BAR)).bars;
  expect(drawnAfter).toEqual(feedBars.slice(-drawnAfter.length));
  // ...and the bars that were on screen are untouched behind them.
  expect(drawnAfter.slice(-drawnBefore.length)).toEqual(drawnBefore);
});

test('the opening read asks the host for just the bars its pane shows', async ({ page }) => {
  await gotoWithStub(page, { recordedTicks: READ_FEED });
  await openChart(page);
  const rightMarginBars = (await page.evaluate(() => window.__chartTest!.appearance())).rightMarginBars;
  // The window the chart's own pane needs, which the host is asked for instead of a whole page of bars.
  const expectedPaneBars = Math.min(
    MAX_PANE_BARS,
    initialHistoryWindow(await paneWidth(page), DEFAULT_BAR_SPACING, rightMarginBars),
  );

  await chooseInterval(page, '10 ticks');

  const paneBars = await openingPaneBars(page);
  expect(paneBars).toBeGreaterThanOrEqual(1);
  expect(paneBars).toBeLessThanOrEqual(MAX_PANE_BARS);
  expect(paneBars).toBe(expectedPaneBars);
  // The bars it asked for fill that pane: the opening leaves no empty space before its oldest bar.
  await expect.poll(async () => (await chartBars(page)).length).toBe(paneBars);
  expect(await paneShowsEmptySpace(page)).toBe(false);
});

/** The bars the stub cuts a tick read's opening to, leaving the chart to fill the rest of the pane itself. */
const SHORT_OPENING_BARS = 5;

test('an opening shorter than the pane reads the pages that fill it, without any scroll', async ({ page }) => {
  await gotoWithStub(page, { recordedTicks: READ_FEED, chartTickOpeningBars: SHORT_OPENING_BARS });
  await openChart(page);
  await chooseInterval(page, '10 ticks');
  const paneBars = await openingPaneBars(page);

  // The few bars the opening drew leave the pane short, so the chart reads the page before them by itself.
  await expect
    .poll(async () => (await chartBars(page)).length, { timeout: 20_000 })
    .toBe(SHORT_OPENING_BARS + paneBars);
  // One page fills the pane, and the chart asks for no other: nothing was ever scrolled.
  expect(await paneShowsEmptySpace(page)).toBe(false);
  expect(await tickReads(page)).toBe(1);
});

/** Saves the seeded moving average on the chart before it loads. */
async function openWithSma(page: Page): Promise<void> {
  const indicators = [{ instanceId: 'sma-1', definitionId: 'sma', settings: { length: 2 } }];
  await gotoWithStub(page, {
    recordedTicks: FEED,
    chartSettingOverrides: { [EURUSD_CHART]: { indicators } },
  });
  await openChart(page);
}

/** The series the indicator route was asked to read, oldest first. */
async function seriesRequests(page: Page, timeframe: string): Promise<RecordedInvoke[]> {
  return (await invocationsOf(page, 'request_indicator_series')).filter(
    (entry) => entry.args.symbol === 'EURUSD' && entry.args.timeframe === timeframe,
  );
}

test('the Calculation drop-down disables the tick choices the chart already groups, and reads 1H as a series', async ({
  page,
}) => {
  await openWithSma(page);
  await chooseInterval(page, '10 ticks');
  await expect.poll(async () => (await chartBars(page)).length).toBe(2);

  const dialog = await openSmaSettingsFromRow(page);
  const calculation = dialog.getByRole('group', { name: 'Calculation', exact: true });
  await calculation.getByLabel('Timeframe', { exact: true }).click();

  await expect(page.getByRole('option', { name: '1 tick', exact: true })).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByRole('option', { name: '10 ticks', exact: true })).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByRole('option', { name: '1 tick', exact: true })).toHaveAttribute(
    'title',
    "The chart's bars already group 10 ticks.",
  );
  await expect(page.getByRole('option', { name: '100 ticks', exact: true })).not.toHaveAttribute(
    'aria-disabled',
    'true',
  );

  await page.getByRole('option', { name: '1 hour', exact: true }).click();
  await dialog.getByRole('button', { name: 'OK', exact: true }).click();
  await expect(dialog).toBeHidden();

  await expect.poll(async () => (await seriesRequests(page, 'H1')).length).toBeGreaterThan(0);
  expect((await seriesRequests(page, 'H1'))[0].args).toMatchObject({
    symbol: 'EURUSD',
    timeframe: 'H1',
    beforeMs: null,
  });
});
