import { expect, test, type Locator, type Page } from '@playwright/test';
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
const REORDER_COMMAND = 'reorder_chart_groups';
const SAVE_GROUP_COMMAND = 'save_chart_group';
const LANDING_GAP_SELECTOR = '.chart-tab-landing';
// The drag only starts after a few pixels of movement, so the first step clears that threshold.
const DRAG_START_DISTANCE = 8;
const DRAG_STEPS = 8;
const DRAG_EDGE_INSET = 2;
const MIDPOINT_FACTOR = 0.5;
const TAB_NAME_INPUT = 'Tab name';
const MAX_NAME_BYTES = 256;
// 255 one-byte letters leave one byte, too little for the following two-byte letter.
const FITTING_NAME_LENGTH = MAX_NAME_BYTES - 1;
const TWO_BYTE_LETTER = 'é';
const NEW_TAB_BUTTON = 'New tab';
const CHART_TAB_TOTAL = 20;
const WHEEL_STEP = 120;
const RENAMED_TAB = 'Desk view';

interface TabBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface Point {
  readonly x: number;
  readonly y: number;
}

async function callsTo(page: Page, command: string) {
  return (await stubInvocations(page)).filter((entry) => entry.cmd === command);
}

async function latestCall(page: Page, command: string) {
  const calls = await callsTo(page, command);
  return calls[calls.length - 1];
}

async function commandCount(page: Page, command: string): Promise<number> {
  return (await callsTo(page, command)).length;
}

async function storedGroupIds(page: Page): Promise<string[]> {
  const groups = await storedChartGroups(page);
  return groups.map((group) => group.groupId);
}

async function expectShownSymbol(page: Page, symbol: string): Promise<void> {
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(symbol);
}

async function expectTabOrder(page: Page, labels: readonly string[], groupIds: readonly string[]): Promise<void> {
  await expect.poll(() => tabLabels(page)).toEqual(labels);
  await expect.poll(() => storedGroupIds(page)).toEqual(groupIds);
}

async function expectReorderSaved(page: Page, labels: readonly string[], groupIds: readonly string[]): Promise<void> {
  await expectTabOrder(page, labels, groupIds);
  await expect.poll(() => latestCall(page, REORDER_COMMAND)).toMatchObject({ args: { groupIds } });
}

function newTabButton(page: Page): Locator {
  return page.getByRole('button', { name: NEW_TAB_BUTTON, exact: true });
}

function nameFieldFor(page: Page): Locator {
  return page.getByRole('textbox', { name: TAB_NAME_INPUT });
}

async function tabBox(page: Page, label: string): Promise<TabBox> {
  const box = await chartTab(page, label).boundingBox();
  if (box === null) {
    throw new Error(`Tab ${label} is not on screen`);
  }
  return box;
}

function centerOf(box: TabBox): Point {
  return {
    x: box.x + box.width * MIDPOINT_FACTOR,
    y: box.y + box.height * MIDPOINT_FACTOR,
  };
}

function leftSideOf(box: TabBox): Point {
  return { x: box.x + DRAG_EDGE_INSET, y: centerOf(box).y };
}

function rightSideOf(box: TabBox): Point {
  return { x: box.x + box.width - DRAG_EDGE_INSET, y: centerOf(box).y };
}

async function beginTabDrag(page: Page, label: string, targetX: number): Promise<void> {
  const start = centerOf(await tabBox(page, label));
  const firstStep = targetX < start.x ? -DRAG_START_DISTANCE : DRAG_START_DISTANCE;
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + firstStep, start.y);
  await expect(page.locator(LANDING_GAP_SELECTOR)).toBeAttached();
}

async function dragTab(page: Page, label: string, target: Point): Promise<void> {
  await beginTabDrag(page, label, target.x);
  await page.mouse.move(target.x, target.y, { steps: DRAG_STEPS });
  await page.mouse.up();
}

async function hasHorizontalOverflow(page: Page): Promise<boolean> {
  return tabList(page).evaluate((element) => element.scrollWidth > element.clientWidth);
}

async function scrollLeftOfBar(page: Page): Promise<number> {
  return tabList(page).evaluate((element) => element.scrollLeft);
}

test('a tab dragged one place right and one place left lands there and is saved', async ({ page }) => {
  await openThreeTabs(page);
  await dragTab(page, EURUSD, rightSideOf(await tabBox(page, GBPUSD)));
  await expectReorderSaved(page, GBPUSD_FIRST_LABELS, GBPUSD_FIRST_GROUP_ORDER);
  await dragTab(page, EURUSD, leftSideOf(await tabBox(page, GBPUSD)));
  await expectReorderSaved(page, THREE_TAB_LABELS, INITIAL_GROUP_ORDER);
});

test('a tab dragged to both ends lands first and last', async ({ page }) => {
  await openThreeTabs(page);
  await dragTab(page, GBPUSD, leftSideOf(await tabBox(page, EURUSD)));
  await expectReorderSaved(page, GBPUSD_FIRST_LABELS, GBPUSD_FIRST_GROUP_ORDER);
  await dragTab(page, GBPUSD, rightSideOf(await tabBox(page, USDJPY_PAIR_LABEL)));
  await expectReorderSaved(page, GBPUSD_LAST_LABELS, GBPUSD_LAST_GROUP_ORDER);
});

test('Escape during a drag puts the tab back and sends no reorder', async ({ page }) => {
  await openThreeTabs(page);
  const pastGbpUsd = rightSideOf(await tabBox(page, GBPUSD));
  await beginTabDrag(page, EURUSD, pastGbpUsd.x);
  await page.mouse.move(pastGbpUsd.x, pastGbpUsd.y, { steps: DRAG_STEPS });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(page.locator(LANDING_GAP_SELECTOR)).toHaveCount(0);
  await expectTabOrder(page, THREE_TAB_LABELS, INITIAL_GROUP_ORDER);
  await expect.poll(() => commandCount(page, REORDER_COMMAND)).toBe(0);
});

test('a drag shows no other tab', async ({ page }) => {
  await openThreeTabs(page);
  const beforeEurUsd = leftSideOf(await tabBox(page, EURUSD));
  await beginTabDrag(page, GBPUSD, beforeEurUsd.x);
  await expectShownSymbol(page, EURUSD);
  await expect(chartTab(page, EURUSD)).toHaveAttribute('aria-selected', 'true');
  await expect(chartTab(page, GBPUSD)).toHaveAttribute('aria-selected', 'false');
  await page.mouse.move(beforeEurUsd.x, beforeEurUsd.y, { steps: DRAG_STEPS });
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
  await expect.poll(() => hasHorizontalOverflow(page)).toBe(true);
  await expect(chartTab(page, lastSymbol)).toBeInViewport();
  await expect(newTabButton(page)).toBeInViewport();
  await expect.poll(() => scrollLeftOfBar(page)).toBeGreaterThan(0);
  const startingScroll = await scrollLeftOfBar(page);
  await tabList(page).hover();
  await page.mouse.wheel(-WHEEL_STEP, -WHEEL_STEP);
  await expect.poll(() => scrollLeftOfBar(page)).toBeLessThan(startingScroll);
});

test('the order, a given name and the tab on screen are there after a reload', async ({ page }) => {
  await openThreeTabs(page);
  await dragTab(page, EURUSD, rightSideOf(await tabBox(page, GBPUSD)));
  await expectReorderSaved(page, GBPUSD_FIRST_LABELS, GBPUSD_FIRST_GROUP_ORDER);
  await chartTab(page, GBPUSD).dblclick();
  const nameField = nameFieldFor(page);
  await nameField.fill(RENAMED_TAB);
  await nameField.press('Enter');
  const renamedLabels = [RENAMED_TAB, EURUSD, USDJPY_PAIR_LABEL];
  await expectTabOrder(page, renamedLabels, GBPUSD_FIRST_GROUP_ORDER);
  await expect
    .poll(() => latestCall(page, SAVE_GROUP_COMMAND))
    .toMatchObject({
      args: { groupId: GBPUSD_GROUP_ID, name: RENAMED_TAB },
    });
  await chartTab(page, RENAMED_TAB).click();
  await expectShownSymbol(page, GBPUSD);
  await page.reload();
  await expectTabOrder(page, renamedLabels, GBPUSD_FIRST_GROUP_ORDER);
  await expect(chartTab(page, RENAMED_TAB)).toHaveAttribute('aria-selected', 'true');
  await expectShownSymbol(page, GBPUSD);
});

test('a name of 255 letters followed by a two-byte letter keeps the 255 letters', async ({ page }) => {
  await openThreeTabs(page);
  const fittingName = 'a'.repeat(FITTING_NAME_LENGTH);
  await chartTab(page, EURUSD).dblclick();
  const nameField = nameFieldFor(page);
  await nameField.fill(fittingName);
  await nameField.press('End');
  await page.keyboard.type(TWO_BYTE_LETTER);
  await expect(nameField).toHaveValue(fittingName);
  await nameField.press('Enter');
  await expectTabOrder(page, [fittingName, GBPUSD, USDJPY_PAIR_LABEL], INITIAL_GROUP_ORDER);
  await expect
    .poll(() => latestCall(page, SAVE_GROUP_COMMAND))
    .toMatchObject({
      args: { groupId: EURUSD_GROUP_ID, name: fittingName },
    });
});
