import { expect, type Page } from '@playwright/test';
import { accountSnapshotFixture } from './bridgeConnect';
import { readStoredJson } from './pageStorage';
import { answerSymbolSearch, chooseSearchResult, openSymbolSearch } from './panel';
import { STUB_ACCOUNT_KEY as ACCOUNT_KEY, seedSavedSelection } from './savedSelection';
import {
  gotoWithStub,
  pushEvent,
  pushSameSessionReconnect,
  STUB_NOW,
  stubInvocations,
  windowCandles,
  type brokerSymbolFixture,
  type RecordedInvoke,
  type TauriStubOptions,
} from './tauriStub';
import { lastChartSelectionKey } from '../../src/features/bridge/lastChartSelection/lastChartSelection';
import { INITIAL_HISTORY_SYNC_TIMEOUT_MS } from '../../src/shared/bridge/config';

/** Half of the saved-window retry pace: a jump this short never fires the next retry. */
export const HALF_PACE_MS = INITIAL_HISTORY_SYNC_TIMEOUT_MS / 2;

/** A chart window as the app stores it: a symbol and one of config/timeframes.json's codes. */
export interface SavedWindow {
  symbol: string;
  timeframe: string;
}

/** The window the startup specs restore: NAS100 on 15m. */
export const NAS100_ON_15M: SavedWindow = { symbol: 'NAS100', timeframe: 'M15' };

/** What the stub collected while the app started, which `expectNoErrors` reads at the end of a test. */
type Startup = Awaited<ReturnType<typeof gotoWithStub>>;

export const heading = (page: Page) => page.locator('.chart-heading h1');

export const timeframeButton = (page: Page, label: string) =>
  page.getByRole('group', { name: 'Chart timeframe' }).getByRole('button', { name: label, exact: true });

/** Seeds `saved` for `accountKey`, as a previous session of the app would have left it. */
export async function seedSavedWindow(page: Page, accountKey: string, saved: SavedWindow): Promise<void> {
  await seedSavedSelection(page, { [accountKey]: saved });
}

/**
 * Opens the app on a clock the spec drives, with `saved` stored for the stub's account, so the
 * restored window's first ask and its retries land at the instants the spec fast-forwards to.
 */
export async function openWithSavedWindow(
  page: Page,
  saved: SavedWindow,
  options: TauriStubOptions = {},
): Promise<Startup> {
  await page.clock.install({ time: STUB_NOW });
  await seedSavedWindow(page, ACCOUNT_KEY, saved);
  return gotoWithStub(page, options);
}

/** Opens on `saved` and waits for its first history ask, returning the series that ask names. */
export async function openSavedWindowAndWaitForFirstAsk(
  page: Page,
  saved: SavedWindow,
  options: TauriStubOptions = {},
): Promise<{ collected: Startup; seriesTimeframe: string }> {
  const collected = await openWithSavedWindow(page, saved, options);
  await waitForSymbolRequests(page, saved.symbol, 1);
  const seriesTimeframe = await requestedSeriesTimeframe(page, saved.symbol);
  return { collected, seriesTimeframe };
}

/** The window a session opens when nothing is restored. */
export async function expectDefaultWindow(page: Page): Promise<void> {
  await expect(heading(page)).toHaveText('EURUSD');
  await expect(timeframeButton(page, '5m')).toHaveAttribute('aria-pressed', 'true');
}

/** The default window is on screen, asked the bridge for history, and never looked a symbol up. */
export async function expectDefaultWithoutLookup(page: Page): Promise<void> {
  await expectDefaultWindow(page);
  await expect.poll(() => historyRequestCount(page)).toBeGreaterThan(0);
  expect(await symbolLookups(page)).toEqual([]);
}

/** The user picks `symbol` from the symbol search and switches the chart to `timeframeLabel`. */
export async function pickChartWindow(page: Page, symbol: string, timeframeLabel: string): Promise<void> {
  const { dialog, input } = await openSymbolSearch(page);
  await input.fill(symbol);
  await expect(dialog.locator('.search-result-row')).toHaveCount(1);
  await chooseSearchResult(dialog, symbol);
  await expect(heading(page)).toHaveText(symbol);
  await timeframeButton(page, timeframeLabel).click();
  await expect(timeframeButton(page, timeframeLabel)).toHaveAttribute('aria-pressed', 'true');
}

/** The window the app stored for `accountKey`. */
export async function storedSelection(page: Page, accountKey: string): Promise<unknown> {
  const stored = (await readStoredJson(page, lastChartSelectionKey)) as Record<string, unknown>;
  return stored[accountKey];
}

/** The symbol of the window the app stored for `accountKey`, unset while it stored nothing. */
export async function storedSymbol(page: Page, accountKey: string): Promise<string | undefined> {
  const stored = (await storedSelection(page, accountKey)) as SavedWindow | undefined;
  return stored?.symbol;
}

/** The window the app stored for `accountKey` becomes `window`, once it saved it. */
export async function expectStoredWindow(page: Page, accountKey: string, window: SavedWindow): Promise<void> {
  await expect.poll(() => storedSelection(page, accountKey)).toEqual(window);
}

/** The saved NAS100 15m window is on screen, with its timeframe selected. */
export async function expectNas100On15mShown(page: Page): Promise<void> {
  await expect(heading(page)).toHaveText(NAS100_ON_15M.symbol);
  await expect(timeframeButton(page, '15m')).toHaveAttribute('aria-pressed', 'true');
}

/** The saved NAS100 on 15m is on screen and still stored for `accountKey`. */
export async function expectNas100On15mStored(page: Page, accountKey: string): Promise<void> {
  await expectNas100On15mShown(page);
  await expectStoredWindow(page, accountKey, NAS100_ON_15M);
}

/** The queries the app sent to the broker's symbol list. */
export async function symbolLookups(page: Page): Promise<unknown[]> {
  const invocations = await stubInvocations(page);
  return invocations.filter((entry) => entry.cmd === 'search_symbols').map((entry) => entry.args.query);
}

/** How many windows the app asked the bridge for in total. */
export async function historyRequestCount(page: Page): Promise<number> {
  const invocations = await stubInvocations(page);
  return invocations.filter((entry) => entry.cmd === 'request_history').length;
}

/** How many windows the app asked the bridge for on `symbol`. */
export async function symbolRequestCount(page: Page, symbol: string): Promise<number> {
  const invocations = await stubInvocations(page);
  return invocations.filter((entry) => entry.cmd === 'request_history' && entry.args.symbol === symbol).length;
}

/** Waits until the app has asked the bridge for `symbol` `count` times in total. */
export async function waitForSymbolRequests(page: Page, symbol: string, count: number): Promise<void> {
  await expect.poll(() => symbolRequestCount(page, symbol)).toBe(count);
}

/** The saved symbol's lookup is unanswered; the user then picks `picked` and the app asks for its window. */
export async function pickWhileSavedLookupWaits(
  page: Page,
  picked: ReturnType<typeof brokerSymbolFixture>,
): Promise<void> {
  await expect.poll(() => symbolLookups(page)).toEqual([NAS100_ON_15M.symbol]);
  const { dialog, input } = await openSymbolSearch(page);
  await answerSymbolSearch(page, input, picked.symbol, [picked], 2);
  await chooseSearchResult(dialog, picked.symbol);
  await waitForSymbolRequests(page, picked.symbol, 1);
}

/** Advances one saved-window retry pace and waits for `symbol`'s `count`th ask in total. */
export async function advancePaceAndWaitForRequests(page: Page, symbol: string, count: number): Promise<void> {
  await page.clock.fastForward(INITIAL_HISTORY_SYNC_TIMEOUT_MS);
  await waitForSymbolRequests(page, symbol, count);
}

/** Advances half a retry pace and expects the app has not asked for `symbol` again yet. */
export async function expectNoRetryBeforePace(page: Page, symbol: string): Promise<void> {
  await page.clock.fastForward(HALF_PACE_MS);
  expect(await symbolRequestCount(page, symbol)).toBe(1);
}

/** Advances `paces` retry paces and expects `symbol` to have been asked for `count` times. */
export async function expectAskedAfterRetryPaces(page: Page, symbol: string, count: number, paces = 3): Promise<void> {
  await page.clock.fastForward(paces * INITIAL_HISTORY_SYNC_TIMEOUT_MS);
  expect(await symbolRequestCount(page, symbol)).toBe(count);
}

/** The bridge reports the saved window's series unavailable. */
export async function failSavedWindow(page: Page, symbol: string, timeframe: string): Promise<void> {
  await pushEvent(page, 'history-unavailable', { symbol, timeframe });
}

/** The saved window's series fails and the app asks for it again once the retry pace passes. */
export async function failSavedWindowOnPace(
  page: Page,
  symbol: string,
  timeframe: string,
  nextAskCount: number,
): Promise<void> {
  await failSavedWindow(page, symbol, timeframe);
  await advancePaceAndWaitForRequests(page, symbol, nextAskCount);
}

/** The series timeframe of the newest window request for `symbol`. */
export async function lastRequestedTimeframe(page: Page, symbol: string): Promise<string | undefined> {
  const invocations = await stubInvocations(page);
  const requests = invocations.filter((entry) => entry.cmd === 'request_history' && entry.args.symbol === symbol);
  const request = requests.at(-1);
  return typeof request?.args.timeframe === 'string' ? request.args.timeframe : undefined;
}

/** The series timeframe of the newest window request for `symbol`; throws when the app never asked. */
export async function requestedSeriesTimeframe(page: Page, symbol: string): Promise<string> {
  const timeframe = await lastRequestedTimeframe(page, symbol);
  if (!timeframe) {
    throw new Error(`the app never asked the bridge for ${symbol}`);
  }
  return timeframe;
}

/** Whether the app already asked the bridge for `symbol`'s `timeframe` series. */
export async function requestedWindow(page: Page, symbol: string, timeframe: string): Promise<boolean> {
  const invocations = await stubInvocations(page);
  return invocations.some(
    (entry) => entry.cmd === 'request_history' && entry.args.symbol === symbol && entry.args.timeframe === timeframe,
  );
}

/** The chart's tick-bar reads, which it opens for every window it draws as range or tick bars. */
export async function showTickBarsRequests(page: Page): Promise<RecordedInvoke[]> {
  return (await stubInvocations(page)).filter((entry) => entry.cmd === 'show_chart_tick_bars');
}

/** A market snapshot of `symbol` on `timeframe`. */
export function snapshotOf(symbol: string, timeframe: string) {
  return { symbol, timeframe, complete: true, candles: windowCandles(10) };
}

/** The bridge publishes the market snapshot of `symbol` on `timeframe`. */
export async function pushMarketSnapshot(page: Page, symbol: string, timeframe: string): Promise<void> {
  await pushEvent(page, 'market-snapshot', snapshotOf(symbol, timeframe));
}

/** The bridge draws the saved NAS100 15m window its snapshot answers and keeps it stored. */
export async function drawNas100On15mAndExpectStored(page: Page): Promise<void> {
  await pushMarketSnapshot(page, NAS100_ON_15M.symbol, NAS100_ON_15M.timeframe);
  await expectNas100On15mStored(page, ACCOUNT_KEY);
}

/** The bridge's answer on the saved range window's series draws its tick bars. */
export async function drawSavedRangeWindowTicks(
  page: Page,
  saved: SavedWindow,
  seriesTimeframe: string,
): Promise<void> {
  await pushMarketSnapshot(page, saved.symbol, seriesTimeframe);
  await expect.poll(async () => (await showTickBarsRequests(page)).length).toBeGreaterThan(0);
}

/** The same session coming back after MT5 exited, with the account snapshot the bridge republishes. */
export async function reconnectSameSession(page: Page): Promise<void> {
  await pushSameSessionReconnect(page);
  await pushEvent(page, 'account-snapshot', accountSnapshotFixture());
}

/** Reconnects the same session and waits for `symbol`'s asks to reach `askCount`. */
export async function reconnectAndWaitForAsk(page: Page, symbol: string, askCount: number): Promise<void> {
  await reconnectSameSession(page);
  await waitForSymbolRequests(page, symbol, askCount);
}

/** Reconnects the same session whose host reopens the drawn saved window, so the page asks nothing. */
export async function reconnectDrawnWindow(page: Page, symbol: string, askCount: number): Promise<void> {
  await reconnectSameSession(page);
  expect(await symbolRequestCount(page, symbol)).toBe(askCount);
}

/**
 * The same session reconnects while the host opens the default EURUSD 5m window instead of the
 * saved one; when given `savedNextAskCount`, waits for the app to ask the saved symbol again.
 */
export async function reconnectHostOpeningDefaultWindow(page: Page, savedNextAskCount?: number): Promise<void> {
  await reconnectSameSession(page);
  await pushMarketSnapshot(page, 'EURUSD', 'M5');
  if (savedNextAskCount !== undefined) {
    await waitForSymbolRequests(page, NAS100_ON_15M.symbol, savedNextAskCount);
  }
}
