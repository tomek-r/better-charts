import type { ChartGroup, ChartSelection, SavedChart } from '../chart-groups/chartGroups';
import type { ChartGroupsBackend } from '../chart-groups/chartGroupsBackend';
import { chartsForLayout } from './chartsForLayout';
import { chartIdsOf, enterPlan, queueTabSave, savedGroupById, type LayoutPlan } from './openChartActions';
import type { OpenChart } from './openChart';
import { openingChartOf, savedTabsOf, type OpenChartsFields, type OpenChartsStore } from './openChartsStore';
import { shownSelectionOf, type ShownSelection } from './shownSelection';
import type { WindowSends } from './windowSends';

/** What a window can change about its saved tabs: the tab it shows, and which tabs it has. */
export interface ChartTabActions {
  /** Moves the window onto the tab `groupId` names; nothing for the tab on screen or a window with no group. */
  showTab(groupId: string): void;
  /** Adds a tab on `selection` and moves the window onto it; nothing without a symbol, timeframe and account. */
  addTab(selection: ShownSelection): void;
  /** Closes the tab `groupId` names; nothing for the last tab or a tab the window does not hold. */
  closeTab(groupId: string): void;
  /** Renames the tab `groupId` names, a blank or missing name clearing it; the store changes at once. */
  renameTab(groupId: string, name: string | undefined): void;
  /** Puts the tabs in the order `groupIds` lists; nothing unless they are exactly the window's tabs. */
  reorderTabs(groupIds: readonly string[]): void;
}

/** What changing the saved tabs takes: the store, the backend, the queue, where a chart opens, refusals. */
export interface ChartTabActionsOptions {
  readonly store: OpenChartsStore;
  readonly backend: ChartGroupsBackend;
  /** Opens one saved chart of `groups`, which the charts a tab move opens come from. */
  readonly openChart: (groups: readonly ChartGroup[], chart: SavedChart) => OpenChart;
  readonly onFailed: (error: unknown) => void;
  readonly sends: WindowSends;
}

/** The fewest tabs a window keeps: the last tab has no other tab to show in its place. */
const FEWEST_TABS = 2;

/** `chart` holding `selection` for `accountKey`, the chart left as it was. */
function chartHolding(chart: SavedChart, accountKey: string, selection: ChartSelection): SavedChart {
  return { ...chart, selections: new Map(chart.selections).set(accountKey, selection) };
}

/** `chart` holding the selection `shown` names, when it names a symbol, a timeframe and an account. */
function chartShowing(chart: SavedChart, shown: ShownSelection): SavedChart {
  const { accountKey, symbol, timeframe } = shown;
  if (accountKey === undefined || symbol === undefined || timeframe === undefined) {
    return chart;
  }
  return chartHolding(chart, accountKey, { symbol, timeframe });
}

/** The open chart `chartId` belongs to, absent while the window has no chart of that id open. */
function openChartById(state: OpenChartsFields, chartId: string): OpenChart | undefined {
  return state.charts.find((chart) => chart.key === chartId);
}

/** `group` with each of its charts the window has open holding the selection that chart shows right now. */
function groupWithShownSelections(state: OpenChartsFields, group: ChartGroup): ChartGroup {
  const charts = group.charts.map((chart) => {
    const open = openChartById(state, chart.chartId);
    return open === undefined ? chart : chartShowing(chart, shownSelectionOf(open));
  });
  return { ...group, charts };
}

/** `tabs` with the tab the window leaves standing in for its own entry, its charts' shown selections kept. */
function tabsLeftBehind(state: OpenChartsFields, tabs: readonly ChartGroup[], left: ChartGroup): readonly ChartGroup[] {
  const kept = groupWithShownSelections(state, left);
  return tabs.map((entry) => (entry.groupId === kept.groupId ? kept : entry));
}

/** The plan's tab as the store holds it now, with the charts the plan completed. */
function targetTabOf(state: OpenChartsFields, plan: LayoutPlan): ChartGroup {
  const saved = savedTabsOf(state).find((tab) => tab.groupId === plan.target.groupId);
  return { ...(saved ?? plan.target), charts: plan.groupCharts };
}

/** The tabs the window holds after moving onto `target`: the store's tabs now, target's charts and the left shown. */
function tabsAfterMove(state: OpenChartsFields, target: ChartGroup): readonly ChartGroup[] {
  const tabs = savedTabsOf(state);
  const withTarget = tabs.some((tab) => tab.groupId === target.groupId)
    ? tabs.map((tab) => (tab.groupId === target.groupId ? target : tab))
    : [...tabs, target];
  const left = state.group;
  return left === undefined ? withTarget : tabsLeftBehind(state, withTarget, left);
}

/** The tab to show in the place of `groupId`: its right neighbour, else its left one. */
function neighbourTab(tabs: readonly ChartGroup[], groupId: string): ChartGroup | undefined {
  const index = tabs.findIndex((tab) => tab.groupId === groupId);
  if (index < 0) {
    return undefined;
  }
  const right = tabs.at(index + 1);
  return right ?? (index === 0 ? undefined : tabs.at(index - 1));
}

/** The chart `group` holds alone, as a group the backend has just created holds exactly one. */
function onlyChartOf(group: ChartGroup): SavedChart {
  const chart = group.charts.at(0);
  if (chart === undefined) {
    throw new Error(`The chart group "${group.groupId}" holds no chart.`);
  }
  return chart;
}

/** The name `name` gives when it says something, absent for a blank or missing name. */
function trimmedName(name: string | undefined): string | undefined {
  const trimmed = name?.trim();
  return trimmed === undefined || trimmed === '' ? undefined : trimmed;
}

/** Whether `groupIds` names every tab of `tabs` once and nothing else. */
function sameTabs(tabs: readonly ChartGroup[], groupIds: readonly string[]): boolean {
  return groupIds.length === tabs.length && tabs.every((tab) => groupIds.includes(tab.groupId));
}

/**
 * How a window changes its saved tabs: one tab on screen at a time, every move, close, rename and reorder
 * taking its turn in the window's queue, so a layout change and a tab change never overtake each other.
 */
export function createChartTabActions({
  store,
  backend,
  openChart,
  onFailed,
  sends,
}: ChartTabActionsOptions): ChartTabActions {
  /** The tabs the backend loads; a refused load is reported and answers none. */
  const loadTabs = async (): Promise<readonly ChartGroup[] | undefined> => {
    try {
      return await backend.loadGroups();
    } catch (error: unknown) {
      onFailed(error);
      return undefined;
    }
  };

  /** Makes `groupId` the backend's active tab; a refusal is reported and the window keeps the tab it shows. */
  const activateTab = async (groupId: string): Promise<void> => {
    try {
      await backend.activateGroup(groupId);
    } catch (error: unknown) {
      onFailed(error);
    }
  };

  /** Completes the target's layout, shows its charts and opens them, or reports the refusal and answers none. */
  const planTabCharts = async (target: ChartGroup, tabs: readonly ChartGroup[]): Promise<LayoutPlan | undefined> => {
    try {
      const { shownCharts, groupCharts } = await chartsForLayout(backend, target, target.layout);
      const toldKey = openingChartOf(target, shownCharts).chartId;
      await backend.showCharts(chartIdsOf(shownCharts), toldKey);
      const openCharts = shownCharts.map((chart) => openChart(tabs, chart));
      return { groups: tabs, target, groupCharts, openCharts, toldKey };
    } catch (error: unknown) {
      onFailed(error);
      return undefined;
    }
  };

  /** The plan for the tab `groupId` names: the store's own tab with its loaded group's charts, laid out. */
  const planShownTab = async (groupId: string): Promise<LayoutPlan | undefined> => {
    const loaded = await loadTabs();
    if (loaded === undefined) {
      return undefined;
    }
    try {
      const stored = savedGroupById(savedTabsOf(store.getState()), groupId);
      const target = { ...stored, charts: savedGroupById(loaded, groupId).charts };
      return await planTabCharts(target, loaded);
    } catch (error: unknown) {
      onFailed(error);
      return undefined;
    }
  };

  /** Moves the window onto the plan's tab, keeping the tabs the store holds now, then makes that tab active. */
  const enterTab = async (plan: LayoutPlan): Promise<void> => {
    sends.acceptedKey = plan.toldKey;
    const state = store.getState();
    const target = targetTabOf(state, plan);
    enterPlan(store, plan, target, tabsAfterMove(state, target));
    await activateTab(target.groupId);
  };

  /** One switch to the tab `groupId` names, answering whether the window moved onto it. */
  const switchToTab = async (groupId: string): Promise<boolean> => {
    const state = store.getState();
    if (state.group === undefined || state.group.groupId === groupId) {
      return false;
    }
    const plan = await planShownTab(groupId);
    if (plan === undefined) {
      return false;
    }
    await enterTab(plan);
    return true;
  };

  const showTab = (groupId: string): void => {
    sends.queue(async () => {
      await switchToTab(groupId);
    });
  };

  /** Undoes a group that could not be moved onto: the tab the window had active again, then the new one closed. */
  const undoCreatedTab = async (left: ChartGroup | undefined, created: ChartGroup): Promise<void> => {
    try {
      if (left !== undefined) {
        await backend.activateGroup(left.groupId);
      }
      await backend.closeGroup(created.groupId);
    } catch (error: unknown) {
      onFailed(error);
    }
  };

  /** Creates a tab with `selection` in its chart, or reports the refusal and undoes the group it made. */
  const createTab = async (
    accountKey: string,
    selection: ChartSelection,
    left: ChartGroup | undefined,
  ): Promise<ChartGroup | undefined> => {
    let created: ChartGroup | undefined;
    try {
      created = await backend.createGroup();
      const chart = onlyChartOf(created);
      await backend.saveSelection({ chartId: chart.chartId, accountKey }, selection);
      return { ...created, charts: [chartHolding(chart, accountKey, selection)] };
    } catch (error: unknown) {
      onFailed(error);
      if (created !== undefined) {
        await undoCreatedTab(left, created);
      }
      return undefined;
    }
  };

  /** The plan for the tab `selection` asks for, undoing the new tab when its charts could not be shown. */
  const planAddedTab = async (
    accountKey: string,
    selection: ChartSelection,
    left: ChartGroup | undefined,
  ): Promise<LayoutPlan | undefined> => {
    const target = await createTab(accountKey, selection, left);
    if (target === undefined) {
      return undefined;
    }
    const plan = await planTabCharts(target, [...savedTabsOf(store.getState()), target]);
    if (plan === undefined) {
      await undoCreatedTab(left, target);
    }
    return plan;
  };

  const addTab = (shown: ShownSelection): void => {
    const { accountKey, symbol, timeframe } = shown;
    if (accountKey === undefined || symbol === undefined || timeframe === undefined) {
      return;
    }
    const selection: ChartSelection = { symbol, timeframe };
    sends.queue(async () => {
      const plan = await planAddedTab(accountKey, selection, store.getState().group);
      if (plan !== undefined) {
        await enterTab(plan);
      }
    });
  };

  /** One close's turn: the tab on screen first shows a neighbour, and the tab leaves the tabs once closed. */
  const closeTabTurn = async (groupId: string): Promise<void> => {
    const tabs = savedTabsOf(store.getState());
    if (tabs.length < FEWEST_TABS || !tabs.some((tab) => tab.groupId === groupId)) {
      return;
    }
    if (store.getState().group?.groupId === groupId) {
      const neighbour = neighbourTab(tabs, groupId);
      if (neighbour === undefined || !(await switchToTab(neighbour.groupId))) {
        return;
      }
    }
    try {
      await backend.closeGroup(groupId);
    } catch (error: unknown) {
      onFailed(error);
      return;
    }
    store.setState({ groups: savedTabsOf(store.getState()).filter((tab) => tab.groupId !== groupId) });
  };

  const closeTab = (groupId: string): void => {
    sends.queue(() => closeTabTurn(groupId));
  };

  const renameTab = (groupId: string, name: string | undefined): void => {
    const renamed = trimmedName(name);
    const state = store.getState();
    const group = state.group;
    const withName = (entry: ChartGroup): ChartGroup =>
      entry.groupId === groupId ? { ...entry, name: renamed } : entry;
    store.setState({
      group: group === undefined ? undefined : withName(group),
      groups: savedTabsOf(state).map(withName),
    });
    queueTabSave(sends, store, backend, onFailed, groupId);
  };

  /** Takes the tabs the backend loads again, reporting a refused load. */
  const restoreTabs = async (): Promise<void> => {
    const tabs = await loadTabs();
    if (tabs !== undefined) {
      store.setState({ groups: tabs });
    }
  };

  /** One reorder's turn: a refusal is reported and the order the backend loads is taken again. */
  const reorderTurn = async (groupIds: readonly string[]): Promise<void> => {
    try {
      await backend.reorderGroups(groupIds);
    } catch (error: unknown) {
      onFailed(error);
      await restoreTabs();
    }
  };

  const reorderTabs = (groupIds: readonly string[]): void => {
    const tabs = savedTabsOf(store.getState());
    if (!sameTabs(tabs, groupIds)) {
      return;
    }
    store.setState({ groups: groupIds.map((groupId) => savedGroupById(tabs, groupId)) });
    sends.queue(() => reorderTurn(groupIds));
  };

  return { showTab, addTab, closeTab, renameTab, reorderTabs };
}
