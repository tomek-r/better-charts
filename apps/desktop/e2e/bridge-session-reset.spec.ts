import { expect, test, type Page } from '@playwright/test';
import { accountSnapshotFixture, connectedStatus } from './helpers/bridgeConnect';
import { openTradePanel } from './helpers/panel';
import { gotoWithStub, pushEvent, waitForBridgeListeners, windowCandles } from './helpers/tauriStub';

// A bridge-status event that keeps the connected session (same terminal,
// account and server) leaves the selection on screen, so a window for another
// symbol is still a stale answer. A disconnect or a different identity starts a
// new session, whose first window is accepted whatever it is.

const heading = (page: Page) => page.locator('.chart-heading h1');

const pushForeignWindow = (page: Page) =>
  pushEvent(page, 'market-snapshot', {
    symbol: 'GBPUSD',
    timeframe: 'M5',
    complete: true,
    candles: windowCandles(10),
  });

test('a status update of the same session keeps the selection and rejects a window for another symbol', async ({
  page,
}) => {
  await gotoWithStub(page);
  await expect(heading(page)).toHaveText('EURUSD');

  await pushEvent(page, 'bridge-status', connectedStatus(accountSnapshotFixture()));
  await pushForeignWindow(page);

  await page.waitForTimeout(300);
  await expect(heading(page)).toHaveText('EURUSD');
});

test('a disconnect followed by the same identity starts a new session that accepts any first window', async ({
  page,
}) => {
  await gotoWithStub(page);
  await expect(heading(page)).toHaveText('EURUSD');

  await pushEvent(page, 'bridge-status', { state: 'disconnected', message: 'MT5 exited' });
  await pushEvent(page, 'bridge-status', connectedStatus(accountSnapshotFixture()));
  await pushForeignWindow(page);

  await expect(heading(page)).toHaveText('GBPUSD');
});

test('a different account identity starts a new session that accepts any first window', async ({ page }) => {
  await gotoWithStub(page);
  await expect(heading(page)).toHaveText('EURUSD');

  await pushEvent(page, 'bridge-status', connectedStatus(accountSnapshotFixture({ accountLogin: '50999999' })));
  await pushForeignWindow(page);

  await expect(heading(page)).toHaveText('GBPUSD');
});

// A login alone is shared by different brokers, so a portfolio snapshot is bound
// to the account AND the server it was captured for, and never outlives its session.
test('disconnect clears portfolio and portfolio snapshots from another broker server are ignored', async ({ page }) => {
  await gotoWithStub(page);
  await openTradePanel(page);
  await waitForBridgeListeners(page);
  // A snapshot is bound to the session's own account, so that account has to be on screen first: its
  // balance only reads in the account currency once the account snapshot has landed.
  await expect(page.locator('.portfolio-account-row dd').first()).toContainText('USD');
  const rows = page.locator('.portfolio-row');
  const snapshotOf = (brokerServer: string, position: Record<string, unknown>) => ({
    accountLogin: '50123456',
    brokerServer,
    capturedAtMs: 1700000000000,
    positions: [position],
    orders: [],
  });
  const eurusdPosition = {
    positionId: 'pos-1',
    ticket: '101',
    symbol: 'EURUSD',
    side: 'buy',
    volume: '0.10',
    priceOpen: '1.08500',
    priceCurrent: '1.08600',
    profit: '10.00',
    swap: '0.00',
    timeMs: 1700000000000,
    magic: '0',
  };

  await pushEvent(page, 'portfolio-snapshot', snapshotOf('Broker-Demo', eurusdPosition));
  await expect(rows.filter({ hasText: 'EURUSD' })).toHaveCount(1);

  const gbpusdPosition = { ...eurusdPosition, positionId: 'pos-foreign', ticket: '102', symbol: 'GBPUSD' };
  await pushEvent(page, 'portfolio-snapshot', snapshotOf('Foreign-Broker', gbpusdPosition));
  await page.waitForTimeout(300);
  await expect(rows.filter({ hasText: 'GBPUSD' })).toHaveCount(0);
  await expect(rows.filter({ hasText: 'EURUSD' })).toHaveCount(1);

  await pushEvent(page, 'bridge-status', { state: 'disconnected', message: 'MT5 exited' });
  await expect(rows.filter({ hasText: 'EURUSD' })).toHaveCount(0);
});
