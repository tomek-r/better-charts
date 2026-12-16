import { expect, test, type Locator, type Page } from '@playwright/test';
import type { BridgeStatus } from '../src/shared/bridge/types';
import { answerSymbolSearch, chooseSearchResult, openSymbolSearch, openTradePanel } from './helpers/panel';
import {
  brokerSymbolFixture,
  gotoWithStub,
  pausePageClockAhead,
  pushBridgeStatus,
  pushEvent,
  windowCandles,
} from './helpers/tauriStub';

/** The EA's synchronization deadline is 10 s; the notice shows for the last 5 s of it. */
const NEVER_ANSWERED_MS = 600_000;
const waitingText = (seconds: number) =>
  `Loading is taking longer than usual. Waiting ${seconds} s. If no data arrives, switch to another symbol.`;
const unavailableText = (symbol: string, timeframeLabel: string) =>
  `No data received for ${symbol} ${timeframeLabel}. Switch to another symbol or try again later.`;
/** The app's own wording while no history reader is bound, copied so the assertion reads on its own. */
const readerMissingText =
  'The MT5 history reader is not connected. BetterChartsBridge opens BetterChartsHistoryReader on a chart of its ' +
  'own; if that chart is missing, attach BetterChartsHistoryReader to any chart in MT5.';

/** A live session status announcing whether its history reader is bound to it. */
const readerStatus = (historyReaderConnected: boolean): BridgeStatus => ({
  state: 'connected',
  terminal: 'MetaTrader 5 (demo)',
  account: '50123456',
  server: 'Broker-Demo',
  tradingEnabled: true,
  supportedTimeframes: ['M1', 'M5', 'M15', 'H1', 'H4', 'D1', 'MN1'],
  historyReaderConnected,
});

const notice = (page: Page) => page.locator('.chart-wait-notice');

/** A fake clock that only moves when the test advances it, with a history request that is never answered. */
async function startWithUnansweredHistory(page: Page) {
  await pausePageClockAhead(page);
  await gotoWithStub(page, { historyDelayMs: NEVER_ANSWERED_MS });
  await page.clock.runFor(100);
}

/** The same unanswered wait, in a live session whose history reader has not bound: no history can arrive. */
async function startWithoutHistoryReader(page: Page) {
  await startWithUnansweredHistory(page);
  await pushBridgeStatus(page, readerStatus(false));
}

test('stays silent for five seconds, then counts down 5 to 1 toward the deadline', async ({ page }) => {
  await startWithUnansweredHistory(page);
  await page.clock.runFor(4_650);
  await expect(notice(page)).toHaveText('');
  // Sampled a quarter second into each second so the assertion never sits on a tick boundary.
  await page.clock.runFor(600);
  await expect(notice(page)).toHaveText(waitingText(5));
  for (const seconds of [4, 3, 2, 1]) {
    await page.clock.runFor(1_000);
    await expect(notice(page)).toHaveText(waitingText(seconds));
  }
});

test('a missing history reader replaces the countdown with its own message', async ({ page }) => {
  await startWithoutHistoryReader(page);
  await page.clock.runFor(4_650);
  await expect(notice(page)).toHaveText('');
  await page.clock.runFor(600);
  await expect(notice(page)).toHaveText(readerMissingText);
  // It holds for the rest of the wait instead of counting down to a deadline no reader can answer.
  await page.clock.runFor(4_000);
  await expect(notice(page)).toHaveText(readerMissingText);
});

test('the countdown returns once the history reader connects', async ({ page }) => {
  await startWithoutHistoryReader(page);
  await page.clock.runFor(5_250);
  await expect(notice(page)).toHaveText(readerMissingText);
  await pushBridgeStatus(page, readerStatus(true));
  await expect(notice(page)).toHaveText(waitingText(5));
});

test('the notice is an accessible polite live region that leaves the top bar usable', async ({ page }) => {
  await startWithUnansweredHistory(page);
  await page.clock.runFor(5_250);
  await expect(notice(page)).toHaveAttribute('role', 'status');
  await expect(notice(page)).toHaveAttribute('aria-live', 'polite');
  await expect(notice(page)).toHaveText(waitingText(5));
  await openSymbolSearch(page);
  await expect(page.getByRole('dialog', { name: 'Search symbols' })).toBeVisible();
});

const CENTER_TOLERANCE_PX = 2;
const loadingMessage = (page: Page) => page.locator('.loading-message');

/** Offset of the targets' joint bounding box center from the window center, in px. */
async function offsetFromWindowCenter(page: Page, ...targets: Locator[]) {
  const boxes = await Promise.all(targets.map((target) => target.boundingBox()));
  const viewport = page.viewportSize();
  expect(viewport).not.toBeNull();
  const present = boxes.flatMap((box) => (box ? [box] : []));
  expect(present).toHaveLength(targets.length);
  const left = Math.min(...present.map((box) => box.x));
  const right = Math.max(...present.map((box) => box.x + box.width));
  const top = Math.min(...present.map((box) => box.y));
  const bottom = Math.max(...present.map((box) => box.y + box.height));
  return {
    x: Math.abs((left + right) / 2 - (viewport?.width ?? 0) / 2),
    y: Math.abs((top + bottom) / 2 - (viewport?.height ?? 0) / 2),
  };
}

test('the startup loading message is centered on the window', async ({ page }) => {
  // The Trade button waits out of sight until a chart is drawn, so the startup loader only ever
  // shows with the trade panel closed.
  await gotoWithStub(page, { responses: { get_market_snapshot: { complete: false, candles: [] } } });
  await expect(loadingMessage(page)).toContainText('Loading market data');
  const offset = await offsetFromWindowCenter(page, loadingMessage(page));
  expect(offset.x).toBeLessThanOrEqual(CENTER_TOLERANCE_PX);
  expect(offset.y).toBeLessThanOrEqual(CENTER_TOLERANCE_PX);
});

test('the notice reads over the loading screen while a slow load counts down', async ({ page }) => {
  // No candles ever land, so the full-window loading screen holds the window while the notice counts down: the
  // snapshot names the series it holds no bars of, so the app asks the bridge for it and stays on the wait.
  await pausePageClockAhead(page);
  await gotoWithStub(page, {
    historyDelayMs: NEVER_ANSWERED_MS,
    responses: { get_market_snapshot: { symbol: 'EURUSD', timeframe: 'M5', complete: false, candles: [] } },
  });
  const screen = page.getByRole('region', { name: 'Loading market data' });
  await expect(screen).toBeVisible();
  await page.clock.runFor(5_250);
  // The screen carries the notice itself, so the countdown reads over its blur instead of sinking under it.
  await expect(screen.locator('.chart-wait-notice')).toBeVisible();
  await expect(notice(page)).toHaveText(waitingText(5));
});

for (const panelOpen of [false, true]) {
  const panelState = panelOpen ? 'open' : 'closed';

  test(`the history notice is centered on the window with the trade panel ${panelState}`, async ({ page }) => {
    await startWithUnansweredHistory(page);
    if (panelOpen) {
      await openTradePanel(page);
    }
    await page.clock.runFor(5_250);
    await expect(notice(page)).toHaveText(waitingText(5));
    const offset = await offsetFromWindowCenter(page, notice(page));
    expect(offset.x).toBeLessThanOrEqual(CENTER_TOLERANCE_PX);
    expect(offset.y).toBeLessThanOrEqual(CENTER_TOLERANCE_PX);
  });
}

test('the top bar, symbol search and timeframe buttons stay clickable while the notice is shown', async ({ page }) => {
  await startWithUnansweredHistory(page);
  await page.clock.runFor(5_250);
  await expect(notice(page)).toHaveText(waitingText(5));
  await page.getByRole('button', { name: '1m', exact: true }).click();
  await openSymbolSearch(page);
  await expect(page.getByRole('dialog', { name: 'Search symbols' })).toBeVisible();
});

test('a snapshot clears the countdown', async ({ page }) => {
  await startWithUnansweredHistory(page);
  await page.clock.runFor(6_250);
  await expect(notice(page)).toHaveText(waitingText(4));
  await pushEvent(page, 'market-snapshot', {
    symbol: 'EURUSD',
    timeframe: 'M5',
    complete: true,
    candles: windowCandles(10),
  });
  await expect(notice(page)).toHaveText('');
  await page.clock.runFor(2_000);
  await expect(notice(page)).toHaveText('');
});

test('history-unavailable replaces the countdown with the no-data message', async ({ page }) => {
  await startWithUnansweredHistory(page);
  await page.clock.runFor(9_250);
  await expect(notice(page)).toHaveText(waitingText(1));
  await pushEvent(page, 'history-unavailable', { symbol: 'EURUSD', timeframe: 'M5' });
  await expect(notice(page)).toHaveText(unavailableText('EURUSD', '5m'));
  await page.clock.runFor(3_000);
  await expect(notice(page)).toHaveText(unavailableText('EURUSD', '5m'));
});

test('history-unavailable wins over the missing-reader message', async ({ page }) => {
  await startWithoutHistoryReader(page);
  await page.clock.runFor(5_250);
  await expect(notice(page)).toHaveText(readerMissingText);
  await pushEvent(page, 'history-unavailable', { symbol: 'EURUSD', timeframe: 'M5' });
  await expect(notice(page)).toHaveText(unavailableText('EURUSD', '5m'));
});

test('history-unavailable for another selection is ignored', async ({ page }) => {
  await startWithUnansweredHistory(page);
  await page.clock.runFor(6_250);
  await pushEvent(page, 'history-unavailable', { symbol: 'GBPUSD', timeframe: 'M5' });
  await expect(notice(page)).toHaveText(waitingText(4));
});

test('a timeframe change clears the no-data message', async ({ page }) => {
  await startWithUnansweredHistory(page);
  await page.clock.runFor(1_000);
  await pushEvent(page, 'history-unavailable', { symbol: 'EURUSD', timeframe: 'M5' });
  await expect(notice(page)).toHaveText(unavailableText('EURUSD', '5m'));
  await page.getByRole('button', { name: '1m', exact: true }).click();
  await page.clock.runFor(100);
  await expect(notice(page)).toHaveText('');
});

test('a symbol change clears the no-data message until the new selection reports its own', async ({ page }) => {
  // Real timers: the bridge answers each request after 2 s, long enough to observe the cleared state.
  await gotoWithStub(page, { historyUnavailable: true, historyDelayMs: 2_000 });
  await expect(notice(page)).toHaveText(unavailableText('EURUSD', '5m'));
  const { dialog, input } = await openSymbolSearch(page);
  await answerSymbolSearch(page, input, 'NAS100', [brokerSymbolFixture('NAS100', 'NAS100 description')]);
  await chooseSearchResult(dialog, 'NAS100');
  await expect(notice(page)).toHaveText('');
  await expect(notice(page)).toHaveText(unavailableText('NAS100', '5m'));
});

test('a session reset clears the no-data message', async ({ page }) => {
  await startWithUnansweredHistory(page);
  await pushEvent(page, 'history-unavailable', { symbol: 'EURUSD', timeframe: 'M5' });
  await expect(notice(page)).toHaveText(unavailableText('EURUSD', '5m'));
  await pushEvent(page, 'bridge-status', { state: 'disconnected' });
  await expect(notice(page)).toHaveText('');
});

test('an unsynchronized series reported by the bridge shows the no-data message', async ({ page }) => {
  await gotoWithStub(page, { historyUnavailable: true });
  await expect(notice(page)).toHaveText(unavailableText('EURUSD', '5m'));
});
