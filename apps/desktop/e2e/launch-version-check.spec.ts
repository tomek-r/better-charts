import { expect, test, type Locator, type Page } from '@playwright/test';
import { REQUIRED_MT5_VERSIONS, VERIFIED_MT5_VERSIONS_KEY } from '../src/features/settings/setup/verifiedMt5Versions';
import { CONNECTED_STATUS, CONNECTING_BRIDGE, TOKEN_MISMATCH_STATUS, readerStatus } from './helpers/bridgeStates';
import { OUTDATED_BRIDGE_STATUS, updateScreen } from './helpers/outdatedComponent';
import { readStoredJson } from './helpers/pageStorage';
import { markSetupCompleted } from './helpers/setupGuide';
import { gotoWithStub, pausePageClockAhead, pushBridgeStatus } from './helpers/tauriStub';

/** How long a launch waits for the bridge's answer before it hands the chart back, a little past its 15 s limit. */
const VERSION_CHECK_LIMIT_MS = 15_100;

/** The normal loading screen, which stands in front of a chart that is already drawn while the launch waits. */
function loadingScreen(page: Page): Locator {
  return page.getByRole('region', { name: 'Loading market data' });
}

/** The candles chart the workspace draws beneath whatever screen stands in front of it. */
function chartCanvas(page: Page): Locator {
  return page.locator('main.dashboard canvas').first();
}

/** Loads a completed setup whose device has not passed the bridge's MT5 version check yet. */
async function openUnverifiedLaunch(page: Page): Promise<void> {
  await markSetupCompleted(page);
  await gotoWithStub(page, { mt5VersionsUnverified: true, responses: CONNECTING_BRIDGE });
}

/** Loads a completed setup whose device carries the MT5 versions its last bridge check accepted. */
async function openVerifiedLaunch(page: Page): Promise<void> {
  await markSetupCompleted(page);
  await gotoWithStub(page, { responses: CONNECTING_BRIDGE });
}

test('the loading screen covers the drawn chart until an outdated EA takes the window', async ({ page }) => {
  await openUnverifiedLaunch(page);
  await expect(loadingScreen(page)).toBeVisible();
  await expect(chartCanvas(page)).toBeVisible();

  await pushBridgeStatus(page, OUTDATED_BRIDGE_STATUS);

  await expect(updateScreen(page)).toBeVisible();
  await expect(loadingScreen(page)).toHaveCount(0);
  // The refused files are not what any later launch may trust.
  expect(await readStoredJson(page, VERIFIED_MT5_VERSIONS_KEY)).toBeNull();
});

test('a connected bridge uncovers the chart, and the next launch stays uncovered', async ({ page }) => {
  await openUnverifiedLaunch(page);
  await expect(loadingScreen(page)).toBeVisible();

  await pushBridgeStatus(page, CONNECTED_STATUS);
  await expect(loadingScreen(page)).toHaveCount(0);
  await expect(chartCanvas(page)).toBeVisible();
  expect(await readStoredJson(page, VERIFIED_MT5_VERSIONS_KEY)).toBe(REQUIRED_MT5_VERSIONS);

  await page.reload();
  await expect(chartCanvas(page)).toBeVisible();
  await expect(loadingScreen(page)).toHaveCount(0);
});

test('a device that already passed the check shows its chart without a loading screen', async ({ page }) => {
  await openVerifiedLaunch(page);
  await expect(chartCanvas(page)).toBeVisible();
  await expect(loadingScreen(page)).toHaveCount(0);
});

test('an outdated EA clears the passed check, so the next launch waits behind the screen', async ({ page }) => {
  await openVerifiedLaunch(page);
  await expect(loadingScreen(page)).toHaveCount(0);

  await pushBridgeStatus(page, OUTDATED_BRIDGE_STATUS);
  await expect(updateScreen(page)).toBeVisible();

  await page.reload();
  await expect(loadingScreen(page)).toBeVisible();
  await expect(chartCanvas(page)).toBeVisible();
});

test('a history reader still binding keeps the loading screen until it binds', async ({ page }) => {
  await openUnverifiedLaunch(page);

  await pushBridgeStatus(page, readerStatus(false));
  await expect(loadingScreen(page)).toBeVisible();
  expect(await readStoredJson(page, VERIFIED_MT5_VERSIONS_KEY)).not.toBe(REQUIRED_MT5_VERSIONS);

  await pushBridgeStatus(page, readerStatus(true));
  await expect(loadingScreen(page)).toHaveCount(0);
  expect(await readStoredJson(page, VERIFIED_MT5_VERSIONS_KEY)).toBe(REQUIRED_MT5_VERSIONS);
});

test('a bridge that never answers hands the chart back after 15 s', async ({ page }) => {
  await pausePageClockAhead(page);
  await openUnverifiedLaunch(page);
  await expect(loadingScreen(page)).toBeVisible();

  await page.clock.runFor(VERSION_CHECK_LIMIT_MS);

  await expect(loadingScreen(page)).toHaveCount(0);
  await expect(chartCanvas(page)).toBeVisible();
});

test('a device that never finished its setup waits behind the same loading screen', async ({ page }) => {
  await gotoWithStub(page, { mt5VersionsUnverified: true, responses: CONNECTING_BRIDGE });

  await expect(loadingScreen(page)).toBeVisible();
});

test('a token mismatch hands the window back, and the screen stays away for the rest of the session', async ({
  page,
}) => {
  await openUnverifiedLaunch(page);
  await expect(loadingScreen(page)).toBeVisible();

  await pushBridgeStatus(page, TOKEN_MISMATCH_STATUS);
  await expect(loadingScreen(page)).toHaveCount(0);

  await pushBridgeStatus(page, { state: 'connecting' });
  await expect(loadingScreen(page)).toHaveCount(0);
  await expect(chartCanvas(page)).toBeVisible();
});
