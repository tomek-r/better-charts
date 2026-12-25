import { expect, test, type Page } from '@playwright/test';
import { accountSnapshotFixture } from './helpers/bridgeConnect';
import { readerStatus } from './helpers/bridgeStates';
import { STUB_ACCOUNT_KEY as ACCOUNT_KEY } from './helpers/savedSelection';
import {
  drawNas100On15mAndExpectStored,
  lastRequestedTimeframe,
  NAS100_ON_15M,
  openSavedWindowAndWaitForFirstAsk,
  openWithSavedWindow,
  pickWhileSavedLookupWaits,
  pushMarketSnapshot,
  reconnectHostOpeningDefaultWindow,
  seedSavedWindow,
  storedSelection,
  waitForSymbolRequests,
} from './helpers/startupChart';
import {
  brokerSymbolFixture,
  gotoWithStub,
  installTauriStub,
  pushBridgeStatus,
  pushEvent,
  type TauriStubOptions,
} from './helpers/tauriStub';
import type { BridgeStatus } from '../src/shared/bridge/types';

const eurusd = brokerSymbolFixture('EURUSD', 'Euro vs US Dollar');
const nas100 = brokerSymbolFixture('NAS100', 'US Tech 100');
const gbpusd = brokerSymbolFixture('GBPUSD', 'GB Pound vs US Dollar');

/** The notice the app shows once MT5's own deadline for a window runs out. */
const historyTimeout = (page: Page) => page.getByText('History request timed out.', { exact: true });

/** The broker lists the saved symbol; every window the app asks for is left unanswered. */
const historyUnanswered: TauriStubOptions = {
  brokerSymbols: [eurusd, nas100],
  responses: { request_history: null },
};

/** The states the bridge passes through between two sessions without ever reaching the saved chart. */
const refusals: Array<[string, BridgeStatus[]]> = [
  ['an outdated MT5 component', [{ state: 'protocol_error', message: 'outdated', componentOutdated: true }]],
  ['a wrong token', [{ state: 'protocol_error', message: 'authentication failed', tokenMismatch: true }]],
  [
    'a busy port',
    [
      { state: 'protocol_error', message: 'bridge bind failed' },
      { state: 'protocol_error', message: 'bridge bind failed' },
      { state: 'connecting', message: 'Waiting for MT5 bridge to connect.' },
    ],
  ],
];

/** The loading screen's title: its presence in the document at any moment means the screen was shown. */
const loadingScreenTitle = 'Loading market data';

test('a chart whose bars the bridge already holds opens without the loading screen', async ({ page }) => {
  // Recording every mutation catches a loading screen that appeared and faded out before the bars were drawn.
  await page.addInitScript((title: string) => {
    const shell = window as unknown as { __loadingScreenTitleSeen__: boolean };
    shell.__loadingScreenTitleSeen__ = false;
    new MutationObserver(() => {
      if (document.body?.textContent?.includes(title)) {
        shell.__loadingScreenTitleSeen__ = true;
      }
    }).observe(document, { subtree: true, childList: true });
  }, loadingScreenTitle);

  await gotoWithStub(page, {});

  const chartSection = page.locator('.chart-section');
  await expect(chartSection).toBeAttached();
  await expect(chartSection).not.toHaveClass(/chart-section-waiting/);
  const titleSeen = await page.evaluate(
    () => (window as unknown as { __loadingScreenTitleSeen__: boolean }).__loadingScreenTitleSeen__,
  );
  expect(titleSeen).toBe(false);
});

for (const [reason, states] of refusals) {
  test(`the saved chart is asked for again after ${reason} kept MT5 out`, async ({ page }) => {
    await openSavedWindowAndWaitForFirstAsk(page, NAS100_ON_15M, historyUnanswered);

    await pushBridgeStatus(page, { state: 'disconnected' });
    for (const status of states) {
      await pushBridgeStatus(page, status);
    }
    await reconnectHostOpeningDefaultWindow(page, 2);

    await drawNas100On15mAndExpectStored(page);
  });
}

test('a protocol error after the saved chart was drawn does not lose it', async ({ page }) => {
  await openSavedWindowAndWaitForFirstAsk(page, NAS100_ON_15M, historyUnanswered);
  await drawNas100On15mAndExpectStored(page);

  await pushBridgeStatus(page, { state: 'protocol_error', message: 'invalid account snapshot' });
  await reconnectHostOpeningDefaultWindow(page, 2);

  await drawNas100On15mAndExpectStored(page);
});

test('an account announced while the app reads its first state still reopens the saved chart', async ({ page }) => {
  await seedSavedWindow(page, ACCOUNT_KEY, NAS100_ON_15M);
  await installTauriStub(page, {
    ...historyUnanswered,
    responses: { ...historyUnanswered.responses, get_account_snapshot: null },
  });
  // The EA sends an unchanged account once, so this event is the only one the app will ever get.
  await page.addInitScript((account) => {
    const shell = window as unknown as {
      __TAURI_INTERNALS__: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
      __E2E_TAURI_STUB__: { emit: (event: string, payload: unknown) => void };
    };
    const answer = shell.__TAURI_INTERNALS__.invoke;
    let announced = false;
    shell.__TAURI_INTERNALS__.invoke = async (command, args) => {
      const response = await answer(command, args);
      if (command === 'get_account_snapshot' && !announced) {
        announced = true;
        shell.__E2E_TAURI_STUB__.emit('account-snapshot', account);
      }
      return response;
    };
  }, accountSnapshotFixture());

  await page.goto('/');

  await waitForSymbolRequests(page, 'NAS100', 1);
});

/** Opens on a saved chart whose symbol lookup stays unanswered, then picks GBPUSD, whose window never arrives. */
async function pickGbpusdWhileSavedChartWaits(page: Page): Promise<void> {
  await openWithSavedWindow(page, NAS100_ON_15M, { responses: { request_history: null } });
  await pickWhileSavedLookupWaits(page, gbpusd);
}

test('a pick that fails never stores the default chart over the saved one', async ({ page }) => {
  await pickGbpusdWhileSavedChartWaits(page);

  const timeframe = await lastRequestedTimeframe(page, 'GBPUSD');
  await pushEvent(page, 'history-unavailable', { symbol: 'GBPUSD', timeframe });

  await expect(page.locator('.chart-wait-notice')).toContainText('GBPUSD');
  expect(await storedSelection(page, ACCOUNT_KEY)).toEqual(NAS100_ON_15M);
});

test('a pick a reconnect cut off gives way to the saved chart', async ({ page }) => {
  await pickGbpusdWhileSavedChartWaits(page);

  await reconnectHostOpeningDefaultWindow(page);
  await pushEvent(page, 'symbol-search-result', { query: 'NAS100', source: 'live', symbols: [nas100] });

  await waitForSymbolRequests(page, 'NAS100', 1);
  await pushMarketSnapshot(page, 'NAS100', 'M15');
  expect(await storedSelection(page, ACCOUNT_KEY)).toEqual(NAS100_ON_15M);
});

test('a saved symbol MT5 does not list yet is named while the app waits for it', async ({ page }) => {
  await openWithSavedWindow(page, NAS100_ON_15M, { ...historyUnanswered, brokerSymbols: [eurusd] });

  await expect(page.locator('.chart-wait-notice')).toContainText('MetaTrader 5 has no data for NAS100 yet.');
});

/** Time the app waits for a history reader that is not connected, well past MT5's own deadline. */
const readerNotConnectedMs = 30_000;
/** A window asked just before its 12 s deadline and then just past it. */
const beforeWindowDeadlineMs = 11_000;
const pastWindowDeadlineMs = 2_000;
/** Past the deadline after which the saved chart is asked for again on the retry pace. */
const savedChartRetryMs = 12_500;

test('a chart asked for before the history reader connects does not time out', async ({ page }) => {
  await openWithSavedWindow(page, { symbol: 'EURUSD', timeframe: 'M5' }, historyUnanswered);
  await pushBridgeStatus(page, readerStatus(false));

  await page.getByRole('button', { name: '1m', exact: true }).click();
  await expect.poll(() => lastRequestedTimeframe(page, 'EURUSD')).toBe('M1');
  await page.clock.fastForward(readerNotConnectedMs);
  await expect(historyTimeout(page)).toHaveCount(0);

  await pushBridgeStatus(page, readerStatus(true));
  await page.clock.fastForward(beforeWindowDeadlineMs);
  await expect(historyTimeout(page)).toHaveCount(0);
  await page.clock.fastForward(pastWindowDeadlineMs);
  await expect(historyTimeout(page)).toBeVisible();
});

test('a saved chart that is slow to load is asked for again without a timeout error', async ({ page }) => {
  await openSavedWindowAndWaitForFirstAsk(page, NAS100_ON_15M, historyUnanswered);

  await page.clock.fastForward(savedChartRetryMs);
  await expect(page.locator('.chart-wait-notice')).toContainText('MetaTrader 5 has no data for NAS100 yet.');
  await waitForSymbolRequests(page, 'NAS100', 2);
  await expect(historyTimeout(page)).toHaveCount(0);

  await drawNas100On15mAndExpectStored(page);
});
