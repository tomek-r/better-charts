import { expect, test } from '@playwright/test';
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

test('profile events are forwarded while the run is live and dropped once it is disposed', async ({ page }) => {
  await gotoHarness(page, {});
  await page.evaluate(async () => {
    const { startMarketDataForwarding } = await (
      window as unknown as HarnessWindow
    ).__E2E_HARNESS__.marketDataForwarding();
    (globalThis as Record<string, unknown>).forwarding = await startMarketDataForwarding();
  });
  const received = () =>
    page.evaluate(() => ((globalThis as Record<string, unknown>).forwarding as { received: string[] }).received);

  await pushEvent(page, 'tick-profile', result);
  await pushEvent(page, 'tick-profile-live', liveResult);
  await pushEvent(page, 'tick-profile-cancelled', profileWindow);
  await pushEvent(page, 'tick-profile-error', { ...profileWindow, message: 'boom' });
  expect(await received()).toEqual(['profile:EURUSD', 'live:EURUSD', 'cancelled:EURUSD', 'error:EURUSD']);

  await page.evaluate(() => ((globalThis as Record<string, unknown>).forwarding as { endRun(): void }).endRun());
  await pushEvent(page, 'tick-profile', result);
  await pushEvent(page, 'tick-profile-live', liveResult);
  await pushEvent(page, 'tick-profile-cancelled', profileWindow);
  await pushEvent(page, 'tick-profile-error', { ...profileWindow, message: 'late' });
  expect(await received()).toEqual(['profile:EURUSD', 'live:EURUSD', 'cancelled:EURUSD', 'error:EURUSD']);
});
