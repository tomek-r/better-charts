import { expect, test, type Locator, type Page } from '@playwright/test';
import { gotoWithStub, stubInvocations } from './helpers/tauriStub';

const SIZE_LINE = '.settings-stored-ticks-size';
const CLEAR_BUTTON_NAME = 'Clear stored ticks';
const HOST_FAILURE = 'Stored ticks are unavailable';
const SAMPLE_STORED_BYTES = 12_900_000;
const SAMPLE_STORED_LABEL = 'Size: 12.3 MB';
const ZERO_STORED_BYTES = 0;
const EMPTY_STORED_LABEL = 'Size: 0 MB';
const ONE_STORED_BYTE = 1;
const ONE_BYTE_LABEL = 'Size: Less than 0.1 MB';
const ONE_AND_A_HALF_GIB_BYTES = 1_610_612_736;
const ONE_AND_A_HALF_GIB_LABEL = 'Size: 1.5 GB';
const UNAVAILABLE_STORED_LABEL = 'Size: unavailable';

const SIZE_CASES = [
  { bytes: ZERO_STORED_BYTES, label: EMPTY_STORED_LABEL },
  { bytes: ONE_STORED_BYTE, label: ONE_BYTE_LABEL },
  { bytes: ONE_AND_A_HALF_GIB_BYTES, label: ONE_AND_A_HALF_GIB_LABEL },
];

type StoredTicksDialog = { dialog: Locator; sizeLine: Locator; clearButton: Locator };

async function showStoredTicks(page: Page): Promise<StoredTicksDialog> {
  await page.getByRole('button', { name: 'App settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'App settings' });
  await expect(dialog).toBeVisible();
  return {
    dialog,
    sizeLine: dialog.locator(SIZE_LINE),
    clearButton: dialog.getByRole('button', { name: CLEAR_BUTTON_NAME, exact: true }),
  };
}

async function openStoredTicks(page: Page, bytes: number): Promise<StoredTicksDialog> {
  await gotoWithStub(page, { responses: { get_tick_store_size: bytes } });
  return showStoredTicks(page);
}

async function clearStoredTicks(storedTicks: StoredTicksDialog): Promise<void> {
  await expect(storedTicks.clearButton).toHaveAttribute('aria-disabled', 'false');
  await storedTicks.clearButton.click();
  await expect(storedTicks.sizeLine).toHaveText(EMPTY_STORED_LABEL);
}

async function rejectCommand(page: Page, command: string): Promise<void> {
  await page.evaluate(
    ({ namedCommand, reason }) => {
      const internals = (
        window as unknown as {
          __TAURI_INTERNALS__: { invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> };
        }
      ).__TAURI_INTERNALS__;
      const original = internals.invoke;
      internals.invoke = (cmd, args) => (cmd === namedCommand ? Promise.reject(reason) : original(cmd, args));
    },
    { namedCommand: command, reason: HOST_FAILURE },
  );
}

test('the stored ticks size shows in MB', async ({ page }) => {
  const { sizeLine } = await openStoredTicks(page, SAMPLE_STORED_BYTES);
  await expect(sizeLine).toHaveText(SAMPLE_STORED_LABEL);
});

for (const { bytes, label } of SIZE_CASES) {
  test(`the stored ticks size formats ${bytes} bytes as ${label}`, async ({ page }) => {
    const { sizeLine } = await openStoredTicks(page, bytes);
    await expect(sizeLine).toHaveText(label);
  });
}

test('Clear stored ticks clears once, shows 0 MB, disables the button and keeps focus', async ({ page }) => {
  const storedTicks = await openStoredTicks(page, SAMPLE_STORED_BYTES);
  await expect(storedTicks.sizeLine).toHaveText(SAMPLE_STORED_LABEL);
  await clearStoredTicks(storedTicks);
  await expect(storedTicks.clearButton).toHaveAttribute('aria-disabled', 'true');
  await expect(storedTicks.clearButton).toBeFocused();
  const clears = (await stubInvocations(page)).filter(({ cmd }) => cmd === 'clear_tick_store');
  expect(clears).toHaveLength(1);
});

test('an empty store sends no clear request when its disabled button is clicked', async ({ page }) => {
  const storedTicks = await openStoredTicks(page, ZERO_STORED_BYTES);
  await expect(storedTicks.sizeLine).toHaveText(EMPTY_STORED_LABEL);
  await storedTicks.clearButton.click({ force: true });
  const clears = (await stubInvocations(page)).filter(({ cmd }) => cmd === 'clear_tick_store');
  expect(clears).toHaveLength(0);
});

test('a failed size read shows the host reason and unavailable size', async ({ page }) => {
  await gotoWithStub(page, { responses: { get_tick_store_size: SAMPLE_STORED_BYTES } });
  await rejectCommand(page, 'get_tick_store_size');
  const { sizeLine } = await showStoredTicks(page);
  await expect(sizeLine).toHaveText(UNAVAILABLE_STORED_LABEL);
  await expect(page.getByRole('alert')).toContainText(HOST_FAILURE);
});

test('a failed clear shows the host reason, keeps the size and enables the button', async ({ page }) => {
  await gotoWithStub(page, { responses: { get_tick_store_size: SAMPLE_STORED_BYTES } });
  await rejectCommand(page, 'clear_tick_store');
  const { sizeLine, clearButton } = await showStoredTicks(page);
  await expect(sizeLine).toHaveText(SAMPLE_STORED_LABEL);
  await clearButton.click();
  await expect(page.getByRole('alert')).toContainText(HOST_FAILURE);
  await expect(sizeLine).toHaveText(SAMPLE_STORED_LABEL);
  await expect(clearButton).toHaveAttribute('aria-disabled', 'false');
});

test('clearing stored ticks saves no app setting', async ({ page }) => {
  const storedTicks = await openStoredTicks(page, SAMPLE_STORED_BYTES);
  await clearStoredTicks(storedTicks);
  const invocations = await stubInvocations(page);
  expect(invocations.some(({ cmd }) => cmd === 'save_app_settings')).toBe(false);
});
