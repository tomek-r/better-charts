import { expect, test, type Locator, type Page } from '@playwright/test';
import { readerStatus } from './helpers/bridgeStates';
import { answerSymbolSearch, chooseSearchResult, openSymbolSearch, openTradePanel } from './helpers/panel';
import { STUB_ACCOUNT_KEY, seedSavedSelection } from './helpers/savedSelection';
import { invocationsOf } from './helpers/tickChartPage';
import {
  brokerSymbolFixture,
  gotoWithStub,
  pausePageClockAhead,
  pushBridgeStatus,
  pushEvent,
  windowCandles,
} from './helpers/tauriStub';

/** A history answer far past every deadline the notice waits for, so the wait stays open for the whole test. */
const NEVER_ANSWERED_MS = 600_000;
const unavailableText = (symbol: string, timeframeLabel: string) =>
  `No data received for ${symbol} ${timeframeLabel}. Switch to another symbol or try again later.`;
/** The app's own wording while no history reader is bound, copied so the assertion reads on its own. */
const readerMissingText =
  'Chart history cannot load yet. Better Charts usually sets this up in MetaTrader 5 on its own. If this ' +
  'message stays, add BetterChartsHistoryReader to any chart in MetaTrader 5.';
/** How long a missing reader stays silent: short of its longest 10 s reconnect delay. */
const READER_BETWEEN_ATTEMPTS_MS = 10_000;
/** How long a missing reader stays missing before the notice names it: past that 10 s delay. */
const READER_MISSING_REVEAL_MS = 15_250;
/** The app's own wording while MT5 still owes a tick-built chart its ticks, copied for the assertion. */
const tickWaitText =
  'MetaTrader 5 is still loading ticks for this chart. After MetaTrader 5 starts, this can take a minute or two.';
/** The tick wait notice appears once the tick read has run this long. */
const TICK_WAIT_REVEAL_MS = 5_000;
/** Safely short of TICK_WAIT_REVEAL_MS, since restoring the tick chart may already have used part of it. */
const TICK_WAIT_SILENT_MS = 3_500;
/** The interval the restored selection reopens: bars built from a hundred raw ticks each. */
const SAVED_TICK_INTERVAL = 'T100';
/** How long the stub takes to answer the saved tick chart's window before the tick read takes the chart over. */
const TICK_WINDOW_DELAY_MS = 100;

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

/**
 * A restored saved tick interval whose tick read never lands: the host answers the saved window, then stays
 * silent on the raw ticks the chart's bars are built from.
 */
async function startWithUnansweredTickRead(page: Page): Promise<void> {
  await seedSavedSelection(page, { [STUB_ACCOUNT_KEY]: { symbol: 'EURUSD', timeframe: SAVED_TICK_INTERVAL } });
  await pausePageClockAhead(page);
  await gotoWithStub(page, {
    brokerSymbols: [brokerSymbolFixture('EURUSD', 'Euro vs US Dollar')],
    historyDelayMs: TICK_WINDOW_DELAY_MS,
    responses: { show_chart_tick_bars: null },
  });
  // Wait for the restored chart's tick read, so the test can neither pass nor fail on an unopened chart.
  await expect
    .poll(async () => {
      await page.clock.runFor(TICK_WINDOW_DELAY_MS);
      return (await invocationsOf(page, 'show_chart_tick_bars')).length;
    })
    .toBe(1);
}

test('stays silent through a slow wait while the history reader is bound', async ({ page }) => {
  await startWithUnansweredHistory(page);
  await page.clock.runFor(4_650);
  await expect(notice(page)).toHaveText('');
  // A bound reader keeps the notice empty for the whole wait, however long the bridge takes to answer.
  await page.clock.runFor(600);
  await expect(notice(page)).toHaveText('');
  await page.clock.runFor(4_750);
  await expect(notice(page)).toHaveText('');
});

test('an interval picked while the reader is missing keeps the notice', async ({ page }) => {
  await startWithoutHistoryReader(page);
  await page.clock.runFor(READER_MISSING_REVEAL_MS);
  await expect(notice(page)).toHaveText(readerMissingText);

  // The paused clock never fires the search debounce, so the pick is an interval on the chart header.
  await page.getByRole('button', { name: '1m', exact: true }).click();
  await page.clock.runFor(100);
  // The reader is still missing across the picked interval's own wait, so the notice stays with it.
  await expect(notice(page)).toHaveText(readerMissingText);
});

test('a missing history reader names itself once it has been missing for fifteen seconds', async ({ page }) => {
  await startWithoutHistoryReader(page);
  await page.clock.runFor(READER_BETWEEN_ATTEMPTS_MS);
  await expect(notice(page)).toHaveText('');
  await page.clock.runFor(READER_MISSING_REVEAL_MS - READER_BETWEEN_ATTEMPTS_MS);
  await expect(notice(page)).toHaveText(readerMissingText);
  // It holds for the rest of the wait instead of going empty again.
  await page.clock.runFor(4_000);
  await expect(notice(page)).toHaveText(readerMissingText);
});

test('a reader that reconnects within ten seconds is never reported missing', async ({ page }) => {
  await startWithoutHistoryReader(page);
  await page.clock.runFor(READER_BETWEEN_ATTEMPTS_MS);
  await expect(notice(page)).toHaveText('');
  await pushBridgeStatus(page, readerStatus(true));
  await page.clock.runFor(6_000);
  await expect(notice(page)).toHaveText('');
});

test('the reader-missing message clears once the history reader connects', async ({ page }) => {
  await startWithoutHistoryReader(page);
  await page.clock.runFor(READER_MISSING_REVEAL_MS);
  await expect(notice(page)).toHaveText(readerMissingText);
  await pushBridgeStatus(page, readerStatus(true));
  await expect(notice(page)).toHaveText('');
});

test('a tick read that never lands names itself once it passes the five second reveal', async ({ page }) => {
  await startWithUnansweredTickRead(page);
  await page.clock.runFor(TICK_WAIT_SILENT_MS);
  await expect(notice(page)).toHaveText('');
  await page.clock.runFor(TICK_WAIT_REVEAL_MS);
  await expect(notice(page)).toHaveText(tickWaitText);
  // Still the truth a minute later: MT5 owes the chart every tick its bars are built from.
  await page.clock.fastForward(60_000);
  await expect(notice(page)).toHaveText(tickWaitText);
});

test('a missing history reader replaces the tick wait with its own message', async ({ page }) => {
  await startWithUnansweredTickRead(page);
  await pushBridgeStatus(page, readerStatus(false));
  // The tick read is due its notice, but a reader missing and not yet named keeps the notice silent.
  await page.clock.runFor(TICK_WAIT_REVEAL_MS);
  await expect(notice(page)).toHaveText('');
  await page.clock.runFor(READER_MISSING_REVEAL_MS - TICK_WAIT_REVEAL_MS);
  await expect(notice(page)).toHaveText(readerMissingText);
});

test('the notice is an accessible polite live region that leaves the top bar usable', async ({ page }) => {
  await startWithoutHistoryReader(page);
  await page.clock.runFor(READER_MISSING_REVEAL_MS);
  await expect(notice(page)).toHaveAttribute('role', 'status');
  await expect(notice(page)).toHaveAttribute('aria-live', 'polite');
  await expect(notice(page)).toHaveText(readerMissingText);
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

test('the notice reads over the loading screen while a slow load runs', async ({ page }) => {
  // No candles ever land, so the full-window loading screen holds the window while the notice names the wait: the
  // snapshot names the series it holds no bars of, so the app asks the bridge for it and stays on the wait.
  await pausePageClockAhead(page);
  await gotoWithStub(page, {
    historyDelayMs: NEVER_ANSWERED_MS,
    responses: { get_market_snapshot: { symbol: 'EURUSD', timeframe: 'M5', complete: false, candles: [] } },
  });
  const screen = page.getByRole('region', { name: 'Loading market data' });
  await expect(screen).toBeVisible();
  await pushBridgeStatus(page, readerStatus(false));
  await page.clock.runFor(READER_MISSING_REVEAL_MS);
  // The screen carries the notice itself, so the sentence reads over its blur instead of sinking under it.
  await expect(screen.locator('.chart-wait-notice')).toBeVisible();
  await expect(notice(page)).toHaveText(readerMissingText);
});

for (const panelOpen of [false, true]) {
  const panelState = panelOpen ? 'open' : 'closed';

  test(`the history notice is centered on the window with the trade panel ${panelState}`, async ({ page }) => {
    await startWithoutHistoryReader(page);
    if (panelOpen) {
      await openTradePanel(page);
    }
    await page.clock.runFor(READER_MISSING_REVEAL_MS);
    await expect(notice(page)).toHaveText(readerMissingText);
    const offset = await offsetFromWindowCenter(page, notice(page));
    expect(offset.x).toBeLessThanOrEqual(CENTER_TOLERANCE_PX);
    expect(offset.y).toBeLessThanOrEqual(CENTER_TOLERANCE_PX);
  });
}

test('the top bar, symbol search and timeframe buttons stay clickable while the notice is shown', async ({ page }) => {
  await startWithoutHistoryReader(page);
  await page.clock.runFor(READER_MISSING_REVEAL_MS);
  await expect(notice(page)).toHaveText(readerMissingText);
  await page.getByRole('button', { name: '1m', exact: true }).click();
  await openSymbolSearch(page);
  await expect(page.getByRole('dialog', { name: 'Search symbols' })).toBeVisible();
});

test('a snapshot clears the reader-missing notice', async ({ page }) => {
  await startWithoutHistoryReader(page);
  await page.clock.runFor(READER_MISSING_REVEAL_MS);
  await expect(notice(page)).toHaveText(readerMissingText);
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

test('history-unavailable shows the no-data message after a silent wait', async ({ page }) => {
  await startWithUnansweredHistory(page);
  await page.clock.runFor(9_250);
  await expect(notice(page)).toHaveText('');
  await pushEvent(page, 'history-unavailable', { symbol: 'EURUSD', timeframe: 'M5' });
  await expect(notice(page)).toHaveText(unavailableText('EURUSD', '5m'));
  await page.clock.runFor(3_000);
  await expect(notice(page)).toHaveText(unavailableText('EURUSD', '5m'));
});

test('history-unavailable wins over the missing-reader message', async ({ page }) => {
  await startWithoutHistoryReader(page);
  await page.clock.runFor(READER_MISSING_REVEAL_MS);
  await expect(notice(page)).toHaveText(readerMissingText);
  await pushEvent(page, 'history-unavailable', { symbol: 'EURUSD', timeframe: 'M5' });
  await expect(notice(page)).toHaveText(unavailableText('EURUSD', '5m'));
});

test('history-unavailable for another selection is ignored', async ({ page }) => {
  await startWithoutHistoryReader(page);
  await page.clock.runFor(READER_MISSING_REVEAL_MS);
  await expect(notice(page)).toHaveText(readerMissingText);
  await pushEvent(page, 'history-unavailable', { symbol: 'GBPUSD', timeframe: 'M5' });
  await expect(notice(page)).toHaveText(readerMissingText);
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
