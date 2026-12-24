import { createFieldStore, type FieldStore } from '../../shared/store/fieldStore';
import type { SharedBridge } from '../bridge/SharedBridgeProvider';
import { browserSelectionStorage } from '../bridge/lastChartSelection/chartSelectionRecord';
import type { ChartGroup, SavedChart } from '../chart-groups/chartGroups';
import type { ChartGroupsBackend } from '../chart-groups/chartGroupsBackend';
import { createSavedChartSelections } from '../chart-groups/savedChartSelections';
import { createOpenChart, type OpenChart } from './openChart';

/** The key the chart a window opens on is known by when it has no saved group to open. */
const FIRST_CHART_KEY = 'chart-1';

/** The charts a window has open, and which of them its shared surfaces follow. */
export interface OpenChartsFields {
  charts: readonly OpenChart[];
  /** The key of the chart the header, the order ticket and the settings read. */
  activeKey: string;
}

export type OpenChartsStore = FieldStore<OpenChartsFields>;

/** The saved groups a window opens its charts from, and where their selections are kept. */
export interface SavedChartGroups {
  readonly groups: readonly ChartGroup[];
  readonly backend: ChartGroupsBackend;
  readonly onSaveFailed: (error: unknown) => void;
}

/** The active chart of the window's active group, which is the chart it opens on. */
function activeSavedChartOf(groups: readonly ChartGroup[]): SavedChart {
  const group = groups.find((entry) => entry.isActive);
  if (group === undefined) {
    throw new Error('The saved chart groups hold no active group.');
  }
  const chart = group.charts.find((entry) => entry.chartId === group.activeChartId);
  if (chart === undefined) {
    throw new Error('The active group holds no active chart.');
  }
  return chart;
}

/** Whether `chart` is the first chart of the first group, which imports the browser's saved window. */
function isFirstSavedChart(groups: readonly ChartGroup[], chart: SavedChart): boolean {
  return groups[0]?.charts[0] === chart;
}

/** A window's open charts: the active chart of its active saved group, or one chart without a saved id. */
export function createOpenChartsStore(shared: SharedBridge, saved?: SavedChartGroups): OpenChartsStore {
  if (saved === undefined) {
    return createFieldStore<OpenChartsFields>({
      charts: [createOpenChart({ shared, key: FIRST_CHART_KEY })],
      activeKey: FIRST_CHART_KEY,
    });
  }
  const chart = activeSavedChartOf(saved.groups);
  const key = chart.chartId;
  const selectionStorage = createSavedChartSelections({
    backend: saved.backend,
    chart,
    imported: isFirstSavedChart(saved.groups, chart) ? browserSelectionStorage : undefined,
    onSaveFailed: saved.onSaveFailed,
  });
  return createFieldStore<OpenChartsFields>({
    charts: [createOpenChart({ shared, key, chartId: key, selectionStorage })],
    activeKey: key,
  });
}

/** The chart `activeKey` names; a key no chart has is a broken invariant, so it throws naming that key. */
export function activeChartOf(state: OpenChartsFields): OpenChart {
  const active = state.charts.find((chart) => chart.key === state.activeKey);
  if (active === undefined) {
    throw new Error(`No open chart has the key "${state.activeKey}".`);
  }
  return active;
}
