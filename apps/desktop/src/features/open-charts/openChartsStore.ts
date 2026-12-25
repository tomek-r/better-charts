import { createFieldStore, type FieldStore } from '../../shared/store/fieldStore';
import type { SharedBridge } from '../bridge/SharedBridgeProvider';
import { browserSelectionStorage } from '../bridge/lastChartSelection/chartSelectionRecord';
import type { ChartGroup, SavedChart } from '../chart-groups/chartGroups';
import type { ChartGroupsBackend } from '../chart-groups/chartGroupsBackend';
import { createSavedChartSelections } from '../chart-groups/savedChartSelections';
import { createOpenChart, type OpenChart } from './openChart';

/** Key of the single chart a window opens on when it has no saved group to open. */
const FIRST_CHART_KEY = 'chart-1';

export interface OpenChartsFields {
  charts: readonly OpenChart[];
  /** The chart the header, the order ticket and the settings read. */
  activeKey: string;
  group: ChartGroup | undefined;
  /** Every saved group in tab order; empty while the window has no saved group. */
  groups: readonly ChartGroup[];
}

export type OpenChartsStore = FieldStore<OpenChartsFields>;

export interface SavedChartGroups {
  readonly groups: readonly ChartGroup[];
  readonly backend: ChartGroupsBackend;
  readonly onSaveFailed: (error: unknown) => void;
}

/** The first chart of the first group imports the browser's saved window. */
function isFirstSavedChart(groups: readonly ChartGroup[], chart: SavedChart): boolean {
  return groups[0]?.charts[0] === chart;
}

/** The group's active chart when the layout shows it, else the first chart the layout shows. */
export function openingChartOf(group: ChartGroup, shown: readonly SavedChart[]): SavedChart {
  const opening = shown.find((chart) => chart.chartId === group.activeChartId) ?? shown[0];
  if (opening === undefined) {
    throw new Error('The active group holds no chart the window shows.');
  }
  return opening;
}

export function openSavedChart(shared: SharedBridge, saved: SavedChartGroups, chart: SavedChart): OpenChart {
  return createOpenChart({
    shared,
    key: chart.chartId,
    chartId: chart.chartId,
    selectionStorage: createSavedChartSelections({
      backend: saved.backend,
      chart,
      imported: isFirstSavedChart(saved.groups, chart) ? browserSelectionStorage : undefined,
      onSaveFailed: saved.onSaveFailed,
    }),
  });
}

/**
 * The charts the active group's layout shows, or one chart without a saved group to open.
 * The charts the layout hides stay saved but get no records of their own.
 */
export function createOpenChartsStore(shared: SharedBridge, saved?: SavedChartGroups): OpenChartsStore {
  if (saved === undefined) {
    return createFieldStore<OpenChartsFields>({
      charts: [createOpenChart({ shared, key: FIRST_CHART_KEY })],
      activeKey: FIRST_CHART_KEY,
      group: undefined,
      groups: [],
    });
  }
  const group = saved.groups.find((entry) => entry.isActive);
  if (group === undefined) {
    throw new Error('The saved chart groups hold no active group.');
  }
  const shown = group.charts.slice(0, group.layout.paneCount);
  const activeKey = openingChartOf(group, shown).chartId;
  return createFieldStore<OpenChartsFields>({
    charts: shown.map((chart) => openSavedChart(shared, saved, chart)),
    activeKey,
    group: { ...group, activeChartId: activeKey },
    groups: saved.groups,
  });
}

/** `groups` with the group on screen standing in for its own entry, which may lag behind it. */
export function savedTabsOf(state: OpenChartsFields): readonly ChartGroup[] {
  const group = state.group;
  if (group === undefined) {
    return state.groups;
  }
  return state.groups.map((entry) => (entry.groupId === group.groupId ? group : entry));
}

/** The open chart `key` names; an unknown key is a broken invariant. */
export function openChartOfKey(state: OpenChartsFields, key: string): OpenChart {
  const chart = state.charts.find((entry) => entry.key === key);
  if (chart === undefined) {
    throw new Error(`No open chart has the key "${key}".`);
  }
  return chart;
}

export function activeChartOf(state: OpenChartsFields): OpenChart {
  return openChartOfKey(state, state.activeKey);
}
