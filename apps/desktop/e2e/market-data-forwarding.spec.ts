import { expect, test, type Page } from '@playwright/test';
import { gotoHarness, type HarnessWindow } from './helpers/harnessPage';
import { pushEvent } from './helpers/tauriStub';

/**
 * The market runtime forwards the profile events it accepted into the market data port
 * that chart tools read from. A run that has ended must publish nothing, so a late event
 * can never reach a tool that belongs to the next run.
 */

const profileWindow = { symbol: 'EURUSD', fromMs: 1, endMs: 2 };
const result = { ...profileWindow, complete: true, bins: [] };
/** A live result names the newest tick instant folded, past the window the request loaded, and its live window. */
const liveResult = { ...result, endMs: profileWindow.endMs + 1, liveKey: 'range-a' };
/** The entries one accepted outcome each of the four profile events forwards into the market data port. */
const forwardedProfileEntries = ['profile:EURUSD', 'live:EURUSD', 'cancelled:EURUSD', 'error:EURUSD'];

/** Starts forwarding in the page for `chartId`, or for the one chart when it names none. */
async function startForwarding(page: Page, chartId?: string): Promise<() => Promise<string[]>> {
  await gotoHarness(page, {});
  await page.evaluate(async (forwardingChartId) => {
    const { startMarketDataForwarding } = await (
      window as unknown as HarnessWindow
    ).__E2E_HARNESS__.marketDataForwarding();
    (globalThis as Record<string, unknown>).forwarding = await startMarketDataForwarding(forwardingChartId);
  }, chartId);
  const readReceived = () =>
    page.evaluate(() => ((globalThis as Record<string, unknown>).forwarding as { received: string[] }).received);
  return readReceived;
}

/**
 * Pushes one profile event per outcome a run accepts: its result, its live result, its cancelled
 * window and its error, whose `errorMessage` tells the runs apart.
 */
async function pushAcceptedProfileEvents(page: Page, errorMessage: string): Promise<void> {
  await pushEvent(page, 'tick-profile', result);
  await pushEvent(page, 'tick-profile-live', liveResult);
  await pushEvent(page, 'tick-profile-cancelled', profileWindow);
  await pushEvent(page, 'tick-profile-error', { ...profileWindow, message: errorMessage });
}

test('profile events are forwarded while the run is live and dropped once it is disposed', async ({ page }) => {
  const received = await startForwarding(page);

  await pushAcceptedProfileEvents(page, 'boom');
  expect(await received()).toEqual(forwardedProfileEntries);

  await page.evaluate(() => ((globalThis as Record<string, unknown>).forwarding as { endRun(): void }).endRun());
  await pushAcceptedProfileEvents(page, 'late');
  expect(await received()).toEqual(forwardedProfileEntries);
});

test('forwarding started for one chart drops the profile events another chart names', async ({ page }) => {
  const received = await startForwarding(page, 'chart-a');

  await pushEvent(page, 'tick-profile', { ...result, chartId: 'chart-b' });
  await pushEvent(page, 'tick-profile', { ...result, chartId: 'chart-a' });

  expect(await received()).toEqual(['profile:EURUSD']);
});
