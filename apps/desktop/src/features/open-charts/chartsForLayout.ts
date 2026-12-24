import type { ChartGroup, ChartSelection, SavedChart } from '../chart-groups/chartGroups';
import type { ChartGroupsBackend } from '../chart-groups/chartGroupsBackend';
import type { ChartLayout } from '../chart/layout/chartLayouts';

/** The charts a layout shows, and the whole chart list of the group with the changes made for them in. */
export interface LayoutCharts {
  /** The saved charts the layout has a pane for, in position order. */
  readonly shownCharts: readonly SavedChart[];
  /** Every saved chart of the group, in position order, the created ones and the seeded selections in. */
  readonly groupCharts: readonly SavedChart[];
}

/** The selections the group's active chart holds, keyed by the account the frontend scopes with. */
function selectionsOfActiveChart(group: ChartGroup): ReadonlyMap<string, ChartSelection> {
  const active = group.charts.find((chart) => chart.chartId === group.activeChartId);
  if (active === undefined) {
    throw new Error(`The chart group "${group.groupId}" holds no active chart.`);
  }
  return active.selections;
}

/** `chart` with `selection` held for `accountKey`, the chart itself left as it was. */
function chartWithSelection(chart: SavedChart, accountKey: string, selection: ChartSelection): SavedChart {
  const selections = new Map(chart.selections);
  selections.set(accountKey, selection);
  return { ...chart, selections };
}

/** Saves `chart`'s missing selections for the accounts `activeSelections` holds, one send after the other. */
async function seededChart(
  backend: ChartGroupsBackend,
  chart: SavedChart,
  activeSelections: ReadonlyMap<string, ChartSelection>,
): Promise<SavedChart> {
  let seeded = chart;
  for (const [accountKey, selection] of activeSelections) {
    if (seeded.selections.has(accountKey)) {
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
 * holds for an account given that selection. The answer carries the group's whole chart list as well.
 */
export async function chartsForLayout(
  backend: ChartGroupsBackend,
  group: ChartGroup,
  layout: ChartLayout,
): Promise<LayoutCharts> {
  const charts = await withCreatedCharts(backend, group, layout.paneCount);
  const activeSelections = selectionsOfActiveChart(group);
  const shownCharts: SavedChart[] = [];
  for (const chart of charts.slice(0, layout.paneCount)) {
    shownCharts.push(await seededChart(backend, chart, activeSelections));
  }
  return { shownCharts, groupCharts: [...shownCharts, ...charts.slice(layout.paneCount)] };
}
