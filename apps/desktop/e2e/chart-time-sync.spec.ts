import { expect, type Page, test } from '@playwright/test';
import { expectChartsDrawn, SECOND_CHART_ID, TWO_PANE_LAYOUT_ID } from './helpers/chartGridPage';
import { chartBarTimesOf, chartPaneOf, setSyncSwitch, type ChartPointerProbe } from './helpers/chartSyncPage';
import { savedGroupOf, savedSelections } from './helpers/savedChartGroups';
import { brokerSymbolFixture, gotoWithStub, STUB_CHART_ID } from './helpers/tauriStub';

const PANE_COUNT = 2;
const FIRST_CHART_INDEX = 0;
const SECOND_CHART_INDEX = 1;
const FIRST_SYMBOL = 'EURUSD';
const SECOND_SYMBOL = 'GBPUSD';
const FIRST_TIMEFRAME = 'M15';
const SECOND_TIMEFRAME = 'M5';
const FIRST_BAR_MINUTES = 15;
const SECOND_BAR_MINUTES = 5;
const FIRST_BASE_PRICE = 1.08;
const SECOND_BASE_PRICE = 1.27;
const RECORDED_DAYS = 20;
const MINUTES_PER_DAY = 24 * 60;
const MILLISECONDS_PER_MINUTE = 60_000;
const RECORDED_END = Date.UTC(2024, 0, 26, 12, 0);
const WAVE_PERIOD_BARS = 40;
const WAVE_AMPLITUDE = 0.004;
const SPREAD_HALF_WIDTH = 0.0005;
const CLOSE_OFFSET = 0.0002;
const PRICE_DECIMALS = 5;
const TICK_VOLUME = 100;
const SPREAD_TICKS = 1;
const PANE_CLICK_Y_SHARE = 0.95;
const CENTRE_X_SHARE = 0.5;
const NEAR_CENTRE_X_SHARE = 0.52;
const LEFT_X_SHARE = 0.05;
const TIME_CLICK_SCROLL_BARS = 900;
const SAME_SCREEN_SCROLL_BARS = 250;
const EXTRA_SCROLL_BARS = 100;
const DATE_FOLLOW_SCROLL_BARS = 40;
const FAR_DATE_SCROLL_BARS = 1500;
const LEADING_SCROLL_BARS = 300;
const SINGLE_CHART_SCROLL_BARS = 200;
const M5_BAR_SECONDS = SECOND_BAR_MINUTES * 60;
const MIN_SCROLLED_SLOTS = 0.5;
const RANGE_STILL_SLOTS = 0.01;
const SYNC_WAIT_TIMEOUT_MS = 15_000;

interface SlotRange {
  readonly from: number;
  readonly to: number;
}

/** UTC seconds of a chart's first and last bar fully on screen. */
interface BarSpan {
  readonly first: number;
  readonly last: number;
}

interface ChartTestProbe extends ChartPointerProbe {
  visibleRange(): SlotRange | null | undefined;
  scrollToRange(range: SlotRange): void;
}

interface ChartTestWindow {
  readonly __chartTests?: readonly ChartTestProbe[];
}

/** The recorded history of one chart: twenty days of candles ending at one UTC moment, one per `barMinutes`. */
function recordedHistoryOf(symbol: string, timeframe: string, barMinutes: number, basePrice: number) {
  const barCount = (RECORDED_DAYS * MINUTES_PER_DAY) / barMinutes;
  const candles = Array.from({ length: barCount }, (_, index) => {
    const barPrice = basePrice + Math.sin(index / WAVE_PERIOD_BARS) * WAVE_AMPLITUDE;
    return {
      timeMs: RECORDED_END - (barCount - 1 - index) * barMinutes * MILLISECONDS_PER_MINUTE,
      open: barPrice.toFixed(PRICE_DECIMALS),
      high: (barPrice + SPREAD_HALF_WIDTH).toFixed(PRICE_DECIMALS),
      low: (barPrice - SPREAD_HALF_WIDTH).toFixed(PRICE_DECIMALS),
      close: (barPrice + CLOSE_OFFSET).toFixed(PRICE_DECIMALS),
      tickVolume: TICK_VOLUME,
      spread: SPREAD_TICKS,
      realVolume: 0,
    };
  });
  return { symbol, timeframe, candles };
}

async function visibleRangeOf(page: Page, index: number): Promise<SlotRange | null> {
  return page.evaluate(
    (chartIndex) => (window as unknown as ChartTestWindow).__chartTests?.[chartIndex]?.visibleRange() ?? null,
    index,
  );
}

async function visibleRangeOrThrow(page: Page, index: number): Promise<SlotRange> {
  const range = await visibleRangeOf(page, index);
  if (range === null) {
    throw new Error(`Chart ${index + 1} has no visible range.`);
  }
  return range;
}

async function barCountOf(page: Page, index: number): Promise<number> {
  return (await chartBarTimesOf(page, index)).length;
}

/** A chart's visible range and bar times, or null when it has no range or no bars yet. */
async function drawnOf(page: Page, index: number): Promise<{ range: SlotRange; times: readonly number[] } | null> {
  const range = await visibleRangeOf(page, index);
  const times = await chartBarTimesOf(page, index);
  if (range === null || times.length === 0) {
    return null;
  }
  return { range, times };
}

/** UTC seconds of the first and last bar fully on screen, or null when none is fully visible. */
async function shownSpanOf(page: Page, index: number): Promise<BarSpan | null> {
  const drawn = await drawnOf(page, index);
  if (drawn === null) {
    return null;
  }
  const firstSlot = Math.max(0, Math.ceil(drawn.range.from));
  const lastSlot = Math.min(drawn.times.length - 1, Math.floor(drawn.range.to));
  const shown = drawn.times.slice(firstSlot, lastSlot + 1);
  const first = shown.at(0);
  const last = shown.at(-1);
  return first === undefined || last === undefined ? null : { first, last };
}

/** UTC seconds of the bar nearest an x share of the visible range, or null when no bar sits there. */
async function barTimeAtShare(page: Page, index: number, xShare: number): Promise<number | null> {
  const drawn = await drawnOf(page, index);
  if (drawn === null) {
    return null;
  }
  const slot = Math.round(drawn.range.from + (drawn.range.to - drawn.range.from) * xShare);
  return drawn.times[slot] ?? null;
}

/** The span both charts show, or null unless they show the same first and last bar times. */
async function sharedShownSpanOf(page: Page): Promise<BarSpan | null> {
  const first = await shownSpanOf(page, FIRST_CHART_INDEX);
  const second = await shownSpanOf(page, SECOND_CHART_INDEX);
  if (first === null || second === null || first.first !== second.first || first.last !== second.last) {
    return null;
  }
  return first;
}

async function firstShownTimeOrThrow(page: Page, index: number): Promise<number> {
  const span = await shownSpanOf(page, index);
  if (span === null) {
    throw new Error(`Chart ${index + 1} has no visible bars.`);
  }
  return span.first;
}

/** Polls `holds` until it is true, as the charts catch up with each other asynchronously. */
async function waitUntil(holds: () => Promise<boolean>): Promise<void> {
  await expect.poll(holds, { timeout: SYNC_WAIT_TIMEOUT_MS }).toBe(true);
}

/** Scrolls one chart's own test hook back by `slotShift` slots. */
function scrollChartBack(request: { chartIndex: number; slotShift: number }): void {
  const probe = (window as unknown as ChartTestWindow).__chartTests?.[request.chartIndex];
  const range = probe?.visibleRange();
  if (probe === undefined || range === null || range === undefined) {
    throw new Error(`Chart ${request.chartIndex + 1} has nothing to scroll.`);
  }
  probe.scrollToRange({ from: range.from - request.slotShift, to: range.to - request.slotShift });
}

/** Scrolls chart `index` back by `bars` slots and waits until its range moves backwards. */
async function scrollBack(page: Page, index: number, bars: number): Promise<void> {
  const before = await visibleRangeOrThrow(page, index);
  await page.evaluate(scrollChartBack, { chartIndex: index, slotShift: bars });
  await expect
    .poll(async () => {
      const after = await visibleRangeOf(page, index);
      return after === null ? Number.NEGATIVE_INFINITY : before.to - after.to;
    })
    .toBeGreaterThan(MIN_SCROLLED_SLOTS);
}

/** Clicks inside chart `index`'s pane at an x share of its width and a fixed lower y share. */
async function clickPaneOf(page: Page, index: number, xShare: number): Promise<void> {
  const pane = await chartPaneOf(page, index);
  await page.mouse.click(pane.left + pane.width * xShare, pane.top + pane.height * PANE_CLICK_Y_SHARE);
}

/** Serialises chart `index`'s crosshair readout so a landing click can be observed. */
async function pointerReadoutText(page: Page, index: number): Promise<string> {
  return page.evaluate((chartIndex) => {
    const probes = (window as unknown as ChartTestWindow).__chartTests;
    return JSON.stringify(probes?.[chartIndex]?.pointerReadout() ?? null);
  }, index);
}

/** Clicks the first chart at `xShare` and waits until the second chart centres the clicked moment. */
async function clickFirstChartAt(page: Page, xShare: number): Promise<void> {
  await clickPaneOf(page, FIRST_CHART_INDEX, xShare);
  await waitUntil(async () => {
    const clicked = await barTimeAtShare(page, FIRST_CHART_INDEX, xShare);
    const middle = await barTimeAtShare(page, SECOND_CHART_INDEX, CENTRE_X_SHARE);
    return clicked !== null && middle !== null && Math.abs(middle - clicked) <= M5_BAR_SECONDS;
  });
}

async function expectRangeStays(page: Page, index: number, expected: SlotRange): Promise<void> {
  await expect
    .poll(async () => {
      const range = await visibleRangeOf(page, index);
      return range === null
        ? Number.POSITIVE_INFINITY
        : Math.max(Math.abs(range.from - expected.from), Math.abs(range.to - expected.to));
    })
    .toBeLessThan(RANGE_STILL_SLOTS);
}

async function waitForMatchingShownTimes(page: Page): Promise<void> {
  await waitUntil(async () => (await sharedShownSpanOf(page)) !== null);
}

async function enableDateRangeSync(page: Page): Promise<void> {
  await setSyncSwitch(page, 'Time', 'on');
  await setSyncSwitch(page, 'Date range', 'on');
  await waitForMatchingShownTimes(page);
}

/** Opens two panes with recorded M15 and M5 history and waits for both ranges. */
async function openRecordedCharts(page: Page): Promise<void> {
  await gotoWithStub(page, {
    chartGroups: [
      savedGroupOf({
        layoutId: TWO_PANE_LAYOUT_ID,
        charts: [
          { chartId: STUB_CHART_ID, selections: savedSelections(FIRST_SYMBOL, FIRST_TIMEFRAME) },
          { chartId: SECOND_CHART_ID, selections: savedSelections(SECOND_SYMBOL, SECOND_TIMEFRAME) },
        ],
        activeChartId: STUB_CHART_ID,
      }),
    ],
    brokerSymbols: [
      brokerSymbolFixture(FIRST_SYMBOL, 'Euro vs US Dollar'),
      brokerSymbolFixture(SECOND_SYMBOL, 'Pound'),
    ],
    recordedHistory: [
      recordedHistoryOf(FIRST_SYMBOL, FIRST_TIMEFRAME, FIRST_BAR_MINUTES, FIRST_BASE_PRICE),
      recordedHistoryOf(SECOND_SYMBOL, SECOND_TIMEFRAME, SECOND_BAR_MINUTES, SECOND_BASE_PRICE),
    ],
  });
  await expectChartsDrawn(page, PANE_COUNT);
  await waitUntil(async () => {
    const firstRange = await visibleRangeOf(page, FIRST_CHART_INDEX);
    const secondRange = await visibleRangeOf(page, SECOND_CHART_INDEX);
    return firstRange !== null && secondRange !== null;
  });
}

test('with Time on a click brings the other chart to the clicked moment', async ({ page }) => {
  await openRecordedCharts(page);
  await setSyncSwitch(page, 'Time', 'on');
  const openingSecondBars = await barCountOf(page, SECOND_CHART_INDEX);
  await scrollBack(page, FIRST_CHART_INDEX, TIME_CLICK_SCROLL_BARS);
  await clickFirstChartAt(page, CENTRE_X_SHARE);
  expect(await barCountOf(page, SECOND_CHART_INDEX)).toBeGreaterThan(openingSecondBars);
});

test('with Time on a moment already on screen moves nothing', async ({ page }) => {
  await openRecordedCharts(page);
  await setSyncSwitch(page, 'Time', 'on');
  await scrollBack(page, FIRST_CHART_INDEX, SAME_SCREEN_SCROLL_BARS);
  await clickFirstChartAt(page, CENTRE_X_SHARE);
  const settledSecondRange = await visibleRangeOrThrow(page, SECOND_CHART_INDEX);
  await clickPaneOf(page, FIRST_CHART_INDEX, NEAR_CENTRE_X_SHARE);
  await expectRangeStays(page, SECOND_CHART_INDEX, settledSecondRange);
  await scrollBack(page, FIRST_CHART_INDEX, EXTRA_SCROLL_BARS);
  await clickFirstChartAt(page, LEFT_X_SHARE);
});

test('with Time off a click moves no other chart', async ({ page }) => {
  await openRecordedCharts(page);
  await setSyncSwitch(page, 'Time', 'off');
  await scrollBack(page, FIRST_CHART_INDEX, TIME_CLICK_SCROLL_BARS);
  const secondRange = await visibleRangeOrThrow(page, SECOND_CHART_INDEX);
  const readoutBeforeClick = await pointerReadoutText(page, FIRST_CHART_INDEX);
  await clickPaneOf(page, FIRST_CHART_INDEX, CENTRE_X_SHARE);
  await waitUntil(async () => (await pointerReadoutText(page, FIRST_CHART_INDEX)) !== readoutBeforeClick);
  await expectRangeStays(page, SECOND_CHART_INDEX, secondRange);
});

test('with Date range on the other chart shows the active chart dates and follows its scroll', async ({ page }) => {
  await openRecordedCharts(page);
  await enableDateRangeSync(page);
  await scrollBack(page, FIRST_CHART_INDEX, DATE_FOLLOW_SCROLL_BARS);
  await waitForMatchingShownTimes(page);
  const firstBeforeFarScroll = await firstShownTimeOrThrow(page, FIRST_CHART_INDEX);
  const firstBarsBeforeFarScroll = await barCountOf(page, FIRST_CHART_INDEX);
  const secondBarsBeforeFarScroll = await barCountOf(page, SECOND_CHART_INDEX);
  await scrollBack(page, FIRST_CHART_INDEX, FAR_DATE_SCROLL_BARS);
  await waitUntil(async () => {
    const span = await sharedShownSpanOf(page);
    return (
      span !== null &&
      span.first < firstBeforeFarScroll &&
      (await barCountOf(page, FIRST_CHART_INDEX)) > firstBarsBeforeFarScroll &&
      (await barCountOf(page, SECOND_CHART_INDEX)) > secondBarsBeforeFarScroll
    );
  });
});

test('with Date range on the chart pressed last leads', async ({ page }) => {
  await openRecordedCharts(page);
  await enableDateRangeSync(page);
  await clickPaneOf(page, SECOND_CHART_INDEX, CENTRE_X_SHARE);
  await waitForMatchingShownTimes(page);
  const secondFirstBeforeScroll = await firstShownTimeOrThrow(page, SECOND_CHART_INDEX);
  await scrollBack(page, SECOND_CHART_INDEX, LEADING_SCROLL_BARS);
  await waitUntil(async () => {
    const span = await sharedShownSpanOf(page);
    return span !== null && span.first < secondFirstBeforeScroll;
  });
  const leadingSecondRange = await visibleRangeOrThrow(page, SECOND_CHART_INDEX);
  await scrollBack(page, FIRST_CHART_INDEX, DATE_FOLLOW_SCROLL_BARS);
  await expectRangeStays(page, SECOND_CHART_INDEX, leadingSecondRange);
});

test('with Date range off again a scroll moves one chart', async ({ page }) => {
  await openRecordedCharts(page);
  await enableDateRangeSync(page);
  await setSyncSwitch(page, 'Date range', 'off');
  const secondRange = await visibleRangeOrThrow(page, SECOND_CHART_INDEX);
  await scrollBack(page, FIRST_CHART_INDEX, SINGLE_CHART_SCROLL_BARS);
  await expectRangeStays(page, SECOND_CHART_INDEX, secondRange);
});
