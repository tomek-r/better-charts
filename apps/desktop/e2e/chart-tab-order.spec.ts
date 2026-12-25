import { expect, test, type Page } from '@playwright/test';
import {
  EURUSD_GROUP_ID,
  GBPUSD_GROUP_ID,
  USDJPY_GROUP_ID,
  chartTab,
  openManyTabs,
  openThreeTabs,
  tabLabels,
  tabList,
} from './helpers/chartTabsPage';
import { storedChartGroups, stubInvocations } from './helpers/tauriStub';

const EURUSD = 'EURUSD';
const GBPUSD = 'GBPUSD';
const USDJPY_PAIR_LABEL = 'USDJPY · 2';
const THREE_TAB_LABELS = [EURUSD, GBPUSD, USDJPY_PAIR_LABEL];
const GBPUSD_FIRST_LABELS = [GBPUSD, EURUSD, USDJPY_PAIR_LABEL];
const GBPUSD_LAST_LABELS = [EURUSD, USDJPY_PAIR_LABEL, GBPUSD];
const INITIAL_GROUP_ORDER = [EURUSD_GROUP_ID, GBPUSD_GROUP_ID, USDJPY_GROUP_ID];
const GBPUSD_FIRST_GROUP_ORDER = [GBPUSD_GROUP_ID, EURUSD_GROUP_ID, USDJPY_GROUP_ID];
const GBPUSD_LAST_GROUP_ORDER = [EURUSD_GROUP_ID, USDJPY_GROUP_ID, GBPUSD_GROUP_ID];
const REORDER_CMD = 'reorder_chart_groups';
// The drag only starts after a few pixels of movement, so the first step clears that threshold.
const DRAG_START_DISTANCE = 8;
const DRAG_STEPS = 8;
const DRAG_EDGE_INSET = 2;
const MIDPOINT_FACTOR = 0.5;
// The name limit is 256 bytes, so 255 one-byte letters leave no room for a following two-byte letter.
const MAX_NAME_BYTES = 256;
const CHART_TAB_TOTAL = 20;
const WHEEL_STEP = 120;
const RENAMED_TAB = 'Desk view';

async function latestCall(page: Page, command: string) {
  return (await stubInvocations(page)).filter(({ cmd }) => cmd === command).at(-1);
}

async function expectShownSymbol(page: Page, symbol: string): Promise<void> {
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(symbol);
}

async function expectTabOrder(page: Page, labels: readonly string[], groupIds: readonly string[]): Promise<void> {
  await expect.poll(() => tabLabels(page)).toEqual(labels);
  await expect.poll(async () => (await storedChartGroups(page)).map(({ groupId }) => groupId)).toEqual(groupIds);
}

async function expectReorderSaved(page: Page, labels: readonly string[], groupIds: readonly string[]): Promise<void> {
  await expectTabOrder(page, labels, groupIds);
  await expect.poll(() => latestCall(page, REORDER_CMD)).toMatchObject({ args: { groupIds } });
}

async function tabAnchor(page: Page, label: string, place: 'left' | 'right' | 'center') {
  const box = await chartTab(page, label).boundingBox();
  if (box === null) {
    throw new Error(`Tab ${label} is not on screen`);
  }
  const y = box.y + box.height * MIDPOINT_FACTOR;
  const edgeOffset = place === 'right' ? box.width - DRAG_EDGE_INSET : DRAG_EDGE_INSET;
  return { x: box.x + (place === 'center' ? box.width * MIDPOINT_FACTOR : edgeOffset), y };
}

async function startTabDrag(page: Page, label: string, targetLabel: string, side: 'left' | 'right') {
  const start = await tabAnchor(page, label, 'center');
  const target = await tabAnchor(page, targetLabel, side);
  const firstStep = target.x < start.x ? -DRAG_START_DISTANCE : DRAG_START_DISTANCE;
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + firstStep, start.y);
  await expect(page.locator('.chart-tab-landing')).toBeAttached();
  return target;
}

async function dragTab(page: Page, label: string, targetLabel: string, side: 'left' | 'right'): Promise<void> {
  const target = await startTabDrag(page, label, targetLabel, side);
  await page.mouse.move(target.x, target.y, { steps: DRAG_STEPS });
  await page.mouse.up();
}

test('a tab dragged one place right and one place left lands there and is saved', async ({ page }) => {
  await openThreeTabs(page);
  await dragTab(page, EURUSD, GBPUSD, 'right');
  await expectReorderSaved(page, GBPUSD_FIRST_LABELS, GBPUSD_FIRST_GROUP_ORDER);
  await dragTab(page, EURUSD, GBPUSD, 'left');
  await expectReorderSaved(page, THREE_TAB_LABELS, INITIAL_GROUP_ORDER);
});

test('a tab dragged to both ends lands first and last', async ({ page }) => {
  await openThreeTabs(page);
  await dragTab(page, GBPUSD, EURUSD, 'left');
  await expectReorderSaved(page, GBPUSD_FIRST_LABELS, GBPUSD_FIRST_GROUP_ORDER);
  await dragTab(page, GBPUSD, USDJPY_PAIR_LABEL, 'right');
  await expectReorderSaved(page, GBPUSD_LAST_LABELS, GBPUSD_LAST_GROUP_ORDER);
});

test('Escape during a drag puts the tab back and sends no reorder', async ({ page }) => {
  await openThreeTabs(page);
  const target = await startTabDrag(page, EURUSD, GBPUSD, 'right');
  await page.mouse.move(target.x, target.y, { steps: DRAG_STEPS });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(page.locator('.chart-tab-landing')).toHaveCount(0);
  await expectTabOrder(page, THREE_TAB_LABELS, INITIAL_GROUP_ORDER);
  await expect.poll(async () => (await stubInvocations(page)).filter(({ cmd }) => cmd === REORDER_CMD).length).toBe(0);
});

test('a drag shows no other tab', async ({ page }) => {
  await openThreeTabs(page);
  const target = await startTabDrag(page, GBPUSD, EURUSD, 'left');
  await expectShownSymbol(page, EURUSD);
  await expect(chartTab(page, EURUSD)).toHaveAttribute('aria-selected', 'true');
  await expect(chartTab(page, GBPUSD)).toHaveAttribute('aria-selected', 'false');
  await page.mouse.move(target.x, target.y, { steps: DRAG_STEPS });
  await page.mouse.up();
  await expectReorderSaved(page, GBPUSD_FIRST_LABELS, GBPUSD_FIRST_GROUP_ORDER);
  await expectShownSymbol(page, EURUSD);
  await expect(chartTab(page, EURUSD)).toHaveAttribute('aria-selected', 'true');
  await expect(chartTab(page, GBPUSD)).toHaveAttribute('aria-selected', 'false');
});

test('Left and Right move focus and Enter shows the focused tab', async ({ page }) => {
  await openThreeTabs(page);
  await chartTab(page, EURUSD).focus();
  await page.keyboard.press('ArrowRight');
  await expect(chartTab(page, GBPUSD)).toBeFocused();
  await expectShownSymbol(page, EURUSD);
  await page.keyboard.press('Enter');
  await expectShownSymbol(page, GBPUSD);
  await expect(chartTab(page, GBPUSD)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowLeft');
  await expect(chartTab(page, EURUSD)).toBeFocused();
  await expectShownSymbol(page, GBPUSD);
  await page.keyboard.press('Enter');
  await expectShownSymbol(page, EURUSD);
});

test('Alt+Shift+Right moves the focused tab and keeps its focus', async ({ page }) => {
  await openThreeTabs(page);
  await chartTab(page, EURUSD).focus();
  await page.keyboard.press('Alt+Shift+ArrowRight');
  await expectReorderSaved(page, GBPUSD_FIRST_LABELS, GBPUSD_FIRST_GROUP_ORDER);
  await expect(chartTab(page, EURUSD)).toBeFocused();
});

test('twenty one-chart tabs scroll with the wheel and keep the last tab and New tab in view', async ({ page }) => {
  const symbols = await openManyTabs(page, CHART_TAB_TOTAL);
  const lastSymbol = symbols[symbols.length - 1];
  await expect.poll(() => tabLabels(page)).toEqual(symbols);
  await expect(chartTab(page, lastSymbol)).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => tabList(page).evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
  await expect(chartTab(page, lastSymbol)).toBeInViewport();
  await expect(page.getByRole('button', { name: 'New tab', exact: true })).toBeInViewport();
  await expect.poll(() => tabList(page).evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
  const startingScroll = await tabList(page).evaluate((element) => element.scrollLeft);
  await tabList(page).hover();
  await page.mouse.wheel(-WHEEL_STEP, -WHEEL_STEP);
  await expect.poll(() => tabList(page).evaluate((element) => element.scrollLeft)).toBeLessThan(startingScroll);
});

test('the order, a given name and the tab on screen are there after a reload', async ({ page }) => {
  await openThreeTabs(page);
  await dragTab(page, EURUSD, GBPUSD, 'right');
  await expectReorderSaved(page, GBPUSD_FIRST_LABELS, GBPUSD_FIRST_GROUP_ORDER);
  await chartTab(page, GBPUSD).dblclick();
  const nameField = page.getByRole('textbox', { name: 'Tab name' });
  await nameField.fill(RENAMED_TAB);
  await nameField.press('Enter');
  const renamedLabels = [RENAMED_TAB, EURUSD, USDJPY_PAIR_LABEL];
  await expectTabOrder(page, renamedLabels, GBPUSD_FIRST_GROUP_ORDER);
  await expect
    .poll(() => latestCall(page, 'save_chart_group'))
    .toMatchObject({ args: { groupId: GBPUSD_GROUP_ID, name: RENAMED_TAB } });
  await chartTab(page, RENAMED_TAB).click();
  await expectShownSymbol(page, GBPUSD);
  await page.reload();
  await expectTabOrder(page, renamedLabels, GBPUSD_FIRST_GROUP_ORDER);
  await expect(chartTab(page, RENAMED_TAB)).toHaveAttribute('aria-selected', 'true');
  await expectShownSymbol(page, GBPUSD);
});

test('a name of 255 letters followed by a two-byte letter keeps the 255 letters', async ({ page }) => {
  await openThreeTabs(page);
  const fittingName = 'a'.repeat(MAX_NAME_BYTES - 1);
  await chartTab(page, EURUSD).dblclick();
  const nameField = page.getByRole('textbox', { name: 'Tab name' });
  await nameField.fill(fittingName);
  await nameField.press('End');
  await page.keyboard.type('é');
  await expect(nameField).toHaveValue(fittingName);
  await nameField.press('Enter');
  await expectTabOrder(page, [fittingName, GBPUSD, USDJPY_PAIR_LABEL], INITIAL_GROUP_ORDER);
  await expect
    .poll(() => latestCall(page, 'save_chart_group'))
    .toMatchObject({ args: { groupId: EURUSD_GROUP_ID, name: fittingName } });
});
