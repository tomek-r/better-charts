import { expect, test, type Page } from '@playwright/test';
import { accountSnapshotFixture, connectedStatus } from './helpers/bridgeConnect';
import { openTradePanel } from './helpers/panel';
import { expectNoErrors, gotoWithStub, pushEvent, stubInvocations, windowCandles } from './helpers/tauriStub';

// Switching Algo Trading inside a live session is not a reconnect: the host only
// publishes another connected bridge-status with a different tradingEnabled. The
// chart keeps its window and the ticket drops the check the backend invalidated.

const heading = (page: Page) => page.locator('.chart-heading h1');

// The stub's own session account, so the status update keeps the same session.
const sessionAccount = accountSnapshotFixture();

/** A window for another symbol, which the staying session must still reject as stale. */
function pushForeignWindow(page: Page): Promise<void> {
  const payload = { symbol: 'GBPUSD', timeframe: 'M5', complete: true, candles: windowCandles(10) };
  return pushEvent(page, 'market-snapshot', payload);
}

test('switching Algo Trading keeps the chart, its window and its selection', async ({ page }) => {
  const collected = await gotoWithStub(page);
  await expect(heading(page)).toHaveText('EURUSD');
  // Let the handshake settle so the comparison below sees only what the permission change adds.
  await page.waitForTimeout(300);
  const commandsBefore = (await stubInvocations(page)).map((entry) => entry.cmd);

  await pushEvent(page, 'bridge-status', connectedStatus(sessionAccount, false));
  await pushEvent(page, 'bridge-status', connectedStatus(sessionAccount, true));
  await page.waitForTimeout(300);

  await expect(heading(page)).toHaveText('EURUSD');
  // No command of any name may request a window again; the whole list covers the market-data request.
  expect((await stubInvocations(page)).map((entry) => entry.cmd)).toEqual(commandsBefore);

  await pushForeignWindow(page);
  await page.waitForTimeout(300);
  await expect(heading(page)).toHaveText('EURUSD');
  expectNoErrors(collected);
});

test('switching Algo Trading off drops the reviewed order check', async ({ page }) => {
  const collected = await gotoWithStub(page);
  await openTradePanel(page);
  await page.locator('section.order-ticket .ticket-quote-side.buy').click();
  await page.getByLabel('Stop loss enabled').check();
  await page.getByLabel('Stop loss price').fill('1.0800');
  await page.getByRole('button', { name: 'Start creating order', exact: true }).click();
  const orderCheckCard = page.getByLabel('MT5 OrderCheck result');
  await expect(orderCheckCard).toBeVisible();
  await expect(page.locator('.ticket-cta.send')).toBeEnabled();

  await pushEvent(page, 'bridge-status', connectedStatus(sessionAccount, false));

  await expect(orderCheckCard).toHaveCount(0);
  await expect(page.getByText('Review order', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Start creating order', exact: true })).toBeVisible();
  expectNoErrors(collected);
});
