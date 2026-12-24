import { expect, test, type Locator, type Page } from '@playwright/test';
import type { ChartLayoutSizes } from '../src/features/chart/layout/chartLayoutSizes';
import { MIN_PANE_WIDTH_PX } from '../src/features/chart/layout/layoutDividers';
import { expectChartsDrawn } from './helpers/chartGridPage';
import { savedGroupOf, savedSelections, type SavedChartOptions } from './helpers/savedChartGroups';
import { brokerSymbolFixture, gotoWithStub, STUB_CHART_ID, stubInvocations } from './helpers/tauriStub';

/** The layout the window draws two charts side by side in. */
const TWO_COLUMN_LAYOUT_ID = 'columns-1-1';
/** The layout the window draws two charts side by side over one wide chart in. */
const ROWS_TWO_ONE_LAYOUT_ID = 'rows-2-1';
/** The name the divider of two columns is read with. */
const TWO_COLUMN_DIVIDER = 'Resize chart groups 1 and 2';
/** The name the divider of the two panes over the wide pane of rows-2-1 is read with. */
const UPPER_ROW_DIVIDER = 'Resize panes 1 and 2 of chart group 1';
/** The ids the stub's backend gives the charts of the groups these specs seed, in order. */
const FIRST_CHART_ID = `${STUB_CHART_ID}-1`;
const SECOND_CHART_ID = `${STUB_CHART_ID}-2`;
const THIRD_CHART_ID = `${STUB_CHART_ID}-3`;
/** The commands the window saves its group and shows its open charts with. */
const SAVE_CHART_GROUP = 'save_chart_group';
const SHOW_CHARTS = 'show_charts';
/** The gap between two panes: each keeps half of it on its own side of the edge they share. */
const PANE_GAP_PX = 4;
/** Pixels a pane's box may stray from where the layout puts it, as the browser rounds a fractional layout. */
const LAYOUT_TOLERANCE_PX = 1;
/** Pixels the pointer drags the divider the specs start from. */
const DRAG_PX = 100;
/** Pixels one arrow key press moves the divider. */
const ARROW_STEP_PX = 16;
/** Sizes the two column layout holds, the first pane holding 0.3 of the grid. */
const UNEVEN_COLUMN_SIZES: ChartLayoutSizes = { groups: [0.3, 0.7], panes: [[1], [1]] };

/** One chart of a seeded group, showing `symbol` on `timeframe`. */
function chartOf(chartId: string, symbol: string, timeframe: string): SavedChartOptions {
  return { chartId, selections: savedSelections(symbol, timeframe) };
}

/** The symbols the broker lists, so every chart reopens on the symbol it was saved with. */
const BROKER_SYMBOLS = [
  brokerSymbolFixture('EURUSD', 'Euro vs US Dollar'),
  brokerSymbolFixture('GBPUSD', 'Great British Pound vs US Dollar'),
  brokerSymbolFixture('USDJPY', 'US Dollar vs Japanese Yen'),
];

/** One box the browser lays out, in the pixels of the page. */
interface Box {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** The box of the grid, and the box of every pane it lays out in pane order. */
interface GridPanes {
  readonly grid: Box;
  readonly panes: readonly Box[];
}

/** The divider between the two columns, and the grid it was measured in. */
interface TwoColumns {
  readonly divider: Locator;
  readonly before: GridPanes;
}

/** The box of the grid and the box of every pane, measured as the browser drew them. */
async function gridPanes(page: Page): Promise<GridPanes> {
  return page.evaluate(() => {
    const boxOf = (element: Element) => {
      const box = element.getBoundingClientRect();
      return { left: box.left, top: box.top, width: box.width, height: box.height };
    };
    const grid = document.querySelector('.chart-grid');
    if (grid === null) {
      throw new Error('The window shows no chart grid.');
    }
    return { grid: boxOf(grid), panes: Array.from(document.querySelectorAll('.chart-pane')).map(boxOf) };
  });
}

/** The box of the `position`th pane of a measured grid, which the layout always lays out. */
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

/** Opens the window on the two columns, the sizes the group was saved with, the second chart active. */
async function openTwoColumns(page: Page, sizes: ChartLayoutSizes | null = null): Promise<void> {
  const saved = savedGroupOf({
    layoutId: TWO_COLUMN_LAYOUT_ID,
    charts: [chartOf(FIRST_CHART_ID, 'EURUSD', 'M5'), chartOf(SECOND_CHART_ID, 'GBPUSD', 'M15')],
    activeChartId: SECOND_CHART_ID,
  });
  await gotoWithStub(page, { chartGroups: [{ ...saved, layoutSizes: sizes }], brokerSymbols: BROKER_SYMBOLS });
  await expectChartsDrawn(page, 2);
}

/** Opens the window on the two columns, and answers the divider between them and the grid it measured. */
async function openTwoColumnDivider(page: Page, sizes: ChartLayoutSizes | null = null): Promise<TwoColumns> {
  await openTwoColumns(page, sizes);
  const divider = page.getByRole('separator', { name: TWO_COLUMN_DIVIDER });
  const before = await gridPanes(page);
  return { divider, before };
}

/** Opens the window on rows-2-1: two charts side by side over one wide chart. */
async function openRowsTwoOne(page: Page): Promise<void> {
  const saved = savedGroupOf({
    layoutId: ROWS_TWO_ONE_LAYOUT_ID,
    charts: [
      chartOf(FIRST_CHART_ID, 'EURUSD', 'M5'),
      chartOf(SECOND_CHART_ID, 'GBPUSD', 'M15'),
      chartOf(THIRD_CHART_ID, 'USDJPY', 'H1'),
    ],
    activeChartId: FIRST_CHART_ID,
  });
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

/** The sizes the window sent with every `save_chart_group` it made, oldest first. */
async function savedGroupSizes(page: Page): Promise<ChartLayoutSizes[]> {
  const invocations = await stubInvocations(page);
  return invocations
    .filter((entry) => entry.cmd === SAVE_CHART_GROUP)
    .map((entry) => entry.args.layoutSizes as ChartLayoutSizes);
}

/** How many times the window has saved its group since the test started. */
async function saveGroupCount(page: Page): Promise<number> {
  return (await savedGroupSizes(page)).length;
}

/** How many times the window has shown its open charts since the test started, loads and activations alike. */
async function shownChartsCount(page: Page): Promise<number> {
  const invocations = await stubInvocations(page);
  return invocations.filter((entry) => entry.cmd === SHOW_CHARTS).length;
}

/** The sizes the window saved with its one `save_chart_group`. */
async function oneSavedSizes(page: Page): Promise<ChartLayoutSizes> {
  const saved = await savedGroupSizes(page);
  expect(saved).toHaveLength(1);
  const sizes = saved[0];
  if (sizes === undefined) {
    throw new Error('The window saved its group without sizes.');
  }
  return sizes;
}

/** Checks that the sizes the window saved once hold the first share of half the grid plus `movedPx` of it. */
async function expectFirstShare(page: Page, before: GridPanes, movedPx: number): Promise<void> {
  const sizes = await oneSavedSizes(page);
  expect(sizes.groups[0]).toBeCloseTo(0.5 + movedPx / before.grid.width, 5);
}

/** Waits until the `position`th pane's width has moved by `deltaPx` from the box `before` holds. */
async function expectPaneWidthMoved(page: Page, before: GridPanes, position: number, deltaPx: number): Promise<void> {
  await expect
    .poll(async () => paneBox(await gridPanes(page), position).width - paneBox(before, position).width)
    .toBeCloseTo(deltaPx, 0);
}

/** Lets the pressed pointer go, then waits for the one save and for the two panes to have parted by `deltaPx`. */
async function releaseDividerAndExpectMoved(page: Page, before: GridPanes, deltaPx: number): Promise<void> {
  await page.mouse.up();

  await expect.poll(() => saveGroupCount(page)).toBe(1);
  await expectPaneWidthMoved(page, before, 0, deltaPx);
  await expectPaneWidthMoved(page, before, 1, -deltaPx);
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
  expect(await saveGroupCount(page)).toBe(0);
  await releaseDividerAndExpectMoved(page, before, DRAG_PX);
  const sizes = await oneSavedSizes(page);
  expect(sizes.groups[0]).toBeCloseTo(0.5 + DRAG_PX / before.grid.width, 4);
  expect(sizes.groups[1]).toBeCloseTo(0.5 - DRAG_PX / before.grid.width, 4);
});

test('a drag far past the edge stops the second pane at its minimum width', async ({ page }) => {
  const { divider, before } = await openTwoColumnDivider(page);

  await pressDividerTo(page, divider, before.grid.left + before.grid.width - 1);
  await page.mouse.up();

  await expect.poll(() => saveGroupCount(page)).toBe(1);
  await expect
    .poll(async () => paneBox(await gridPanes(page), 1).width)
    .toBeCloseTo(MIN_PANE_WIDTH_PX - PANE_GAP_PX / 2, 0);
  const sizes = await oneSavedSizes(page);
  expect(sizes.groups[1]).toBeCloseTo(MIN_PANE_WIDTH_PX / before.grid.width, 5);
});

test('ArrowRight on the focused divider moves it 16px and saves once', async ({ page }) => {
  const { divider, before } = await openTwoColumnDivider(page);

  await divider.focus();
  await page.keyboard.press('ArrowRight');

  await expect.poll(() => saveGroupCount(page)).toBe(1);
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

  await expect.poll(() => saveGroupCount(page)).toBe(1);
  await page.keyboard.up('ArrowRight');

  await expectFirstShare(page, before, ARROW_STEP_PX);
});

test('pressing a divider activates no other chart and saves nothing', async ({ page }) => {
  const { divider } = await openTwoColumnDivider(page);
  const panes = page.locator('.chart-pane');
  await expect(panes.nth(1)).toHaveClass(/chart-pane-active/);
  const shownBefore = await shownChartsCount(page);

  const { x, y } = await centerOf(divider);
  await page.mouse.click(x, y);

  await expect(panes.nth(1)).toHaveClass(/chart-pane-active/);
  await expect(panes.nth(0)).not.toHaveClass(/chart-pane-active/);
  expect(await shownChartsCount(page)).toBe(shownBefore);
  expect(await saveGroupCount(page)).toBe(0);
});

test('in rows 2-1 the upper divider moves only the two upper panes', async ({ page }) => {
  await openRowsTwoOne(page);
  const divider = page.getByRole('separator', { name: UPPER_ROW_DIVIDER });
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
