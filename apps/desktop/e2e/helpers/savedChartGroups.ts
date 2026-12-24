import { STUB_ACCOUNT_KEY } from './savedSelection';
import type { StubChartGroup, StubChartGroupChart, StubChartSelection } from './tauriStub';

/** The template a chart of a saved group runs when the spec cares about nothing else of that chart. */
const DEFAULT_TEMPLATE_ID = 'default';

/** The id the stub's own backend gives the one group it starts from with nothing saved. */
const STUB_GROUP_ID = 'stub-group';

/** One chart of a saved group: its id and, when it shows a saved symbol, its selection. */
export interface SavedChartOptions {
  readonly chartId: string;
  readonly selections?: Record<string, StubChartSelection>;
}

/** What the group a spec saves is made of: its layout, its charts in order, and the chart it follows. */
export interface SavedGroupOptions {
  readonly layoutId: string;
  /** Each chart's id, or the chart with the selections it was saved with. */
  readonly charts: readonly (string | SavedChartOptions)[];
  readonly activeChartId: string;
}

/** The symbol and timeframe one chart shows one account, as the app saves it. */
export function savedSelections(symbol: string, timeframe: string): Record<string, StubChartSelection> {
  return { [STUB_ACCOUNT_KEY]: { symbol, timeframe } };
}

/** One chart of a saved group, on the default template, showing the selections the spec gave it. */
function chartOf(entry: string | SavedChartOptions): StubChartGroupChart {
  const chart: SavedChartOptions = typeof entry === 'string' ? { chartId: entry } : entry;
  return { chartId: chart.chartId, templateId: DEFAULT_TEMPLATE_ID, selections: chart.selections ?? {} };
}

/**
 * One saved chart group, as `load_chart_groups` answers it: the stub's own group id, the layout, the
 * charts and the active chart the spec names, its crosshair the only sync switch and the layout's sizes.
 */
export function savedGroupOf({ layoutId, charts, activeChartId }: SavedGroupOptions): StubChartGroup {
  return {
    groupId: STUB_GROUP_ID,
    name: null,
    layoutId,
    layoutSizes: null,
    sync: { symbol: false, interval: false, crosshair: true, time: false, dateRange: false },
    activeChartId,
    isActive: true,
    charts: charts.map(chartOf),
  };
}
