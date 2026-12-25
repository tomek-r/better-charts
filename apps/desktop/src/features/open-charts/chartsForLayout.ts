import type { ChartGroup, ChartSelection, ChartSync, SavedChart } from '../chart-groups/chartGroups';
import type { ChartGroupsBackend } from '../chart-groups/chartGroupsBackend';
import type { ChartLayout } from '../chart/layout/chartLayouts';
import { NOTHING_SHOWN, type ShownSelection } from './shownSelection';

export interface LayoutCharts {
  /** The charts the layout has a pane for, in position order. */
  readonly shownCharts: readonly SavedChart[];
  /** Every chart of the group, in position order, the created ones and the seeded selections in. */
  readonly groupCharts: readonly SavedChart[];
}

interface LayoutChartsOptions {
  /** Charts the window has open keep their own selections. */
  readonly openChartKeys?: readonly string[];
  /** What the active chart shows, standing in for its saved selection of that account. */
  readonly shown?: ShownSelection;
}

export function chartWithSelection(chart: SavedChart, accountKey: string, selection: ChartSelection): SavedChart {
  return { ...chart, selections: new Map(chart.selections).set(accountKey, selection) };
}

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
 * The selection a chart takes for one account: the active chart's where it holds none, else the active
 * chart's symbol and interval where the group syncs them, and nothing when the chart keeps its own.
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

/**
 * The charts `layout` shows, the group's missing panes created one after another and each chart seeded with
 * the active chart's selections, together with the group's whole chart list.
 */
export async function chartsForLayout(
  backend: ChartGroupsBackend,
  group: ChartGroup,
  layout: ChartLayout,
  { openChartKeys = [], shown = NOTHING_SHOWN }: LayoutChartsOptions = {},
): Promise<LayoutCharts> {
  const charts = [...group.charts];
  while (charts.length < layout.paneCount) {
    charts.push(await backend.createChart(group.groupId));
  }
  const activeSelections = activeSelectionsOf(group, shown);
  const shownCharts: SavedChart[] = [];
  for (const chart of charts.slice(0, layout.paneCount)) {
    const adoption = openChartKeys.includes(chart.chartId) ? undefined : group.sync;
    shownCharts.push(await seededChart(backend, chart, activeSelections, adoption));
  }
  return { shownCharts, groupCharts: [...shownCharts, ...charts.slice(layout.paneCount)] };
}
