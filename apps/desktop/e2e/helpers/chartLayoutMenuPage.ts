import type { Locator, Page } from '@playwright/test';

/** The header button that opens the chart layout menu. */
export function layoutTrigger(page: Page): Locator {
  return page.getByRole('button', { name: 'Chart layout' });
}

/** The chart layout menu `layoutTrigger` opens. */
export function layoutMenu(page: Page): Locator {
  return page.getByRole('menu', { name: 'Chart layout' });
}
