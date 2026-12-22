import { expect, test, type Locator } from '@playwright/test';
import { loadingStageText, type LoadingStage } from '../src/features/bridge/useLoadingStage';
import { accountSnapshotFixture } from './helpers/bridgeConnect';
import { WAITING_FOR_BRIDGE, readerStatus } from './helpers/bridgeStates';
import { STUB_ACCOUNT_KEY, seedSavedSelection } from './helpers/savedSelection';
import { markSetupCompleted } from './helpers/setupGuide';
import {
  brokerSymbolFixture,
  gotoWithStub,
  pausePageClockAhead,
  pushBridgeStatus,
  pushEvent,
} from './helpers/tauriStub';

/** A connected session with a bound reader, no pending wait and no symbol asked for yet. */
const IDLE_STAGE: LoadingStage = {
  state: 'connected',
  historyReaderConnected: true,
  tickPickPending: false,
  historyWaitStartedAtMs: undefined,
  symbol: undefined,
};

/** When a still pending window was asked for: any instant, as the hint only reads that one exists. */
const WINDOW_ASKED_AT_MS = 1_000;

test('the loading hint names the connection while the bridge is not connected', () => {
  expect(loadingStageText({ ...IDLE_STAGE, state: 'connecting' })).toBe('Connecting to MetaTrader 5…');
});

test('the loading hint names a missing history reader ahead of the chart load', () => {
  expect(loadingStageText({ ...IDLE_STAGE, historyReaderConnected: false, symbol: 'EURUSD' })).toBe(
    'Connected to MetaTrader 5. Waiting for its history reader…',
  );
});

test('a missing history reader wins over a pending tick read', () => {
  expect(
    loadingStageText({ ...IDLE_STAGE, historyReaderConnected: false, tickPickPending: true, symbol: 'EURUSD' }),
  ).toBe('Connected to MetaTrader 5. Waiting for its history reader…');
});

test('the loading hint names the ticks a tick-built chart still waits for', () => {
  expect(loadingStageText({ ...IDLE_STAGE, tickPickPending: true, symbol: 'EURUSD' })).toBe('Loading EURUSD ticks…');
});

test('the loading hint names the data the chart waits for', () => {
  expect(loadingStageText({ ...IDLE_STAGE, symbol: 'EURUSD' })).toBe('Loading EURUSD data…');
  // While a tick-built chart's window is still pending, its wait names data like any other load's does.
  expect(
    loadingStageText({
      ...IDLE_STAGE,
      tickPickPending: true,
      historyWaitStartedAtMs: WINDOW_ASKED_AT_MS,
      symbol: 'EURUSD',
    }),
  ).toBe('Loading EURUSD data…');
});

test('the loading hint calls an unknown symbol the chart', () => {
  expect(loadingStageText(IDLE_STAGE)).toBe('Loading chart data…');
  expect(loadingStageText({ ...IDLE_STAGE, tickPickPending: true })).toBe('Loading chart ticks…');
});

/** A history answer far past every deadline, so the slow load holds the loading screen for the whole test. */
const NEVER_ANSWERED_MS = 600_000;

/** The loading screen's hint, scoped to its region: the last part of its one loading message. */
const loadingHint = (screen: Locator) => screen.locator('.loading-message span:last-child');

test('the loading hint follows the launch from connecting to the saved symbol', async ({ page }) => {
  // The bridge starts connecting and no history answer ever lands, so the full-window loading
  // screen holds the window while its hint follows the launch: the hint moves from the connection
  // to the reader, and names the chart's data until the account arrives, which is what makes the
  // restored selection's saved symbol known, so the hint then names that symbol's data.
  await markSetupCompleted(page);
  await seedSavedSelection(page, { [STUB_ACCOUNT_KEY]: { symbol: 'EURUSD', timeframe: 'M5' } });
  await pausePageClockAhead(page);
  await gotoWithStub(page, {
    brokerSymbols: [brokerSymbolFixture('EURUSD', 'Euro vs US Dollar')],
    historyDelayMs: NEVER_ANSWERED_MS,
    responses: WAITING_FOR_BRIDGE,
  });
  const screen = page.getByRole('region', { name: 'Loading market data' });
  await expect(screen).toBeVisible();
  await expect(loadingHint(screen)).toHaveText('Connecting to MetaTrader 5…');

  await pushBridgeStatus(page, readerStatus(false));
  await expect(loadingHint(screen)).toHaveText('Connected to MetaTrader 5. Waiting for its history reader…');

  await pushBridgeStatus(page, readerStatus(true));
  await expect(loadingHint(screen)).toHaveText('Loading chart data…');

  // The account snapshot is what binds the session to the stub account, so only once it lands is
  // the restored selection's saved symbol known and asked for.
  await pushEvent(page, 'account-snapshot', accountSnapshotFixture());
  await expect(loadingHint(screen)).toHaveText('Loading EURUSD data…');
});
