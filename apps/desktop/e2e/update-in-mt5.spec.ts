import { expect, test } from '@playwright/test';
import {
  OUTDATED_BRIDGE_MESSAGE,
  OUTDATED_BRIDGE_STATUS,
  OUTDATED_HISTORY_READER_MESSAGE,
  OUTDATED_HISTORY_READER_STATUS,
  expectGuideLocked,
  updateScreen,
} from './helpers/outdatedComponent';
import {
  expectGuideOnStep,
  markSetupCompleted,
  revealLazyGuide,
  setupCompleteDialog,
  setupGuideDialog,
} from './helpers/setupGuide';
import { expectNoErrors, gotoWithStub, pausePageClockAhead, pushBridgeStatus } from './helpers/tauriStub';

/** A history request never answered, so the adapter hits its 12 s timeout under the paused clock. */
const NEVER_ANSWERED_HISTORY_MS = 600_000;

test('an outdated EA locks the window with the guide and no way to dismiss it', async ({ page }) => {
  await markSetupCompleted(page);
  const errors = await gotoWithStub(page);
  await pushBridgeStatus(page, OUTDATED_BRIDGE_STATUS);

  const guide = setupGuideDialog(page);
  await expectGuideLocked(guide, OUTDATED_BRIDGE_MESSAGE);
  await expectGuideOnStep(guide, 'Find MetaTrader 5', { marksIndicator: true });
  await expect(page.getByRole('dialog', { name: 'App settings' })).toBeHidden();
  // The whole window waits behind the guide, so no chart or header shows through it.
  await expect(updateScreen(page)).toBeVisible();

  await page.keyboard.press('Escape');
  await page.locator('.setup-guide-backdrop').click({ position: { x: 4, y: 4 } });
  await expectGuideLocked(guide, OUTDATED_BRIDGE_MESSAGE);
  await expect(page.locator('.notification-region [role=alert]')).toHaveCount(0);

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

test('an outdated history reader locks the window and a bound reader finishes the setup', async ({ page }) => {
  await pausePageClockAhead(page);
  const errors = await gotoWithStub(page, { historyDelayMs: NEVER_ANSWERED_HISTORY_MS });
  await page.clock.runFor(100);
  await pushBridgeStatus(page, OUTDATED_HISTORY_READER_STATUS);

  const guide = setupGuideDialog(page);
  await revealLazyGuide(page);
  await expectGuideLocked(guide, OUTDATED_HISTORY_READER_MESSAGE);

  await page.keyboard.press('Escape');
  await page.locator('.setup-guide-backdrop').click({ position: { x: 4, y: 4 } });
  await page.clock.runFor(12_500);
  await expect(page.getByText('History request timed out.')).toHaveCount(0);
  await expectGuideLocked(guide, OUTDATED_HISTORY_READER_MESSAGE);

  await pushBridgeStatus(page, { state: 'connected', historyReaderConnected: true });
  await expect(guide).toBeHidden();
  await expect(setupCompleteDialog(page)).toBeVisible();
  expectNoErrors(errors);
});

test('the lock survives a restart of MetaTrader 5 and returns with the same refusal', async ({ page }) => {
  const errors = await gotoWithStub(page);
  await pushBridgeStatus(page, OUTDATED_BRIDGE_STATUS);

  const guide = setupGuideDialog(page);
  await expectGuideLocked(guide, OUTDATED_BRIDGE_MESSAGE);

  await pushBridgeStatus(page, { state: 'disconnected' });
  await expectGuideLocked(guide, OUTDATED_BRIDGE_MESSAGE);

  await pushBridgeStatus(page, { state: 'connected' });
  await expect(guide).toBeHidden();
  await expect(setupCompleteDialog(page)).toBeVisible();

  await pushBridgeStatus(page, OUTDATED_BRIDGE_STATUS);
  await expectGuideLocked(guide, OUTDATED_BRIDGE_MESSAGE);
  await expect(setupCompleteDialog(page)).toBeHidden();
  expectNoErrors(errors);
});
