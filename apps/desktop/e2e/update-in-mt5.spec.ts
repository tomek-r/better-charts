import { expect, test } from '@playwright/test';
import { expectGuideOnStep, LAZY_GUIDE_REVEAL_MS, revealLazyGuide, setupGuideDialog } from './helpers/setupGuide';
import { expectNoErrors, gotoWithStub, pausePageClockAhead, pushBridgeStatus } from './helpers/tauriStub';

/** The bridge version refusal, worded as the Rust handshake words it. */
const OUTDATED_BRIDGE_MESSAGE =
  'App requires MT5 bridge version 1.012, but installed bridge version is 1.006. Update and reattach BetterChartsBridge in MT5.';

/** The history reader version refusal, worded as the Rust handshake words it. */
const OUTDATED_HISTORY_READER_MESSAGE =
  'App requires MT5 history reader version 1.005, but installed history reader version is 1.004. Update and reattach the history reader in MT5.';

/** A history request never answered, so the adapter hits its 12 s timeout under the paused clock. */
const NEVER_ANSWERED_HISTORY_MS = 600_000;

test('a version refusal opens the setup guide at its first step', async ({ page }) => {
  const errors = await gotoWithStub(page);
  await pushBridgeStatus(page, { state: 'protocol_error', message: OUTDATED_BRIDGE_MESSAGE, componentOutdated: true });

  const guide = setupGuideDialog(page);
  await expect(guide).toBeVisible();
  // The guide stands on its own window: no App settings dialog opens beneath it.
  await expect(page.getByRole('dialog', { name: 'App settings' })).toBeHidden();
  await expectGuideOnStep(guide, 'Find MetaTrader 5', { marksIndicator: true });

  await guide.getByRole('button', { name: 'Close setup guide' }).click();
  await expect(guide).toBeHidden();

  // The same refusal message never opens the guide again; the notice stays to reopen it.
  await pushBridgeStatus(page, { state: 'protocol_error', message: OUTDATED_BRIDGE_MESSAGE, componentOutdated: true });
  await expect(guide).toBeHidden();

  // The actionable notice carries the same text as the plain error toast and replaces it.
  const notice = page.locator('.notification-region [role=alert]');
  await expect(notice).toHaveCount(1);
  await expect(notice).toContainText(OUTDATED_BRIDGE_MESSAGE);
  await notice.getByRole('button', { name: 'Update in MT5' }).click();
  await expect(guide).toBeVisible();
  await expectGuideOnStep(guide, 'Find MetaTrader 5', { marksIndicator: true });

  expectNoErrors(errors);
});

test('another refusal keeps the plain error notice without the install action', async ({ page }) => {
  const errors = await gotoWithStub(page);
  await pushBridgeStatus(page, {
    state: 'protocol_error',
    message: 'bridge bind failed: address already in use; retrying in 1s',
  });

  const notice = page.locator('.notification-region [role=alert]');
  await expect(notice).toContainText('Bridge bind failed: address already in use; retrying in 1s');
  await expect(page.getByRole('button', { name: 'Update in MT5' })).toHaveCount(0);
  await expect(setupGuideDialog(page)).toHaveCount(0);
  expectNoErrors(errors);
});

test('an outdated history reader stays the one notice through its history timeout', async ({ page }) => {
  await pausePageClockAhead(page);
  const errors = await gotoWithStub(page, { historyDelayMs: NEVER_ANSWERED_HISTORY_MS });
  await page.clock.runFor(100);
  await pushBridgeStatus(page, {
    state: 'connected',
    componentOutdated: true,
    historyReaderConnected: false,
    message: OUTDATED_HISTORY_READER_MESSAGE,
  });

  const guide = setupGuideDialog(page);
  await revealLazyGuide(page);
  await expect(guide).toBeVisible();
  await guide.getByRole('button', { name: 'Close setup guide' }).click();
  await page.clock.runFor(LAZY_GUIDE_REVEAL_MS);
  await expect(guide).toBeHidden();

  const alert = page.locator('.notification-region [role=alert]');
  await expect(alert).toHaveCount(1);
  await expect(alert).toContainText(OUTDATED_HISTORY_READER_MESSAGE);
  await expect(alert.getByRole('button', { name: 'Update in MT5' })).toBeVisible();

  await page.clock.runFor(12_500);
  await expect(alert).toHaveCount(1);
  await expect(page.getByText('History request timed out.')).toHaveCount(0);
  await expect(page.locator('.chart-wait-notice')).toHaveText('');

  await pushBridgeStatus(page, { state: 'connected', historyReaderConnected: false });
  await expect(alert).toHaveCount(0);
  expectNoErrors(errors);
});
