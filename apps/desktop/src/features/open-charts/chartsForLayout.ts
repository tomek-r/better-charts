import type { ChartGroup, ChartSelection, ChartSync, SavedChart } from '../chart-groups/chartGroups';
import type { ChartGroupsBackend } from '../chart-groups/chartGroupsBackend';
import type { ChartLayout } from '../chart/layout/chartLayouts';
import { NOTHING_SHOWN, type ShownSelection } from './shownSelection';

/** The charts a layout shows, and the whole chart list of the group with the changes made for them in. */
export interface LayoutCharts {
  /** The saved charts the layout has a pane for, in position order. */
  readonly shownCharts: readonly SavedChart[];
  /** Every saved chart of the group, in position order, the created ones and the seeded selections in. */
  readonly groupCharts: readonly SavedChart[];
}

/** What the window tells the charts a layout shows: which of them it has open, and what its active chart shows. */
export interface LayoutChartsOptions {
  /** The keys of the charts the window has open: the layout leaves their own selections as they are. */
  readonly openChartKeys?: readonly string[];
  /** What the active chart shows right now, standing in for its saved selection of that account. */
  readonly shown?: ShownSelection;
}

/** Which halves of the active chart's selection a chart the layout shows takes from it. */
interface SelectionAdoption {
  readonly symbol: boolean;
  readonly interval: boolean;
}

/** A chart the window already has open takes no switched half of the active chart's selection. */
const NO_ADOPTION: SelectionAdoption = { symbol: false, interval: false };

/** The selections the group's active chart holds, keyed by the account the frontend scopes with. */
function selectionsOfActiveChart(group: ChartGroup): ReadonlyMap<string, ChartSelection> {
  const active = group.charts.find((chart) => chart.chartId === group.activeChartId);
  if (active === undefined) {
    throw new Error(`The chart group "${group.groupId}" holds no active chart.`);
  }
  return active.selections;
}

/** The active chart's selections, with what it shows right now standing in for its saved selection. */
function activeSelectionsOf(group: ChartGroup, shown: ShownSelection): ReadonlyMap<string, ChartSelection> {
  const selections = new Map(selectionsOfActiveChart(group));
  if (shown.accountKey === undefined || shown.symbol === undefined || shown.timeframe === undefined) {
    return selections;
  }
  selections.set(shown.accountKey, { symbol: shown.symbol, timeframe: shown.timeframe });
  return selections;
}

/** The switches one chart the layout shows takes: the group's, for a chart the window has not open. */
function adoptionOf(chartId: string, openChartKeys: readonly string[], sync: ChartSync): SelectionAdoption {
  return openChartKeys.includes(chartId) ? NO_ADOPTION : sync;
}

/** The selection `chart` takes for one account: the active chart's where it holds none, else its synced halves. */
function selectionFor(
  saved: ChartSelection | undefined,
  active: ChartSelection,
  adoption: SelectionAdoption,
): ChartSelection | undefined {
  if (saved === undefined) {
    return active;
  }
  const symbol = adoption.symbol ? active.symbol : saved.symbol;
  const timeframe = adoption.interval ? active.timeframe : saved.timeframe;
  if (symbol === saved.symbol && timeframe === saved.timeframe) {
    return undefined;
  }
  return { symbol, timeframe };
}

/** `chart` with `selection` held for `accountKey`, the chart itself left as it was. */
function chartWithSelection(chart: SavedChart, accountKey: string, selection: ChartSelection): SavedChart {
  const selections = new Map(chart.selections);
  selections.set(accountKey, selection);
  return { ...chart, selections };
}

/** Saves the selections `chart` takes from the active chart, one send after the other. */
async function seededChart(
  backend: ChartGroupsBackend,
  chart: SavedChart,
  activeSelections: ReadonlyMap<string, ChartSelection>,
  adoption: SelectionAdoption,
): Promise<SavedChart> {
  let seeded = chart;
  for (const [accountKey, active] of activeSelections) {
    const selection = selectionFor(seeded.selections.get(accountKey), active, adoption);
    if (selection === undefined) {
      continue;
    }
    await backend.saveSelection({ chartId: chart.chartId, accountKey }, selection);
    seeded = chartWithSelection(seeded, accountKey, selection);
  }
  return seeded;
}

/** The group's charts with the ones the layout has a pane for and the group lacks appended, one by one. */
async function withCreatedCharts(
  backend: ChartGroupsBackend,
  group: ChartGroup,
  paneCount: number,
): Promise<readonly SavedChart[]> {
  const charts = [...group.charts];
  while (charts.length < paneCount) {
    charts.push(await backend.createChart(group.groupId));
  }
  return charts;
}

/**
 * The saved charts `layout` shows of `group`: the first `paneCount` charts of the group, the missing ones
 * created one after another, and every chart among them that lacks a selection the group's active chart
 * holds for an account given that selection. A chart the window has not open takes the active chart's
 * symbol and interval as far as the group's switches sync them. The answer carries the group's whole
 * chart list as well.
 */
export async function chartsForLayout(
  backend: ChartGroupsBackend,
  group: ChartGroup,
  layout: ChartLayout,
  { openChartKeys = [], shown = NOTHING_SHOWN }: LayoutChartsOptions = {},
): Promise<LayoutCharts> {
  const charts = await withCreatedCharts(backend, group, layout.paneCount);
  const activeSelections = activeSelectionsOf(group, shown);
  const shownCharts: SavedChart[] = [];
  for (const chart of charts.slice(0, layout.paneCount)) {
    const adoption = adoptionOf(chart.chartId, openChartKeys, group.sync);
    shownCharts.push(await seededChart(backend, chart, activeSelections, adoption));
  }
  return { shownCharts, groupCharts: [...shownCharts, ...charts.slice(layout.paneCount)] };
}
