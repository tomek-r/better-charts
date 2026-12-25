import { expect, test } from '@playwright/test';
import { gotoHarness, type HarnessWindow } from './helpers/harnessPage';

/**
 * The pure parts of the shared bridge part: the startup handshake every chart waits for, the stores
 * one shared part hands to every chart, and the shared events that decide which account owns the data.
 */

test('the first startup settle decides and a second settle changes nothing', async ({ page }) => {
  await gotoHarness(page, {});
  const answers = await page.evaluate(async () => {
    const sharedBridge = await (window as unknown as HarnessWindow).__E2E_HARNESS__.sharedBridge();
    return sharedBridge.readStartupAnswers([true, false]);
  });
  expect(answers).toEqual([true, true]);
});

test('a startup that settled unavailable answers a later waiter the same', async ({ page }) => {
  await gotoHarness(page, {});
  const answers = await page.evaluate(async () => {
    const sharedBridge = await (window as unknown as HarnessWindow).__E2E_HARNESS__.sharedBridge();
    return sharedBridge.readStartupAnswers([false, true]);
  });
  expect(answers).toEqual([false, false]);
});

test('startup settled available hands both joined charts their state before settle returns', async ({ page }) => {
  await gotoHarness(page, {});
  const handOvers = await page.evaluate(async () => {
    const sharedBridge = await (window as unknown as HarnessWindow).__E2E_HARNESS__.sharedBridge();
    return sharedBridge.readStartupHandOvers();
  });
  expect(handOvers).toEqual({ handedAtSettle: 2, handed: ['first:EURUSD', 'second:NAS100'] });
});

test('a chart that joins after startup settled still gets its state', async ({ page }) => {
  await gotoHarness(page, {});
  const handed = await page.evaluate(async () => {
    const sharedBridge = await (window as unknown as HarnessWindow).__E2E_HARNESS__.sharedBridge();
    return sharedBridge.readLateJoinHandOver();
  });
  expect(handed).toEqual(['NAS100']);
});

test('a failed read neither holds up the joined reads nor gets a state', async ({ page }) => {
  await gotoHarness(page, {});
  const handed = await page.evaluate(async () => {
    const sharedBridge = await (window as unknown as HarnessWindow).__E2E_HARNESS__.sharedBridge();
    return sharedBridge.readFailedReadHandOver();
  });
  expect(handed).toEqual(['EURUSD']);
});

test('a startup that settled unavailable hands no chart its state', async ({ page }) => {
  await gotoHarness(page, {});
  const handed = await page.evaluate(async () => {
    const sharedBridge = await (window as unknown as HarnessWindow).__E2E_HARNESS__.sharedBridge();
    return sharedBridge.readUnavailableHandOver();
  });
  expect(handed).toEqual([]);
});

test('a chart that left before startup settled is not handed its state', async ({ page }) => {
  await gotoHarness(page, {});
  const handed = await page.evaluate(async () => {
    const sharedBridge = await (window as unknown as HarnessWindow).__E2E_HARNESS__.sharedBridge();
    return sharedBridge.readLeftChartHandOver();
  });
  expect(handed).toEqual(['NAS100']);
});

test('two charts on one shared part share the account but not their market or quote', async ({ page }) => {
  await gotoHarness(page, {});
  const isolation = await page.evaluate(async () => {
    const sharedBridge = await (window as unknown as HarnessWindow).__E2E_HARNESS__.sharedBridge();
    return sharedBridge.readSessionStoreIsolation();
  });
  expect(isolation).toEqual({
    firstAccount: '001234',
    secondAccount: '001234',
    firstSymbol: 'EURUSD',
    secondSymbol: 'GBPUSD',
    firstBid: '1.0852',
    secondBid: '1.0856',
  });
});

test('a portfolio of another account is ignored', async ({ page }) => {
  await gotoHarness(page, {});
  const ownership = await page.evaluate(async () => {
    const sharedBridge = await (window as unknown as HarnessWindow).__E2E_HARNESS__.sharedBridge();
    return sharedBridge.readPortfolioOwnership();
  });
  expect(ownership).toEqual({ foreignPortfolioMs: null, ownPortfolioMs: 1000 });
});

test('a disconnect clears the portfolio and both account refs', async ({ page }) => {
  await gotoHarness(page, {});
  const clearing = await page.evaluate(async () => {
    const sharedBridge = await (window as unknown as HarnessWindow).__E2E_HARNESS__.sharedBridge();
    return sharedBridge.readDisconnectClearing();
  });
  expect(clearing).toEqual({
    connected: { portfolioMs: 1000, accountLogin: '001234', brokerServer: 'Broker-Demo' },
    disconnected: { portfolioMs: null, accountLogin: null, brokerServer: null },
  });
});

test('an unchanged account keeps the object the shared store holds', async ({ page }) => {
  await gotoHarness(page, {});
  const storage = await page.evaluate(async () => {
    const sharedBridge = await (window as unknown as HarnessWindow).__E2E_HARNESS__.sharedBridge();
    return sharedBridge.readUnchangedAccountStorage();
  });
  expect(storage).toEqual({ sameAccountObject: true, accountLogin: '001234' });
});
