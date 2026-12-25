import { expect, test, type Locator, type Page } from '@playwright/test';
import type { ChartLayoutSizes } from '../src/features/chart/layout/chartLayoutSizes';
import { MIN_PANE_WIDTH_PX } from '../src/features/chart/layout/layoutDividers';
import { expectChartsDrawn, FIRST_CHART_ID, SECOND_CHART_ID, TWO_PANE_LAYOUT_ID } from './helpers/chartGridPage';
import { savedGroupOf, savedSelections, type SavedChartOptions } from './helpers/savedChartGroups';
import { brokerSymbolFixture, gotoWithStub, STUB_CHART_ID, stubInvocations } from './helpers/tauriStub';

/** The layout that draws two charts side by side over one wide chart. */
const ROWS_TWO_ONE_LAYOUT_ID = 'rows-2-1';
const THIRD_CHART_ID = `${STUB_CHART_ID}-3`;
const SAVE_CHART_GROUP = 'save_chart_group';
const SHOW_CHARTS = 'show_charts';
/** Each pane keeps half the gap between two panes on its own side of the edge they share. */
const PANE_GAP_PX = 4;
/** Pixels a pane's box may stray from where the layout puts it, as the browser rounds a fractional layout. */
const LAYOUT_TOLERANCE_PX = 1;
const DRAG_PX = 100;
const ARROW_STEP_PX = 16;
/** Sizes the two column layout holds, the first pane holding 0.3 of the grid. */
const UNEVEN_COLUMN_SIZES: ChartLayoutSizes = { groups: [0.3, 0.7], panes: [[1], [1]] };
/** The symbols the broker lists, so every chart reopens on the symbol it was saved with. */
const BROKER_SYMBOLS = [
  brokerSymbolFixture('EURUSD', 'Euro vs US Dollar'),
  brokerSymbolFixture('GBPUSD', 'Great British Pound vs US Dollar'),
  brokerSymbolFixture('USDJPY', 'US Dollar vs Japanese Yen'),
];

/** The left edge and the width of one box the browser lays out, in the pixels of the page. */
interface Box {
  readonly left: number;
  readonly width: number;
}

/** The box of the grid and the box of every pane it lays out, in pane order. */
interface GridPanes {
  readonly grid: Box;
  readonly panes: readonly Box[];
}

function chartOf(chartId: string, symbol: string, timeframe: string): SavedChartOptions {
  return { chartId, selections: savedSelections(symbol, timeframe) };
}

async function gridPanes(page: Page): Promise<GridPanes> {
  return page.evaluate(() => {
    const boxOf = (element: Element) => {
      const box = element.getBoundingClientRect();
      return { left: box.left, width: box.width };
    };
    const grid = document.querySelector('.chart-grid');
    if (grid === null) {
      throw new Error('The window shows no chart grid.');
    }
    return { grid: boxOf(grid), panes: Array.from(document.querySelectorAll('.chart-pane')).map(boxOf) };
  });
}

function paneBox(measured: GridPanes, position: number): Box {
  const box = measured.panes[position];
  if (box === undefined) {
    throw new Error(`The grid lays out no pane at position ${position}.`);
  }
  return box;
}

/** Whether two pixel lengths agree, as far as the browser's rounding of a fractional layout goes. */
function expectSamePx(actual: number, expected: number): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(LAYOUT_TOLERANCE_PX);
}

/** Opens the window on the two columns, chart 2 active, with the layout `sizes` it was saved with. */
async function openTwoColumnDivider(page: Page, sizes: ChartLayoutSizes | null = null) {
  const saved = savedGroupOf({
    layoutId: TWO_PANE_LAYOUT_ID,
    charts: [chartOf(FIRST_CHART_ID, 'EURUSD', 'M5'), chartOf(SECOND_CHART_ID, 'GBPUSD', 'M15')],
    activeChartId: SECOND_CHART_ID,
  });
  await gotoWithStub(page, { chartGroups: [{ ...saved, layoutSizes: sizes }], brokerSymbols: BROKER_SYMBOLS });
  await expectChartsDrawn(page, 2);
  const divider = page.getByRole('separator', { name: 'Resize chart groups 1 and 2' });
  return { divider, before: await gridPanes(page) };
}

/** Opens the window on rows-2-1: two charts side by side over one wide chart, the first of them active. */
async function openRowsTwoOne(page: Page): Promise<void> {
  const charts = [
    chartOf(FIRST_CHART_ID, 'EURUSD', 'M5'),
    chartOf(SECOND_CHART_ID, 'GBPUSD', 'M15'),
    chartOf(THIRD_CHART_ID, 'USDJPY', 'H1'),
  ];
  const saved = savedGroupOf({ layoutId: ROWS_TWO_ONE_LAYOUT_ID, charts, activeChartId: FIRST_CHART_ID });
  await gotoWithStub(page, { chartGroups: [saved], brokerSymbols: BROKER_SYMBOLS });
  await expectChartsDrawn(page, 3);
}

/** Where the middle of `element` stands in the page's pixels, for the pointer to press there. */
async function centerOf(element: Locator): Promise<{ x: number; y: number }> {
  const box = await element.boundingBox();
  if (box === null) {
    throw new Error('The divider has no box to press.');
  }
  return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
}

/** Presses the middle of `divider`, drags the pointer to `toX` and leaves it pressed there. */
async function pressDividerTo(page: Page, divider: Locator, toX: number): Promise<void> {
  const { x, y } = await centerOf(divider);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(toX, y, { steps: 5 });
}

/** How often the window has sent `cmd` since the test started. */
async function sentCount(page: Page, cmd: string): Promise<number> {
  return (await stubInvocations(page)).filter((entry) => entry.cmd === cmd).length;
}

/** The sizes the window saved with its one `save_chart_group`. */
async function oneSavedSizes(page: Page): Promise<ChartLayoutSizes> {
  const saved = (await stubInvocations(page)).filter((entry) => entry.cmd === SAVE_CHART_GROUP);
  expect(saved).toHaveLength(1);
  const sizes = saved[0]?.args.layoutSizes as ChartLayoutSizes | undefined;
  if (sizes === undefined) {
    throw new Error('The window saved its group without sizes.');
  }
  return sizes;
}

/** Waits until the `position`th pane's width has moved by `deltaPx` from the box `before` holds. */
async function expectPaneWidthMoved(page: Page, before: GridPanes, position: number, deltaPx: number): Promise<void> {
  const widthMoved = async () => paneBox(await gridPanes(page), position).width - paneBox(before, position).width;
  await expect.poll(widthMoved).toBeCloseTo(deltaPx, 0);
}

/** Lets the pressed pointer go, then waits for the one save and the two panes to have parted by `deltaPx`. */
async function releaseDividerAndExpectMoved(page: Page, before: GridPanes, deltaPx: number): Promise<void> {
  await page.mouse.up();
  await expect.poll(() => sentCount(page, SAVE_CHART_GROUP)).toBe(1);
  await expectPaneWidthMoved(page, before, 0, deltaPx);
  await expectPaneWidthMoved(page, before, 1, -deltaPx);
}

/** The first share of the sizes the window saved once: half the grid plus `movedPx` of it. */
async function expectFirstShare(page: Page, before: GridPanes, movedPx: number): Promise<void> {
  const sizes = await oneSavedSizes(page);
  expect(sizes.groups[0]).toBeCloseTo(0.5 + movedPx / before.grid.width, 5);
}

test('dragging the divider of two columns by 100px widens the first pane and narrows the second', async ({ page }) => {
  const { divider, before } = await openTwoColumnDivider(page);
  await expect(divider).toHaveAttribute('aria-orientation', 'vertical');
  await expect(divider).toHaveAttribute('aria-valuemin', '0');
  await expect(divider).toHaveAttribute('aria-valuemax', '100');
  await expect(divider).toHaveAttribute('aria-valuenow', '50');
  await expect(divider).toHaveAttribute('tabindex', '0');

  const { x } = await centerOf(divider);
  await pressDividerTo(page, divider, x + DRAG_PX);
  expect(await sentCount(page, SAVE_CHART_GROUP)).toBe(0);
  await releaseDividerAndExpectMoved(page, before, DRAG_PX);
  const sizes = await oneSavedSizes(page);
  expect(sizes.groups[0]).toBeCloseTo(0.5 + DRAG_PX / before.grid.width, 4);
  expect(sizes.groups[1]).toBeCloseTo(0.5 - DRAG_PX / before.grid.width, 4);
});

test('a drag far past the edge stops the second pane at its minimum width', async ({ page }) => {
  const { divider, before } = await openTwoColumnDivider(page);
  await pressDividerTo(page, divider, before.grid.left + before.grid.width - 1);
  await page.mouse.up();

  await expect.poll(() => sentCount(page, SAVE_CHART_GROUP)).toBe(1);
  const secondPaneWidth = async () => paneBox(await gridPanes(page), 1).width;
  await expect.poll(secondPaneWidth).toBeCloseTo(MIN_PANE_WIDTH_PX - PANE_GAP_PX / 2, 0);
  const sizes = await oneSavedSizes(page);
  expect(sizes.groups[1]).toBeCloseTo(MIN_PANE_WIDTH_PX / before.grid.width, 5);
});

test('ArrowRight on the focused divider moves it 16px and saves once', async ({ page }) => {
  const { divider, before } = await openTwoColumnDivider(page);
  await divider.focus();
  await page.keyboard.press('ArrowRight');

  await expect.poll(() => sentCount(page, SAVE_CHART_GROUP)).toBe(1);
  await expectPaneWidthMoved(page, before, 0, ARROW_STEP_PX);
  await expectPaneWidthMoved(page, before, 1, -ARROW_STEP_PX);
  await expectFirstShare(page, before, ARROW_STEP_PX);
});

test('a divider losing the focus with ArrowRight held saves the move once and the key up no more', async ({ page }) => {
  const { divider, before } = await openTwoColumnDivider(page);
  await divider.focus();
  await page.keyboard.down('ArrowRight');
  // Tab hands the focus to another control while the arrow key is still held down.
  await page.keyboard.press('Tab');

  await expect.poll(() => sentCount(page, SAVE_CHART_GROUP)).toBe(1);
  await page.keyboard.up('ArrowRight');
  await expectFirstShare(page, before, ARROW_STEP_PX);
});

test('pressing a divider activates no other chart and saves nothing', async ({ page }) => {
  const { divider } = await openTwoColumnDivider(page);
  const panes = page.locator('.chart-pane');
  await expect(panes.nth(1)).toHaveClass(/chart-pane-active/);
  const shownBefore = await sentCount(page, SHOW_CHARTS);

  const { x, y } = await centerOf(divider);
  await page.mouse.click(x, y);

  await expect(panes.nth(1)).toHaveClass(/chart-pane-active/);
  await expect(panes.nth(0)).not.toHaveClass(/chart-pane-active/);
  expect(await sentCount(page, SHOW_CHARTS)).toBe(shownBefore);
  expect(await sentCount(page, SAVE_CHART_GROUP)).toBe(0);
});

test('in rows 2-1 the upper divider moves only the two upper panes', async ({ page }) => {
  await openRowsTwoOne(page);
  const divider = page.getByRole('separator', { name: 'Resize panes 1 and 2 of chart group 1' });
  await expect(divider).toHaveAttribute('aria-orientation', 'vertical');
  const before = await gridPanes(page);

  const { x } = await centerOf(divider);
  await pressDividerTo(page, divider, x + DRAG_PX);
  await releaseDividerAndExpectMoved(page, before, DRAG_PX);
  const after = await gridPanes(page);
  expectSamePx(paneBox(after, 2).left, paneBox(before, 2).left);
  expectSamePx(paneBox(after, 2).width, paneBox(before, 2).width);
});

test('a saved group with uneven sizes opens with them', async ({ page }) => {
  const { divider, before: measured } = await openTwoColumnDivider(page, UNEVEN_COLUMN_SIZES);
  await expect(divider).toHaveAttribute('aria-valuenow', '30');

  const box = await divider.boundingBox();
  if (box === null) {
    throw new Error('The divider has no box to place.');
  }
  const lineOffsetPx = box.x + box.width / 2 - measured.grid.left;
  expectSamePx(lineOffsetPx, 0.3 * measured.grid.width);
  expectSamePx(paneBox(measured, 1).left - measured.grid.left, lineOffsetPx + PANE_GAP_PX / 2);
});
