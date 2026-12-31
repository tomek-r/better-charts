import { expect, test, type Page } from '@playwright/test';
import { accountSnapshotFixture, connectBridgeSession, type AccountSnapshotFixture } from './helpers/bridgeConnect';
import { blockedStorage, fixedStorage, memoryStorage } from './helpers/memoryStorage';
import { seedStoredValue } from './helpers/pageStorage';
import {
  brokerSymbolFixture,
  chartScopeKey,
  expectNoErrors,
  gotoWithStub,
  pushEvent,
  STUB_NOW,
  stubInvocations,
} from './helpers/tauriStub';
import {
  HALF_PACE_MS,
  NAS100_ON_15M,
  expectDefaultWindow,
  expectDefaultWithoutLookup,
  expectNas100On15mShown,
  expectNas100On15mStored,
  historyRequestCount,
  pickChartWindow,
  pushMarketSnapshot,
  requestedWindow,
  seedSavedWindow,
  storedSelection,
  symbolLookups,
} from './helpers/startupChart';
import { STUB_ACCOUNT_KEY as ACCOUNT_KEY } from './helpers/savedSelection';
import {
  accountIdentityKey,
  isSameChartSelection,
  lastChartSelectionKey,
  loadLastChartSelection,
  restorableSelection,
  saveLastChartSelection,
} from '../src/features/bridge/lastChartSelection/lastChartSelection';
import { INITIAL_HISTORY_SYNC_TIMEOUT_MS } from '../src/shared/bridge/config';

const eurusd = brokerSymbolFixture('EURUSD', 'Euro vs US Dollar');
const nas100 = brokerSymbolFixture('NAS100', 'US Tech 100');

/** The timeframes the stub EA advertises in its handshake. */
const supportedTimeframes = ['M1', 'M5', 'M15', 'H1'];

/** A second account of the same terminal, on a live server. */
const liveAccount = accountSnapshotFixture({ accountLogin: '70001234', brokerServer: 'Broker-Live' });
const LIVE_ACCOUNT_KEY = '70001234@Broker-Live';

test('an account identity needs both the login and the broker server', () => {
  expect(accountIdentityKey('50123456', 'Broker-Demo')).toBe(ACCOUNT_KEY);
  expect(accountIdentityKey(' 50123456 ', ' Broker-Demo ')).toBe(ACCOUNT_KEY);
  expect(accountIdentityKey(undefined, 'Broker-Demo')).toBeUndefined();
  expect(accountIdentityKey('50123456', undefined)).toBeUndefined();
  expect(accountIdentityKey('', 'Broker-Demo')).toBeUndefined();
  expect(accountIdentityKey('50123456', '   ')).toBeUndefined();
});

test('one window per account round-trips, and storage holds nothing else about it', () => {
  const storage = memoryStorage();
  expect(loadLastChartSelection(undefined, storage)).toBeUndefined();
  expect(loadLastChartSelection(ACCOUNT_KEY, storage)).toBeUndefined();
  saveLastChartSelection(undefined, { symbol: 'NAS100', timeframe: 'M15' }, storage);
  expect(storage.getItem(lastChartSelectionKey)).toBeNull();

  saveLastChartSelection(ACCOUNT_KEY, { symbol: 'NAS100', timeframe: 'M15' }, storage);
  saveLastChartSelection('70001234@Broker-Live', { symbol: 'GBPUSD', timeframe: 'H1' }, storage);
  expect(loadLastChartSelection(ACCOUNT_KEY, storage)).toEqual({ symbol: 'NAS100', timeframe: 'M15' });
  expect(loadLastChartSelection('70001234@Broker-Live', storage)).toEqual({ symbol: 'GBPUSD', timeframe: 'H1' });

  saveLastChartSelection(ACCOUNT_KEY, { symbol: 'EURUSD', timeframe: 'M5' }, storage);
  expect(loadLastChartSelection(ACCOUNT_KEY, storage)).toEqual({ symbol: 'EURUSD', timeframe: 'M5' });
  expect(JSON.parse(storage.getItem(lastChartSelectionKey) ?? '{}')).toEqual({
    [ACCOUNT_KEY]: { symbol: 'EURUSD', timeframe: 'M5' },
    '70001234@Broker-Live': { symbol: 'GBPUSD', timeframe: 'H1' },
  });
});

test('malformed, foreign or unreadable storage reads as no saved window', () => {
  for (const raw of [
    '{not json',
    '[]',
    '"NAS100"',
    'null',
    '{"50123456@Broker-Demo": 7}',
    '{"50123456@Broker-Demo": {"symbol": "NAS100"}}',
    '{"50123456@Broker-Demo": {"symbol": 42, "timeframe": "M15"}}',
  ]) {
    expect(loadLastChartSelection(ACCOUNT_KEY, fixedStorage(raw))).toBeUndefined();
  }
  expect(loadLastChartSelection(ACCOUNT_KEY, blockedStorage)).toBeUndefined();

  // A broken neighbour does not hide a readable entry.
  const neighbours = '{"50123456@Broker-Demo":{"symbol":"NAS100","timeframe":"M15"},"x":null}';
  const readable = loadLastChartSelection(ACCOUNT_KEY, fixedStorage(neighbours));
  expect(readable).toEqual({ symbol: 'NAS100', timeframe: 'M15' });
  // Unreadable storage is replaced by the next save instead of staying broken.
  const storage = memoryStorage({ [lastChartSelectionKey]: '{not json' });
  saveLastChartSelection(ACCOUNT_KEY, { symbol: 'NAS100', timeframe: 'M15' }, storage);
  expect(loadLastChartSelection(ACCOUNT_KEY, storage)).toEqual({ symbol: 'NAS100', timeframe: 'M15' });
});

test('a saved window is restorable only on a timeframe the config and the handshake serve', () => {
  const saved = { symbol: 'NAS100', timeframe: 'M15' };
  expect(restorableSelection(saved, ['M1', 'M15'])).toEqual(saved);
  expect(restorableSelection(saved, undefined)).toEqual(saved);
  // An empty handshake list means "not reported", so the config codes stand.
  expect(restorableSelection(saved, [])).toEqual(saved);
  expect(restorableSelection(saved, ['M1', 'H1'])).toBeUndefined();
  expect(restorableSelection({ symbol: 'NAS100', timeframe: 'BOGUS' }, undefined)).toBeUndefined();
  expect(restorableSelection(undefined, undefined)).toBeUndefined();
  expect(isSameChartSelection(saved, { symbol: 'NAS100', timeframe: 'M15' })).toBe(true);
  expect(isSameChartSelection(saved, { symbol: 'NAS100', timeframe: 'M5' })).toBe(false);
  expect(isSameChartSelection(saved, undefined)).toBe(false);
});

test('the same account reopens the symbol and timeframe it was watching after a restart', async ({ page }) => {
  const collected = await gotoWithStub(page, { brokerSymbols: [eurusd, nas100] });
  await pickChartWindow(page, 'NAS100', '15m');
  await expect.poll(() => storedSelection(page, ACCOUNT_KEY)).toEqual(NAS100_ON_15M);

  await page.reload();

  await expectNas100On15mShown(page);
  const historyRequests = (await stubInvocations(page)).filter((entry) => entry.cmd === 'request_history');
  expect(historyRequests.at(-1)?.args).toMatchObject({ symbol: 'NAS100', timeframe: 'M15' });
  expectNoErrors(collected);
});

/** The EA connecting after the app started, on the stub's demo account. */
async function connectBridge(page: Page): Promise<void> {
  await connectBridgeSession(page, accountSnapshotFixture(), { status: { supportedTimeframes } });
}

/** The EA dropping the current session and connecting on `account`. */
async function switchToAccount(page: Page, account: AccountSnapshotFixture): Promise<void> {
  await pushEvent(page, 'bridge-status', { state: 'disconnected' });
  await connectBridgeSession(page, account, { status: { supportedTimeframes } });
}

/** The EA dropping the current session and connecting again on the same account. */
async function reconnectBridge(page: Page): Promise<void> {
  await pushEvent(page, 'bridge-status', { state: 'disconnected' });
  await connectBridge(page);
}

test('an app started before MT5 connects reopens the saved window in every new session', async ({ page }) => {
  await seedSavedWindow(page, ACCOUNT_KEY, NAS100_ON_15M);
  const collected = await gotoWithStub(page, {
    brokerSymbols: [eurusd, nas100],
    responses: { get_bridge_status: { state: 'disconnected' }, get_account_snapshot: null },
  });
  expect(await historyRequestCount(page)).toBe(0);

  await connectBridge(page);

  await expectNas100On15mShown(page);

  // A reconnect is a new session of the same account: the saved window is asked for again.
  await reconnectBridge(page);
  await expectNas100On15mStored(page, ACCOUNT_KEY);
  expectNoErrors(collected);
});

for (const [label, otherAccountKey] of [
  ['login', '50999999@Broker-Demo'],
  ['server', '50123456@Broker-Live'],
] as const) {
  test(`a saved window of another ${label} never replaces this account's default`, async ({ page }) => {
    await seedSavedWindow(page, otherAccountKey, NAS100_ON_15M);
    await gotoWithStub(page, { brokerSymbols: [eurusd, nas100] });

    await expectDefaultWithoutLookup(page);
  });
}

test('a saved symbol the broker does not list keeps the session default and the saved window', async ({ page }) => {
  await page.clock.install({ time: STUB_NOW });
  await seedSavedWindow(page, ACCOUNT_KEY, NAS100_ON_15M);
  const collected = await gotoWithStub(page, { brokerSymbols: [eurusd] });

  await expectDefaultWindow(page);
  await expect.poll(() => symbolLookups(page)).toEqual(['NAS100']);
  expect(await storedSelection(page, ACCOUNT_KEY)).toEqual(NAS100_ON_15M);

  // A false lookup proves nothing, so the lookup is asked again on the 10 s pace.
  await page.clock.fastForward(HALF_PACE_MS);
  expect(await symbolLookups(page)).toEqual(['NAS100']);
  await page.clock.fastForward(INITIAL_HISTORY_SYNC_TIMEOUT_MS);
  await expect.poll(() => symbolLookups(page)).toEqual(['NAS100', 'NAS100']);
  expect(await storedSelection(page, ACCOUNT_KEY)).toEqual(NAS100_ON_15M);
  expectNoErrors(collected);
});

/** The bars the chart currently renders. */
function chartBarCount(page: Page): Promise<number> {
  return page.evaluate(() => window.__chartTest?.data().length ?? 0);
}

for (const { label, saved, responses } of [
  {
    label: 'a timeframe outside config/timeframes.json',
    saved: { symbol: 'NAS100', timeframe: 'BOGUS' },
    responses: {},
  },
  {
    label: 'a timeframe the handshake does not advertise',
    saved: NAS100_ON_15M,
    responses: { get_bridge_status: { state: 'connected', supportedTimeframes: ['M1', 'M5', 'MN1'] } },
  },
]) {
  test(`a saved chart on ${label} leaves the chart empty until a symbol is picked`, async ({ page }) => {
    await seedSavedWindow(page, ACCOUNT_KEY, saved);
    const collected = await gotoWithStub(page, { brokerSymbols: [eurusd, nas100], responses });

    // The saved chart is named at once, and the chart shows nothing of the EA's own symbol.
    await expect(page.locator('.chart-wait-notice')).toContainText('Your last chart, NAS100');
    expect(await chartBarCount(page)).toBe(0);

    // A window of another symbol is not the held chart's: the chart stays empty and the bridge is not asked.
    await pushMarketSnapshot(page, 'EURUSD', 'M5');
    await pushMarketSnapshot(page, 'NAS100', 'M5');
    expect(await chartBarCount(page)).toBe(0);
    expect(await historyRequestCount(page)).toBe(0);
    expect(await symbolLookups(page)).toEqual([]);
    expect(await storedSelection(page, ACCOUNT_KEY)).toEqual(saved);

    await pickChartWindow(page, 'EURUSD', '5m');

    await expect.poll(() => chartBarCount(page)).toBeGreaterThan(0);
    await expect(page.locator('.chart-wait-notice')).toHaveText('');
    await expect.poll(() => storedSelection(page, ACCOUNT_KEY)).toEqual({ symbol: 'EURUSD', timeframe: 'M5' });
    expectNoErrors(collected);
  });
}

test('a chart left empty stays empty when MT5 reconnects', async ({ page }) => {
  const savedChart = { symbol: 'NAS100', timeframe: 'H4' };
  await seedSavedWindow(page, ACCOUNT_KEY, savedChart);
  const collected = await gotoWithStub(page, {
    brokerSymbols: [eurusd, nas100],
    responses: { get_bridge_status: { state: 'disconnected' }, get_account_snapshot: null },
  });

  // The handshake offers no H4, so neither the first session nor a reconnect may fill the chart.
  const sessionCount = 2;
  for (let session = 0; session < sessionCount; session += 1) {
    await connectBridge(page);
    await expect(page.locator('.chart-wait-notice')).toContainText('Your last chart, NAS100 4H');

    await pushMarketSnapshot(page, 'EURUSD', 'M5');
    expect(await chartBarCount(page)).toBe(0);
    expect(await historyRequestCount(page)).toBe(0);

    await pushEvent(page, 'bridge-status', { state: 'disconnected' });
  }

  expect(await storedSelection(page, ACCOUNT_KEY)).toEqual(savedChart);
  expectNoErrors(collected);
});

for (const [label, raw] of [
  ['broken JSON', '{not json'],
  ['an entry that is not a window', JSON.stringify({ [ACCOUNT_KEY]: { symbol: 'NAS100' } })],
] as const) {
  test(`malformed saved storage (${label}) keeps the default and never crashes`, async ({ page }) => {
    await seedStoredValue(page, lastChartSelectionKey, raw);
    const collected = await gotoWithStub(page);

    await expectDefaultWindow(page);
    expectNoErrors(collected);
  });
}

test("switching to another account and back reopens the previous account's last chart", async ({ page }) => {
  const collected = await gotoWithStub(page, { brokerSymbols: [eurusd, nas100] });
  await pickChartWindow(page, 'NAS100', '15m');
  await expectNas100On15mStored(page, ACCOUNT_KEY);

  await switchToAccount(page, liveAccount);
  await expectDefaultWindow(page);

  await reconnectBridge(page);

  await expectNas100On15mStored(page, ACCOUNT_KEY);
  expectNoErrors(collected);
});

test('switching to an account with a saved chart restores it without overwriting it with the default', async ({
  page,
}) => {
  await seedSavedWindow(page, LIVE_ACCOUNT_KEY, NAS100_ON_15M);
  const collected = await gotoWithStub(page, { brokerSymbols: [eurusd, nas100] });
  await expectDefaultWindow(page);

  await switchToAccount(page, liveAccount);

  await expectNas100On15mStored(page, LIVE_ACCOUNT_KEY);
  expectNoErrors(collected);
});

test('switching to an account with a saved chart does not overwrite it while the restored window is still loading', async ({
  page,
}) => {
  await seedSavedWindow(page, LIVE_ACCOUNT_KEY, NAS100_ON_15M);
  const collected = await gotoWithStub(page, {
    brokerSymbols: [eurusd, nas100],
    responses: { request_history: null },
  });

  await switchToAccount(page, liveAccount);

  // The restore asked for its window and its bars never landed: `snapshot` still holds the default window.
  await expect.poll(() => requestedWindow(page, 'NAS100', 'M15')).toBe(true);
  expect(await storedSelection(page, LIVE_ACCOUNT_KEY)).toEqual(NAS100_ON_15M);

  await pushMarketSnapshot(page, 'NAS100', 'M15');

  await expectNas100On15mStored(page, LIVE_ACCOUNT_KEY);
  expectNoErrors(collected);
});

test('detaching an indicator during account switch while the pointer rests over the chart does not crash', async ({
  page,
}) => {
  const collected = await gotoWithStub(page, {
    brokerSymbols: [eurusd, nas100],
    chartSettingOverrides: {
      [chartScopeKey(ACCOUNT_KEY, 'EURUSD')]: {
        barStyle: 'bars',
        indicators: [{ instanceId: 'ema-1', definitionId: 'ema', settings: { length: 5 } }],
      },
    },
  });

  await expect.poll(() => page.evaluate(() => window.__chartTest?.barStyle().style)).toBe('bars');
  await expect.poll(() => page.evaluate(() => window.__chartTest?.indicators().length)).toBe(1);

  const box = (await page.locator('.chart-host').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);

  await switchToAccount(page, liveAccount);
  await expectDefaultWindow(page);
  expectNoErrors(collected);
});
