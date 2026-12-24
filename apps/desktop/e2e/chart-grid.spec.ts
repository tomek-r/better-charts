import { expect, test, type Page } from '@playwright/test';
import {
  chartDrawingCounts,
  clickTrendLinePoint,
  expectChartsDrawn,
  FIRST_CHART_ID,
  openTwoSymbolCharts,
  openWithTrendLineOnFirst,
  SECOND_CHART_ID,
  TREND_LINE_GROUP,
  TREND_LINE_LABEL,
  TWO_PANE_LAYOUT_ID,
} from './helpers/chartGridPage';
import { savedGroupOf, savedSelections, type SavedChartOptions } from './helpers/savedChartGroups';
import {
  brokerSymbolFixture,
  expectNoErrors,
  gotoWithStub,
  pushEvent,
  STUB_CHART_ID,
  STUB_NOW,
  storedChartGroups,
  stubInvocations,
  type StubChartGroup,
} from './helpers/tauriStub';
import { openRailFlyout, railFlyoutRow } from './helpers/toolRailPage';

/** The layout the window draws four charts in, two by two. */
const FOUR_PANE_LAYOUT_ID = 'rows-2-2';
/** The layout the window draws eight charts in. */
const EIGHT_PANE_LAYOUT_ID = 'rows-4-4';
/** The layout the window draws one chart alone in. */
const SINGLE_PANE_LAYOUT_ID = 'single';
/** The command the window sends to show its open charts, the chart it follows named with them. */
const SHOW_CHARTS = 'show_charts';
/** The command the window sends to save its group, once it has shown the open charts. */
const SAVE_CHART_GROUP = 'save_chart_group';
/** Pixels a pane's edge may stray past the grid's own, as the browser rounds a fractional layout. */
const EDGE_TOLERANCE_PX = 0.5;

/** The four saved charts of the four-pane layout, each on a different symbol the broker lists. */
const FOUR_CHART_SYMBOLS = [
  { chartId: FIRST_CHART_ID, symbol: 'EURUSD' },
  { chartId: SECOND_CHART_ID, symbol: 'GBPUSD' },
  { chartId: `${STUB_CHART_ID}-3`, symbol: 'USDJPY' },
  { chartId: `${STUB_CHART_ID}-4`, symbol: 'AUDUSD' },
] as const;

/** The one box of a saved group the window draws two charts of, the second of them the active one. */
function twoChartGroup(charts: readonly (string | SavedChartOptions)[]): StubChartGroup {
  return savedGroupOf({ layoutId: TWO_PANE_LAYOUT_ID, charts, activeChartId: SECOND_CHART_ID });
}

/** Opens the window on the EURUSD and GBPUSD charts with GBPUSD, the second, active. */
function openSymbolCharts(page: Page): Promise<void> {
  return openTwoSymbolCharts(page, { activeChartId: SECOND_CHART_ID });
}

/** The saved group of eight charts the widest layout draws, its first chart the one the window follows. */
function eightChartGroup(): StubChartGroup {
  const charts = Array.from({ length: 8 }, (_, index) => `${STUB_CHART_ID}-${index + 1}`);
  return savedGroupOf({ layoutId: EIGHT_PANE_LAYOUT_ID, charts, activeChartId: FIRST_CHART_ID });
}

/** The symbol and timeframe one chart last asked the host's history for, or null while it has asked none. */
async function historyAsked(page: Page, chartId: string): Promise<{ symbol: string; timeframe: string } | null> {
  const requests = (await stubInvocations(page)).filter(
    (entry) => entry.cmd === 'request_history' && String(entry.args.chartId) === chartId,
  );
  const last = requests.at(-1);
  return last === undefined ? null : { symbol: String(last.args.symbol), timeframe: String(last.args.timeframe) };
}

/** The chart group commands the window sent after its first `skip` invocations, oldest first. */
async function groupCommandsAfter(page: Page, skip: number): Promise<string[]> {
  const invocations = (await stubInvocations(page)).slice(skip);
  return invocations.map((entry) => entry.cmd).filter((cmd) => cmd === SHOW_CHARTS || cmd === SAVE_CHART_GROUP);
}

/** The active chart of the one saved group the stub's backend holds, or null while it holds none. */
async function savedActiveChartId(page: Page): Promise<string | null> {
  return (await storedChartGroups(page)).at(0)?.activeChartId ?? null;
}

/** One box the browser lays out, in the pixels of the page. */
interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** The box of the grid the panes sit in, and the box of each pane it lays out. */
interface PaneLayout {
  readonly grid: Box | null;
  readonly panes: Box[];
}

/** The box of the grid and the box of every pane, measured as the browser drew them. */
async function paneLayout(page: Page): Promise<PaneLayout> {
  return page.evaluate(() => {
    const boxOf = (element: Element) => {
      const box = element.getBoundingClientRect();
      return { left: box.left, top: box.top, right: box.right, bottom: box.bottom };
    };
    const panes = Array.from(document.querySelectorAll('.chart-pane'));
    const grid = panes[0]?.parentElement ?? null;
    return { grid: grid === null ? null : boxOf(grid), panes: panes.map(boxOf) };
  });
}

/** Whether `inner` lies inside `outer`, as far as the browser's own rounding goes. */
function withinBox(inner: Box, outer: Box): boolean {
  return (
    inner.left >= outer.left - EDGE_TOLERANCE_PX &&
    inner.top >= outer.top - EDGE_TOLERANCE_PX &&
    inner.right <= outer.right + EDGE_TOLERANCE_PX &&
    inner.bottom <= outer.bottom + EDGE_TOLERANCE_PX
  );
}

/** Whether two boxes cover any pixel of the page between them. */
function overlaps(first: Box, second: Box): boolean {
  return (
    first.left < second.right && second.left < first.right && first.top < second.bottom && second.top < first.bottom
  );
}

/** Whether `count` panes lie inside their grid and none of them covers another. */
async function panesFitTheirGrid(page: Page, count: number): Promise<boolean> {
  const { grid, panes } = await paneLayout(page);
  if (grid === null || panes.length !== count) {
    return false;
  }
  const inside = panes.every((box) => withinBox(box, grid));
  const clear = panes.every((box, index) => panes.slice(index + 1).every((other) => !overlaps(box, other)));
  return inside && clear;
}

test('a two-chart layout draws both charts live and marks the saved active one', async ({ page }) => {
  await gotoWithStub(page, { chartGroups: [twoChartGroup([STUB_CHART_ID, SECOND_CHART_ID])] });

  await expectChartsDrawn(page, 2);

  const panes = page.locator('.chart-pane');
  await expect(panes).toHaveCount(2);
  await expect(panes.nth(0)).toHaveAttribute('aria-label', 'Chart 1 of 2');
  await expect(panes.nth(1)).toHaveAttribute('aria-label', 'Chart 2 of 2');
  await expect(panes.nth(1)).toHaveClass(/chart-pane-active/);
  await expect(panes.nth(0)).not.toHaveClass(/chart-pane-active/);
});

test('eight charts all draw with no page or console error', async ({ page }) => {
  const errors = await gotoWithStub(page, { chartGroups: [eightChartGroup()] });

  await expectChartsDrawn(page, 8);

  await expect(page.locator('.chart-pane')).toHaveCount(8);
  await expect(page.locator('.chart-pane-active')).toHaveCount(1);
  await expect.poll(() => panesFitTheirGrid(page, 8)).toBe(true);
  expectNoErrors(errors);
});

test('each chart asks for the history of its own saved symbol and timeframe under its own chartId', async ({
  page,
}) => {
  await openSymbolCharts(page);

  await expect.poll(() => historyAsked(page, STUB_CHART_ID)).toEqual({ symbol: 'EURUSD', timeframe: 'M5' });
  await expect.poll(() => historyAsked(page, SECOND_CHART_ID)).toEqual({ symbol: 'GBPUSD', timeframe: 'M15' });
});

test('a four-chart layout opens each chart on its own listed symbol', async ({ page }) => {
  const charts: SavedChartOptions[] = FOUR_CHART_SYMBOLS.map(({ chartId, symbol }) => ({
    chartId,
    selections: savedSelections(symbol, 'M5'),
  }));
  await gotoWithStub(page, {
    chartGroups: [savedGroupOf({ layoutId: FOUR_PANE_LAYOUT_ID, charts, activeChartId: FIRST_CHART_ID })],
    brokerSymbols: FOUR_CHART_SYMBOLS.map(({ symbol }) => brokerSymbolFixture(symbol, 'Broker symbol')),
  });

  for (const { chartId, symbol } of FOUR_CHART_SYMBOLS) {
    await expect.poll(() => historyAsked(page, chartId)).toEqual({ symbol, timeframe: 'M5' });
  }
});

test('pressing the other pane moves the active mark, the header and the saved group to it', async ({ page }) => {
  await openSymbolCharts(page);
  await expectChartsDrawn(page, 2);
  const panes = page.locator('.chart-pane');
  const heading = page.locator('.chart-heading');
  await expect(heading).toContainText('GBPUSD');
  const sentBefore = (await stubInvocations(page)).length;

  await panes.nth(0).click();

  await expect(panes.nth(0)).toHaveClass(/chart-pane-active/);
  await expect(panes.nth(1)).not.toHaveClass(/chart-pane-active/);
  await expect(heading).toContainText('EURUSD');
  await expect.poll(() => groupCommandsAfter(page, sentBefore)).toEqual([SHOW_CHARTS, SAVE_CHART_GROUP]);
  await expect.poll(() => savedActiveChartId(page)).toBe(STUB_CHART_ID);
});

test('pressing the other pane draws the picked trend line there and none on the chart left behind', async ({
  page,
}) => {
  const otherPane = await openWithTrendLineOnFirst(page);

  await clickTrendLinePoint(otherPane, 'left');
  await clickTrendLinePoint(otherPane, 'right');

  await expect(otherPane).toHaveClass(/chart-pane-active/);
  await expect.poll(() => chartDrawingCounts(page)).toEqual([0, 1]);
});

test('the rail still marks the trend line after the other pane takes it until it is drawn', async ({ page }) => {
  const otherPane = await openWithTrendLineOnFirst(page);

  await clickTrendLinePoint(otherPane, 'left');

  const flyout = await openRailFlyout(page, TREND_LINE_GROUP);
  await expect(railFlyoutRow(page, flyout, TREND_LINE_LABEL).getByRole('menuitemradio')).toBeChecked();
});

test('two panes stay inside their grid and share no pixel of it', async ({ page }) => {
  await gotoWithStub(page, { chartGroups: [twoChartGroup([STUB_CHART_ID, SECOND_CHART_ID])] });
  await expectChartsDrawn(page, 2);

  await expect.poll(() => panesFitTheirGrid(page, 2)).toBe(true);
});

test('the market dot of each pane follows the session of the symbol that pane shows', async ({ page }) => {
  await openSymbolCharts(page);
  await expectChartsDrawn(page, 2);
  const panes = page.locator('.chart-pane');
  const openDot = panes.nth(0).locator('.chart-market-dot');
  const closedDot = panes.nth(1).locator('.chart-market-dot');
  await expect.poll(() => historyAsked(page, SECOND_CHART_ID)).toEqual({ symbol: 'GBPUSD', timeframe: 'M15' });

  await pushEvent(page, 'bridge-status', {
    state: 'connected',
    message: 'Bridge connected.',
    supportedTimeframes: ['M1', 'M5', 'M15', 'H1'],
    marketSessions: [
      { symbol: 'EURUSD', isOpen: true, tradeMode: 4, serverTimeMs: STUB_NOW },
      { symbol: 'GBPUSD', isOpen: false, tradeMode: 4, serverTimeMs: STUB_NOW },
    ],
  });

  await expect(openDot).toHaveClass(/chart-market-open/);
  await expect(openDot).toHaveAttribute('aria-label', 'Market open');
  await expect(closedDot).not.toHaveClass(/chart-market-open/);
  await expect(closedDot).toHaveClass(/chart-market-closed/);
});

test('the symbol-info event of the second chart gives its pane five decimals and leaves the first as it was', async ({
  page,
}) => {
  await openSymbolCharts(page);
  await expectChartsDrawn(page, 2);
  const legends = page.locator('.chart-legend');
  await expect(legends).toHaveCount(2);
  const firstLegend = await legends.nth(0).textContent();

  await pushEvent(page, 'symbol-info', {
    chartId: SECOND_CHART_ID,
    ...brokerSymbolFixture('GBPUSD', 'Great British Pound vs US Dollar', { digits: 5 }),
  });

  await expect(legends.nth(1)).toContainText(/\d\.\d{5}\b/);
  expect(await legends.nth(0).textContent()).toBe(firstLegend);
});

test('one chart alone has no pane role, no name and no active mark', async ({ page }) => {
  await gotoWithStub(page, {
    chartGroups: [
      savedGroupOf({
        layoutId: SINGLE_PANE_LAYOUT_ID,
        charts: [STUB_CHART_ID],
        activeChartId: STUB_CHART_ID,
      }),
    ],
  });

  const pane = page.locator('.chart-pane');
  await expect(pane).toHaveCount(1);
  await expect(pane).not.toHaveAttribute('role');
  await expect(pane).not.toHaveAttribute('aria-label');
  await expect(pane).not.toHaveClass(/chart-pane-active/);
});
