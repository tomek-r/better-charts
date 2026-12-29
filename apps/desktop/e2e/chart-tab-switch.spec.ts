import { expect, test, type Page } from '@playwright/test';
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
  USDJPY_FIRST_CHART_ID,
  USDJPY_GROUP_ID,
  USDJPY_SECOND_CHART_ID,
  chartTab,
  closeTabButton,
  openThreeTabs,
  pickInSearch,
} from './helpers/chartTabsPage';
import { completeOrderCheck, fillRiskDraft } from './helpers/orderReviewPage';
import { openTradePanel } from './helpers/panel';
import { stubChartDrawings, stubInvocations } from './helpers/tauriStub';
import { pickRailTool } from './helpers/toolRailPage';

// Chart tabs in the real chart grid: only the tab on screen keeps its charts open in the host, so a
// switch closes the charts it hides, and an order staged on one tab never survives the switch.

const EURUSD_TAB = 'EURUSD';
const GBPUSD_TAB = 'GBPUSD';
const USDJPY_TAB = 'USDJPY · 2';

const EURUSD_CHART_IDS = [EURUSD_CHART_ID];
const GBPUSD_CHART_IDS = [GBPUSD_CHART_ID];
const USDJPY_CHART_IDS = [USDJPY_FIRST_CHART_ID, USDJPY_SECOND_CHART_ID];
const CHARTS_HIDDEN_BY_EURUSD_TAB = [...GBPUSD_CHART_IDS, ...USDJPY_CHART_IDS];

const SHOW_CHARTS = 'show_charts';
const REQUEST_HISTORY = 'request_history';
/** The only commands a hidden tab's chart may still receive: its tick stop and its last-bars write. */
const COMMANDS_HIDDEN_CHARTS_KEEP = ['stop_chart_tick_bars', 'save_cached_bars'];

/** What the app puts between the chart id, the account key and the symbol in a saved drawing list's key. */
const DRAWING_KEY_SEPARATOR = '\n';
const ONE_TREND_LINE = 1;
const NO_TREND_LINE = 0;
const ONE_SAVED_BARS_WRITE = 1;

const STOP_LOSS_TOGGLE = 'Stop loss enabled';
const SEND_BUTTON = '.ticket-cta.send';

type SentCommand = Awaited<ReturnType<typeof stubInvocations>>[number];

function chartIdOf(command: SentCommand): string | undefined {
  const chartId = command.args.chartId;
  return typeof chartId === 'string' ? chartId : undefined;
}

function chartIdsFrom(command: SentCommand): string[] {
  const chartIds = command.args.chartIds;
  if (!Array.isArray(chartIds)) {
    throw new Error(`show_charts carries no chart id list: ${JSON.stringify(command.args)}`);
  }
  return chartIds.map((chartId: unknown) => String(chartId));
}

function activeChartIdFrom(command: SentCommand): string | undefined {
  const activeChartId = command.args.activeChartId;
  return typeof activeChartId === 'string' ? activeChartId : undefined;
}

async function shownChartLists(page: Page): Promise<string[][]> {
  const commands = await stubInvocations(page);
  return commands.filter((command) => command.cmd === SHOW_CHARTS).map(chartIdsFrom);
}

function newestShowCharts(commands: SentCommand[], chartId: string): SentCommand | undefined {
  return commands.filter((command) => command.cmd === SHOW_CHARTS && chartIdsFrom(command).includes(chartId)).at(-1);
}

async function latestShowCharts(page: Page): Promise<SentCommand | undefined> {
  return (await stubInvocations(page)).filter((command) => command.cmd === SHOW_CHARTS).at(-1);
}

async function expectShownCharts(page: Page, chartIds: string[]): Promise<void> {
  await expect
    .poll(async () => {
      const latest = await latestShowCharts(page);
      if (latest === undefined) {
        return false;
      }
      const ids = chartIdsFrom(latest);
      return chartIds.every((id) => ids.includes(id)) && activeChartIdFrom(latest) === chartIds[0];
    })
    .toBe(true);
}

async function chartCommandCount(page: Page, command: string, chartId: string): Promise<number> {
  const commands = await stubInvocations(page);
  return commands.filter((sent) => sent.cmd === command && chartIdOf(sent) === chartId).length;
}

/** The commands that name a chart of a hidden tab, other than the ones hidden charts keep running. */
function commandsNamingHiddenCharts(commands: SentCommand[], hiddenIds: string[]): SentCommand[] {
  return commands.filter((command) => {
    const chartId = chartIdOf(command);
    return chartId !== undefined && hiddenIds.includes(chartId) && !COMMANDS_HIDDEN_CHARTS_KEEP.includes(command.cmd);
  });
}

async function savedDrawingCount(page: Page, chartId: string): Promise<number> {
  return Object.entries(await stubChartDrawings(page))
    .filter(([key]) => key.startsWith(`${chartId}${DRAWING_KEY_SEPARATOR}`))
    .reduce((count, [, drawings]) => count + drawings.length, 0);
}

async function openStagedBuy(page: Page): Promise<void> {
  await openThreeTabs(page);
  await openTradePanel(page);
  await fillRiskDraft(page);
  await expect(page.locator('.ticket-quote-side.buy')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel(STOP_LOSS_TOGGLE)).toBeChecked();
}

async function switchToGbpUsdWithStagedBuy(page: Page): Promise<void> {
  await openStagedBuy(page);
  await chartTab(page, GBPUSD_TAB).click();
  await expectShownCharts(page, GBPUSD_CHART_IDS);
}

async function expectOrderCleared(page: Page): Promise<void> {
  await expect(page.locator('.ticket-quote-side.active')).toHaveCount(0);
  await expect(page.getByLabel(STOP_LOSS_TOGGLE)).not.toBeChecked();
  await expect(page.locator('.ticket-review-head')).toHaveCount(0);
  await expect(page.locator('.order-check-result')).toHaveCount(0);
  await expect(page.locator(SEND_BUTTON)).toHaveCount(0);
}

async function expectOrderNotDispatched(page: Page): Promise<void> {
  const commands = (await stubInvocations(page)).map((command) => command.cmd);
  expect(commands).not.toContain('submit_order');
}

/** Opens the three tabs with the trend line picked, then draws one on the first pane of the USDJPY tab. */
async function drawTrendLineOnSwitchedUsdJpyTab(page: Page): Promise<void> {
  await openThreeTabs(page);
  await pickRailTool(page, TREND_LINE_GROUP, TREND_LINE_LABEL);

  // The clicks take points only on the panes of a two-chart tab, so the switch brings in two charts.
  await chartTab(page, USDJPY_TAB).click();
  await expectShownCharts(page, USDJPY_CHART_IDS);
  await expectChartsDrawn(page, USDJPY_CHART_IDS.length);

  const pane = page.locator('.chart-pane').first();
  await clickTrendLinePoint(pane, 'left');
  await clickTrendLinePoint(pane, 'right');
  await expect.poll(async () => chartDrawingCounts(page)).toEqual([ONE_TREND_LINE, NO_TREND_LINE]);
}

test('at startup the host is asked to show only the charts of the tab on screen', async ({ page }) => {
  await openThreeTabs(page);
  await expect.poll(async () => (await shownChartLists(page)).at(0)).toEqual(EURUSD_CHART_IDS);
  await expect.poll(async () => chartCommandCount(page, REQUEST_HISTORY, EURUSD_CHART_ID)).toBeGreaterThan(0);
  expect(commandsNamingHiddenCharts(await stubInvocations(page), CHARTS_HIDDEN_BY_EURUSD_TAB)).toEqual([]);
});

test('a switch shows the target tab charts and keeps visited tabs live within the eight-chart cap', async ({
  page,
}) => {
  await openThreeTabs(page);
  await chartTab(page, GBPUSD_TAB).click();
  await expectShownCharts(page, GBPUSD_CHART_IDS);
  expect((await shownChartLists(page)).at(-1)).toEqual([...GBPUSD_CHART_IDS, ...EURUSD_CHART_IDS]);
  await chartTab(page, USDJPY_TAB).click();
  await expectShownCharts(page, USDJPY_CHART_IDS);
  expect((await shownChartLists(page)).at(-1)).toEqual([...USDJPY_CHART_IDS, ...GBPUSD_CHART_IDS, ...EURUSD_CHART_IDS]);
  await chartTab(page, EURUSD_TAB).click();
  await expectShownCharts(page, EURUSD_CHART_IDS);
  expect((await shownChartLists(page)).at(-1)).toEqual([...EURUSD_CHART_IDS, ...USDJPY_CHART_IDS, ...GBPUSD_CHART_IDS]);
});

test('a switch shows a tab charts before any command naming them, then activates its group', async ({ page }) => {
  await openThreeTabs(page);
  await chartTab(page, USDJPY_TAB).click();
  await expectShownCharts(page, USDJPY_CHART_IDS);
  await expect
    .poll(async () => {
      const commands = await stubInvocations(page);
      return USDJPY_CHART_IDS.every((chartId) => {
        const shown = newestShowCharts(commands, chartId);
        const firstChartCommand = commands.findIndex((command) => chartIdOf(command) === chartId);
        return shown !== undefined && firstChartCommand > commands.indexOf(shown);
      });
    })
    .toBe(true);
  await expect
    .poll(async () => {
      const commands = await stubInvocations(page);
      const shown = newestShowCharts(commands, USDJPY_FIRST_CHART_ID);
      const activation = commands.findIndex(
        (command) => command.cmd === 'activate_chart_group' && command.args.groupId === USDJPY_GROUP_ID,
      );
      return shown !== undefined && activation > commands.indexOf(shown);
    })
    .toBe(true);
  const shown = newestShowCharts(await stubInvocations(page), USDJPY_FIRST_CHART_ID);
  expect(shown?.args).toMatchObject({ activeChartId: USDJPY_FIRST_CHART_ID });
});

test('after a switch within the live cap a cached hidden tab keeps its bars and is not closed', async ({ page }) => {
  await openThreeTabs(page);
  await chartTab(page, GBPUSD_TAB).click();
  await expectShownCharts(page, GBPUSD_CHART_IDS);
  await expect.poll(async () => chartCommandCount(page, 'request_history_page', GBPUSD_CHART_ID)).toBeGreaterThan(0);

  const commands = await stubInvocations(page);
  const shown = newestShowCharts(commands, GBPUSD_CHART_ID);
  if (shown === undefined) {
    throw new Error(`No show_charts lists ${GBPUSD_CHART_ID}`);
  }
  expect(chartIdsFrom(shown)).toEqual([...GBPUSD_CHART_IDS, ...EURUSD_CHART_IDS]);
  const commandsSinceSwitch = commands.slice(commands.indexOf(shown));
  expect(commandsNamingHiddenCharts(commandsSinceSwitch, USDJPY_CHART_IDS)).toEqual([]);
  const eurusdSaves = commandsSinceSwitch.filter(
    (sent) => sent.cmd === 'save_cached_bars' && chartIdOf(sent) === EURUSD_CHART_ID,
  ).length;
  expect(eurusdSaves).toBeLessThanOrEqual(ONE_SAVED_BARS_WRITE);
});

test('switching away and back within the live cap reuses the cached tab without requesting history again', async ({
  page,
}) => {
  await openThreeTabs(page);
  await expect.poll(async () => chartCommandCount(page, REQUEST_HISTORY, EURUSD_CHART_ID)).toBeGreaterThan(0);
  await chartTab(page, GBPUSD_TAB).click();
  await expect.poll(async () => chartCommandCount(page, REQUEST_HISTORY, GBPUSD_CHART_ID)).toBeGreaterThan(0);
  const historyCallsBeforeReturn = await chartCommandCount(page, REQUEST_HISTORY, EURUSD_CHART_ID);
  await chartTab(page, EURUSD_TAB).click();
  await expectShownCharts(page, EURUSD_CHART_IDS);
  expect(await chartCommandCount(page, REQUEST_HISTORY, EURUSD_CHART_ID)).toBe(historyCallsBeforeReturn);
});

test('the drawing tool picked before a switch is still picked after it', async ({ page }) => {
  await drawTrendLineOnSwitchedUsdJpyTab(page);
});

test('a drawing made on a chart opened by a switch is saved and returns', async ({ page }) => {
  await drawTrendLineOnSwitchedUsdJpyTab(page);
  await expect.poll(async () => savedDrawingCount(page, USDJPY_FIRST_CHART_ID)).toBe(ONE_TREND_LINE);
  await chartTab(page, EURUSD_TAB).click();
  await expectShownCharts(page, EURUSD_CHART_IDS);
  await chartTab(page, USDJPY_TAB).click();
  await expectShownCharts(page, USDJPY_CHART_IDS);
  await expectChartsDrawn(page, USDJPY_CHART_IDS.length);
  await expect.poll(async () => chartDrawingCounts(page)).toEqual([ONE_TREND_LINE, NO_TREND_LINE]);
});

test('undo takes back a drawing made on a chart opened by a switch', async ({ page }) => {
  await drawTrendLineOnSwitchedUsdJpyTab(page);
  await expect.poll(async () => savedDrawingCount(page, USDJPY_FIRST_CHART_ID)).toBe(ONE_TREND_LINE);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => chartDrawingCounts(page)).toEqual([NO_TREND_LINE, NO_TREND_LINE]);
  await expect.poll(async () => savedDrawingCount(page, USDJPY_FIRST_CHART_ID)).toBe(NO_TREND_LINE);
});

test('a staged buy with a stop loss is gone after a switch to another symbol', async ({ page }) => {
  await switchToGbpUsdWithStagedBuy(page);
  await expectOrderCleared(page);
  await expectOrderNotDispatched(page);
});

test('a staged buy with a stop loss is gone after a switch to a tab of the same symbol', async ({ page }) => {
  await openStagedBuy(page);
  await page.getByRole('button', { name: 'New tab', exact: true }).click();
  await pickInSearch(page, EURUSD_TAB);
  await expect
    .poll(async () => {
      const latest = await latestShowCharts(page);
      if (latest === undefined) {
        return false;
      }
      const activeId = activeChartIdFrom(latest);
      return activeId !== undefined && activeId !== EURUSD_CHART_ID;
    })
    .toBe(true);
  await expectOrderCleared(page);
  await expectOrderNotDispatched(page);
});

test('an accepted order check and its send button are gone after a switch', async ({ page }) => {
  await openThreeTabs(page);
  await openTradePanel(page);
  await completeOrderCheck(page);
  await expect(page.locator(SEND_BUTTON)).toBeEnabled();
  await chartTab(page, GBPUSD_TAB).click();
  await expectShownCharts(page, GBPUSD_CHART_IDS);
  await expectOrderCleared(page);
  await expectOrderNotDispatched(page);
});

test('closing the tab on screen clears a staged buy', async ({ page }) => {
  await openStagedBuy(page);
  await closeTabButton(page, EURUSD_TAB).click();
  await expectOrderCleared(page);
  await expectOrderNotDispatched(page);
});

test('switching away and back does not bring a staged buy back', async ({ page }) => {
  await switchToGbpUsdWithStagedBuy(page);
  await expectOrderCleared(page);
  await chartTab(page, EURUSD_TAB).click();
  await expectShownCharts(page, EURUSD_CHART_IDS);
  await expectOrderCleared(page);
  await expectOrderNotDispatched(page);
});
