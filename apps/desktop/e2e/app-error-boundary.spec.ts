import { expect, test, type Page } from '@playwright/test';
import {
  DEFAULT_TERMINAL_PATH,
  PORTABLE_MQL5_PATH,
  expectGuideOnStep,
  mt5InstallRequests,
  mt5RestartRequests,
  openInstallStep,
} from './helpers/setupGuide';
import { gotoWithStub, pushEvent, type TauriStubOptions } from './helpers/tauriStub';

// Notification.Message calls children.trimStart(), so a numeric message throws while rendering.
const NUMERIC_MESSAGE = 7;

// A successful install reloads the window, which empties the recorded requests, so the restart answer
// is held long enough to read them.
const RESTART_DELAY_MS = 1000;

/** Loads the app on the stub backend and crashes the dashboard, leaving the error screen up. */
async function crashWindow(page: Page, options?: TauriStubOptions): Promise<void> {
  await gotoWithStub(page, options);

  await pushEvent(page, 'bridge-status', {
    state: 'protocol_error',
    componentOutdated: true,
    message: NUMERIC_MESSAGE,
  });

  await expect(page.getByRole('alert')).toContainText('Better Charts has stopped');
}

/** Asserts the dashboard is back and the error screen is gone. */
async function expectAppRestored(page: Page): Promise<void> {
  await expect(page.locator('main.dashboard')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Better Charts has stopped' })).toHaveCount(0);
}

test('a render error shows the error screen instead of a blank window', async ({ page }) => {
  await crashWindow(page);

  const alert = page.getByRole('alert');
  await expect(alert).not.toContainText('trimStart');
  await expect(page.locator('main.dashboard')).toHaveCount(0);

  await page.getByRole('button', { name: 'Reload' }).click();

  await expectAppRestored(page);
});

test('the error screen opens the app settings and the MT5 setup guide, and keeps the window buttons', async ({
  page,
}) => {
  await crashWindow(page);

  await expect(page.getByRole('button', { name: 'Close window' })).toBeVisible();

  await page.getByRole('button', { name: 'App settings' }).click();

  const settings = page.getByRole('dialog', { name: 'App settings' });
  await expect(settings).toBeVisible();

  await settings.getByRole('button', { name: 'Install in MetaTrader 5', exact: true }).click();

  const setupGuide = page.getByRole('dialog', { name: 'Set up the MT5 bridge' });
  await expect(setupGuide).toBeVisible();

  await setupGuide.getByRole('button', { name: 'Close setup guide' }).click();
  await expect(setupGuide).toHaveCount(0);

  await settings.getByRole('button', { name: 'Close settings' }).click();

  await expect(settings).toHaveCount(0);
  await expect(page.getByRole('alert')).toBeVisible();
});

test('installing the MT5 files from the error screen restarts MT5 and brings the app back', async ({ page }) => {
  await crashWindow(page, { restartDelayMs: RESTART_DELAY_MS });

  const guide = await openInstallStep(page);
  await guide.getByRole('button', { name: 'Install and restart MT5' }).click();

  const installedTargets = [{ terminalPath: DEFAULT_TERMINAL_PATH, mql5Path: PORTABLE_MQL5_PATH }];
  await expect.poll(() => mt5RestartRequests(page)).toEqual(installedTargets);
  expect(await mt5InstallRequests(page)).toEqual(installedTargets);

  await expectAppRestored(page);
});

test('a failed install stays on the error screen with its reason', async ({ page }) => {
  await crashWindow(page, { failures: { install_to_mt5: 'MetaEditor was not found.' } });

  const guide = await openInstallStep(page);
  await guide.getByRole('button', { name: 'Install only' }).click();

  await expect(guide).toContainText('MetaEditor was not found.');
  await expectGuideOnStep(guide, 'Install');
  await expect(page.locator('main.dashboard')).toHaveCount(0);
});
