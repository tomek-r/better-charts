import { expect, test, type Locator, type Page } from '@playwright/test';
import { gotoWithStub, stubInvocations } from './helpers/tauriStub';

const SIZE_LINE = '.settings-stored-ticks-size';
const BROKER_LIST_NAME = 'Stored ticks by broker';
const CLEAR_ALL_BUTTON_NAME = 'Clear all stored ticks';
const HOST_FAILURE = 'Stored ticks are unavailable';
const STORED_BROKER = 'Broker-Demo';
const SECOND_STORED_BROKER = 'Broker-Second';
const SAMPLE_STORED_BYTES = 12_900_000;
const SAMPLE_STORED_LABEL = 'Size: 12.3 MB';
const ZERO_STORED_BYTES = 0;
const EMPTY_STORED_LABEL = 'Size: 0 MB';
const ONE_STORED_BYTE = 1;
const ONE_BYTE_LABEL = 'Size: Less than 0.1 MB';
const ONE_AND_A_HALF_GIB_BYTES = 1_610_612_736;
const ONE_AND_A_HALF_GIB_LABEL = 'Size: 1.5 GB';
const UNAVAILABLE_STORED_LABEL = 'Size: unavailable';
const FIRST_BROKER_BYTES = 4_194_304;
const FIRST_BROKER_LABEL = '4.0 MB';
const FIRST_BROKER_SUM_LABEL = 'Size: 4.0 MB';
const SECOND_BROKER_BYTES = 2_097_152;
const SECOND_BROKER_LABEL = '2.0 MB';
const BOTH_BROKERS_LABEL = 'Size: 6.0 MB';
const LIMIT_FIELD_LABEL = 'Maximum size (GB)';
const NO_LIMIT_PLACEHOLDER = 'No limit';
const APPLY_BUTTON_NAME = 'Apply';
/** 4 MiB written in the GB the field takes: the size of the first broker, typed as text. */
const LIMIT_GB_TEXT = '0.00390625';
const LIMIT_BYTES = FIRST_BROKER_BYTES;
const LIMITED_SIZE_LABEL = FIRST_BROKER_SUM_LABEL;
const INVALID_LIMIT_TEXT = 'abc';
const INVALID_LIMIT_HINT = 'Enter a size above 0, or leave it empty for no limit.';

type StoredTicksBroker = { readonly server: string; readonly bytes: number };

const SAMPLE_STORED_BROKERS: readonly StoredTicksBroker[] = [{ server: STORED_BROKER, bytes: SAMPLE_STORED_BYTES }];
const BOTH_STORED_BROKERS: readonly StoredTicksBroker[] = [
  { server: STORED_BROKER, bytes: FIRST_BROKER_BYTES },
  { server: SECOND_STORED_BROKER, bytes: SECOND_BROKER_BYTES },
];

const SIZE_CASES = [
  { bytes: ZERO_STORED_BYTES, label: EMPTY_STORED_LABEL },
  { bytes: ONE_STORED_BYTE, label: ONE_BYTE_LABEL },
  { bytes: ONE_AND_A_HALF_GIB_BYTES, label: ONE_AND_A_HALF_GIB_LABEL },
];

function storedBroker(bytes: number): StoredTicksBroker {
  return { server: STORED_BROKER, bytes };
}

type StoredTicksDialog = {
  dialog: Locator;
  sizeLine: Locator;
  clearAllButton: Locator;
  brokerList: Locator;
  limitInput: Locator;
  applyLimitButton: Locator;
};

async function showStoredTicks(page: Page): Promise<StoredTicksDialog> {
  await page.getByRole('button', { name: 'App settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'App settings' });
  await expect(dialog).toBeVisible();
  const limitRow = dialog.locator('.settings-stored-ticks-limit');
  return {
    dialog,
    sizeLine: dialog.locator(SIZE_LINE),
    clearAllButton: dialog.getByRole('button', { name: CLEAR_ALL_BUTTON_NAME, exact: true }),
    brokerList: dialog.getByRole('list', { name: BROKER_LIST_NAME }),
    limitInput: dialog.getByLabel(LIMIT_FIELD_LABEL, { exact: true }),
    applyLimitButton: limitRow.getByRole('button', { name: APPLY_BUTTON_NAME, exact: true }),
  };
}

async function openStoredTicks(page: Page, brokers: readonly StoredTicksBroker[]): Promise<StoredTicksDialog> {
  await gotoWithStub(page, { responses: { get_tick_store_brokers: brokers } });
  return showStoredTicks(page);
}

async function clearStoredTicks(storedTicks: StoredTicksDialog): Promise<void> {
  await expect(storedTicks.clearAllButton).toHaveAttribute('aria-disabled', 'false');
  await storedTicks.clearAllButton.click();
  await expect(storedTicks.sizeLine).toHaveText(EMPTY_STORED_LABEL);
}

function brokerClearButton(dialog: Locator, server: string): Locator {
  return dialog.getByRole('button', { name: `Clear stored ticks of ${server}`, exact: true });
}

function brokerRow(list: Locator, server: string): Locator {
  return list.getByRole('listitem').filter({ hasText: server });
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

async function openStoredTicksWithRejection(
  page: Page,
  brokers: readonly StoredTicksBroker[],
  command: string,
): Promise<StoredTicksDialog> {
  await gotoWithStub(page, { responses: { get_tick_store_brokers: brokers } });
  await rejectCommand(page, command);
  return showStoredTicks(page);
}

async function enterStoredTicksLimit(storedTicks: StoredTicksDialog, limitText: string): Promise<void> {
  await storedTicks.limitInput.fill(limitText);
  await storedTicks.applyLimitButton.click();
}

test('the stored ticks size shows in MB', async ({ page }) => {
  const { sizeLine } = await openStoredTicks(page, SAMPLE_STORED_BROKERS);
  await expect(sizeLine).toHaveText(SAMPLE_STORED_LABEL);
});

for (const { bytes, label } of SIZE_CASES) {
  test(`the stored ticks size formats ${bytes} bytes as ${label}`, async ({ page }) => {
    const { sizeLine } = await openStoredTicks(page, [storedBroker(bytes)]);
    await expect(sizeLine).toHaveText(label);
  });
}

test('two brokers are listed with their own sizes and the summed size line', async ({ page }) => {
  const storedTicks = await openStoredTicks(page, BOTH_STORED_BROKERS);
  await expect(storedTicks.sizeLine).toHaveText(BOTH_BROKERS_LABEL);
  await expect(storedTicks.brokerList.getByRole('listitem')).toHaveCount(2);
  await expect(brokerRow(storedTicks.brokerList, STORED_BROKER)).toContainText(FIRST_BROKER_LABEL);
  await expect(brokerRow(storedTicks.brokerList, SECOND_STORED_BROKER)).toContainText(SECOND_BROKER_LABEL);
  await expect(brokerClearButton(storedTicks.dialog, STORED_BROKER)).toHaveText('Clear');
  await expect(brokerClearButton(storedTicks.dialog, SECOND_STORED_BROKER)).toHaveText('Clear');
});

test('Clear all stored ticks clears once, shows 0 MB, disables the button and keeps focus', async ({ page }) => {
  const storedTicks = await openStoredTicks(page, SAMPLE_STORED_BROKERS);
  await expect(storedTicks.sizeLine).toHaveText(SAMPLE_STORED_LABEL);
  await clearStoredTicks(storedTicks);
  await expect(storedTicks.clearAllButton).toHaveAttribute('aria-disabled', 'true');
  await expect(storedTicks.clearAllButton).toBeFocused();
  const clears = (await stubInvocations(page)).filter(({ cmd }) => cmd === 'clear_tick_store');
  expect(clears).toHaveLength(1);
});

test('clearing one broker sends one clear, keeps the other listed and moves focus to clear all', async ({ page }) => {
  const storedTicks = await openStoredTicks(page, BOTH_STORED_BROKERS);
  await expect(storedTicks.sizeLine).toHaveText(BOTH_BROKERS_LABEL);
  await brokerClearButton(storedTicks.dialog, SECOND_STORED_BROKER).click();
  await expect(storedTicks.sizeLine).toHaveText(FIRST_BROKER_SUM_LABEL);
  await expect(storedTicks.brokerList.getByRole('listitem')).toHaveCount(1);
  await expect(brokerRow(storedTicks.brokerList, STORED_BROKER)).toContainText(FIRST_BROKER_LABEL);
  await expect(brokerClearButton(storedTicks.dialog, SECOND_STORED_BROKER)).toHaveCount(0);
  await expect(storedTicks.clearAllButton).toBeFocused();
  const invocations = await stubInvocations(page);
  const brokerClears = invocations.filter(({ cmd }) => cmd === 'clear_broker_ticks');
  expect(brokerClears).toHaveLength(1);
  expect(brokerClears.map(({ args }) => args)).toEqual([{ server: SECOND_STORED_BROKER }]);
  expect(invocations.filter(({ cmd }) => cmd === 'clear_tick_store')).toHaveLength(0);
});

test('clearing all stored ticks empties the broker list', async ({ page }) => {
  const storedTicks = await openStoredTicks(page, BOTH_STORED_BROKERS);
  await expect(storedTicks.brokerList.getByRole('listitem')).toHaveCount(2);
  await storedTicks.clearAllButton.click();
  await expect(storedTicks.sizeLine).toHaveText(EMPTY_STORED_LABEL);
  await expect(storedTicks.brokerList).toHaveCount(0);
  await expect(storedTicks.clearAllButton).toHaveAttribute('aria-disabled', 'true');
});

test('an empty store sends no clear request when its disabled button is clicked', async ({ page }) => {
  const storedTicks = await openStoredTicks(page, []);
  await expect(storedTicks.sizeLine).toHaveText(EMPTY_STORED_LABEL);
  await storedTicks.clearAllButton.click({ force: true });
  const clears = (await stubInvocations(page)).filter(({ cmd }) => cmd === 'clear_tick_store');
  expect(clears).toHaveLength(0);
});

test('an empty store shows no broker list', async ({ page }) => {
  const storedTicks = await openStoredTicks(page, []);
  await expect(storedTicks.sizeLine).toHaveText(EMPTY_STORED_LABEL);
  await expect(storedTicks.brokerList).toHaveCount(0);
});

test('a failed size read shows the host reason and unavailable size', async ({ page }) => {
  const { sizeLine } = await openStoredTicksWithRejection(page, SAMPLE_STORED_BROKERS, 'get_tick_store_brokers');
  await expect(sizeLine).toHaveText(UNAVAILABLE_STORED_LABEL);
  await expect(page.getByRole('alert')).toContainText(HOST_FAILURE);
});

test('a failed clear shows the host reason, keeps the size and enables the button', async ({ page }) => {
  const storedTicks = await openStoredTicksWithRejection(page, SAMPLE_STORED_BROKERS, 'clear_tick_store');
  await expect(storedTicks.sizeLine).toHaveText(SAMPLE_STORED_LABEL);
  await storedTicks.clearAllButton.click();
  await expect(page.getByRole('alert')).toContainText(HOST_FAILURE);
  await expect(storedTicks.sizeLine).toHaveText(SAMPLE_STORED_LABEL);
  await expect(storedTicks.clearAllButton).toHaveAttribute('aria-disabled', 'false');
  await expect(storedTicks.brokerList.getByRole('listitem')).toHaveCount(1);
});

test('a failed broker clear shows the host reason and keeps both rows', async ({ page }) => {
  const storedTicks = await openStoredTicksWithRejection(page, BOTH_STORED_BROKERS, 'clear_broker_ticks');
  await expect(storedTicks.sizeLine).toHaveText(BOTH_BROKERS_LABEL);
  await brokerClearButton(storedTicks.dialog, SECOND_STORED_BROKER).click();
  await expect(page.getByRole('alert')).toContainText(HOST_FAILURE);
  await expect(storedTicks.brokerList.getByRole('listitem')).toHaveCount(2);
  await expect(storedTicks.sizeLine).toHaveText(BOTH_BROKERS_LABEL);
  await expect(brokerClearButton(storedTicks.dialog, SECOND_STORED_BROKER)).toHaveAttribute('aria-disabled', 'false');
});

test('clearing stored ticks saves no app setting', async ({ page }) => {
  const storedTicks = await openStoredTicks(page, SAMPLE_STORED_BROKERS);
  await clearStoredTicks(storedTicks);
  const invocations = await stubInvocations(page);
  expect(invocations.some(({ cmd }) => cmd === 'save_app_settings')).toBe(false);
});

test('no saved limit leaves the field empty with the No limit placeholder', async ({ page }) => {
  const storedTicks = await openStoredTicks(page, SAMPLE_STORED_BROKERS);
  await expect(storedTicks.limitInput).toHaveValue('');
  await expect(storedTicks.limitInput).toHaveAttribute('placeholder', NO_LIMIT_PLACEHOLDER);
  await expect(storedTicks.applyLimitButton).toHaveAttribute('aria-disabled', 'true');
});

test('applying a 4 MiB limit sends maxBytes, trims the store and shows 4.0 MB', async ({ page }) => {
  const storedTicks = await openStoredTicks(page, BOTH_STORED_BROKERS);
  await enterStoredTicksLimit(storedTicks, LIMIT_GB_TEXT);
  await expect(storedTicks.sizeLine).toHaveText(LIMITED_SIZE_LABEL);
  const limits = (await stubInvocations(page)).filter(({ cmd }) => cmd === 'set_tick_store_limit');
  expect(limits.map(({ args }) => args)).toEqual([{ maxBytes: LIMIT_BYTES }]);
});

test('reopening the settings dialog shows the applied limit', async ({ page }) => {
  const storedTicks = await openStoredTicks(page, BOTH_STORED_BROKERS);
  await enterStoredTicksLimit(storedTicks, LIMIT_GB_TEXT);
  await expect(storedTicks.sizeLine).toHaveText(LIMITED_SIZE_LABEL);
  await page.keyboard.press('Escape');
  await expect(storedTicks.dialog).toBeHidden();
  const reopened = await showStoredTicks(page);
  await expect(reopened.limitInput).not.toHaveValue('');
  expect(Number(await reopened.limitInput.inputValue())).toBeCloseTo(Number(LIMIT_GB_TEXT), 3);
});

test('Enter in the field applies the limit without saving the app settings', async ({ page }) => {
  const storedTicks = await openStoredTicks(page, BOTH_STORED_BROKERS);
  await storedTicks.limitInput.fill(LIMIT_GB_TEXT);
  await storedTicks.limitInput.press('Enter');
  await expect(storedTicks.sizeLine).toHaveText(LIMITED_SIZE_LABEL);
  await expect(storedTicks.dialog).toBeVisible();
  const invocations = await stubInvocations(page);
  expect(invocations.some(({ cmd }) => cmd === 'save_app_settings')).toBe(false);
});

test('a size that is not a number shows the invalid hint and applies nothing', async ({ page }) => {
  const storedTicks = await openStoredTicks(page, BOTH_STORED_BROKERS);
  await storedTicks.limitInput.fill(INVALID_LIMIT_TEXT);
  await storedTicks.applyLimitButton.click({ force: true });
  await expect(storedTicks.dialog.getByText(INVALID_LIMIT_HINT)).toBeVisible();
  const limits = (await stubInvocations(page)).filter(({ cmd }) => cmd === 'set_tick_store_limit');
  expect(limits).toHaveLength(0);
});

test('a rejected limit shows the host reason and keeps the typed size', async ({ page }) => {
  const storedTicks = await openStoredTicksWithRejection(page, BOTH_STORED_BROKERS, 'set_tick_store_limit');
  await enterStoredTicksLimit(storedTicks, LIMIT_GB_TEXT);
  await expect(page.getByRole('alert')).toContainText(HOST_FAILURE);
  await expect(storedTicks.limitInput).toHaveValue(LIMIT_GB_TEXT);
});
