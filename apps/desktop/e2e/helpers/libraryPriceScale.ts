import { expect, type Page } from '@playwright/test';

/** How far inside the right edge of the chart host the pointer rests to reveal the price-scale toggles. */
const PRICE_AXIS_INSET_PX = 20;
const PRICE_SCALE_GROUP = 'Price scale';
const AUTO_SCALE_BUTTON = /^Auto scale/;
const REVEALED_ROW = /price-scale-controls-revealed/;

/** The price scale as the library holds it, read back through the DEV test hook. */
export function libraryPriceScale(page: Page) {
  return page.evaluate(() => window.__chartTest!.priceScale());
}

/** Moves the pointer onto the right price axis, which reveals the price scale's A and L toggles. */
export async function hoverPriceAxis(page: Page): Promise<void> {
  const host = (await page.locator('.chart-host').boundingBox())!;
  await page.mouse.move(host.x + host.width - PRICE_AXIS_INSET_PX, host.y + host.height / 2);
}

/**
 * Holds the price scale by hand, as a drag on the axis does: rests the pointer on the right price axis at
 * half the price pane's height to reveal the toggles, presses `A` while it is on, and waits for the library
 * to report the scale no longer following the data.
 */
export async function holdPriceScale(page: Page): Promise<void> {
  const host = (await page.locator('.chart-host').boundingBox())!;
  const { paneHeight } = await libraryPriceScale(page);
  await page.mouse.move(host.x + host.width - PRICE_AXIS_INSET_PX, host.y + paneHeight / 2);
  const row = page.getByRole('group', { name: PRICE_SCALE_GROUP, exact: true });
  await expect(row).toHaveClass(REVEALED_ROW);
  const autoButton = row.getByRole('button', { name: AUTO_SCALE_BUTTON });
  const pressed = await autoButton.getAttribute('aria-pressed');
  if (pressed === 'true') {
    await autoButton.click();
  }
  await expect.poll(async () => (await libraryPriceScale(page)).autoScale).toBe(false);
}
