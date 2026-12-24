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
import { savedGroupOf, savedSelections, type SavedChartOptions } from './helpers/savedChartGroups';
import { brokerSymbolFixture, gotoWithStub, STUB_CHART_ID, stubInvocations } from './helpers/tauriStub';

/** The layout the window draws one chart alone in. */
const SINGLE_PANE_LAYOUT_ID = 'single';
/** The chart a single EURUSD group holds, on M5. */
const EURUSD_SINGLE_CHART: SavedChartOptions = {
  chartId: STUB_CHART_ID,
  selections: savedSelections('EURUSD', 'M5'),
};

interface NewChartHistory {
  readonly chartId: string;
  readonly symbol: string;
  readonly timeframe: string;
}

function layoutTrigger(page: Page) {
  return page.getByRole('button', { name: 'Chart layout' });
}

function layoutMenu(page: Page) {
  return page.getByRole('menu', { name: 'Chart layout' });
}

async function chooseLayout(page: Page, label: string): Promise<void> {
  await layoutTrigger(page).click();
  await page.getByRole('menuitemradio', { name: label, exact: true }).click();
}

function layoutLabelOf(layoutId: string): string {
  const layout = CHART_LAYOUTS.find((candidate) => candidate.id === layoutId);
  if (layout === undefined) {
    throw new Error(`Unknown chart layout: ${layoutId}`);
  }
  return layoutLabel(layout);
}

async function openSingleEurUsdChart(page: Page): Promise<void> {
  await gotoWithStub(page, {
    chartGroups: [
      savedGroupOf({
        layoutId: SINGLE_PANE_LAYOUT_ID,
        charts: [EURUSD_SINGLE_CHART],
        activeChartId: STUB_CHART_ID,
      }),
    ],
    brokerSymbols: [brokerSymbolFixture('EURUSD', 'Euro vs US Dollar')],
  });
  await expectChartsDrawn(page, 1);
}

async function invocationsByCommand(page: Page, command: string) {
  return (await stubInvocations(page)).filter((entry) => entry.cmd === command);
}

async function newChartHistory(page: Page): Promise<NewChartHistory | undefined> {
  const requests = await invocationsByCommand(page, 'request_history');
  const last = requests.filter((entry) => String(entry.args.chartId) !== STUB_CHART_ID).at(-1);
  if (last === undefined) {
    return undefined;
  }
  return {
    chartId: String(last.args.chartId),
    symbol: String(last.args.symbol),
    timeframe: String(last.args.timeframe),
  };
}

async function waitForNewChartHistory(page: Page): Promise<NewChartHistory> {
  await expect.poll(async () => (await newChartHistory(page)) !== undefined).toBe(true);
  const history = await newChartHistory(page);
  if (history === undefined) {
    throw new Error('The new chart asked no history.');
  }
  return history;
}

/** The chart ids the last `show_charts` since an invocation index lists, in the order the command sends them. */
async function shownIdsAfter(page: Page, startIndex: number): Promise<string[]> {
  const invocations = (await stubInvocations(page)).slice(startIndex);
  const lastShow = invocations.filter((entry) => entry.cmd === 'show_charts').at(-1);
  if (lastShow === undefined) {
    return [];
  }
  const chartIds: unknown = lastShow.args.chartIds;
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
  const menu = layoutMenu(page);
  const choices = menu.getByRole('menuitemradio');
  await expect(choices).toHaveCount(CHART_LAYOUTS.length);
  const labels = await choices.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')));
  expect(labels).toEqual(CHART_LAYOUTS.map((layout) => layoutLabel(layout)));
  const checked = menu.locator('[role="menuitemradio"][aria-checked="true"]');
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
  expect(history.chartId).not.toBe(STUB_CHART_ID);
  expect(history.symbol).toBe('EURUSD');
  expect(history.timeframe).toBe('M5');
  await expect.poll(async () => (await invocationsByCommand(page, 'create_chart')).length).toBe(1);
});

test('One chart leaves one pane with one shown chart and 2 columns returns the second without creating it', async ({
  page,
}) => {
  await openSingleEurUsdChart(page);
  await chooseLayout(page, '2 columns');
  const created = await waitForNewChartHistory(page);
  await expect.poll(async () => (await invocationsByCommand(page, 'create_chart')).length).toBe(1);
  const beforeOne = (await stubInvocations(page)).length;
  await chooseLayout(page, 'One chart');
  await expect(page.locator('.chart-pane')).toHaveCount(1);
  await expect.poll(() => shownIdsAfter(page, beforeOne)).toEqual([STUB_CHART_ID]);
  const beforeBack = (await stubInvocations(page)).length;
  await chooseLayout(page, '2 columns');
  await expect(page.locator('.chart-pane')).toHaveCount(2);
  await expect.poll(() => shownIdsAfter(page, beforeBack)).toEqual([STUB_CHART_ID, created.chartId]);
  expect((await invocationsByCommand(page, 'create_chart')).length).toBe(1);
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
