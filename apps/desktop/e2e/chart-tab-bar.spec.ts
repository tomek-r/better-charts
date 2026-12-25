import { expect, test, type Page } from '@playwright/test';
import {
  EURUSD_GROUP_ID,
  chartTab,
  closeTabButton,
  openThreeTabs,
  pickInSearch,
  tabLabels,
} from './helpers/chartTabsPage';
import { stubInvocations } from './helpers/tauriStub';

const EURUSD = 'EURUSD';
const GBPUSD = 'GBPUSD';
const NAS100 = 'NAS100';
const TWO_CHART_USDJPY_LABEL = 'USDJPY · 2';
const THREE_TAB_LABELS = [EURUSD, GBPUSD, TWO_CHART_USDJPY_LABEL];
const RENAMED_TAB = 'Desk view';
const TAB_NAME_FIELD = 'Tab name';

async function expectTabLabels(page: Page, labels: readonly string[]): Promise<void> {
  await expect.poll(() => tabLabels(page)).toEqual(labels);
}

async function expectHeading(page: Page, symbol: string): Promise<void> {
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(symbol);
}

async function lastCommandInvocation(page: Page, command: string) {
  return (await stubInvocations(page)).filter((entry) => entry.cmd === command).at(-1);
}

async function renameTab(page: Page, label: string, name: string): Promise<void> {
  await chartTab(page, label).dblclick();
  const nameField = page.getByRole('textbox', { name: TAB_NAME_FIELD });
  await nameField.fill(name);
  await nameField.press('Enter');
}

test.beforeEach(({ page }) => openThreeTabs(page));

test('one tab has no close button', async ({ page }) => {
  await closeTabButton(page, TWO_CHART_USDJPY_LABEL).click();
  await closeTabButton(page, GBPUSD).click();
  await expectTabLabels(page, [EURUSD]);
  await expect(closeTabButton(page, EURUSD)).toHaveCount(0);
});

test('three tabs show their labels and the selected one', async ({ page }) => {
  await expectTabLabels(page, THREE_TAB_LABELS);
  await expect(chartTab(page, EURUSD)).toHaveAttribute('aria-selected', 'true');
  await expect(chartTab(page, GBPUSD)).toHaveAttribute('aria-selected', 'false');
  await expect(chartTab(page, TWO_CHART_USDJPY_LABEL)).toHaveAttribute('aria-selected', 'false');
});

test('clicking a tab shows its symbol', async ({ page }) => {
  await chartTab(page, GBPUSD).click();
  await expectHeading(page, GBPUSD);
  await expect(chartTab(page, GBPUSD)).toHaveAttribute('aria-selected', 'true');
});

test('New tab and a pick add a last tab on the same interval', async ({ page }) => {
  await page.getByRole('button', { name: 'New tab', exact: true }).click();
  await pickInSearch(page, NAS100);
  await expectTabLabels(page, [...THREE_TAB_LABELS, NAS100]);
  await expectHeading(page, NAS100);
  await expect
    .poll(() => lastCommandInvocation(page, 'save_chart_selection'))
    .toMatchObject({
      args: { symbol: NAS100, timeframe: 'M5' },
    });
  await chartTab(page, EURUSD).click();
  await expectHeading(page, EURUSD);
});

test('Ctrl+K and a pick change the chart and add no tab', async ({ page }) => {
  await page.keyboard.press('Control+K');
  await pickInSearch(page, NAS100);
  await expectHeading(page, NAS100);
  await expectTabLabels(page, [NAS100, GBPUSD, TWO_CHART_USDJPY_LABEL]);
});

test('closing the tab on screen shows its right neighbour', async ({ page }) => {
  await closeTabButton(page, EURUSD).click();
  await expectHeading(page, GBPUSD);
  await expect(chartTab(page, GBPUSD)).toHaveAttribute('aria-selected', 'true');
  await expectTabLabels(page, [GBPUSD, TWO_CHART_USDJPY_LABEL]);
});

test('closing another tab leaves the one on screen', async ({ page }) => {
  await closeTabButton(page, GBPUSD).click();
  await expectHeading(page, EURUSD);
  await expect(chartTab(page, EURUSD)).toHaveAttribute('aria-selected', 'true');
  await expectTabLabels(page, [EURUSD, TWO_CHART_USDJPY_LABEL]);
});

test('double click, a name and Enter rename and save the tab', async ({ page }) => {
  await renameTab(page, EURUSD, RENAMED_TAB);
  await expectTabLabels(page, [RENAMED_TAB, GBPUSD, TWO_CHART_USDJPY_LABEL]);
  await expect
    .poll(() => lastCommandInvocation(page, 'save_chart_group'))
    .toMatchObject({
      args: { groupId: EURUSD_GROUP_ID, name: RENAMED_TAB },
    });
});

test('F2 starts renaming and Escape keeps the old label', async ({ page }) => {
  await chartTab(page, EURUSD).press('F2');
  const nameField = page.getByRole('textbox', { name: TAB_NAME_FIELD });
  await expect(nameField).toBeVisible();
  await nameField.fill('Unsaved name');
  await nameField.press('Escape');
  await expect(nameField).toBeHidden();
  await expectTabLabels(page, THREE_TAB_LABELS);
});

test('a blank name shows the symbol again', async ({ page }) => {
  await renameTab(page, EURUSD, RENAMED_TAB);
  await renameTab(page, RENAMED_TAB, '');
  await expectTabLabels(page, THREE_TAB_LABELS);
});
