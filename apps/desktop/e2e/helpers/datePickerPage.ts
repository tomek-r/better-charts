import type { Locator, Page } from '@playwright/test';

/** Reads the values the field's owner has been handed so far, which the harness keeps on the window. */
export function readPickerValues(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __datePickerValues: string[] }).__datePickerValues);
}

/** The field a `label` names exactly, so a toggle whose name merely holds that word does not answer as well. */
export function labelledField(page: Page, label: string): Locator {
  return page.getByLabel(label, { exact: true });
}
