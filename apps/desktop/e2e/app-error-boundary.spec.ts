import { expect, test } from '@playwright/test';
import { gotoWithStub, pushEvent } from './helpers/tauriStub';

// Notification.Message calls children.trimStart(), so a numeric message throws while rendering.
const NUMERIC_MESSAGE = 7;

test('a render error shows the error screen instead of a blank window', async ({ page }) => {
  await gotoWithStub(page);

  await pushEvent(page, 'bridge-status', {
    state: 'protocol_error',
    componentOutdated: true,
    message: NUMERIC_MESSAGE,
  });

  const alert = page.getByRole('alert');
  await expect(alert).toContainText('Better Charts has stopped');
  await expect(alert).toContainText('trimStart is not a function');
  await expect(page.locator('main.dashboard')).toHaveCount(0);

  await page.getByRole('button', { name: 'Reload' }).click();

  await expect(page.locator('main.dashboard')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Better Charts has stopped' })).toHaveCount(0);
});
