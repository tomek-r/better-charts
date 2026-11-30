import type { Page } from '@playwright/test';
import type { SettingValues } from '../../src/features/chart/engine/settings/settingInputs';
import type { SettingsSchema } from '../../src/features/chart/engine/settings/settingsSchema';
import { gotoHarness, type HarnessWindow } from './harnessPage';

/** Page-side steps shared by the drawing settings specs; the form itself is mounted by the harness module. */

/**
 * Loads the lightweight harness page and mounts the bare settings form. Without a declaration the form
 * holds one input of every kind; `overrides` replaces the starting draft.
 */
export async function mountSettingsForm(
  page: Page,
  settings?: SettingsSchema,
  overrides: SettingValues = {},
): Promise<void> {
  await gotoHarness(page);
  await page.evaluate(
    async ({ declared, initialValues }) => {
      const harness = await (window as unknown as HarnessWindow).__E2E_HARNESS__.drawingSettings();
      harness.mountSettingsFormHarness(declared, initialValues);
    },
    { declared: settings, initialValues: overrides },
  );
}

/** Opens the drop-down a field's label names and picks the option with that text, as a user would. */
export async function chooseOption(page: Page, fieldLabel: string, optionText: string): Promise<void> {
  await page.getByLabel(fieldLabel, { exact: true }).click();
  await page.getByRole('option', { name: optionText, exact: true }).click();
}

/** How many times the form's Cancel button was pressed. */
export async function cancelCount(page: Page): Promise<number> {
  return page.evaluate(
    () => (window as unknown as { __drawingSettings: { cancels: number } }).__drawingSettings.cancels,
  );
}

/** Every draft the form saved, oldest first. */
export async function savedValues(page: Page): Promise<SettingValues[]> {
  return page.evaluate(
    () => (window as unknown as { __drawingSettings: { saves: SettingValues[] } }).__drawingSettings.saves,
  );
}
