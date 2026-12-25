import { expect, type Locator, type Page } from '@playwright/test';
import { TREND_LINES_GROUP, TREND_LINES_MENU } from './drawingToolsPage';
import { savedGroupOf, savedSelections, type SavedChartOptions } from './savedChartGroups';
import { brokerSymbolFixture, gotoWithStub, STUB_CHART_ID } from './tauriStub';
import { pickRailTool, type RailGroupRef } from './toolRailPage';

/** The layout the window draws two charts side by side in. */
export const TWO_PANE_LAYOUT_ID = 'columns-1-1';
/** The id the stub's own backend gives the first chart of a group it seeds. */
export const FIRST_CHART_ID = `${STUB_CHART_ID}-1`;
/** The id the stub's own backend gives the second chart of a group it seeds. */
export const SECOND_CHART_ID = `${STUB_CHART_ID}-2`;
/** The rail group that holds the trend line, and the label its row carries in the group's flyout. */
export const TREND_LINE_GROUP: RailGroupRef = { id: TREND_LINES_GROUP, label: TREND_LINES_MENU };
export const TREND_LINE_LABEL = 'Trendline';

/** The first chart of a two-chart group, showing EURUSD on M5. */
const EURUSD_CHART: SavedChartOptions = {
  chartId: STUB_CHART_ID,
  selections: savedSelections('EURUSD', 'M5'),
};

/** The second chart of a two-chart group, showing a symbol and timeframe of its own. */
const GBPUSD_CHART: SavedChartOptions = {
  chartId: SECOND_CHART_ID,
  selections: savedSelections('GBPUSD', 'M15'),
};

/** Which of the two charts the window follows: the first, EURUSD, while a spec names none. */
export interface TwoSymbolChartOptions {
  readonly activeChartId?: string;
}

/** Opens the window on the EURUSD and GBPUSD charts, both symbols the broker lists so each reopens saved. */
export async function openTwoSymbolCharts(page: Page, options: TwoSymbolChartOptions = {}): Promise<void> {
  const group = savedGroupOf({
    layoutId: TWO_PANE_LAYOUT_ID,
    charts: [EURUSD_CHART, GBPUSD_CHART],
    activeChartId: options.activeChartId ?? STUB_CHART_ID,
  });
  await gotoWithStub(page, {
    chartGroups: [group],
    brokerSymbols: [
      brokerSymbolFixture('EURUSD', 'Euro vs US Dollar'),
      brokerSymbolFixture('GBPUSD', 'Great British Pound vs US Dollar'),
    ],
  });
}

/** One live chart's test API, as the page exposes the chart's data and drawings through it. */
interface ChartProbe {
  data: () => unknown;
  drawings: () => readonly unknown[];
}

/** The bars each live chart has drawn, in the order the window created the charts. */
async function chartBarCounts(page: Page): Promise<number[]> {
  return page.evaluate(() => {
    const countOf = (data: unknown): number => {
      if (Array.isArray(data)) {
        return data.length;
      }
      const bars = (data as { bars?: unknown } | null)?.bars;
      return Array.isArray(bars) ? bars.length : 0;
    };
    const probes = (window as unknown as { __chartTests?: ChartProbe[] }).__chartTests ?? [];
    return probes.map((probe) => countOf(probe.data()));
  });
}

/** Waits until the window has drawn bars for `count` live charts, and no other chart has any. */
export async function expectChartsDrawn(page: Page, count: number): Promise<void> {
  await expect.poll(async () => (await chartBarCounts(page)).filter((bars) => bars > 0).length).toBe(count);
}

/** How many drawings each live chart holds, in the order the window created the charts. */
export async function chartDrawingCounts(page: Page): Promise<number[]> {
  return page.evaluate(() => {
    const probes = (window as unknown as { __chartTests?: ChartProbe[] }).__chartTests ?? [];
    return probes.map((probe) => probe.drawings().length);
  });
}

/**
 * Shares of the pane's width where the stub bars sit: a tool anchors its point on a bar, so each end is clicked over
 * the first bar (left) or the last one (right) instead of over the empty space left of the first bar.
 */
const TREND_LINE_LEFT_X_SHARE = 0.65;
const TREND_LINE_RIGHT_X_SHARE = 0.74;

/** Shares of the pane's height that keep the two ends of the line apart. */
const TREND_LINE_LEFT_Y_SHARE = 0.35;
const TREND_LINE_RIGHT_Y_SHARE = 0.65;

/** Clicks one end of a trend line across `pane`, over the first bar of the left end and the last bar of the right. */
export async function clickTrendLinePoint(pane: Locator, end: 'left' | 'right'): Promise<void> {
  const box = await pane.boundingBox();
  if (box === null) {
    throw new Error('The chart pane has no box to click a trend line point in.');
  }
  const left = end === 'left';
  const x = box.width * (left ? TREND_LINE_LEFT_X_SHARE : TREND_LINE_RIGHT_X_SHARE);
  const y = box.height * (left ? TREND_LINE_LEFT_Y_SHARE : TREND_LINE_RIGHT_Y_SHARE);
  await pane.click({ position: { x, y } });
}

/** Opens two symbol charts with EURUSD active and the trend line picked, and returns the other pane. */
export async function openWithTrendLineOnFirst(page: Page): Promise<Locator> {
  await openTwoSymbolCharts(page, { activeChartId: STUB_CHART_ID });
  await expectChartsDrawn(page, 2);
  const otherPane = page.locator('.chart-pane').nth(1);
  await pickRailTool(page, TREND_LINE_GROUP, TREND_LINE_LABEL);
  return otherPane;
}
