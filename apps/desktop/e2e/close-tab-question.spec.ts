import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  THREE_TAB_LABELS,
  TWO_CHART_USDJPY_LABEL,
  closeTab,
  closeTabButton,
  closeTabDialog,
  expectTabLabels,
  openThreeTabs,
} from './helpers/chartTabsPage';
import { readStoredJson } from './helpers/pageStorage';

// The question a chart tab asks before it closes, and the one setting behind it and its App settings switch.

const EURUSD = 'EURUSD';
const GBPUSD = 'GBPUSD';

/** The tabs the bar keeps once GBPUSD is closed: the bar the question about USDJPY is asked over. */
const TABS_WITHOUT_GBPUSD = [EURUSD, TWO_CHART_USDJPY_LABEL];

const CONFIRM_TAB_CLOSE_KEY = 'better-charts.confirmTabClose.v1';
const DONT_ASK_AGAIN_LABEL = "Don't ask again";
const ASK_BEFORE_CLOSE_LABEL = 'Ask before closing a tab';

function appSettingsDialog(page: Page): Locator {
  return page.getByRole('dialog', { name: 'App settings' });
}

/** The "Ask before closing a tab" switch of App settings, Tabs, its dialog left open. */
async function openAskBeforeCloseSwitch(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'App settings', exact: true }).click();
  const settings = appSettingsDialog(page);
  await settings.getByRole('button', { name: 'Tabs', exact: true }).click();
  return settings.getByRole('checkbox', { name: ASK_BEFORE_CLOSE_LABEL });
}

async function closeAppSettings(page: Page): Promise<void> {
  const settings = appSettingsDialog(page);
  await settings.getByRole('button', { name: 'Cancel' }).click();
  await expect(settings).toHaveCount(0);
}

/** Closes a tab after ticking "Don't ask again" in the question it asks. */
async function closeTabWithoutAsking(page: Page, label: string): Promise<void> {
  await closeTabButton(page, label).click();
  const dialog = closeTabDialog(page);
  await dialog.getByRole('checkbox', { name: DONT_ASK_AGAIN_LABEL }).check();
  await dialog.getByRole('button', { name: 'Close tab' }).click();
}

/** Presses `label`'s close button and expects its question, the bar's two tabs left as they were. */
async function expectAskedAbout(page: Page, label: string): Promise<void> {
  await closeTabButton(page, label).click();
  await expect(closeTabDialog(page)).toBeVisible();
  await expectTabLabels(page, TABS_WITHOUT_GBPUSD);
}

test.beforeEach(({ page }) => openThreeTabs(page));

test('the question names the tab and Cancel keeps it', async ({ page }) => {
  await closeTabButton(page, GBPUSD).click();
  const dialog = closeTabDialog(page);
  await expect(dialog).toContainText(GBPUSD);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expectTabLabels(page, THREE_TAB_LABELS);
});

test('Escape keeps the tab too', async ({ page }) => {
  await closeTabButton(page, GBPUSD).click();
  const dialog = closeTabDialog(page);
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expectTabLabels(page, THREE_TAB_LABELS);
});

test('Close tab closes the tab and the next close asks again', async ({ page }) => {
  await closeTab(page, GBPUSD);
  await expectTabLabels(page, TABS_WITHOUT_GBPUSD);
  await expectAskedAbout(page, TWO_CHART_USDJPY_LABEL);
});

test("Don't ask again closes the next tab with no question and turns the switch off", async ({ page }) => {
  await closeTabWithoutAsking(page, GBPUSD);
  await expectTabLabels(page, TABS_WITHOUT_GBPUSD);
  await expect.poll(() => readStoredJson(page, CONFIRM_TAB_CLOSE_KEY)).toBe(false);
  await closeTabButton(page, TWO_CHART_USDJPY_LABEL).click();
  await expectTabLabels(page, [EURUSD]);
  await expect(closeTabDialog(page)).toHaveCount(0);
  const askSwitch = await openAskBeforeCloseSwitch(page);
  await expect(askSwitch).not.toBeChecked();
  await closeAppSettings(page);
});

test('turning the switch back on asks again before the next close', async ({ page }) => {
  await closeTabWithoutAsking(page, GBPUSD);
  await expectTabLabels(page, TABS_WITHOUT_GBPUSD);
  const askSwitch = await openAskBeforeCloseSwitch(page);
  await expect(askSwitch).not.toBeChecked();
  await askSwitch.check();
  await closeAppSettings(page);
  await expectAskedAbout(page, TWO_CHART_USDJPY_LABEL);
});

test("Don't ask again ticked then Cancel asks again next time with the box unticked", async ({ page }) => {
  await closeTabButton(page, GBPUSD).click();
  const dialog = closeTabDialog(page);
  await dialog.getByRole('checkbox', { name: DONT_ASK_AGAIN_LABEL }).check();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expectTabLabels(page, THREE_TAB_LABELS);
  expect(await readStoredJson(page, CONFIRM_TAB_CLOSE_KEY)).toEqual({});
  await closeTabButton(page, GBPUSD).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('checkbox', { name: DONT_ASK_AGAIN_LABEL })).not.toBeChecked();
});

test('the switch sits on the Tabs page and no longer on Appearance', async ({ page }) => {
  const askSwitch = await openAskBeforeCloseSwitch(page);
  await expect(askSwitch).toBeVisible();
  const settings = appSettingsDialog(page);
  const appearancePage = settings.getByRole('button', { name: 'Appearance', exact: true });
  await appearancePage.click();
  await expect(appearancePage).toHaveAttribute('aria-current', 'page');
  await expect(askSwitch).toHaveCount(0);
  await closeAppSettings(page);
});
