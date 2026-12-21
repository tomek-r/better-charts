import { expect, test, type Page } from '@playwright/test';
import { answerSymbolSearch, chooseSearchResult, openSymbolSearch } from './helpers/panel';
import { STUB_ACCOUNT_KEY as ACCOUNT_KEY } from './helpers/savedSelection';
import {
  advancePaceAndWaitForRequests,
  drawNas100On15mAndExpectStored,
  drawSavedRangeWindowTicks,
  expectAskedAfterRetryPaces,
  expectDefaultWindow,
  expectNas100On15mStored,
  expectNoRetryBeforePace,
  expectStoredWindow,
  failSavedWindow,
  failSavedWindowOnPace,
  heading,
  historyRequestCount,
  lastRequestedTimeframe,
  NAS100_ON_15M,
  openSavedWindowAndWaitForFirstAsk,
  openWithSavedWindow,
  pushMarketSnapshot,
  reconnectAndWaitForAsk,
  reconnectDrawnWindow,
  reconnectHostOpeningDefaultWindow,
  showTickBarsRequests,
  storedSelection,
  storedSymbol,
  symbolLookups,
  symbolRequestCount,
  timeframeButton,
  waitForSymbolRequests,
  type SavedWindow,
} from './helpers/startupChart';
import {
  brokerSymbolFixture,
  expectNoErrors,
  gotoWithStub,
  pushEvent,
  STUB_NOW,
  type TauriStubOptions,
} from './helpers/tauriStub';
import { invocationsOf, tickAt } from './helpers/tickChartPage';
import { INITIAL_HISTORY_SYNC_TIMEOUT_MS } from '../src/shared/bridge/config';
import { MS_PER_SECOND } from '../src/shared/time/units';

const eurusd = brokerSymbolFixture('EURUSD', 'Euro vs US Dollar');
const nas100 = brokerSymbolFixture('NAS100', 'US Tech 100');
const gbpusd = brokerSymbolFixture('GBPUSD', 'GB Pound vs US Dollar');

/** The stub lists the two symbols the saved windows are drawn from and answers every history ask. */
const listedSymbols: TauriStubOptions = { brokerSymbols: [eurusd, nas100] };

/** The same two symbols, with every window the app asks for left unanswered. */
const historyUnanswered: TauriStubOptions = { ...listedSymbols, responses: { request_history: null } };

/** The saved window a range-bar chart reopens on. */
const nas100OnR400: SavedWindow = { symbol: 'NAS100', timeframe: 'R400' };

/** Five NAS100 ticks a second apart, the recording a range window groups its bars from. */
const nas100Recording = {
  symbol: 'NAS100',
  ticks: Array.from({ length: 5 }, (_, index) =>
    tickAt(STUB_NOW - (4 - index) * MS_PER_SECOND, (25000 + index).toFixed(1)),
  ),
};

/** The bars the bridge was last asked for on `symbol`'s window. */
async function lastRequestedBars(page: Page, symbol: string): Promise<unknown> {
  const requests = (await invocationsOf(page, 'request_history')).filter((request) => request.args?.symbol === symbol);
  return requests.at(-1)?.args?.bars;
}

test('a saved chart opens with one request and stays stored while MT5 is already running', async ({ page }) => {
  const { collected } = await openSavedWindowAndWaitForFirstAsk(page, NAS100_ON_15M, listedSymbols);

  await expectNas100On15mStored(page, ACCOUNT_KEY);
  expect(await historyRequestCount(page)).toBe(1);
  expect(await lastRequestedTimeframe(page, 'NAS100')).toBe('M15');
  expect(await lastRequestedBars(page, 'NAS100')).toBeGreaterThan(1);
  expect(await symbolLookups(page)).toEqual(['NAS100']);
  expectNoErrors(collected);
});

test('a first launch with nothing saved shows the default chart and stores it', async ({ page }) => {
  const collected = await gotoWithStub(page, listedSymbols);

  await expectDefaultWindow(page);
  await expectStoredWindow(page, ACCOUNT_KEY, { symbol: 'EURUSD', timeframe: 'M5' });
  expect(await symbolLookups(page)).toEqual([]);
  expectNoErrors(collected);
});

test('a connection drop while the saved chart is still loading asks for it again in the next session', async ({
  page,
}) => {
  const { collected } = await openSavedWindowAndWaitForFirstAsk(page, NAS100_ON_15M, historyUnanswered);

  // The bridge drops before the saved window's bars arrived, and comes back on the same account.
  await reconnectAndWaitForAsk(page, 'NAS100', 2);

  await drawNas100On15mAndExpectStored(page);
  expectNoErrors(collected);
});

test('a rejected history request is asked again on the pace and keeps the stored window', async ({ page }) => {
  const { collected } = await openSavedWindowAndWaitForFirstAsk(page, NAS100_ON_15M, {
    ...listedSymbols,
    failures: { request_history: 'no history reader installed' },
  });
  expect(await storedSelection(page, ACCOUNT_KEY)).toEqual(NAS100_ON_15M);

  await expectNoRetryBeforePace(page, 'NAS100');
  await advancePaceAndWaitForRequests(page, 'NAS100', 2);
  expect(await lastRequestedTimeframe(page, 'NAS100')).toBe('M15');

  await advancePaceAndWaitForRequests(page, 'NAS100', 3);
  expect(await storedSelection(page, ACCOUNT_KEY)).toEqual(NAS100_ON_15M);
  expectNoErrors(collected);
});

test('a pick made while the saved symbol lookup is unanswered keeps the pick and never asks for NAS100', async ({
  page,
}) => {
  // The stub lists no symbol, so the saved symbol's lookup stays unanswered.
  const collected = await openWithSavedWindow(page, NAS100_ON_15M);
  await expect.poll(() => symbolLookups(page)).toEqual(['NAS100']);

  const { dialog, input } = await openSymbolSearch(page);
  await answerSymbolSearch(page, input, 'GBPUSD', [gbpusd], 2);
  await chooseSearchResult(dialog, 'GBPUSD');
  await waitForSymbolRequests(page, 'GBPUSD', 1);

  // The saved symbol's lookup answers yes once the user has already picked another symbol.
  await pushEvent(page, 'symbol-search-result', { query: 'NAS100', source: 'live', symbols: [nas100] });
  await expect.poll(() => storedSymbol(page, ACCOUNT_KEY)).toBe('GBPUSD');

  await expectAskedAfterRetryPaces(page, 'NAS100', 0);
  expect(await storedSymbol(page, ACCOUNT_KEY)).toBe('GBPUSD');
  expectNoErrors(collected);
});

test('a reconnect after a drawn saved chart asks for nothing, then its window fails and is asked again', async ({
  page,
}) => {
  const { collected } = await openSavedWindowAndWaitForFirstAsk(page, NAS100_ON_15M, listedSymbols);
  await expectNas100On15mStored(page, ACCOUNT_KEY);

  // The host reopens the window it drew, so the page asks the bridge for nothing itself.
  await reconnectDrawnWindow(page, 'NAS100', 1);
  await failSavedWindowOnPace(page, 'NAS100', 'M15', 2);
  await expectNas100On15mStored(page, ACCOUNT_KEY);
  expectNoErrors(collected);
});

test('a reconnect after a drawn saved range chart asks for nothing, then its window fails and is asked again', async ({
  page,
}) => {
  const { collected, seriesTimeframe } = await openSavedWindowAndWaitForFirstAsk(page, nas100OnR400, {
    ...historyUnanswered,
    recordedTicks: [nas100Recording],
  });
  await drawSavedRangeWindowTicks(page, nas100OnR400, seriesTimeframe);
  await expectStoredWindow(page, ACCOUNT_KEY, nas100OnR400);

  // The host reopens the range window it drew, so the page asks the bridge for nothing itself.
  await reconnectDrawnWindow(page, 'NAS100', 1);
  await failSavedWindowOnPace(page, 'NAS100', seriesTimeframe, 2);
  expect(await storedSelection(page, ACCOUNT_KEY)).toEqual(nas100OnR400);
  expectNoErrors(collected);
});

test('a reconnect that reopens EURUSD instead asks for the saved window again and stores no EURUSD', async ({
  page,
}) => {
  const { collected } = await openSavedWindowAndWaitForFirstAsk(page, NAS100_ON_15M, historyUnanswered);
  await drawNas100On15mAndExpectStored(page);

  // The host opens the session default instead of the window it drew.
  await reconnectHostOpeningDefaultWindow(page, 2);
  expect(await storedSelection(page, ACCOUNT_KEY)).toEqual(NAS100_ON_15M);

  await drawNas100On15mAndExpectStored(page);
  expectNoErrors(collected);
});

test('a saved window that timed out when MT5 started is asked again after the reconnect and stays saved', async ({
  page,
}) => {
  const { collected } = await openSavedWindowAndWaitForFirstAsk(page, NAS100_ON_15M, historyUnanswered);

  // MT5 answers the saved window's series after its 10 s deadline.
  await page.clock.fastForward(INITIAL_HISTORY_SYNC_TIMEOUT_MS);
  await failSavedWindow(page, 'NAS100', 'M15');
  expect(await storedSelection(page, ACCOUNT_KEY)).toEqual(NAS100_ON_15M);

  // The retry within the session asks again at the 10 s pace.
  await waitForSymbolRequests(page, 'NAS100', 2);

  // 6 s later the bridge reconnects because MT5 enabled trading.
  await page.clock.fastForward(6 * MS_PER_SECOND);
  await reconnectHostOpeningDefaultWindow(page, 3);
  expect(await storedSelection(page, ACCOUNT_KEY)).toEqual(NAS100_ON_15M);

  await drawNas100On15mAndExpectStored(page);
  expectNoErrors(collected);
});

test('a saved window whose history became unavailable is asked again and drawn within the session', async ({
  page,
}) => {
  const { collected } = await openSavedWindowAndWaitForFirstAsk(page, NAS100_ON_15M, historyUnanswered);
  await failSavedWindowOnPace(page, 'NAS100', 'M15', 2);
  await drawNas100On15mAndExpectStored(page);
  expectNoErrors(collected);
});

test('a saved range window whose history became unavailable is asked again and drawn within the session', async ({
  page,
}) => {
  const { collected, seriesTimeframe } = await openSavedWindowAndWaitForFirstAsk(page, nas100OnR400, {
    ...historyUnanswered,
    recordedTicks: [nas100Recording],
  });
  // A range chart draws no MT5 candle, so its window asks for the one bar whose volume kind it reads.
  expect(await lastRequestedBars(page, 'NAS100')).toBe(1);
  await failSavedWindowOnPace(page, 'NAS100', seriesTimeframe, 2);
  await drawSavedRangeWindowTicks(page, nas100OnR400, seriesTimeframe);
  const showRequests = await showTickBarsRequests(page);
  expect(showRequests.at(-1)?.args).toMatchObject({ symbol: 'NAS100', interval: 'R400' });
  await expect(heading(page)).toHaveText('NAS100');
  await expectStoredWindow(page, ACCOUNT_KEY, nas100OnR400);
  expectNoErrors(collected);
});

test('an instant history-unavailable is not re-asked before the 10 s pace', async ({ page }) => {
  const { collected } = await openSavedWindowAndWaitForFirstAsk(page, NAS100_ON_15M, historyUnanswered);
  await failSavedWindow(page, 'NAS100', 'M15');
  await expectNoRetryBeforePace(page, 'NAS100');
  await advancePaceAndWaitForRequests(page, 'NAS100', 2);
  expectNoErrors(collected);
});

test('a pick during the retries wins, is saved and stops them', async ({ page }) => {
  const { collected } = await openSavedWindowAndWaitForFirstAsk(page, NAS100_ON_15M, {
    ...historyUnanswered,
    brokerSymbols: [eurusd, nas100, gbpusd],
  });
  await failSavedWindow(page, 'NAS100', 'M15');

  const { dialog, input } = await openSymbolSearch(page);
  await input.fill('GBPUSD');
  await expect(dialog.locator('.search-result-row')).toHaveCount(1);
  await chooseSearchResult(dialog, 'GBPUSD');
  await waitForSymbolRequests(page, 'GBPUSD', 1);
  const pickedTimeframe = (await lastRequestedTimeframe(page, 'GBPUSD')) ?? 'M5';
  await pushMarketSnapshot(page, 'GBPUSD', pickedTimeframe);
  await expect(heading(page)).toHaveText('GBPUSD');

  await timeframeButton(page, '15m').click();
  await waitForSymbolRequests(page, 'GBPUSD', 2);
  await pushMarketSnapshot(page, 'GBPUSD', 'M15');
  await expectStoredWindow(page, ACCOUNT_KEY, { symbol: 'GBPUSD', timeframe: 'M15' });

  await expectAskedAfterRetryPaces(page, 'NAS100', 1);
  expect(await storedSelection(page, ACCOUNT_KEY)).toEqual({ symbol: 'GBPUSD', timeframe: 'M15' });
  expectNoErrors(collected);
});

test('a session that follows a protocol error does not ask for the saved window and keeps it stored', async ({
  page,
}) => {
  const { collected } = await openSavedWindowAndWaitForFirstAsk(page, NAS100_ON_15M, historyUnanswered);

  await failSavedWindow(page, 'NAS100', 'M15');
  await pushEvent(page, 'bridge-status', { state: 'protocol_error', message: 'malformed frame' });
  await reconnectHostOpeningDefaultWindow(page);

  await expectDefaultWindow(page);
  expect(await symbolRequestCount(page, 'NAS100')).toBe(1);
  await expectAskedAfterRetryPaces(page, 'NAS100', 1);
  expect(await storedSelection(page, ACCOUNT_KEY)).toEqual(NAS100_ON_15M);
  expectNoErrors(collected);
});

/** The centered live region that names the wait holding the empty chart. */
const waitNotice = (page: Page) => page.locator('.chart-wait-notice');

/** The sentence the notice says while the saved window's restore keeps asking for `symbol`. */
const savedRetryText = (symbol: string) =>
  `MetaTrader 5 has no data for ${symbol} yet. The chart opens as soon as the data arrives. ` +
  'You can also switch to another symbol.';

test('a slow start keeps one loading message', async ({ page }) => {
  const { collected } = await openSavedWindowAndWaitForFirstAsk(page, NAS100_ON_15M, historyUnanswered);

  await failSavedWindow(page, 'NAS100', 'M15');
  await expect(waitNotice(page)).toHaveText(savedRetryText('NAS100'));
  // The ask the failure started is on its way, and the notice keeps naming the symbol it waits for.
  await advancePaceAndWaitForRequests(page, 'NAS100', 2);
  await expect(waitNotice(page)).toHaveText(savedRetryText('NAS100'));
  await failSavedWindow(page, 'NAS100', 'M15');
  await expect(waitNotice(page)).toHaveText(savedRetryText('NAS100'));
  await advancePaceAndWaitForRequests(page, 'NAS100', 3);
  await expect(waitNotice(page)).toHaveText(savedRetryText('NAS100'));

  await drawNas100On15mAndExpectStored(page);
  await expect(waitNotice(page)).toHaveText('');
  expectNoErrors(collected);
});

test('the symbol search stays reachable while the saved chart is retried and nothing is drawn', async ({ page }) => {
  const { collected } = await openSavedWindowAndWaitForFirstAsk(page, NAS100_ON_15M, {
    ...historyUnanswered,
    brokerSymbols: [eurusd, nas100, gbpusd],
    responses: { request_history: null, get_market_snapshot: { complete: false, candles: [] } },
  });
  await failSavedWindow(page, 'NAS100', 'M15');
  // The top bar keeps its Trade button out of sight while the retries draw no chart.
  await expect(page.getByRole('button', { name: 'Toggle trade panel' })).toBeHidden();
  await advancePaceAndWaitForRequests(page, 'NAS100', 2);
  await expect(page.getByRole('button', { name: 'Toggle trade panel' })).toBeHidden();

  // No window is drawn, so the screen the retries leave up must still hand the window to the symbol search.
  const { dialog, input } = await openSymbolSearch(page);
  await input.fill('GBPUSD');
  await expect(dialog.locator('.search-result-row')).toHaveCount(1);
  await chooseSearchResult(dialog, 'GBPUSD');
  await waitForSymbolRequests(page, 'GBPUSD', 1);
  await expect(waitNotice(page)).not.toContainText('NAS100');
  expectNoErrors(collected);
});
