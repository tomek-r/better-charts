import { expect, type Page, test } from '@playwright/test';
import { expectChartsDrawn, SECOND_CHART_ID, TWO_PANE_LAYOUT_ID } from './helpers/chartGridPage';
import { chartPaneOf, setSyncSwitch, type ChartPointerProbe } from './helpers/chartSyncPage';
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

interface RecordedBar {
  readonly time: number;
}

interface SlotRange {
  readonly from: number;
  readonly to: number;
}

interface BarSpan {
  readonly first: number;
  readonly last: number;
}

interface ChartTestProbe extends ChartPointerProbe {
  data(): readonly RecordedBar[];
  visibleRange(): SlotRange | null | undefined;
  scrollToRange(range: SlotRange): void;
}

interface ChartTestWindow {
  readonly __chartTests?: readonly ChartTestProbe[];
}

interface ChartSnapshot {
  readonly range: SlotRange | null;
  readonly times: readonly number[];
}

interface RecordedCandle {
  readonly timeMs: number;
  readonly open: string;
  readonly high: string;
  readonly low: string;
  readonly close: string;
  readonly tickVolume: number;
  readonly spread: number;
  readonly realVolume: number;
}

interface ShownPair {
  readonly firstChart: BarSpan | null;
  readonly secondChart: BarSpan | null;
}

interface ScrollRequest {
  readonly chartIndex: number;
  readonly slotShift: number;
}

/** Twenty days of recorded candles ending at one UTC moment, one per `barMinutes`. */
function recordedCandles(barMinutes: number, basePrice: number): RecordedCandle[] {
  const barCount = (RECORDED_DAYS * MINUTES_PER_DAY) / barMinutes;
  return Array.from({ length: barCount }, (_, index) => {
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
}

/** Reads one chart's range and bar times inside the page where its test hook lives. */
function readChartSnapshot(index: number): ChartSnapshot {
  const probe = (window as unknown as ChartTestWindow).__chartTests?.[index];
  if (probe === undefined) {
    return { range: null, times: [] };
  }
  return { range: probe.visibleRange() ?? null, times: probe.data().map((bar) => bar.time) };
}

function readBarCount(index: number): number {
  const probe = (window as unknown as ChartTestWindow).__chartTests?.[index];
  return probe?.data().length ?? 0;
}

async function visibleRangeOf(page: Page, index: number): Promise<SlotRange | null> {
  const snapshot = await page.evaluate(readChartSnapshot, index);
  return snapshot.range;
}

async function visibleRangeOrThrow(page: Page, index: number): Promise<SlotRange> {
  const range = await visibleRangeOf(page, index);
  if (range === null) {
    throw new Error(`Chart ${index + 1} has no visible range.`);
  }
  return range;
}

async function barCountOf(page: Page, index: number): Promise<number> {
  return page.evaluate(readBarCount, index);
}

/** A chart's visible range together with the times of the bars it has drawn. */
type DrawnSnapshot = { range: SlotRange; times: readonly number[] };

/** The chart's range and bar times, or null when it has no range or no bars. */
async function drawnSnapshotOf(page: Page, index: number): Promise<DrawnSnapshot | null> {
  const snapshot = await page.evaluate(readChartSnapshot, index);
  if (snapshot.range === null || snapshot.times.length === 0) {
    return null;
  }
  return { range: snapshot.range, times: snapshot.times };
}

/** UTC seconds of the first and last bar fully on screen, or null when none is fully visible. */
async function shownTimes(page: Page, index: number): Promise<BarSpan | null> {
  const drawn = await drawnSnapshotOf(page, index);
  if (drawn === null) {
    return null;
  }
  const firstSlot = Math.max(0, Math.ceil(drawn.range.from));
  const lastSlot = Math.min(drawn.times.length - 1, Math.floor(drawn.range.to));
  if (firstSlot > lastSlot) {
    return null;
  }
  const first = drawn.times[firstSlot];
  const last = drawn.times[lastSlot];
  if (first === undefined || last === undefined) {
    return null;
  }
  return { first, last };
}

/** UTC seconds of the bar nearest an x share of the visible range, or null when no bar sits there. */
async function barTimeAtShare(page: Page, index: number, xShare: number): Promise<number | null> {
  const drawn = await drawnSnapshotOf(page, index);
  if (drawn === null) {
    return null;
  }
  const slot = Math.round(drawn.range.from + (drawn.range.to - drawn.range.from) * xShare);
  return drawn.times[slot] ?? null;
}

async function shownPairOf(page: Page): Promise<ShownPair> {
  const firstChart = await shownTimes(page, FIRST_CHART_INDEX);
  const secondChart = await shownTimes(page, SECOND_CHART_INDEX);
  return { firstChart, secondChart };
}

/** Both charts show the same first and last fully visible bar times. */
function shownPairMatches(pair: ShownPair): boolean {
  return (
    pair.firstChart !== null &&
    pair.secondChart !== null &&
    pair.firstChart.first === pair.secondChart.first &&
    pair.firstChart.last === pair.secondChart.last
  );
}

async function firstShownTimeOrThrow(page: Page, index: number): Promise<number> {
  const span = await shownTimes(page, index);
  if (span === null) {
    throw new Error(`Chart ${index + 1} has no visible bars.`);
  }
  return span.first;
}

/** Scrolls chart `index` back by `bars` slots and waits until its range moves backwards. */
async function scrollBack(page: Page, index: number, bars: number): Promise<void> {
  const before = await visibleRangeOrThrow(page, index);
  await page.evaluate(
    (request: ScrollRequest) => {
      const probe = (window as unknown as ChartTestWindow).__chartTests?.[request.chartIndex];
      if (probe === undefined) {
        throw new Error(`Chart ${request.chartIndex + 1} has no test probe.`);
      }
      const range = probe.visibleRange();
      if (range === null || range === undefined) {
        throw new Error(`Chart ${request.chartIndex + 1} has no visible range.`);
      }
      probe.scrollToRange({
        from: range.from - request.slotShift,
        to: range.to - request.slotShift,
      });
    },
    { chartIndex: index, slotShift: bars },
  );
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
    const readout = probes?.[chartIndex]?.pointerReadout();
    return JSON.stringify(readout ?? null) ?? '';
  }, index);
}

async function waitForMatchingShownTimes(page: Page): Promise<void> {
  await expect
    .poll(async () => shownPairMatches(await shownPairOf(page)), {
      timeout: SYNC_WAIT_TIMEOUT_MS,
    })
    .toBe(true);
}

/** Waits until chart 1 shows in its middle the moment clicked at `xShare` on chart 0. */
async function waitForSecondChartCentredOnClick(page: Page, xShare: number): Promise<void> {
  await expect
    .poll(
      async () => {
        const clicked = await barTimeAtShare(page, FIRST_CHART_INDEX, xShare);
        const middle = await barTimeAtShare(page, SECOND_CHART_INDEX, CENTRE_X_SHARE);
        if (clicked === null || middle === null) {
          return Number.POSITIVE_INFINITY;
        }
        return Math.abs(middle - clicked);
      },
      { timeout: SYNC_WAIT_TIMEOUT_MS },
    )
    .toBeLessThanOrEqual(M5_BAR_SECONDS);
}

async function expectRangeStays(page: Page, index: number, expected: SlotRange): Promise<void> {
  await expect
    .poll(async () => {
      const range = await visibleRangeOf(page, index);
      if (range === null) {
        return Number.POSITIVE_INFINITY;
      }
      return Math.max(Math.abs(range.from - expected.from), Math.abs(range.to - expected.to));
    })
    .toBeLessThan(RANGE_STILL_SLOTS);
}

/** Turns on both sync switches and waits until the second chart matches the first chart's dates. */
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
      {
        symbol: FIRST_SYMBOL,
        timeframe: FIRST_TIMEFRAME,
        candles: recordedCandles(FIRST_BAR_MINUTES, FIRST_BASE_PRICE),
      },
      {
        symbol: SECOND_SYMBOL,
        timeframe: SECOND_TIMEFRAME,
        candles: recordedCandles(SECOND_BAR_MINUTES, SECOND_BASE_PRICE),
      },
    ],
  });
  await expectChartsDrawn(page, PANE_COUNT);
  await expect
    .poll(
      async () => {
        const firstRange = await visibleRangeOf(page, FIRST_CHART_INDEX);
        const secondRange = await visibleRangeOf(page, SECOND_CHART_INDEX);
        return firstRange !== null && secondRange !== null;
      },
      { timeout: SYNC_WAIT_TIMEOUT_MS },
    )
    .toBe(true);
}

test('with Time on a click brings the other chart to the clicked moment', async ({ page }) => {
  await openRecordedCharts(page);
  await setSyncSwitch(page, 'Time', 'on');
  const openingSecondBars = await barCountOf(page, SECOND_CHART_INDEX);
  await scrollBack(page, FIRST_CHART_INDEX, TIME_CLICK_SCROLL_BARS);
  await clickPaneOf(page, FIRST_CHART_INDEX, CENTRE_X_SHARE);
  await waitForSecondChartCentredOnClick(page, CENTRE_X_SHARE);
  expect(await barCountOf(page, SECOND_CHART_INDEX)).toBeGreaterThan(openingSecondBars);
});

test('with Time on a moment already on screen moves nothing', async ({ page }) => {
  await openRecordedCharts(page);
  await setSyncSwitch(page, 'Time', 'on');
  await scrollBack(page, FIRST_CHART_INDEX, SAME_SCREEN_SCROLL_BARS);
  await clickPaneOf(page, FIRST_CHART_INDEX, CENTRE_X_SHARE);
  await waitForSecondChartCentredOnClick(page, CENTRE_X_SHARE);
  const settledSecondRange = await visibleRangeOrThrow(page, SECOND_CHART_INDEX);
  await clickPaneOf(page, FIRST_CHART_INDEX, NEAR_CENTRE_X_SHARE);
  await expectRangeStays(page, SECOND_CHART_INDEX, settledSecondRange);
  await scrollBack(page, FIRST_CHART_INDEX, EXTRA_SCROLL_BARS);
  await clickPaneOf(page, FIRST_CHART_INDEX, LEFT_X_SHARE);
  await waitForSecondChartCentredOnClick(page, LEFT_X_SHARE);
});

test('with Time off a click moves no other chart', async ({ page }) => {
  await openRecordedCharts(page);
  await setSyncSwitch(page, 'Time', 'off');
  await scrollBack(page, FIRST_CHART_INDEX, TIME_CLICK_SCROLL_BARS);
  const secondRange = await visibleRangeOrThrow(page, SECOND_CHART_INDEX);
  const readoutBeforeClick = await pointerReadoutText(page, FIRST_CHART_INDEX);
  await clickPaneOf(page, FIRST_CHART_INDEX, CENTRE_X_SHARE);
  await expect
    .poll(() => pointerReadoutText(page, FIRST_CHART_INDEX), {
      timeout: SYNC_WAIT_TIMEOUT_MS,
    })
    .not.toBe(readoutBeforeClick);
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
  await expect
    .poll(
      async () => {
        const pair = await shownPairOf(page);
        const firstBars = await barCountOf(page, FIRST_CHART_INDEX);
        const secondBars = await barCountOf(page, SECOND_CHART_INDEX);
        return (
          shownPairMatches(pair) &&
          pair.firstChart !== null &&
          pair.firstChart.first < firstBeforeFarScroll &&
          firstBars > firstBarsBeforeFarScroll &&
          secondBars > secondBarsBeforeFarScroll
        );
      },
      { timeout: SYNC_WAIT_TIMEOUT_MS },
    )
    .toBe(true);
});

test('with Date range on the chart pressed last leads', async ({ page }) => {
  await openRecordedCharts(page);
  await enableDateRangeSync(page);
  await clickPaneOf(page, SECOND_CHART_INDEX, CENTRE_X_SHARE);
  await waitForMatchingShownTimes(page);
  const secondFirstBeforeScroll = await firstShownTimeOrThrow(page, SECOND_CHART_INDEX);
  await scrollBack(page, SECOND_CHART_INDEX, LEADING_SCROLL_BARS);
  await expect
    .poll(
      async () => {
        const pair = await shownPairOf(page);
        return shownPairMatches(pair) && pair.secondChart !== null && pair.secondChart.first < secondFirstBeforeScroll;
      },
      { timeout: SYNC_WAIT_TIMEOUT_MS },
    )
    .toBe(true);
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
