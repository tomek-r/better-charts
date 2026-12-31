import { expect, type Locator, type Page } from '@playwright/test';
import { closePositionVolume } from './tauriStub';

/** The rows the partial-close menu offers a 0.10-lot position: 25% / 50% / 75% of it, then the custom row. */
const PRESET_ROWS_FOR_TENTH_LOT = [
  'Close 25%0.02 units',
  'Close 50%0.05 units',
  'Close 75%0.07 units',
  'Custom volume…',
];

/** Asserts the partial-close menu lists the rows a 0.10-lot position offers, in order. */
export async function expectPresetMenuForTenthLot(rows: Locator): Promise<void> {
  await expect(rows).toHaveText(PRESET_ROWS_FOR_TENTH_LOT);
}

/** Confirms a custom volume popover and asserts the app sent the plain decimal volume it showed. */
export async function confirmCustomVolumeClose(page: Page, popover: Locator, sentVolume: number): Promise<void> {
  await popover.getByRole('button', { name: 'Close', exact: true }).click();
  const sent = await closePositionVolume(page);
  expect(sent).toMatch(/^\d+(\.\d+)?$/);
  expect(Number(sent)).toBe(sentVolume);
}
