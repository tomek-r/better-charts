import { expect, test } from '@playwright/test';
import { gotoWithStub } from './helpers/tauriStub';

const BUNDLED_FONT = 'Inter Variable';

test('the app draws its text in the font it ships, also on a system without Inter', async ({ page }) => {
  await gotoWithStub(page);
  await expect(page.locator('.chart-frame canvas').first()).toBeVisible();

  const fontFamily = await page.evaluate(() => getComputedStyle(document.documentElement).fontFamily);
  expect(fontFamily.startsWith(`"${BUNDLED_FONT}"`)).toBe(true);

  const loadedFonts = await page.evaluate(() =>
    [...document.fonts].filter((font) => font.status === 'loaded').map((font) => font.family.replaceAll('"', '')),
  );
  expect(loadedFonts).toContain(BUNDLED_FONT);
});

test('the app opens when the bundled font cannot be loaded', async ({ page }) => {
  await page.route('**/*.woff2', (route) => route.abort());
  await gotoWithStub(page);

  await expect(page.locator('.chart-frame canvas').first()).toBeVisible();
});
