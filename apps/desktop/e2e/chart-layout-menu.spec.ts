import { expect, test, type Page } from '@playwright/test';
import { CHART_LAYOUTS } from '../src/features/chart/layout/chartLayouts';
import { layoutLabel } from '../src/features/open-charts/layoutMenu/layoutLabel';
import {
  chartDrawingCounts,
  clickTrendLinePoint,
  expectChartsDrawn,
  openTwoSymbolCharts,
  openWithTrendLineOnFirst,
  TWO_PANE_LAYOUT_ID,
} from './helpers/chartGridPage';
import { layoutMenu, layoutTrigger } from './helpers/chartLayoutMenuPage';
import { savedGroupOf, savedSelections } from './helpers/savedChartGroups';
import { brokerSymbolFixture, gotoWithStub, STUB_CHART_ID, stubInvocations } from './helpers/tauriStub';

/** The layout the window draws one chart alone in. */
const SINGLE_PANE_LAYOUT_ID = 'single';

function layoutLabelOf(layoutId: string): string {
  const layout = CHART_LAYOUTS.find((candidate) => candidate.id === layoutId);
  if (layout === undefined) {
    throw new Error(`Unknown chart layout: ${layoutId}`);
  }
  return layoutLabel(layout);
}

async function chooseLayout(page: Page, label: string): Promise<void> {
  await layoutTrigger(page).click();
  await page.getByRole('menuitemradio', { name: label, exact: true }).click();
}

async function openSingleEurUsdChart(page: Page): Promise<void> {
  const charts = [{ chartId: STUB_CHART_ID, selections: savedSelections('EURUSD', 'M5') }];
  await gotoWithStub(page, {
    chartGroups: [savedGroupOf({ layoutId: SINGLE_PANE_LAYOUT_ID, charts, activeChartId: STUB_CHART_ID })],
    brokerSymbols: [brokerSymbolFixture('EURUSD', 'Euro vs US Dollar')],
  });
  await expectChartsDrawn(page, 1);
}

async function invocationsOf(page: Page, command: string, sinceIndex = 0) {
  const invocations = (await stubInvocations(page)).slice(sinceIndex);
  return invocations.filter((entry) => entry.cmd === command);
}

/** The newest `request_history` a chart other than the stub's own asked. */
async function lastNewChartHistory(page: Page) {
  const requests = await invocationsOf(page, 'request_history');
  return requests.filter((entry) => String(entry.args.chartId) !== STUB_CHART_ID).at(-1);
}

async function waitForNewChartHistory(page: Page) {
  await expect.poll(async () => (await lastNewChartHistory(page)) !== undefined).toBe(true);
  const history = await lastNewChartHistory(page);
  if (history === undefined) {
    throw new Error('The new chart asked no history.');
  }
  return history;
}

/** The chart ids the last `show_charts` since an invocation index lists, in the order the command sends them. */
async function shownIdsAfter(page: Page, startIndex: number): Promise<string[]> {
  const chartIds: unknown = (await invocationsOf(page, 'show_charts', startIndex)).at(-1)?.args.chartIds;
  if (!Array.isArray(chartIds)) {
    return [];
  }
  return chartIds.map((chartId: unknown) => String(chartId));
}

test('every layout has a unique accessible name for its chart count and groups', () => {
  expect(CHART_LAYOUTS).toHaveLength(26);
  const labels = CHART_LAYOUTS.map((layout) => layoutLabel(layout));
  expect(new Set(labels).size).toBe(labels.length);
  expect(layoutLabelOf(SINGLE_PANE_LAYOUT_ID)).toBe('One chart');
  expect(layoutLabelOf('columns-1-1-1')).toBe('3 columns');
  expect(layoutLabelOf('rows-1-1')).toBe('2 rows');
  expect(layoutLabelOf('rows-2-1')).toBe('3 charts, rows of 2 and 1');
  expect(layoutLabelOf('rows-2-1-1')).toBe('4 charts, rows of 2, 1 and 1');
  expect(layoutLabelOf('rows-2-2-2')).toBe('6 charts, rows of 2, 2 and 2');
  expect(layoutLabelOf('rows-2-2-2-2')).toBe('8 charts, rows of 2, 2, 2 and 2');
});

test('the layout menu lists all 26 radios in CHART_LAYOUTS order and checks the current layout', async ({ page }) => {
  await openTwoSymbolCharts(page);
  await expectChartsDrawn(page, 2);
  await expect(layoutTrigger(page)).toHaveAttribute('title', layoutLabelOf(TWO_PANE_LAYOUT_ID));
  await layoutTrigger(page).click();
  const choices = layoutMenu(page).getByRole('menuitemradio');
  await expect(choices).toHaveCount(CHART_LAYOUTS.length);
  const labels = await choices.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')));
  expect(labels).toEqual(CHART_LAYOUTS.map((layout) => layoutLabel(layout)));
  const checked = layoutMenu(page).locator('[role="menuitemradio"][aria-checked="true"]');
  await expect(checked).toHaveCount(1);
  await expect(checked).toHaveAttribute('aria-label', layoutLabelOf(TWO_PANE_LAYOUT_ID));
});

test('Right, Down and Enter change the layout and leave the focus on the button', async ({ page }) => {
  await openTwoSymbolCharts(page);
  await expectChartsDrawn(page, 2);
  await layoutTrigger(page).click();
  const current = page.getByRole('menuitemradio', { name: layoutLabelOf(TWO_PANE_LAYOUT_ID), exact: true });
  await expect(current).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(layoutMenu(page)).toHaveCount(0);
  await expect(layoutTrigger(page)).toBeFocused();
  await expect(layoutTrigger(page)).toHaveAttribute('title', '3 columns');
  await expect(page.locator('.chart-pane')).toHaveCount(3);
});

test('picking 2 columns from one EURUSD chart shows two panes and one new chart asking EURUSD M5', async ({ page }) => {
  await openSingleEurUsdChart(page);
  await chooseLayout(page, '2 columns');
  await expect(page.locator('.chart-pane')).toHaveCount(2);
  const history = await waitForNewChartHistory(page);
  expect(history.args.chartId).not.toBe(STUB_CHART_ID);
  expect(history.args.symbol).toBe('EURUSD');
  expect(history.args.timeframe).toBe('M5');
  await expect.poll(async () => (await invocationsOf(page, 'create_chart')).length).toBe(1);
});

test('One chart leaves one pane with one shown chart and 2 columns returns the second without creating it', async ({
  page,
}) => {
  await openSingleEurUsdChart(page);
  await chooseLayout(page, '2 columns');
  const createdChartId = String((await waitForNewChartHistory(page)).args.chartId);
  await expect.poll(async () => (await invocationsOf(page, 'create_chart')).length).toBe(1);
  const beforeOne = (await stubInvocations(page)).length;
  await chooseLayout(page, 'One chart');
  await expect(page.locator('.chart-pane')).toHaveCount(1);
  await expect.poll(() => shownIdsAfter(page, beforeOne)).toEqual([STUB_CHART_ID]);
  const beforeBack = (await stubInvocations(page)).length;
  await chooseLayout(page, '2 columns');
  await expect(page.locator('.chart-pane')).toHaveCount(2);
  await expect.poll(() => shownIdsAfter(page, beforeBack)).toEqual([STUB_CHART_ID, createdChartId]);
  expect((await invocationsOf(page, 'create_chart')).length).toBe(1);
});

test('a trend line on the second pane survives One chart until 2 columns returns', async ({ page }) => {
  const otherPane = await openWithTrendLineOnFirst(page);
  await clickTrendLinePoint(otherPane, 'left');
  await clickTrendLinePoint(otherPane, 'right');
  await expect.poll(() => chartDrawingCounts(page)).toEqual([0, 1]);
  await chooseLayout(page, 'One chart');
  await expect(page.locator('.chart-pane')).toHaveCount(1);
  await chooseLayout(page, '2 columns');
  await expect(page.locator('.chart-pane')).toHaveCount(2);
  await expect.poll(() => chartDrawingCounts(page)).toEqual([0, 1]);
});
