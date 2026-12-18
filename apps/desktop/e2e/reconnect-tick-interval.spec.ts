import { expect, test, type Page } from '@playwright/test';
import { accountSnapshotFixture } from './helpers/bridgeConnect';
import { openChart } from './helpers/openChart';
import { readStoredJson } from './helpers/pageStorage';
import { STUB_ACCOUNT_KEY, seedSavedSelection } from './helpers/savedSelection';
import { chartBars, chooseInterval, intervalButton, invocationsOf, tickAt } from './helpers/tickChartPage';
import {
  brokerSymbolFixture,
  gotoWithStub,
  pushEvent,
  pushNewSessionBridgeStatus,
  pushSameSessionReconnect,
  STUB_NOW,
  type RecordedTicks,
  waitForBridgeListeners,
  windowCandles,
} from './helpers/tauriStub';
import { lastChartSelectionKey } from '../src/features/bridge/lastChartSelection/lastChartSelection';
import { MS_PER_SECOND } from '../src/shared/time/units';

// A reconnect of the same terminal and account keeps a tick-built interval: the host reopens its
// MT5 window and the chart reads ticks again instead of drawing that window. A saved tick interval
// whose window the host never answered is asked for again after a reconnect, unless the session
// ended with a protocol error.

const SYMBOL = 'EURUSD';
const SAVED_SYMBOL = 'NAS100';
const FALLBACK_SYMBOL = 'GBPUSD';
const WINDOW_BARS = 10;
const TICK_INTERVAL = 'T10';
const TICK_INTERVAL_LABEL = '10 ticks';
const TICK_BUTTON_LABEL = '10T';
const MINUTE_BUTTON_LABEL = '1m';

const heading = (page: Page) => page.locator('.chart-heading h1');
const showRequests = (page: Page) => invocationsOf(page, 'show_chart_tick_bars');
const historyRequests = (page: Page) => invocationsOf(page, 'request_history');

async function expectIntervalSelected(page: Page, label: string): Promise<void> {
  await expect(intervalButton(page, label)).toHaveAttribute('aria-pressed', 'true');
}

async function expectIntervalNotSelected(page: Page, label: string): Promise<void> {
  await expect(intervalButton(page, label)).toHaveAttribute('aria-pressed', 'false');
}

async function expectShowRequestCount(page: Page, count: number): Promise<void> {
  await expect.poll(async () => (await showRequests(page)).length).toBe(count);
}

async function expectHistoryRequestCount(page: Page, count: number): Promise<void> {
  await expect.poll(async () => (await historyRequests(page)).length).toBe(count);
}

async function expectChartShown(page: Page, symbol: string): Promise<void> {
  await expect(heading(page)).toBeVisible();
  await expect(heading(page)).toHaveText(symbol);
  await expect(page.getByRole('button', { name: 'Search symbols' })).toBeVisible();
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

async function reconnectWithAccountSnapshot(page: Page): Promise<void> {
  await pushSameSessionReconnect(page);
  await pushEvent(page, 'account-snapshot', accountSnapshotFixture());
}

const FEED_TICK_COUNT = 20;
const FIRST_PRICE = 1.085;
const PRICE_STEP = 0.001;
const FEED_BARS = 2;

/** Twenty ticks a second apart up to the stub's now: two whole bars of ten. */
function feedOf(symbol: string): RecordedTicks {
  return {
    symbol,
    ticks: Array.from({ length: FEED_TICK_COUNT }, (_, index) =>
      tickAt(STUB_NOW - (FEED_TICK_COUNT - 1 - index) * MS_PER_SECOND, (FIRST_PRICE + index * PRICE_STEP).toFixed(4)),
    ),
  };
}

const FEED: RecordedTicks[] = [feedOf(SYMBOL)];

async function openTenTickChart(page: Page): Promise<void> {
  await gotoWithStub(page, { recordedTicks: FEED });
  await openChart(page);
  await chooseInterval(page, TICK_INTERVAL_LABEL);
  await expect.poll(async () => (await chartBars(page)).length).toBe(FEED_BARS);
  await expectIntervalSelected(page, TICK_BUTTON_LABEL);
  await expectShowRequestCount(page, 1);
}

/** Opens the app with the saved tick interval reopened by a history request that never answers. */
async function openWithUnansweredSavedWindow(page: Page): Promise<void> {
  await seedSavedSelection(page, { [STUB_ACCOUNT_KEY]: { symbol: SAVED_SYMBOL, timeframe: TICK_INTERVAL } });

  await gotoWithStub(page, {
    brokerSymbols: [
      brokerSymbolFixture(SYMBOL, 'Euro vs US Dollar'),
      brokerSymbolFixture(SAVED_SYMBOL, 'US Tech 100 Index'),
    ],
    recordedTicks: [feedOf(SYMBOL), feedOf(SAVED_SYMBOL)],
    responses: { get_bridge_status: { state: 'disconnected' }, get_account_snapshot: null, request_history: null },
  });
  await waitForBridgeListeners(page);

  await reconnectWithAccountSnapshot(page);
  await expectHistoryRequestCount(page, 1);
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

test('a saved tick chart cut off by a reconnect is asked for again and drawn', async ({ page }) => {
  await openWithUnansweredSavedWindow(page);

  await pushMinuteWindowSnapshot(page, SYMBOL);
  await reconnectWithAccountSnapshot(page);
  // The host answers the default window it filled in itself, not the saved tick interval.
  await pushMinuteWindowSnapshot(page, SYMBOL);

  await expectHistoryRequestCount(page, 2);
  const requests = await historyRequests(page);
  expect(requests[requests.length - 1]?.args).toMatchObject({ symbol: SAVED_SYMBOL });

  const stored: unknown = await readStoredJson(page, lastChartSelectionKey);
  const selections = stored as { [key: string]: unknown } | undefined;
  expect(selections?.[STUB_ACCOUNT_KEY]).toEqual({ symbol: SAVED_SYMBOL, timeframe: TICK_INTERVAL });

  await pushMinuteWindowSnapshot(page, SAVED_SYMBOL);
  await expect.poll(async () => (await chartBars(page)).length).toBe(FEED_BARS);
  await expectChartShown(page, SAVED_SYMBOL);
  await expectIntervalSelected(page, TICK_BUTTON_LABEL);
});

test('a saved tick chart that never arrived leaves another account its own window', async ({ page }) => {
  await openWithUnansweredSavedWindow(page);

  await pushNewSessionBridgeStatus(page);
  await pushMinuteWindowSnapshot(page, SYMBOL);

  await expectChartShown(page, SYMBOL);
  await expectMinuteWindowDrawn(page);
});

test('a saved chart whose session ended with a protocol error is not asked for again', async ({ page }) => {
  await openWithUnansweredSavedWindow(page);

  await pushEvent(page, 'bridge-status', { state: 'protocol_error', message: 'malformed frame' });
  await reconnectWithAccountSnapshot(page);
  await pushMinuteWindowSnapshot(page, SYMBOL);

  await expectChartShown(page, SYMBOL);
  await expectMinuteWindowDrawn(page);
  await expectHistoryRequestCount(page, 1);
});
