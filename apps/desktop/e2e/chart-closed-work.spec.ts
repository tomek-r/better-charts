import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  TREND_LINE_GROUP,
  TREND_LINE_LABEL,
  chartDrawingCounts,
  clickTrendLinePoint,
  expectChartsDrawn,
} from './helpers/chartGridPage';
import {
  EURUSD_CHART_ID,
  GBPUSD_CHART_ID,
  chartTab,
  closeTabButton,
  openThreeTabs,
  pickInSearch,
} from './helpers/chartTabsPage';
import { chartScopeKey, stubChartDrawings, stubChartSettingOverrides, stubInvocations } from './helpers/tauriStub';
import { pickRailTool } from './helpers/toolRailPage';

// A closed chart tab hands its drawings and settings over to the next chart opened for its symbol.

const EURUSD = 'EURUSD';
const GBPUSD = 'GBPUSD';
// The two-chart USDJPY tab is labelled with the charts it holds.
const USDJPY_TAB = 'USDJPY · 2';

const CHART_PANE = '.chart-pane';
const STUB_ACCOUNT_KEY = '50123456@Broker-Demo';
const GBPUSD_OVERRIDE_SCOPE = chartScopeKey(STUB_ACCOUNT_KEY, GBPUSD, GBPUSD_CHART_ID);
const GBPUSD_SETTING_OVERRIDE = { statusLine: { lastDayChange: false } } as const;

const TAKE_OVER_CLOSED_CHART_WORK = 'take_over_closed_chart_work';
const LOAD_CHART_DRAWINGS = 'load_chart_drawings';
const LOAD_CHART_SETTINGS = 'load_chart_settings';

const NO_DRAWINGS = 0;
const ONE_DRAWING = 1;

// The shared trend line clicks fit the panes of a two-chart tab; a one-chart pane is wider, so its ends are
// clicked at a share of its width and a fixed offset below its top.
const SINGLE_PANE_FIRST_POINT = { xFraction: 0.82, y: 150 };
const SINGLE_PANE_SECOND_POINT = { xFraction: 0.87, y: 260 };

/** The chart id at the start of a scope key like `chartId\naccountKey\nsymbol`. */
function scopeChartId(scope: string): string | undefined {
  return scope.split('\n').at(0);
}

function valuesForChart<T>(scoped: Record<string, T>, chartId: string): T[] {
  return Object.entries(scoped).flatMap(([scope, value]) => (scopeChartId(scope) === chartId ? [value] : []));
}

async function settingOverridesOf(page: Page, chartId: string): Promise<unknown[]> {
  return valuesForChart(await stubChartSettingOverrides(page), chartId);
}

/** The id of a stored drawing entry, failing loudly while no string id was stored. */
function storedDrawingId(entry: unknown): string {
  if (typeof entry !== 'object' || entry === null || !('id' in entry) || typeof entry.id !== 'string') {
    throw new Error('A stored drawing entry has no string id');
  }
  return entry.id;
}

async function storedDrawingIds(page: Page, chartId: string): Promise<string[]> {
  return valuesForChart(await stubChartDrawings(page), chartId)
    .flat()
    .map(storedDrawingId);
}

async function otherDrawnChartId(page: Page, knownChartId: string): Promise<string> {
  const drawnChartIds = new Set(Object.keys(await stubChartDrawings(page)).map(scopeChartId));
  drawnChartIds.delete(undefined);
  drawnChartIds.delete(knownChartId);
  const [otherChartId, ...furtherChartIds] = [...drawnChartIds];
  if (otherChartId === undefined || furtherChartIds.length > 0) {
    throw new Error(`Expected one drawn chart beside ${knownChartId}, found ${drawnChartIds.size}`);
  }
  return otherChartId;
}

async function expectDrawingCounts(page: Page, counts: number[]): Promise<void> {
  await expect.poll(async () => chartDrawingCounts(page)).toEqual(counts);
}

async function clickPanePoint(pane: Locator, point: { xFraction: number; y: number }): Promise<void> {
  const box = await pane.boundingBox();
  if (box === null) {
    throw new Error('The chart pane has no box to click');
  }
  await pane.click({ position: { x: box.width * point.xFraction, y: point.y } });
}

/** Draws one trend line on the first chart of the tab on screen, waiting until the stub stores it. */
async function drawTrendLineOn(page: Page): Promise<void> {
  const countStoredDrawings = async () => Object.values(await stubChartDrawings(page)).flat().length;
  const storedBefore = await countStoredDrawings();
  const panes = await page.locator(`${CHART_PANE}:visible`).count();
  if (panes !== 1 && panes !== 2) {
    throw new Error(`Cannot draw a trend line on ${panes} chart panes`);
  }
  const pane = page.locator(CHART_PANE).first();
  await pickRailTool(page, TREND_LINE_GROUP, TREND_LINE_LABEL);
  if (panes === 1) {
    await clickPanePoint(pane, SINGLE_PANE_FIRST_POINT);
    await clickPanePoint(pane, SINGLE_PANE_SECOND_POINT);
  } else {
    await clickTrendLinePoint(pane, 'left');
    await clickTrendLinePoint(pane, 'right');
  }
  await expect.poll(countStoredDrawings).toBeGreaterThan(storedBefore);
}

async function openNewSymbolTab(page: Page, symbol: string): Promise<void> {
  await page.getByRole('button', { name: 'New tab', exact: true }).click();
  await pickInSearch(page, symbol);
}

/** Waits for the empty chart of a new symbol tab; the chart that is leaving still answers as one drawn chart. */
async function expectNewEmptyChart(page: Page): Promise<void> {
  await expectDrawingCounts(page, [NO_DRAWINGS]);
  await expectChartsDrawn(page, 1);
}

async function closeGbpUsdTab(page: Page): Promise<void> {
  await chartTab(page, EURUSD).click();
  await closeTabButton(page, GBPUSD).click();
  await expect(chartTab(page, GBPUSD)).toHaveCount(0);
}

async function openThreeTabsWithGbpUsdTrendLine(page: Page): Promise<void> {
  await openThreeTabs(page);
  await chartTab(page, GBPUSD).click();
  await expectChartsDrawn(page, 1);
  await drawTrendLineOn(page);
  await expectDrawingCounts(page, [ONE_DRAWING]);
}

/** Whether the one takeover for `chartId` was asked for before its drawings and settings loaded. */
async function takeoverPrecedesLoads(page: Page, chartId: string): Promise<boolean> {
  const commandNames = (await stubInvocations(page))
    .filter((command) => command.args.chartId === chartId)
    .map((command) => command.cmd);
  const takeovers = commandNames.filter((name) => name === TAKE_OVER_CLOSED_CHART_WORK);
  const takeoverIndex = commandNames.indexOf(TAKE_OVER_CLOSED_CHART_WORK);
  // A load that never ran has index -1, which no takeover index is below.
  return (
    takeovers.length === 1 &&
    takeoverIndex < commandNames.indexOf(LOAD_CHART_DRAWINGS) &&
    takeoverIndex < commandNames.indexOf(LOAD_CHART_SETTINGS)
  );
}

async function latestTakeoverChartId(page: Page): Promise<string> {
  const takeovers = (await stubInvocations(page)).filter((command) => command.cmd === TAKE_OVER_CLOSED_CHART_WORK);
  const chartId = takeovers.at(-1)?.args.chartId;
  if (typeof chartId !== 'string') {
    throw new Error('No closed-chart takeover names a chart id');
  }
  return chartId;
}

test('a trend line on a closed GBPUSD chart returns in a new GBPUSD chart and after reload', async ({ page }) => {
  await openThreeTabsWithGbpUsdTrendLine(page);

  await closeGbpUsdTab(page);
  await openNewSymbolTab(page, GBPUSD);
  await expectDrawingCounts(page, [ONE_DRAWING]);

  await page.reload();
  await expectDrawingCounts(page, [ONE_DRAWING]);
});

test('the overrides of a closed GBPUSD chart move to the new chart for its symbol', async ({ page }) => {
  await openThreeTabs(page, { chartSettingOverrides: { [GBPUSD_OVERRIDE_SCOPE]: GBPUSD_SETTING_OVERRIDE } });
  await chartTab(page, GBPUSD).click();
  await expectChartsDrawn(page, 1);

  await closeGbpUsdTab(page);
  await openNewSymbolTab(page, GBPUSD);
  await expect.poll(async () => latestTakeoverChartId(page)).not.toBe(GBPUSD_CHART_ID);
  const newChartId = await latestTakeoverChartId(page);

  await expect.poll(async () => settingOverridesOf(page, newChartId)).toEqual([GBPUSD_SETTING_OVERRIDE]);
  await expect.poll(async () => settingOverridesOf(page, GBPUSD_CHART_ID)).toEqual([]);
});

test('a chart with its own drawing keeps it and takes nothing from a closed chart', async ({ page }) => {
  await openThreeTabsWithGbpUsdTrendLine(page);
  const closedChartDrawingIds = await storedDrawingIds(page, GBPUSD_CHART_ID);
  expect(closedChartDrawingIds).toHaveLength(ONE_DRAWING);

  await openNewSymbolTab(page, GBPUSD);
  await expectNewEmptyChart(page);
  await drawTrendLineOn(page);
  await expectDrawingCounts(page, [ONE_DRAWING]);
  const newChartId = await otherDrawnChartId(page, GBPUSD_CHART_ID);
  const newChartDrawingIds = await storedDrawingIds(page, newChartId);
  expect(newChartDrawingIds).toHaveLength(ONE_DRAWING);

  await closeTabButton(page, GBPUSD).first().click();
  await expect(chartTab(page, GBPUSD)).toHaveCount(1);

  await page.reload();
  await expectDrawingCounts(page, [ONE_DRAWING]);
  await expect.poll(async () => storedDrawingIds(page, GBPUSD_CHART_ID)).toEqual(closedChartDrawingIds);
  await expect.poll(async () => storedDrawingIds(page, newChartId)).toEqual(newChartDrawingIds);
});

test('a symbol whose chart is only hidden in an open tab is not taken over', async ({ page }) => {
  await openThreeTabs(page);
  await chartTab(page, USDJPY_TAB).click();
  await expectChartsDrawn(page, 2);
  await drawTrendLineOn(page);
  await expectDrawingCounts(page, [ONE_DRAWING, NO_DRAWINGS]);

  await chartTab(page, EURUSD).click();
  await expectDrawingCounts(page, [NO_DRAWINGS]);

  await openNewSymbolTab(page, 'USDJPY');
  await expectNewEmptyChart(page);

  await chartTab(page, USDJPY_TAB).click();
  await expectChartsDrawn(page, 2);
  await expectDrawingCounts(page, [ONE_DRAWING, NO_DRAWINGS]);
});

test('an opened scope takes over once before loading its drawings and settings', async ({ page }) => {
  await openThreeTabs(page);

  await expect.poll(async () => takeoverPrecedesLoads(page, EURUSD_CHART_ID)).toBe(true);
});
