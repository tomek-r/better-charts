import { expect, test } from '@playwright/test';
import { gotoWithStub, pushEvent, setStubResponse, stubInvocations } from './helpers/tauriStub';

test('macOS tab bar leaves traffic-light inset, provides a drag region, and hides custom window buttons', async ({
  page,
}) => {
  await gotoWithStub(page, { platform: 'macos' });

  const bar = page.locator('.chart-tab-bar');
  await expect(bar).toBeVisible();
  await expect(bar).toHaveAttribute('data-tauri-drag-region', '');
  await expect(bar).toHaveCSS('padding-left', '78px');
  await expect(page.locator('.chart-tab-drag-spacer')).toHaveAttribute('data-tauri-drag-region', '');
  await expect(page.getByRole('button', { name: 'Minimize window' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Close window' })).toHaveCount(0);
});

for (const platform of ['windows', 'linux'] as const) {
  test(`${platform} tab bar renders custom window buttons that invoke Tauri window commands`, async ({ page }) => {
    await gotoWithStub(page, { platform });

    const minimize = page.getByRole('button', { name: 'Minimize window' });
    const maximize = page.getByRole('button', { name: 'Maximize window' });
    const close = page.getByRole('button', { name: 'Close window' });

    await expect(minimize).toBeVisible();
    await expect(maximize).toBeVisible();
    await expect(close).toBeVisible();

    await minimize.click();
    await maximize.click();
    await close.click();

    await expect
      .poll(async () => (await stubInvocations(page)).map((entry) => entry.cmd))
      .toEqual(
        expect.arrayContaining(['plugin:window|minimize', 'plugin:window|toggle_maximize', 'plugin:window|close']),
      );
  });
}

test('active tab has no top border, equal lone padding, and distinct bar background in both themes', async ({
  page,
}) => {
  await gotoWithStub(page, { platform: 'macos' });

  const bar = page.locator('.chart-tab-bar');
  const activeTab = page.locator('.chart-tab-shown');
  const activeElement = activeTab.locator('.chart-tab-element');

  await expect(activeTab).toHaveCSS('border-top-width', '0px');
  await expect(activeElement).toHaveCSS('padding-left', '16px');
  await expect(activeElement).toHaveCSS('padding-right', '16px');

  await activeElement.click();
  await expect(activeTab).toHaveCSS('box-shadow', 'none');
  await expect(activeElement).toHaveCSS('outline-style', 'none');

  const darkBarBg = await bar.evaluate((element) => getComputedStyle(element).backgroundColor);
  const darkTabBg = await activeTab.evaluate((element) => getComputedStyle(element).backgroundColor);
  expect(darkBarBg).not.toBe(darkTabBg);

  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'light';
  });

  const lightBarBg = await bar.evaluate((element) => getComputedStyle(element).backgroundColor);
  const lightTabBg = await activeTab.evaluate((element) => getComputedStyle(element).backgroundColor);
  expect(lightBarBg).not.toBe(lightTabBg);
});

test('macOS tab bar drops traffic-light inset in fullscreen and restores it after exiting fullscreen', async ({
  page,
}) => {
  await gotoWithStub(page, { platform: 'macos' });

  const bar = page.locator('.chart-tab-bar');
  await expect(bar).toHaveCSS('padding-left', '78px');

  // Enter fullscreen.
  await setStubResponse(page, 'plugin:window|is_fullscreen', true);
  await page.evaluate(() => {
    window.dispatchEvent(new Event('resize'));
  });
  await expect(bar).toHaveCSS('padding-left', '0px');

  // Simulate macOS exit animation: DOM resize fires while is_fullscreen is still true,
  // then fullscreen clears and tao emits tauri://resize without another DOM resize.
  await page.evaluate(() => {
    window.dispatchEvent(new Event('resize'));
  });
  await expect(bar).toHaveCSS('padding-left', '0px');

  await setStubResponse(page, 'plugin:window|is_fullscreen', false);
  await pushEvent(page, 'tauri://resize', { width: 1280, height: 800 });
  await expect(bar).toHaveCSS('padding-left', '78px');
});
