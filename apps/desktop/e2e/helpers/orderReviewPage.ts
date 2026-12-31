import { expect, type Page } from '@playwright/test';
import { wasInvoked } from './tauriStub';

/** Fills the staged money-sizing draft so a current risk preview becomes valid.
 * Entry is seeded deterministically from the stub quote (1.0850 ask) — the
 * market ticket's price row is disabled, mirroring TradingView. */
export async function fillRiskDraft(page: Page) {
  // Stage first (owner flow: the CTA is enabled only for a staged order).
  await page.locator('section.order-ticket .ticket-quote-side.buy').click();
  // Anchor on the connected bridge: the top-bar Demo badge needs the account snapshot.
  await expect(page.locator('.topbar-actions .account-badge')).toHaveText(/^50123456 Demo$/);
  // Market order: price row disabled, entry follows the quote.
  const priceInput = page
    .locator('.ticket-row')
    .filter({ has: page.locator('[aria-label="Order price"]') })
    .locator('[aria-label="Order price"]');
  await expect(priceInput).toBeDisabled();
  await expect(priceInput).toHaveValue('1.0850');
  // Changing sizing mode clears the draft. Enter the chosen stop before the
  // budget so the first preview uses that price rather than a seeded default.
  await page.locator('.ticket-menu-trigger').click();
  await page.getByRole('menuitemradio', { name: 'Risk, USD' }).click();
  await expect(page.locator('.ticket-mode-indicator')).toContainText('Risk, USD');
  await expect(page.getByLabel('Stop loss enabled')).not.toBeChecked();
  await page.getByLabel('Stop loss enabled').check();
  await page.getByLabel('Stop loss price').fill('1.0800');
  await page.getByLabel('Risk amount').fill('25');
  await expect
    .poll(async () => (await wasInvoked(page, 'request_risk_preview'))?.args)
    .toMatchObject({ stopLoss: '1.0800', riskAmount: '25' });
}

/** Runs the ticket CTA to start the order review and waits for its OrderCheck result. */
export async function startOrderReview(page: Page) {
  const cta = page.locator('.ticket-cta');
  await expect(cta).toBeEnabled();
  await cta.click();
  await expect(page.locator('.order-check-result')).toBeVisible();
}

/**
 * Draft → accepted OrderCheck: fills the ticket, waits for the reactive
 * risk-preview result, runs "Start creating order" (review stage) and waits
 * for Passed.
 */
export async function completeOrderCheck(page: Page) {
  await fillRiskDraft(page);
  await startOrderReview(page);
  await expect(
    page.locator('.order-check-grid > div').filter({ has: page.getByText('Units', { exact: true }) }),
  ).toHaveText('Units0.10');
  await expect(page.locator('.order-check-grid')).toBeVisible();
  // The draft id only pairs the check with its request; traders see when it ran.
  await expect(page.locator('.order-check-time')).toHaveText(/^Checked [^·]+$/);
  expect((await wasInvoked(page, 'request_order_check'))?.args).toMatchObject({ volume: '0.10' });
}
