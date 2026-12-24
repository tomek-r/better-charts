import { expect, test, type Page } from '@playwright/test';
import { waitTwoAnimationFrames } from './helpers/animationFrames';
import { expectChartsDrawn, openTwoSymbolCharts, SECOND_CHART_ID } from './helpers/chartGridPage';
import { pushEvent, STUB_NOW } from './helpers/tauriStub';

interface LogicalRange {
  readonly from: number;
  readonly to: number;
}

interface ChartTestProbe {
  visibleRange(): LogicalRange | null;
  scrollToRange(range: LogicalRange): void;
}

interface ChartTestWindow {
  __chartTests?: ChartTestProbe[];
}

interface PaneDrawWindow {
  __paneDraws?: Record<number, number>;
}

type RectDrawMethod = 'clearRect' | 'fillRect';
type RangeEdge = keyof LogicalRange;

const OPEN_CHART_COUNT = 2;
const FIRST_PANE_INDEX = 0;
const SECOND_PANE_INDEX = 1;
const MOVED_RANGE: LogicalRange = { from: -2, to: 5 };
const RANGE_MATCH_DIGITS = 1;
const RESET_SHORTCUT = 'Control+R';
const EMPTY_PANE_X = 12;
const EMPTY_PANE_Y = 12;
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

async function installPaneDrawCounter(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const paneDrawWindow = window as unknown as PaneDrawWindow;
    paneDrawWindow.__paneDraws = {};

    const countPaneDraw = (context: CanvasRenderingContext2D): void => {
      const pane = context.canvas.closest('.chart-pane');
      if (pane === null) {
        return;
      }
      const panes = Array.from(document.querySelectorAll('.chart-pane'));
      const paneIndex = panes.indexOf(pane);
      if (paneIndex < 0) {
        return;
      }
      const draws = paneDrawWindow.__paneDraws ?? {};
      paneDrawWindow.__paneDraws = draws;
      draws[paneIndex] = (draws[paneIndex] ?? 0) + 1;
    };

    const patchRectDraw = (method: RectDrawMethod): void => {
      const prototype = CanvasRenderingContext2D.prototype;
      const original = prototype[method];
      prototype[method] = function countedRectDraw(
        this: CanvasRenderingContext2D,
        x: number,
        y: number,
        width: number,
        height: number,
      ): void {
        countPaneDraw(this);
        original.call(this, x, y, width, height);
      };
    };

    patchRectDraw('clearRect');
    patchRectDraw('fillRect');
  });
}

async function clearPaneDraws(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as unknown as PaneDrawWindow).__paneDraws = {};
  });
}

async function paneDrawCounts(page: Page): Promise<number[]> {
  return page.evaluate(() => {
    const draws = (window as unknown as PaneDrawWindow).__paneDraws ?? {};
    return Array.from(document.querySelectorAll('.chart-pane'), (_, index) => draws[index] ?? 0);
  });
}

async function paneDrawCountOf(page: Page, paneIndex: number): Promise<number> {
  const counts = await paneDrawCounts(page);
  return counts[paneIndex] ?? 0;
}

async function waitForPaint(page: Page): Promise<void> {
  await waitTwoAnimationFrames(page);
}

async function expectPaneDrawsSettled(page: Page): Promise<void> {
  let previous = await paneDrawCounts(page);
  await expect
    .poll(async () => {
      await waitForPaint(page);
      const current = await paneDrawCounts(page);
      const samePanes = current.length === previous.length;
      const settled = samePanes && current.every((count, index) => count === previous[index]);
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

async function waitForVisibleRange(page: Page, chartIndex: number): Promise<LogicalRange> {
  await expect.poll(async () => visibleRangeOf(page, chartIndex)).not.toBeNull();
  const range = await visibleRangeOf(page, chartIndex);
  if (range === null) {
    throw new Error(`Chart ${chartIndex} has no visible range.`);
  }
  return range;
}

async function scrollChartsTo(page: Page, range: LogicalRange): Promise<void> {
  await page.evaluate((logicalRange) => {
    const probes = (window as unknown as ChartTestWindow).__chartTests ?? [];
    for (const probe of probes) {
      probe.scrollToRange(logicalRange);
    }
  }, range);
}

async function expectRangeEdgeNear(page: Page, chartIndex: number, edge: RangeEdge, expected: number): Promise<void> {
  await expect
    .poll(async () => (await visibleRangeOf(page, chartIndex))?.[edge] ?? null)
    .toBeCloseTo(expected, RANGE_MATCH_DIGITS);
}

async function expectRangeNear(page: Page, chartIndex: number, expected: LogicalRange): Promise<void> {
  await expectRangeEdgeNear(page, chartIndex, 'from', expected.from);
  await expectRangeEdgeNear(page, chartIndex, 'to', expected.to);
}

test('the reset shortcut restores the view of the active chart only', async ({ page }) => {
  await openTwoSymbolCharts(page, { activeChartId: SECOND_CHART_ID });
  await expectChartsDrawn(page, OPEN_CHART_COUNT);
  const loadedSecondRange = await waitForVisibleRange(page, SECOND_PANE_INDEX);
  await scrollChartsTo(page, MOVED_RANGE);
  await expectRangeNear(page, FIRST_PANE_INDEX, MOVED_RANGE);
  await expectRangeNear(page, SECOND_PANE_INDEX, MOVED_RANGE);
  const secondPane = page.locator('.chart-pane').nth(SECOND_PANE_INDEX);
  await secondPane.click({ position: { x: EMPTY_PANE_X, y: EMPTY_PANE_Y } });
  await page.keyboard.press(RESET_SHORTCUT);
  await expectRangeNear(page, SECOND_PANE_INDEX, loadedSecondRange);
  await expectRangeNear(page, FIRST_PANE_INDEX, MOVED_RANGE);
});

test('a quote repaints only the chart of its symbol', async ({ page }) => {
  await installPaneDrawCounter(page);
  await openTwoSymbolCharts(page);
  await expectChartsDrawn(page, OPEN_CHART_COUNT);
  await expectPaneDrawsSettled(page);
  await clearPaneDraws(page);
  await pushEvent(page, 'quote-update', INACTIVE_CHART_QUOTE);
  await expect.poll(async () => paneDrawCountOf(page, SECOND_PANE_INDEX)).toBeGreaterThan(0);
  await waitForPaint(page);
  expect(await paneDrawCountOf(page, FIRST_PANE_INDEX)).toBe(0);
});
