import { expect, test, type Page } from '@playwright/test';
import {
  brokerSymbolFixture,
  gotoWithStub,
  pushEurusdWindow,
  pushEvent,
  pushSameSessionReconnect,
} from './helpers/tauriStub';

// The host sends the symbol's metadata when it requests the window, over the EA's socket, so it can
// reach the chart before the window itself lands on the history reader. The chart holds it for the
// symbol it names, never pairs it with another symbol, and forgets it when the session ends.

const heading = (page: Page) => page.locator('.chart-heading h1');
const description = (page: Page) => page.locator('.chart-symbol-description');

/** Waits for the window to be accepted, so a later negative assertion is about the shown window. */
async function waitForAcceptedWindow(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => window.__chartTest?.data().length)).toBe(10);
}

test('the metadata that arrives before the first window is shown on it', async ({ page }) => {
  await gotoWithStub(page);
  await pushSameSessionReconnect(page);
  await pushEvent(page, 'symbol-info', brokerSymbolFixture('EURUSD', 'Euro vs US Dollar'));
  await pushEurusdWindow(page);

  await waitForAcceptedWindow(page);
  await expect(description(page)).toHaveText('Euro vs US Dollar');
});

test('metadata of another symbol is never shown on the accepted window', async ({ page }) => {
  await gotoWithStub(page);
  await pushSameSessionReconnect(page);
  await pushEvent(page, 'symbol-info', brokerSymbolFixture('NAS100', 'NAS100 description'));
  await pushEurusdWindow(page);

  await waitForAcceptedWindow(page);
  await expect(heading(page)).toHaveText('EURUSD');
  await expect(page.getByText('NAS100 description')).toHaveCount(0);
});

test('a reconnect forgets the metadata held for the session it ended', async ({ page }) => {
  await gotoWithStub(page);
  await pushSameSessionReconnect(page);
  await pushEvent(page, 'symbol-info', brokerSymbolFixture('EURUSD', 'Euro vs US Dollar'));
  await pushSameSessionReconnect(page);
  await pushEurusdWindow(page);

  await waitForAcceptedWindow(page);
  await expect(page.getByText('Euro vs US Dollar')).toHaveCount(0);
});
