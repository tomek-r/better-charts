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
interface LayoutChartsOptions {
  /** The keys of the charts the window has open: the layout leaves their own selections as they are. */
  readonly openChartKeys?: readonly string[];
  /** What the active chart shows right now, standing in for its saved selection of that account. */
  readonly shown?: ShownSelection;
}

/** `chart` with `selection` held for `accountKey`, the chart itself left as it was. */
export function chartWithSelection(chart: SavedChart, accountKey: string, selection: ChartSelection): SavedChart {
  return { ...chart, selections: new Map(chart.selections).set(accountKey, selection) };
}

/** The active chart's selections, what it shows right now standing in for its saved selection of that account. */
function activeSelectionsOf(group: ChartGroup, shown: ShownSelection): ReadonlyMap<string, ChartSelection> {
  const active = group.charts.find((chart) => chart.chartId === group.activeChartId);
  if (active === undefined) {
    throw new Error(`The chart group "${group.groupId}" holds no active chart.`);
  }
  const selections = new Map(active.selections);
  if (shown.accountKey === undefined || shown.symbol === undefined || shown.timeframe === undefined) {
    return selections;
  }
  selections.set(shown.accountKey, { symbol: shown.symbol, timeframe: shown.timeframe });
  return selections;
}

/**
 * The selection `chart` takes for one account: the active chart's where it holds none, else its synced
 * halves. `adoption` is the group's switches, absent for a chart the window already has open.
 */
function selectionFor(
  saved: ChartSelection | undefined,
  active: ChartSelection,
  adoption: ChartSync | undefined,
): ChartSelection | undefined {
  if (saved === undefined) {
    return active;
  }
  if (adoption === undefined) {
    return undefined;
  }
  const symbol = adoption.symbol ? active.symbol : saved.symbol;
  const timeframe = adoption.interval ? active.timeframe : saved.timeframe;
  if (symbol === saved.symbol && timeframe === saved.timeframe) {
    return undefined;
  }
  return { symbol, timeframe };
}

/** Saves the selections `chart` takes from the active chart, one send after the other. */
async function seededChart(
  backend: ChartGroupsBackend,
  chart: SavedChart,
  activeSelections: ReadonlyMap<string, ChartSelection>,
  adoption: ChartSync | undefined,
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
    const adoption = openChartKeys.includes(chart.chartId) ? undefined : group.sync;
    shownCharts.push(await seededChart(backend, chart, activeSelections, adoption));
  }
  return { shownCharts, groupCharts: [...shownCharts, ...charts.slice(layout.paneCount)] };
}
