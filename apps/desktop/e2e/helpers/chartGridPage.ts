import type { Page } from '@playwright/test';
import { savedGroupOf, savedSelections, type SavedChartOptions } from './savedChartGroups';
import { brokerSymbolFixture, gotoWithStub, STUB_CHART_ID } from './tauriStub';

/** The layout the window draws two charts side by side in. */
export const TWO_PANE_LAYOUT_ID = 'columns-1-1';
/** The id the stub's own backend gives the first chart of a group it seeds. */
export const FIRST_CHART_ID = `${STUB_CHART_ID}-1`;
/** The id the stub's own backend gives the second chart of a group it seeds. */
export const SECOND_CHART_ID = `${STUB_CHART_ID}-2`;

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
