import { expect, test, type Page } from '@playwright/test';
import { openChart } from './helpers/openChart';
import { chartBars, chooseInterval, intervalButton, invocationsOf, tickAt } from './helpers/tickChartPage';
import {
  gotoWithStub,
  pushEvent,
  pushNewSessionBridgeStatus,
  pushSameSessionReconnect,
  STUB_NOW,
  type RecordedTicks,
  windowCandles,
} from './helpers/tauriStub';
import { MS_PER_SECOND } from '../src/shared/time/units';

// A reconnect of the same terminal and account keeps a tick-built interval: the host reopens its
// MT5 window and the chart reads ticks again instead of drawing that window.

const SYMBOL = 'EURUSD';
const FALLBACK_SYMBOL = 'GBPUSD';
const WINDOW_BARS = 10;
const TICK_INTERVAL = 'T10';
const TICK_INTERVAL_LABEL = '10 ticks';
const TICK_BUTTON_LABEL = '10T';
const MINUTE_BUTTON_LABEL = '1m';

const heading = (page: Page) => page.locator('.chart-heading h1');
const showRequests = (page: Page) => invocationsOf(page, 'show_chart_tick_bars');

async function expectIntervalSelected(page: Page, label: string): Promise<void> {
  await expect(intervalButton(page, label)).toHaveAttribute('aria-pressed', 'true');
}

async function expectIntervalNotSelected(page: Page, label: string): Promise<void> {
  await expect(intervalButton(page, label)).toHaveAttribute('aria-pressed', 'false');
}

async function expectShowRequestCount(page: Page, count: number): Promise<void> {
  await expect.poll(async () => (await showRequests(page)).length).toBe(count);
}

async function expectMinuteWindowDrawn(page: Page): Promise<void> {
  await expect.poll(async () => (await chartBars(page)).length).toBe(WINDOW_BARS);
  await expectIntervalSelected(page, MINUTE_BUTTON_LABEL);
}

async function pushMinuteWindowSnapshot(page: Page, symbol: string): Promise<void> {
  await pushEvent(page, 'market-snapshot', {
    symbol,
    timeframe: 'M1',
    complete: true,
    candles: windowCandles(WINDOW_BARS),
  });
}

const FEED_TICK_COUNT = 20;
const FIRST_PRICE = 1.085;
const PRICE_STEP = 0.001;
const FEED_BARS = 2;

/** Twenty ticks a second apart up to the stub's now: two whole bars of ten. */
const FEED: RecordedTicks[] = [
  {
    symbol: SYMBOL,
    ticks: Array.from({ length: FEED_TICK_COUNT }, (_, index) =>
      tickAt(STUB_NOW - (FEED_TICK_COUNT - 1 - index) * MS_PER_SECOND, (FIRST_PRICE + index * PRICE_STEP).toFixed(4)),
    ),
  },
];

async function openTenTickChart(page: Page): Promise<void> {
  await gotoWithStub(page, { recordedTicks: FEED });
  await openChart(page);
  await chooseInterval(page, TICK_INTERVAL_LABEL);
  await expect.poll(async () => (await chartBars(page)).length).toBe(FEED_BARS);
  await expectIntervalSelected(page, TICK_BUTTON_LABEL);
  await expectShowRequestCount(page, 1);
}

test('a reconnect of the same account reads the tick interval again instead of drawing the reopened window', async ({
  page,
}) => {
  await openTenTickChart(page);

  await pushSameSessionReconnect(page);
  await pushMinuteWindowSnapshot(page, SYMBOL);

  await expectShowRequestCount(page, 2);
  const requests = await showRequests(page);
  expect(requests[requests.length - 1]?.args).toMatchObject({ symbol: SYMBOL, interval: TICK_INTERVAL });
  await expectIntervalSelected(page, TICK_BUTTON_LABEL);
  await expectIntervalNotSelected(page, MINUTE_BUTTON_LABEL);
});

test('another account after a reconnect opens the window the host chose', async ({ page }) => {
  await openTenTickChart(page);

  await pushNewSessionBridgeStatus(page);
  await pushMinuteWindowSnapshot(page, SYMBOL);

  await expectMinuteWindowDrawn(page);
  await expectShowRequestCount(page, 1);
});

test('a tick interval whose symbol could not be reopened gives way to the fallback window', async ({ page }) => {
  await openTenTickChart(page);

  await pushSameSessionReconnect(page);
  await pushEvent(page, 'selection-fallback', {
    symbol: SYMBOL,
    timeframe: 'M1',
    shownSymbol: FALLBACK_SYMBOL,
  });
  await pushMinuteWindowSnapshot(page, FALLBACK_SYMBOL);

  await expect(heading(page)).toHaveText(FALLBACK_SYMBOL);
  await expectMinuteWindowDrawn(page);
  await expectShowRequestCount(page, 1);
});
