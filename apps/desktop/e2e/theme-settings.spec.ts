import { expect, test, type Locator, type Page } from '@playwright/test';
import { THEME_STORAGE_KEY } from '../src/shared/theme/appTheme';
import { darkPalette, lightPalette } from '../src/shared/theme/palette';
import { gotoWithStub, pushEvent, setStubResponse, stubInvocations } from './helpers/tauriStub';

async function openAppearanceTab(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'App settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'App settings' });
  await dialog.getByRole('button', { name: 'Appearance', exact: true }).click();
  return dialog;
}

async function expectAppliedTheme(page: Page, mode: 'dark' | 'light'): Promise<void> {
  const expected = mode === 'light' ? lightPalette : darkPalette;
  const html = page.locator('html');
  if (mode === 'light') {
    await expect(html).toHaveAttribute('data-theme', 'light');
  } else {
    await expect(html).not.toHaveAttribute('data-theme', /.*/);
  }
  const snapshot = await page.evaluate(() => {
    const style = getComputedStyle(document.documentElement);
    return {
      root: style.getPropertyValue('--color-root').trim(),
      surface: style.getPropertyValue('--color-surface').trim(),
    };
  });
  expect(snapshot).toEqual({
    root: expected.root,
    surface: expected.surface,
  });
}

/**
 * Asserts the app asked the host to set these native theme values, in any order, as the
 * `plugin:window|set_theme` invocations record them; `null` releases the native override.
 */
async function expectNativeThemeRequests(page: Page, expectedThemes: ReadonlyArray<string | null>): Promise<void> {
  await expect
    .poll(async () => (await stubInvocations(page)).filter((entry) => entry.cmd === 'plugin:window|set_theme'))
    .toEqual(
      expect.arrayContaining(
        expectedThemes.map((theme) => expect.objectContaining({ args: expect.objectContaining({ value: theme }) })),
      ),
    );
}

test('switches between dark and light themes live and persists across reload', async ({ page }) => {
  await gotoWithStub(page);
  await expectAppliedTheme(page, 'dark');

  const dialog = await openAppearanceTab(page);
  await expect(dialog.getByRole('radio', { name: 'Dark' })).toBeChecked();

  await dialog.getByRole('radio', { name: 'Light' }).click();
  await expectAppliedTheme(page, 'light');
  expect(await page.evaluate((key) => localStorage.getItem(key), THEME_STORAGE_KEY)).toBe('light');

  await page.reload();
  await expect(page.locator('main.dashboard')).toBeVisible();
  await expectAppliedTheme(page, 'light');

  const reopened = await openAppearanceTab(page);
  await expect(reopened.getByRole('radio', { name: 'Light' })).toBeChecked();

  await reopened.getByRole('radio', { name: 'Dark' }).click();
  await expectAppliedTheme(page, 'dark');
  expect(await page.evaluate((key) => localStorage.getItem(key), THEME_STORAGE_KEY)).toBe('dark');
  await expectNativeThemeRequests(page, ['light', 'dark']);
});

test('System theme option follows OS color-scheme changes', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await gotoWithStub(page);

  const dialog = await openAppearanceTab(page);
  await dialog.getByRole('radio', { name: 'System' }).click();

  await expectAppliedTheme(page, 'light');
  await expect(dialog.getByText('Currently light.')).toBeVisible();

  await page.emulateMedia({ colorScheme: 'dark' });
  await expectAppliedTheme(page, 'dark');
  await expect(dialog.getByText('Currently dark.')).toBeVisible();
});

test('System theme releases native override and follows Tauri native theme detection', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await gotoWithStub(page);
  await expectAppliedTheme(page, 'dark');
  await setStubResponse(page, 'plugin:window|theme', 'light');

  const dialog = await openAppearanceTab(page);
  await dialog.getByRole('radio', { name: 'System' }).click();

  await expectNativeThemeRequests(page, [null]);
  await expectAppliedTheme(page, 'light');
  await expect(dialog.getByText('Currently light.')).toBeVisible();

  await pushEvent(page, 'tauri://theme-changed', 'dark');
  await expectAppliedTheme(page, 'dark');
  await expect(dialog.getByText('Currently dark.')).toBeVisible();
});
