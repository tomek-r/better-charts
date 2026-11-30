import type { Page } from '@playwright/test';
import type { E2EHarnessMap } from '../harnessEntry';
import { installTauriStub, type TauriStubOptions } from './tauriStub';

export type HarnessWindow = Window & {
  __E2E_HARNESS__: E2EHarnessMap;
};

/**
 * Navigates to the lightweight E2E harness entry (`/e2e/harness.html`) served from the static
 * bundle without mounting `<App />` or Lightweight Charts. Pass `stubOptions` when the harness
 * exercises `@tauri-apps/api` calls or events.
 */
export async function gotoHarness(page: Page, stubOptions?: TauriStubOptions): Promise<void> {
  if (stubOptions !== undefined) {
    await installTauriStub(page, stubOptions);
  }
  await page.goto('/e2e/harness.html');
  await page.waitForFunction(() => Boolean((window as unknown as Partial<HarnessWindow>).__E2E_HARNESS__));
}
