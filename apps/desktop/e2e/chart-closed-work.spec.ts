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
  tabLabels,
} from './helpers/chartTabsPage';
import { stubChartDrawings, stubChartSettingOverrides, stubInvocations } from './helpers/tauriStub';
import { pickRailTool } from './helpers/toolRailPage';

// A closed chart tab hands its drawings and settings over to the next chart opened for its symbol.

const EURUSD_TAB = 'EURUSD';
const GBPUSD_TAB = 'GBPUSD';
const USDJPY_TAB = 'USDJPY · 2';

const GBPUSD_SYMBOL = 'GBPUSD';
const USDJPY_SYMBOL = 'USDJPY';

const NEW_TAB_BUTTON = 'New tab';
const CHART_PANE = '.chart-pane';
const VISIBLE_CHART_PANE = `${CHART_PANE}:visible`;
const SCOPE_SEPARATOR = '\n';
const STUB_ACCOUNT_KEY = '50123456@Broker-Demo';
const GBPUSD_OVERRIDE_SCOPE = [GBPUSD_CHART_ID, STUB_ACCOUNT_KEY, GBPUSD_SYMBOL].join(SCOPE_SEPARATOR);
const GBPUSD_SETTING_OVERRIDE = { statusLine: { lastDayChange: false } } as const;

const TAKE_OVER_CLOSED_CHART_WORK = 'take_over_closed_chart_work';
const LOAD_CHART_DRAWINGS = 'load_chart_drawings';
const LOAD_CHART_SETTINGS = 'load_chart_settings';

const NO_TREND_LINE = 0;
const ONE_TREND_LINE = 1;
const ONE_CHART = 1;
const TWO_CHARTS = 2;
const NO_TAB = 0;
const ONE_TAB = 1;
const SINGLE_TAKEOVER = 1;
const ONE_PANE = 1;
const TWO_PANES = 2;

// The shared trend line clicks fit the panes of a two-chart tab; a one-chart pane is wider.
const SINGLE_PANE_FIRST_POINT: PanePoint = { xFraction: 0.82, y: 150 };
const SINGLE_PANE_SECOND_POINT: PanePoint = { xFraction: 0.87, y: 260 };

/** A click point in a pane, whose x is a fraction of the pane width. */
type PanePoint = { xFraction: number; y: number };

/** One command the window sent the host, with the args it sent. */
type SentCommand = Awaited<ReturnType<typeof stubInvocations>>[number];

/** A drawing the stub stored under a chart scope, with the id the window reads back. */
type StoredDrawing = { id: string };

/** The pane of the first chart on screen. */
function firstChartPane(page: Page): Locator {
  return page.locator(CHART_PANE).first();
}

/** The positions of commands named `cmd` for `chartId` in `commands`. */
function indexesOf(commands: SentCommand[], cmd: string, chartId: string): number[] {
  return commands.flatMap((command, index) => (command.cmd === cmd && command.args.chartId === chartId ? [index] : []));
}

/** The scope asked once for closed work before its drawings and settings loaded. */
async function takeoverPrecedesLoads(page: Page, chartId: string): Promise<boolean> {
  const commands = await stubInvocations(page);
  const takeoverIndexes = indexesOf(commands, TAKE_OVER_CLOSED_CHART_WORK, chartId);
  const drawingLoadIndexes = indexesOf(commands, LOAD_CHART_DRAWINGS, chartId);
  const settingLoadIndexes = indexesOf(commands, LOAD_CHART_SETTINGS, chartId);
  const takeoverIndex = takeoverIndexes.at(0);
  const drawingLoadIndex = drawingLoadIndexes.at(0);
  const settingLoadIndex = settingLoadIndexes.at(0);
  if (
    takeoverIndexes.length !== SINGLE_TAKEOVER ||
    takeoverIndex === undefined ||
    drawingLoadIndex === undefined ||
    settingLoadIndex === undefined
  ) {
    return false;
  }
  return takeoverIndex < drawingLoadIndex && takeoverIndex < settingLoadIndex;
}

/** The chart id of the newest closed-chart takeover the window sent. */
async function latestTakeoverChartId(page: Page): Promise<string> {
  const takeovers = (await stubInvocations(page)).filter((command) => command.cmd === TAKE_OVER_CLOSED_CHART_WORK);
  const chartId = takeovers.at(-1)?.args.chartId;
  if (typeof chartId !== 'string') {
    throw new Error('No closed-chart takeover names a chart id');
  }
  return chartId;
}

/** The chart id at the start of a scope key like `chartId\naccountKey\nsymbol`. */
function scopeChartId(scope: string): string | undefined {
  return scope.split(SCOPE_SEPARATOR).at(0);
}

/** The values in `scoped` stored under every scope key for `chartId`. */
function valuesForChart<T>(scoped: Record<string, T>, chartId: string): T[] {
  return Object.entries(scoped)
    .filter(([scope]) => scopeChartId(scope) === chartId)
    .map(([, value]) => value);
}

/** The setting overrides the stub holds for `chartId`. */
async function settingOverridesOf(page: Page, chartId: string): Promise<unknown[]> {
  return valuesForChart(await stubChartSettingOverrides(page), chartId);
}

/** How many drawings the stub stores across every chart scope. */
async function storedDrawingCount(page: Page): Promise<number> {
  const drawings = await stubChartDrawings(page);
  return Object.values(drawings).flat().length;
}

/** Whether `entry` is a stored drawing that carries a string id. */
function isStoredDrawing(entry: unknown): entry is StoredDrawing {
  return typeof entry === 'object' && entry !== null && 'id' in entry && typeof entry.id === 'string';
}

/** The id of a stored drawing entry, failing loudly when no string id was stored. */
function storedDrawingId(entry: unknown): string {
  if (!isStoredDrawing(entry)) {
    throw new Error('A stored drawing entry has no string id');
  }
  return entry.id;
}

/** The ids of the drawings the stub stores for `chartId`. */
async function storedDrawingIds(page: Page, chartId: string): Promise<string[]> {
  const entriesByScope = valuesForChart(await stubChartDrawings(page), chartId);
  return entriesByScope.flatMap((entries) => entries.map(storedDrawingId));
}

/** The chart ids the stub stores drawings for. */
async function chartsWithDrawings(page: Page): Promise<string[]> {
  const drawings = await stubChartDrawings(page);
  const chartIds = Object.keys(drawings).flatMap((scope) => {
    const chartId = scopeChartId(scope);
    return chartId === undefined ? [] : [chartId];
  });
  return [...new Set(chartIds)];
}

/** The chart id of the one chart other than `knownChartId` with a stored drawing. */
async function otherChartWithDrawing(page: Page, knownChartId: string): Promise<string> {
  const otherChartIds = (await chartsWithDrawings(page)).filter((chartId) => chartId !== knownChartId);
  const [otherChartId] = otherChartIds;
  if (otherChartIds.length !== ONE_CHART || otherChartId === undefined) {
    throw new Error(`Expected one drawn chart beside ${knownChartId}, found ${otherChartIds.length}`);
  }
  return otherChartId;
}

async function expectDrawingCounts(page: Page, counts: number[]): Promise<void> {
  await expect.poll(async () => chartDrawingCounts(page)).toEqual(counts);
}

async function expectTabCount(page: Page, label: string, count: number): Promise<void> {
  await expect.poll(async () => (await tabLabels(page)).filter((tab) => tab === label).length).toBe(count);
}

/** Clicks `pane` at `point`. */
async function clickPanePoint(pane: Locator, point: PanePoint): Promise<void> {
  const box = await pane.boundingBox();
  if (box === null) {
    throw new Error('The chart pane has no box to click');
  }
  await pane.click({ position: { x: box.width * point.xFraction, y: point.y } });
}

/** How many chart panes are on screen. */
async function visiblePaneCount(page: Page): Promise<number> {
  return page.locator(VISIBLE_CHART_PANE).count();
}

async function drawTrendLineOn(page: Page, pane: Locator): Promise<void> {
  const savedDrawings = await storedDrawingCount(page);
  const paneCount = await visiblePaneCount(page);
  if (paneCount !== ONE_PANE && paneCount !== TWO_PANES) {
    throw new Error(`Cannot draw a trend line on ${paneCount} chart panes`);
  }
  await pickRailTool(page, TREND_LINE_GROUP, TREND_LINE_LABEL);
  if (paneCount === ONE_PANE) {
    await clickPanePoint(pane, SINGLE_PANE_FIRST_POINT);
    await clickPanePoint(pane, SINGLE_PANE_SECOND_POINT);
  } else {
    await clickTrendLinePoint(pane, 'left');
    await clickTrendLinePoint(pane, 'right');
  }
  await expect.poll(async () => storedDrawingCount(page)).toBeGreaterThan(savedDrawings);
}

async function showGbpUsdChart(page: Page): Promise<void> {
  await chartTab(page, GBPUSD_TAB).click();
  await expectChartsDrawn(page, ONE_CHART);
}

async function openNewSymbolTab(page: Page, symbol: string): Promise<void> {
  await page.getByRole('button', { name: NEW_TAB_BUTTON, exact: true }).click();
  await pickInSearch(page, symbol);
}

/**
 * Waits for the empty chart of a new symbol tab: first for no drawings, since the chart that is
 * leaving still answers as one drawn chart.
 */
async function expectNewEmptyChart(page: Page): Promise<void> {
  await expectDrawingCounts(page, [NO_TREND_LINE]);
  await expectChartsDrawn(page, ONE_CHART);
}

async function closeGbpUsdTab(page: Page): Promise<void> {
  await chartTab(page, EURUSD_TAB).click();
  await closeTabButton(page, GBPUSD_TAB).click();
  await expectTabCount(page, GBPUSD_TAB, NO_TAB);
}

/** Opens the three starting tabs, shows GBPUSD and draws one trend line on it. */
async function openThreeTabsWithGbpUsdTrendLine(page: Page): Promise<void> {
  await openThreeTabs(page);
  await showGbpUsdChart(page);
  await drawTrendLineOn(page, firstChartPane(page));
  await expectDrawingCounts(page, [ONE_TREND_LINE]);
}

test('a trend line on a closed GBPUSD chart returns in a new GBPUSD chart and after reload', async ({ page }) => {
  await openThreeTabsWithGbpUsdTrendLine(page);

  await closeGbpUsdTab(page);
  await openNewSymbolTab(page, GBPUSD_SYMBOL);
  await expectDrawingCounts(page, [ONE_TREND_LINE]);

  await page.reload();
  await expectDrawingCounts(page, [ONE_TREND_LINE]);
});

test('the overrides of a closed GBPUSD chart move to the new chart for its symbol', async ({ page }) => {
  await openThreeTabs(page, { chartSettingOverrides: { [GBPUSD_OVERRIDE_SCOPE]: GBPUSD_SETTING_OVERRIDE } });
  await showGbpUsdChart(page);

  await closeGbpUsdTab(page);
  await openNewSymbolTab(page, GBPUSD_SYMBOL);
  await expect.poll(async () => latestTakeoverChartId(page)).not.toBe(GBPUSD_CHART_ID);
  const newChartId = await latestTakeoverChartId(page);

  await expect.poll(async () => settingOverridesOf(page, newChartId)).toEqual([GBPUSD_SETTING_OVERRIDE]);
  await expect.poll(async () => settingOverridesOf(page, GBPUSD_CHART_ID)).toEqual([]);
});

test('a chart with its own drawing keeps it and takes nothing from a closed chart', async ({ page }) => {
  await openThreeTabsWithGbpUsdTrendLine(page);
  const closedChartDrawingIds = await storedDrawingIds(page, GBPUSD_CHART_ID);
  expect(closedChartDrawingIds).toHaveLength(ONE_TREND_LINE);

  await openNewSymbolTab(page, GBPUSD_SYMBOL);
  await expectNewEmptyChart(page);
  await drawTrendLineOn(page, firstChartPane(page));
  await expectDrawingCounts(page, [ONE_TREND_LINE]);
  const newChartId = await otherChartWithDrawing(page, GBPUSD_CHART_ID);
  const newChartDrawingIds = await storedDrawingIds(page, newChartId);
  expect(newChartDrawingIds).toHaveLength(ONE_TREND_LINE);

  await closeTabButton(page, GBPUSD_TAB).first().click();
  await expectTabCount(page, GBPUSD_TAB, ONE_TAB);

  await page.reload();
  await expectDrawingCounts(page, [ONE_TREND_LINE]);
  await expect.poll(async () => storedDrawingIds(page, GBPUSD_CHART_ID)).toEqual(closedChartDrawingIds);
  await expect.poll(async () => storedDrawingIds(page, newChartId)).toEqual(newChartDrawingIds);
});

test('a symbol whose chart is only hidden in an open tab is not taken over', async ({ page }) => {
  await openThreeTabs(page);
  await chartTab(page, USDJPY_TAB).click();
  await expectChartsDrawn(page, TWO_CHARTS);
  await drawTrendLineOn(page, firstChartPane(page));
  await expectDrawingCounts(page, [ONE_TREND_LINE, NO_TREND_LINE]);

  await chartTab(page, EURUSD_TAB).click();
  await expectDrawingCounts(page, [NO_TREND_LINE]);

  await openNewSymbolTab(page, USDJPY_SYMBOL);
  await expectNewEmptyChart(page);

  await chartTab(page, USDJPY_TAB).click();
  await expectChartsDrawn(page, TWO_CHARTS);
  await expectDrawingCounts(page, [ONE_TREND_LINE, NO_TREND_LINE]);
});

test('an opened scope takes over once before loading its drawings and settings', async ({ page }) => {
  await openThreeTabs(page);

  await expect.poll(async () => takeoverPrecedesLoads(page, EURUSD_CHART_ID)).toBe(true);
});
