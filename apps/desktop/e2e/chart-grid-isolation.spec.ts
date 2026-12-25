import { expect, test, type Page } from '@playwright/test';
import { waitTwoAnimationFrames } from './helpers/animationFrames';
import { expectChartsDrawn, openTwoSymbolCharts, SECOND_CHART_ID } from './helpers/chartGridPage';
import { pushEvent, STUB_NOW } from './helpers/tauriStub';

interface LogicalRange {
  readonly from: number;
  readonly to: number;
}

/** The page globals the chart tests read: every live chart's probe in creation order, and every pane's draw count. */
interface ChartTestWindow {
  __chartTests?: { visibleRange(): LogicalRange | null; scrollToRange(range: LogicalRange): void }[];
  __paneDraws?: Record<number, number>;
}

const OPEN_CHART_COUNT = 2;
const FIRST_PANE_INDEX = 0;
const SECOND_PANE_INDEX = 1;
const MOVED_RANGE: LogicalRange = { from: -2, to: 5 };
const RANGE_MATCH_DIGITS = 1;
const RESET_SHORTCUT = 'Control+R';
const EMPTY_PANE_POINT = { x: 12, y: 12 };
const QUOTE_TIME_STEP_MS = 1000;
const BID_ASK_QUOTE_FLAGS = 6;
const SECOND_CHART_SYMBOL = 'GBPUSD';

const INACTIVE_CHART_QUOTE = {
  chartId: SECOND_CHART_ID,
  symbol: SECOND_CHART_SYMBOL,
  timeMs: STUB_NOW + QUOTE_TIME_STEP_MS,
  bid: '1.0850',
  ask: '1.0852',
  last: '0',
  volume: 0,
  volumeReal: '0',
  flags: BID_ASK_QUOTE_FLAGS,
};

/** Counts every canvas clear and fill a pane makes, so a repaint shows up as that pane's own count. */
async function installPaneDrawCounter(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const testWindow = window as unknown as ChartTestWindow;

    const countPaneDraw = (context: CanvasRenderingContext2D): void => {
      const pane = context.canvas.closest('.chart-pane');
      const paneIndex = pane === null ? -1 : Array.from(document.querySelectorAll('.chart-pane')).indexOf(pane);
      if (paneIndex < 0) {
        return;
      }
      const draws = testWindow.__paneDraws ?? {};
      testWindow.__paneDraws = draws;
      draws[paneIndex] = (draws[paneIndex] ?? 0) + 1;
    };

    for (const method of ['clearRect', 'fillRect'] as const) {
      const original = CanvasRenderingContext2D.prototype[method];
      CanvasRenderingContext2D.prototype[method] = function countedRectDraw(
        this: CanvasRenderingContext2D,
        x: number,
        y: number,
        width: number,
        height: number,
      ): void {
        countPaneDraw(this);
        original.call(this, x, y, width, height);
      };
    }
  });
}

async function paneDrawCounts(page: Page): Promise<number[]> {
  return page.evaluate(() => {
    const draws = (window as unknown as ChartTestWindow).__paneDraws ?? {};
    return Array.from(document.querySelectorAll('.chart-pane'), (_, index) => draws[index] ?? 0);
  });
}

async function paneDrawCountOf(page: Page, paneIndex: number): Promise<number> {
  return (await paneDrawCounts(page))[paneIndex] ?? 0;
}

/** Waits until a paint leaves every pane's draw count unchanged, before anything is counted. */
async function expectPaneDrawsSettled(page: Page): Promise<void> {
  let previous = await paneDrawCounts(page);
  await expect
    .poll(async () => {
      await waitTwoAnimationFrames(page);
      const current = await paneDrawCounts(page);
      const settled = current.length === previous.length && current.every((count, index) => count === previous[index]);
      previous = current;
      return settled;
    })
    .toBe(true);
}

async function visibleRangeOf(page: Page, chartIndex: number): Promise<LogicalRange | null> {
  return page.evaluate((index) => {
    const probes = (window as unknown as ChartTestWindow).__chartTests ?? [];
    return probes[index]?.visibleRange() ?? null;
  }, chartIndex);
}

async function expectVisibleRange(page: Page, chartIndex: number, expected: LogicalRange): Promise<void> {
  const chartRange = async (): Promise<LogicalRange | null> => visibleRangeOf(page, chartIndex);
  await expect.poll(async () => (await chartRange())?.from ?? null).toBeCloseTo(expected.from, RANGE_MATCH_DIGITS);
  await expect.poll(async () => (await chartRange())?.to ?? null).toBeCloseTo(expected.to, RANGE_MATCH_DIGITS);
}

test('the reset shortcut restores the view of the active chart only', async ({ page }) => {
  await openTwoSymbolCharts(page, { activeChartId: SECOND_CHART_ID });
  await expectChartsDrawn(page, OPEN_CHART_COUNT);
  await expect.poll(async () => visibleRangeOf(page, SECOND_PANE_INDEX)).not.toBeNull();
  const loadedSecondRange = await visibleRangeOf(page, SECOND_PANE_INDEX);
  if (loadedSecondRange === null) {
    throw new Error('The second chart shows no visible range after its bars are drawn.');
  }
  await page.evaluate((range) => {
    (window as unknown as ChartTestWindow).__chartTests?.forEach((probe) => probe.scrollToRange(range));
  }, MOVED_RANGE);
  await expectVisibleRange(page, FIRST_PANE_INDEX, MOVED_RANGE);
  await expectVisibleRange(page, SECOND_PANE_INDEX, MOVED_RANGE);
  await page.locator('.chart-pane').nth(SECOND_PANE_INDEX).click({ position: EMPTY_PANE_POINT });
  await page.keyboard.press(RESET_SHORTCUT);
  await expectVisibleRange(page, SECOND_PANE_INDEX, loadedSecondRange);
  await expectVisibleRange(page, FIRST_PANE_INDEX, MOVED_RANGE);
});

test('a quote repaints only the chart of its symbol', async ({ page }) => {
  await installPaneDrawCounter(page);
  await openTwoSymbolCharts(page);
  await expectChartsDrawn(page, OPEN_CHART_COUNT);
  await expectPaneDrawsSettled(page);
  // Only the draws the quote triggers count from here on.
  await page.evaluate(() => {
    (window as unknown as ChartTestWindow).__paneDraws = {};
  });
  await pushEvent(page, 'quote-update', INACTIVE_CHART_QUOTE);
  await expect.poll(async () => paneDrawCountOf(page, SECOND_PANE_INDEX)).toBeGreaterThan(0);
  await waitTwoAnimationFrames(page);
  expect(await paneDrawCountOf(page, FIRST_PANE_INDEX)).toBe(0);
});
