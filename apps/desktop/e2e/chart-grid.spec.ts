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
import { savedGroupOf, savedSelections } from './helpers/savedChartGroups';
import {
  brokerSymbolFixture,
  expectNoErrors,
  gotoWithStub,
  pushEvent,
  STUB_CHART_ID,
  STUB_NOW,
  storedChartGroups,
  stubInvocations,
} from './helpers/tauriStub';
import { openRailFlyout, railFlyoutRow } from './helpers/toolRailPage';

/** The layouts the window draws four charts in (two by two), eight in (four by four) and one in alone. */
const FOUR_PANE_LAYOUT_ID = 'rows-2-2';
const EIGHT_PANE_LAYOUT_ID = 'rows-4-4';
const SINGLE_PANE_LAYOUT_ID = 'single';
/** The commands the window sends to show its open charts and, once shown, to save its group. */
const SHOW_CHARTS = 'show_charts';
const SAVE_CHART_GROUP = 'save_chart_group';

/** The saved group of the two charts that carry no saved symbol, the second of them the active one. */
const TWO_CHART_GROUP = savedGroupOf({
  layoutId: TWO_PANE_LAYOUT_ID,
  charts: [STUB_CHART_ID, SECOND_CHART_ID],
  activeChartId: SECOND_CHART_ID,
});

/** The four saved charts of the four-pane layout, each on a different symbol the broker lists. */
const FOUR_CHART_SYMBOLS = [
  { chartId: FIRST_CHART_ID, symbol: 'EURUSD' },
  { chartId: SECOND_CHART_ID, symbol: 'GBPUSD' },
  { chartId: `${STUB_CHART_ID}-3`, symbol: 'USDJPY' },
  { chartId: `${STUB_CHART_ID}-4`, symbol: 'AUDUSD' },
] as const;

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
  const sent = (await stubInvocations(page)).slice(skip);
  return sent.map((entry) => entry.cmd).filter((cmd) => cmd === SHOW_CHARTS || cmd === SAVE_CHART_GROUP);
}

/** Whether the `count` panes lie inside the grid they sit in and none of them covers another. */
async function panesFitTheirGrid(page: Page, count: number): Promise<boolean> {
  return page.evaluate((paneCount) => {
    /** Pixels a pane's edge may stray past the grid's own, as the browser rounds a fractional layout. */
    const EDGE_TOLERANCE_PX = 0.5;
    const panes = Array.from(document.querySelectorAll('.chart-pane'));
    const grid = panes[0]?.parentElement;
    if (!grid || panes.length !== paneCount) {
      return false;
    }
    const boxes = panes.map((pane) => pane.getBoundingClientRect());
    const gridBox = grid.getBoundingClientRect();
    const overhang = (box: DOMRect): number =>
      Math.max(gridBox.left - box.left, gridBox.top - box.top, box.right - gridBox.right, box.bottom - gridBox.bottom);
    const overlap = (first: DOMRect, second: DOMRect): boolean =>
      first.left < second.right && second.left < first.right && first.top < second.bottom && second.top < first.bottom;
    const clear = boxes.every((box, index) => boxes.slice(index + 1).every((other) => !overlap(box, other)));
    return boxes.every((box) => overhang(box) <= EDGE_TOLERANCE_PX) && clear;
  }, count);
}

test('a two-chart layout draws both charts live and marks the saved active one', async ({ page }) => {
  await gotoWithStub(page, { chartGroups: [TWO_CHART_GROUP] });
  await expectChartsDrawn(page, 2);
  const panes = page.locator('.chart-pane');
  await expect(panes).toHaveCount(2);
  await expect(panes.nth(0)).toHaveAttribute('aria-label', 'Chart 1 of 2');
  await expect(panes.nth(1)).toHaveAttribute('aria-label', 'Chart 2 of 2');
  await expect(panes.nth(1)).toHaveClass(/chart-pane-active/);
  await expect(panes.nth(0)).not.toHaveClass(/chart-pane-active/);
});

test('eight charts all draw with no page or console error', async ({ page }) => {
  const charts = Array.from({ length: 8 }, (_, index) => `${STUB_CHART_ID}-${index + 1}`);
  const errors = await gotoWithStub(page, {
    chartGroups: [savedGroupOf({ layoutId: EIGHT_PANE_LAYOUT_ID, charts, activeChartId: FIRST_CHART_ID })],
  });
  await expectChartsDrawn(page, 8);
  await expect(page.locator('.chart-pane')).toHaveCount(8);
  await expect(page.locator('.chart-pane-active')).toHaveCount(1);
  await expect.poll(() => panesFitTheirGrid(page, 8)).toBe(true);
  expectNoErrors(errors);
});

test('each chart asks for the history of its own saved symbol and timeframe under its own chartId', async ({
  page,
}) => {
  await openTwoSymbolCharts(page, { activeChartId: SECOND_CHART_ID });
  await expect.poll(() => historyAsked(page, STUB_CHART_ID)).toEqual({ symbol: 'EURUSD', timeframe: 'M5' });
  await expect.poll(() => historyAsked(page, SECOND_CHART_ID)).toEqual({ symbol: 'GBPUSD', timeframe: 'M15' });
});

test('a four-chart layout opens each chart on its own listed symbol', async ({ page }) => {
  const charts = FOUR_CHART_SYMBOLS.map(({ chartId, symbol }) => ({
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
  await openTwoSymbolCharts(page, { activeChartId: SECOND_CHART_ID });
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
  await expect.poll(async () => (await storedChartGroups(page)).at(0)?.activeChartId ?? null).toBe(STUB_CHART_ID);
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
  await gotoWithStub(page, { chartGroups: [TWO_CHART_GROUP] });
  await expectChartsDrawn(page, 2);
  await expect.poll(() => panesFitTheirGrid(page, 2)).toBe(true);
});

async function openTwoPaneMarketDots(page: Page, gbpOpen: boolean) {
  await openTwoSymbolCharts(page, { activeChartId: SECOND_CHART_ID });
  await expectChartsDrawn(page, 2);
  await expect.poll(() => historyAsked(page, SECOND_CHART_ID)).toEqual({ symbol: 'GBPUSD', timeframe: 'M15' });
  await pushEvent(page, 'bridge-status', {
    state: 'connected',
    terminal: 'MetaTrader 5 (demo)',
    account: '50123456',
    server: 'Broker-Demo',
    lastHeartbeat: STUB_NOW,
    message: 'Bridge connected.',
    supportedTimeframes: ['M1', 'M5', 'M15', 'H1'],
    marketSessions: [
      { symbol: 'EURUSD', isOpen: true, tradeMode: 4, serverTimeMs: STUB_NOW },
      { symbol: 'GBPUSD', isOpen: gbpOpen, tradeMode: 4, serverTimeMs: STUB_NOW },
    ],
  });
  return {
    firstDot: page.locator('.chart-pane').nth(0).locator('.chart-market-dot'),
    secondDot: page.locator('.chart-pane').nth(1).locator('.chart-market-dot'),
  };
}

test('the market dot of each pane follows the session of the symbol that pane shows', async ({ page }) => {
  const { firstDot: openDot, secondDot: closedDot } = await openTwoPaneMarketDots(page, false);
  await expect(openDot).toHaveClass(/chart-market-open/);
  await expect(openDot).toHaveAttribute('aria-label', 'Market open');
  await expect(closedDot).not.toHaveClass(/chart-market-open/);
  await expect(closedDot).toHaveClass(/chart-market-closed/);
});

async function pushSymbolQuote(page: Page, symbol: string, timeMs: number): Promise<void> {
  await pushEvent(page, 'quote-update', {
    symbol,
    timeMs,
    bid: '1.2500',
    ask: '1.2502',
    last: '1.2500',
    volume: 1,
    volumeReal: '1',
    flags: 0,
  });
}

test('an open-schedule pane whose latest quote is stale shows closed until a fresh quote arrives', async ({ page }) => {
  const { firstDot: openDot, secondDot: staleDot } = await openTwoPaneMarketDots(page, true);
  await pushSymbolQuote(page, 'EURUSD', STUB_NOW);
  await pushSymbolQuote(page, 'GBPUSD', STUB_NOW - 4 * 60 * 60 * 1_000);

  await expect(openDot).toHaveClass(/chart-market-open/);
  await expect(openDot).toHaveAttribute('aria-label', 'Market open');
  await expect(staleDot).toHaveClass(/chart-market-closed/);
  await expect(staleDot).toHaveAttribute('aria-label', 'Market closed (no recent quotes)');

  await pushSymbolQuote(page, 'GBPUSD', STUB_NOW);
  await expect(staleDot).toHaveClass(/chart-market-open/);
  await expect(staleDot).toHaveAttribute('aria-label', 'Market open');
});

test('the symbol-info event of the second chart gives its pane five decimals and leaves the first as it was', async ({
  page,
}) => {
  await openTwoSymbolCharts(page, { activeChartId: SECOND_CHART_ID });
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
      savedGroupOf({ layoutId: SINGLE_PANE_LAYOUT_ID, charts: [STUB_CHART_ID], activeChartId: STUB_CHART_ID }),
    ],
  });
  const pane = page.locator('.chart-pane');
  await expect(pane).toHaveCount(1);
  await expect(pane).not.toHaveAttribute('role');
  await expect(pane).not.toHaveAttribute('aria-label');
  await expect(pane).not.toHaveClass(/chart-pane-active/);
  await expect(pane.locator('.chart-pane-close')).toHaveCount(0);
});

test('closing one pane of a two-chart layout switches to single, persists across reload, and keeps the survivor live', async ({
  page,
}) => {
  await openTwoSymbolCharts(page, { activeChartId: SECOND_CHART_ID });
  await expectChartsDrawn(page, 2);

  const closeButton = page.getByRole('button', { name: 'Close Chart 2 of 2' });
  const closeIcon = closeButton.locator('svg');
  await expect(closeIcon).toBeVisible();
  const buttonBox = await closeButton.boundingBox();
  const iconBox = await closeIcon.boundingBox();
  expect(buttonBox).not.toBeNull();
  expect(iconBox).not.toBeNull();
  if (buttonBox !== null && iconBox !== null) {
    expect(Math.abs(iconBox.x + iconBox.width / 2 - (buttonBox.x + buttonBox.width / 2))).toBeLessThanOrEqual(0.5);
    expect(Math.abs(iconBox.y + iconBox.height / 2 - (buttonBox.y + buttonBox.height / 2))).toBeLessThanOrEqual(0.5);
  }

  await closeButton.click();

  await expect(page.locator('.chart-pane')).toHaveCount(1);
  await expect(page.locator('.chart-pane-close')).toHaveCount(0);
  await expect(page.locator('.chart-heading')).toContainText('EURUSD');
  await expect.poll(async () => (await storedChartGroups(page)).at(0)?.layoutId).toBe(SINGLE_PANE_LAYOUT_ID);

  await page.reload();
  await expect(page.locator('.chart-pane')).toHaveCount(1);
  await expect(page.locator('.chart-heading')).toContainText('EURUSD');
});

test('closing a pane from the context menu in a four-chart layout adjusts to three panes', async ({ page }) => {
  await gotoWithStub(page, {
    chartGroups: [
      savedGroupOf({ layoutId: FOUR_PANE_LAYOUT_ID, charts: [STUB_CHART_ID], activeChartId: STUB_CHART_ID }),
    ],
  });
  await expectChartsDrawn(page, 4);

  await page
    .locator('.chart-pane')
    .nth(3)
    .click({ button: 'right', position: { x: 40, y: 40 } });
  await page.getByRole('menuitem', { name: 'Close chart' }).click();

  await expect(page.locator('.chart-pane')).toHaveCount(3);
  await expect.poll(async () => (await storedChartGroups(page)).at(0)?.layoutId).toBe('rows-2-1');
  await expectChartsDrawn(page, 3);
});
