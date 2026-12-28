import { invoke } from '@tauri-apps/api/core';
import {
  readChartGroup,
  readChartGroups,
  readSavedChart,
  type ChartGroup,
  type ChartSelection,
  type SavedChart,
} from './chartGroups';

/**
 * Where the chart groups are kept: the saved tabs, which charts a window has open, the chart a group
 * adds, and the symbol and timeframe one chart shows one account. The interface is the whole
 * contract, so a build with another backend answers the same nine calls.
 */
export interface ChartGroupsBackend {
  /** Every saved group in tab order, exactly one of them active; a list this build cannot read rejects. */
  loadGroups(): Promise<readonly ChartGroup[]>;
  /** Appends an active group on the single layout with one chart and answers with it. */
  createGroup(): Promise<ChartGroup>;
  /** Makes one open group the active tab; a group no longer open rejects. */
  activateGroup(groupId: string): Promise<void>;
  /** Reorders the open groups as `groupIds` lists them; a list of any other groups rejects. */
  reorderGroups(groupIds: readonly string[]): Promise<void>;
  /** Closes one open group; the active tab and a group no longer open reject. */
  closeGroup(groupId: string): Promise<void>;
  /** Closes one chart of an open group, archiving its saved work; the group's last chart rejects. */
  closeChart(groupId: string, chartId: string): Promise<void>;
  /** Replaces the charts a window has open and which of them is active; a refused list changes nothing. */
  showCharts(chartIds: readonly string[], activeChartId: string): Promise<void>;
  /** Replaces the name, layout, sizes, sync switches and active chart of one saved group. */
  saveGroup(group: ChartGroup): Promise<void>;
  /** Appends a chart to one group on the default template and answers with it. */
  createChart(groupId: string): Promise<SavedChart>;
  /** Saves the symbol and timeframe one chart shows one account, named by the scope. */
  saveSelection(
    scope: { readonly chartId: string; readonly accountKey: string },
    selection: ChartSelection,
  ): Promise<void>;
}

/** The backend's nine commands, named after the trait they answer. */
const LOAD_GROUPS_COMMAND = 'load_chart_groups';
const CREATE_GROUP_COMMAND = 'create_chart_group';
const ACTIVATE_GROUP_COMMAND = 'activate_chart_group';
const REORDER_GROUPS_COMMAND = 'reorder_chart_groups';
const CLOSE_GROUP_COMMAND = 'close_chart_group';
const CLOSE_CHART_COMMAND = 'close_chart';
const SHOW_CHARTS_COMMAND = 'show_charts';
const SAVE_GROUP_COMMAND = 'save_chart_group';
const CREATE_CHART_COMMAND = 'create_chart';
const SAVE_SELECTION_COMMAND = 'save_chart_selection';

/** The backend of the desktop app: the nine Rust commands, and nothing else. */
export function createTauriChartGroupsBackend(): ChartGroupsBackend {
  return {
    loadGroups: async () => readChartGroups(await invoke(LOAD_GROUPS_COMMAND)),
    createGroup: async () => readChartGroup(await invoke(CREATE_GROUP_COMMAND)),
    activateGroup: async (groupId) => {
      await invoke(ACTIVATE_GROUP_COMMAND, { groupId });
    },
    reorderGroups: async (groupIds) => {
      await invoke(REORDER_GROUPS_COMMAND, { groupIds });
    },
    closeGroup: async (groupId) => {
      await invoke(CLOSE_GROUP_COMMAND, { groupId });
    },
    closeChart: async (groupId, chartId) => {
      await invoke(CLOSE_CHART_COMMAND, { groupId, chartId });
    },
    showCharts: async (chartIds, activeChartId) => {
      await invoke(SHOW_CHARTS_COMMAND, { chartIds, activeChartId });
    },
    saveGroup: async (group) => {
      await invoke(SAVE_GROUP_COMMAND, {
        groupId: group.groupId,
        name: group.name ?? null,
        layoutId: group.layout.id,
        layoutSizes: group.sizes,
        sync: group.sync,
        activeChartId: group.activeChartId,
      });
    },
    createChart: async (groupId) => readSavedChart(await invoke(CREATE_CHART_COMMAND, { groupId })),
    saveSelection: async ({ chartId, accountKey }, { symbol, timeframe }) => {
      await invoke(SAVE_SELECTION_COMMAND, { chartId, accountKey, symbol, timeframe });
    },
  };
}
