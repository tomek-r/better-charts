import { expect, type Locator, type Page } from '@playwright/test';

/** The header button that opens the chart layout menu. */
export function layoutTrigger(page: Page): Locator {
  return page.getByRole('button', { name: 'Chart layout' });
}

/** The chart layout menu `layoutTrigger` opens. */
export function layoutMenu(page: Page): Locator {
  return page.getByRole('menu', { name: 'Chart layout' });
}

/** The checkbox the layout menu shows for the sync switch `label`, such as Symbol or Crosshair. */
export function syncSwitch(page: Page, label: string): Locator {
  return page.getByRole('menuitemcheckbox', { name: label, exact: true });
}

/** Opens the chart layout menu and waits until it shows. */
export async function openLayoutMenu(page: Page): Promise<void> {
  await layoutTrigger(page).click();
  await expect(layoutMenu(page)).toBeVisible();
}
