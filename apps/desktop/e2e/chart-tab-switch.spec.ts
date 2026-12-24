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

/** The tab labels of the three saved tabs. */
const EURUSD_TAB = 'EURUSD';
const GBPUSD_TAB = 'GBPUSD';
const USDJPY_TAB = 'USDJPY · 2';

/** The chart ids of each saved tab, in the order its chart group lists them. */
const EURUSD_CHART_IDS = [EURUSD_CHART_ID];
const GBPUSD_CHART_IDS = [GBPUSD_CHART_ID];
const USDJPY_CHART_IDS = [USDJPY_FIRST_CHART_ID, USDJPY_SECOND_CHART_ID];

/** The charts of the tabs a given tab leaves off screen while it holds it. */
const CHARTS_HIDDEN_BY_EURUSD_TAB = [...GBPUSD_CHART_IDS, ...USDJPY_CHART_IDS];
const CHARTS_HIDDEN_BY_GBPUSD_TAB = [...EURUSD_CHART_IDS, ...USDJPY_CHART_IDS];

/** The commands by which the window tells the host which charts it shows and which group is live. */
const SHOW_CHARTS = 'show_charts';
const ACTIVATE_CHART_GROUP = 'activate_chart_group';

/** The command by which the window asks the host for the opening window of bars. */
const REQUEST_HISTORY = 'request_history';

/** The command by which the window asks the host for an older page of bars. */
const REQUEST_HISTORY_PAGE = 'request_history_page';

/** The command by which the window stops a chart's tick bars. */
const STOP_CHART_TICK_BARS = 'stop_chart_tick_bars';

/** The command by which the window writes a hidden chart's last bars to its local bar file. */
const SAVE_CACHED_BARS = 'save_cached_bars';

/** The commands a hidden tab's chart may still receive: its tick stop and the write of its last bars. */
const COMMANDS_HIDDEN_CHARTS_KEEP = [STOP_CHART_TICK_BARS, SAVE_CACHED_BARS];

/** The command that sends a staged order to the host. */
const SUBMIT_ORDER = 'submit_order';

/** A chart pane, whose chart the picked tool draws on. */
const CHART_PANE = '.chart-pane';

/** How many trend lines the drawing tests leave on the pane they click and on the pane they leave alone. */
const ONE_TREND_LINE = 1;
const NO_TREND_LINE = 0;

/** What the app puts between the chart id, the account key and the symbol in the key of a saved drawing list. */
const DRAWING_KEY_SEPARATOR = '\n';

/** The name of the header button that takes back the last drawing on the chart on screen. */
const UNDO_BUTTON = 'Undo';

/** How many times a hidden tab's chart writes its last bars to the local bar file. */
const ONE_SAVED_BARS_WRITE = 1;

/** The name of the tab bar's plus button, which opens a new chart tab. */
const ADD_TAB_BUTTON = 'New tab';

/** The parts of the order ticket that a staged buy or an accepted check leaves behind. */
const BUY_SIDE = '.ticket-quote-side.buy';
const STAGED_SIDE = '.ticket-quote-side.active';
const REVIEW_HEAD = '.ticket-review-head';
const CHECK_RESULT = '.order-check-result';
const SEND_BUTTON = '.ticket-cta.send';
const STOP_LOSS_TOGGLE = 'Stop loss enabled';

/** One command the window sent the host, with the args it sent. */
type SentCommand = Awaited<ReturnType<typeof stubInvocations>>[number];

/** The chart id a command names, for the commands that name a single chart. */
function chartIdOf(command: SentCommand): string | undefined {
  const chartId = command.args.chartId;
  return typeof chartId === 'string' ? chartId : undefined;
}

/** The chart ids a show_charts command lists. */
function chartIdsFrom(command: SentCommand): string[] {
  const chartIds = command.args.chartIds;
  if (!Array.isArray(chartIds)) {
    throw new Error(`show_charts carries no chart id list: ${JSON.stringify(command.args)}`);
  }
  return chartIds.map((chartId: unknown) => String(chartId));
}

/** The chart id lists every show_charts command has sent, oldest first. */
async function shownChartLists(page: Page): Promise<string[][]> {
  const commands = await stubInvocations(page);
  return commands.filter((command) => command.cmd === SHOW_CHARTS).map(chartIdsFrom);
}

/** The newest show_charts command that lists `chartId`. */
function newestShowCharts(commands: SentCommand[], chartId: string): SentCommand | undefined {
  return commands.filter((command) => command.cmd === SHOW_CHARTS && chartIdsFrom(command).includes(chartId)).at(-1);
}

/** The host has been asked to show exactly `chartIds`, and nothing else since. */
async function expectShownCharts(page: Page, chartIds: string[]): Promise<void> {
  await expect.poll(async () => (await shownChartLists(page)).at(-1)).toEqual(chartIds);
}

/** The show_charts for `chartId` went out before the first command that carries its chart id. */
function chartCommandsFollowShow(commands: SentCommand[], chartId: string): boolean {
  const shown = newestShowCharts(commands, chartId);
  if (shown === undefined) {
    return false;
  }
  return commands.findIndex((command) => chartIdOf(command) === chartId) > commands.indexOf(shown);
}

/** A switch listed the charts of the tab it shows before any command of those charts went out. */
async function showsChartsBeforeCommands(page: Page, chartIds: string[]): Promise<boolean> {
  const commands = await stubInvocations(page);
  return chartIds.every((chartId) => chartCommandsFollowShow(commands, chartId));
}

/** A switch activated the tab group it shows only after listing that group's charts. */
async function groupActivatedAfterShowCharts(page: Page, groupId: string, chartId: string): Promise<boolean> {
  const commands = await stubInvocations(page);
  const shown = newestShowCharts(commands, chartId);
  if (shown === undefined) {
    return false;
  }
  const activation = commands.findIndex(
    (command) => command.cmd === ACTIVATE_CHART_GROUP && command.args.groupId === groupId,
  );
  return activation > commands.indexOf(shown);
}

/** The commands that name a chart of a hidden tab, other than the one hidden charts keep running. */
function commandsNamingHiddenCharts(commands: SentCommand[], hiddenChartIds: string[]): SentCommand[] {
  return commands.filter((command) => {
    const chartId = chartIdOf(command);
    return (
      chartId !== undefined && hiddenChartIds.includes(chartId) && !COMMANDS_HIDDEN_CHARTS_KEEP.includes(command.cmd)
    );
  });
}

/** How many times the window wrote `chartId`'s last bars to the local bar file. */
function savedBarsWritesFor(commands: SentCommand[], chartId: string): number {
  return commands.filter((command) => command.cmd === SAVE_CACHED_BARS && chartIdOf(command) === chartId).length;
}

/** The commands sent from the newest show_charts that lists `chartId` onwards. */
async function commandsSinceShow(page: Page, chartId: string): Promise<SentCommand[]> {
  const commands = await stubInvocations(page);
  const shown = newestShowCharts(commands, chartId);
  if (shown === undefined) {
    throw new Error(`No show_charts lists ${chartId}`);
  }
  return commands.slice(commands.indexOf(shown));
}

/** How many opening windows of bars the window has asked the host for on `chartId`. */
async function openingHistoryPagesAsked(page: Page, chartId: string): Promise<number> {
  const commands = await stubInvocations(page);
  return commands.filter((command) => command.cmd === REQUEST_HISTORY && chartIdOf(command) === chartId).length;
}

/** How many older pages of bars the window has asked the host for on `chartId`. */
async function olderHistoryPagesAsked(page: Page, chartId: string): Promise<number> {
  const commands = await stubInvocations(page);
  return commands.filter((command) => command.cmd === REQUEST_HISTORY_PAGE && chartIdOf(command) === chartId).length;
}

/** The newest show_charts lists one chart, and it is not the EURUSD chart opened at startup. */
function showsSingleNewChart(shownLists: string[][]): boolean {
  const newest = shownLists.at(-1);
  return newest !== undefined && newest.length === 1 && newest[0] !== EURUSD_CHART_ID;
}

/** Opens a chart tab through the bar's plus button and picks EURUSD for its chart. */
async function openEurUsdTab(page: Page): Promise<void> {
  await page.getByRole('button', { name: ADD_TAB_BUTTON, exact: true }).click();
  await pickInSearch(page, EURUSD_TAB);
  await expect.poll(async () => showsSingleNewChart(await shownChartLists(page))).toBe(true);
}

/** Stages a buy with a stop loss on the chart on screen. */
async function stageBuyWithStopLoss(page: Page): Promise<void> {
  await fillRiskDraft(page);
  await expect(page.locator(BUY_SIDE)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel(STOP_LOSS_TOGGLE)).toBeChecked();
}

/** Opens the three tabs, opens the trade panel and stages a buy with a stop loss on EURUSD. */
async function openStagedBuy(page: Page): Promise<void> {
  await openThreeTabs(page);
  await openTradePanel(page);
  await stageBuyWithStopLoss(page);
}

/** Opens the staged buy, then switches to the GBPUSD tab. */
async function switchToGbpUsdWithStagedBuy(page: Page): Promise<void> {
  await openStagedBuy(page);
  await chartTab(page, GBPUSD_TAB).click();
  await expectShownCharts(page, GBPUSD_CHART_IDS);
}

/** The order ticket holds no staged side, no stop loss, no accepted check and no send button. */
async function expectOrderCleared(page: Page): Promise<void> {
  await expect(page.locator(STAGED_SIDE)).toHaveCount(0);
  await expect(page.getByLabel(STOP_LOSS_TOGGLE)).not.toBeChecked();
  await expect(page.locator(REVIEW_HEAD)).toHaveCount(0);
  await expect(page.locator(CHECK_RESULT)).toHaveCount(0);
  await expect(page.locator(SEND_BUTTON)).toHaveCount(0);
}

/** The window has sent the host no order. */
async function expectOrderNotDispatched(page: Page): Promise<void> {
  const commands = (await stubInvocations(page)).map((command) => command.cmd);
  expect(commands).not.toContain(SUBMIT_ORDER);
}

/** How many drawings the app has saved for `chartId`, over every account key and symbol its key names. */
async function savedDrawingCount(page: Page, chartId: string): Promise<number> {
  const saved = await stubChartDrawings(page);
  const chartKeyPrefix = `${chartId}${DRAWING_KEY_SEPARATOR}`;
  return Object.entries(saved)
    .filter(([key]) => key.startsWith(chartKeyPrefix))
    .reduce((count, [, drawings]) => count + drawings.length, 0);
}

/** Opens the three tabs with the trend line picked, then draws one on the first pane of the USDJPY tab. */
async function drawTrendLineOnSwitchedUsdJpyTab(page: Page): Promise<void> {
  await openThreeTabs(page);
  await pickRailTool(page, TREND_LINE_GROUP, TREND_LINE_LABEL);

  // The clicks take points only on the panes of a two-chart tab, so the switch brings in two charts.
  await chartTab(page, USDJPY_TAB).click();
  await expectShownCharts(page, USDJPY_CHART_IDS);
  await expectChartsDrawn(page, USDJPY_CHART_IDS.length);

  const pane = page.locator(CHART_PANE).first();
  await clickTrendLinePoint(pane, 'left');
  await clickTrendLinePoint(pane, 'right');
  await expect.poll(async () => chartDrawingCounts(page)).toEqual([ONE_TREND_LINE, NO_TREND_LINE]);
}

test('at startup the host is asked to show only the charts of the tab on screen', async ({ page }) => {
  await openThreeTabs(page);

  await expect.poll(async () => (await shownChartLists(page)).at(0)).toEqual(EURUSD_CHART_IDS);
  await expect.poll(async () => openingHistoryPagesAsked(page, EURUSD_CHART_ID)).toBeGreaterThan(0);

  expect(commandsNamingHiddenCharts(await stubInvocations(page), CHARTS_HIDDEN_BY_EURUSD_TAB)).toEqual([]);
});

test('a switch shows exactly the charts of the tab it brings on screen', async ({ page }) => {
  await openThreeTabs(page);

  await chartTab(page, GBPUSD_TAB).click();
  await expectShownCharts(page, GBPUSD_CHART_IDS);

  await chartTab(page, USDJPY_TAB).click();
  await expectShownCharts(page, USDJPY_CHART_IDS);

  await chartTab(page, EURUSD_TAB).click();
  await expectShownCharts(page, EURUSD_CHART_IDS);
});

test('a switch shows a tab charts before any command naming them, then activates its group', async ({ page }) => {
  await openThreeTabs(page);

  await chartTab(page, USDJPY_TAB).click();
  await expectShownCharts(page, USDJPY_CHART_IDS);
  await expect.poll(async () => showsChartsBeforeCommands(page, USDJPY_CHART_IDS)).toBe(true);
  await expect.poll(async () => groupActivatedAfterShowCharts(page, USDJPY_GROUP_ID, USDJPY_FIRST_CHART_ID)).toBe(true);

  const shown = newestShowCharts(await stubInvocations(page), USDJPY_FIRST_CHART_ID);
  expect(shown?.args).toMatchObject({ activeChartId: USDJPY_FIRST_CHART_ID });
});

test('after a switch a hidden tab chart only stops its tick bars and saves its bars once', async ({ page }) => {
  await openThreeTabs(page);

  await chartTab(page, GBPUSD_TAB).click();
  await expectShownCharts(page, GBPUSD_CHART_IDS);
  await expect.poll(async () => olderHistoryPagesAsked(page, GBPUSD_CHART_ID)).toBeGreaterThan(0);

  const commandsSinceSwitch = await commandsSinceShow(page, GBPUSD_CHART_ID);
  expect(commandsNamingHiddenCharts(commandsSinceSwitch, CHARTS_HIDDEN_BY_GBPUSD_TAB)).toEqual([]);
  for (const hiddenChartId of CHARTS_HIDDEN_BY_GBPUSD_TAB) {
    expect(savedBarsWritesFor(commandsSinceSwitch, hiddenChartId)).toBeLessThanOrEqual(ONE_SAVED_BARS_WRITE);
  }
});

test('switching away and back asks the host for the chart bars again', async ({ page }) => {
  await openThreeTabs(page);
  await expect.poll(async () => openingHistoryPagesAsked(page, EURUSD_CHART_ID)).toBeGreaterThan(0);

  await chartTab(page, GBPUSD_TAB).click();
  await expect.poll(async () => openingHistoryPagesAsked(page, GBPUSD_CHART_ID)).toBeGreaterThan(0);
  const openingPagesWhileAway = await openingHistoryPagesAsked(page, EURUSD_CHART_ID);

  await chartTab(page, EURUSD_TAB).click();
  await expect.poll(async () => openingHistoryPagesAsked(page, EURUSD_CHART_ID)).toBeGreaterThan(openingPagesWhileAway);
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

  await page.getByRole('button', { name: UNDO_BUTTON }).click();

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

  await openEurUsdTab(page);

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
