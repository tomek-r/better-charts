import type { ChartGroup, ChartSelection, SavedChart } from '../chart-groups/chartGroups';
import { chartWithSelection, chartsForLayout } from './chartsForLayout';
import {
  chartIdsOf,
  enterPlan,
  queueTabSave,
  savedGroupById,
  type LayoutPlan,
  type QueuedChartActions,
} from './openChartActions';
import { openingChartOf, savedTabsOf, type OpenChartsFields } from './openChartsStore';
import { shownSelectionOf, type ShownSelection } from './shownSelection';
import { attemptSend } from './windowSends';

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

/** The fewest tabs a window keeps: the last tab has no other tab to show in its place. */
const FEWEST_TABS = 2;

function chartShowing(state: OpenChartsFields, chart: SavedChart): SavedChart {
  const open = state.charts.find((entry) => entry.key === chart.chartId);
  if (open === undefined) {
    return chart;
  }
  const { accountKey, symbol, timeframe } = shownSelectionOf(open);
  if (accountKey === undefined || symbol === undefined || timeframe === undefined) {
    return chart;
  }
  return chartWithSelection(chart, accountKey, { symbol, timeframe });
}

/** `target` in its tab's place, with the tab the window leaves holding the selections its open charts show. */
function tabsAfterMove(state: OpenChartsFields, target: ChartGroup): readonly ChartGroup[] {
  const tabs = savedTabsOf(state);
  const withTarget = tabs.some((tab) => tab.groupId === target.groupId)
    ? tabs.map((tab) => (tab.groupId === target.groupId ? target : tab))
    : [...tabs, target];
  const left = state.group;
  if (left === undefined) {
    return withTarget;
  }
  const kept = { ...left, charts: left.charts.map((chart) => chartShowing(state, chart)) };
  return withTarget.map((entry) => (entry.groupId === kept.groupId ? kept : entry));
}

function tabWithLoadedCharts(state: OpenChartsFields, loaded: readonly ChartGroup[], groupId: string): ChartGroup {
  const stored = savedGroupById(savedTabsOf(state), groupId);
  return { ...stored, charts: savedGroupById(loaded, groupId).charts };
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

function sameTabs(tabs: readonly ChartGroup[], groupIds: readonly string[]): boolean {
  return groupIds.length === tabs.length && tabs.every((tab) => groupIds.includes(tab.groupId));
}

/**
 * How a window changes its saved tabs: every move, close, rename and reorder takes its turn in the window's
 * queue, so a layout change and a tab change never overtake each other.
 */
export function createChartTabActions(options: QueuedChartActions): ChartTabActions {
  const { store, backend, openChart, onFailed, sends } = options;

  /** The tabs the backend loads, none after reporting a refused load. */
  const loadTabs = (): Promise<readonly ChartGroup[] | undefined> => attemptSend(() => backend.loadGroups(), onFailed);

  /** Completes the target's layout, shows its charts and opens them, or reports the refusal and answers none. */
  const planTabCharts = (target: ChartGroup, tabs: readonly ChartGroup[]): Promise<LayoutPlan | undefined> =>
    attemptSend(async () => {
      const { shownCharts, groupCharts } = await chartsForLayout(backend, target, target.layout);
      const toldKey = openingChartOf(target, shownCharts).chartId;
      await backend.showCharts(chartIdsOf(shownCharts), toldKey);
      const openCharts = shownCharts.map((chart) => openChart(tabs, chart));
      return { groups: tabs, target, groupCharts, openCharts, toldKey };
    }, onFailed);

  const planShownTab = async (groupId: string): Promise<LayoutPlan | undefined> => {
    const loaded = await loadTabs();
    if (loaded === undefined) {
      return undefined;
    }
    const state = store.getState();
    const target = await attemptSend(async () => tabWithLoadedCharts(state, loaded, groupId), onFailed);
    if (target === undefined) {
      return undefined;
    }
    return planTabCharts(target, loaded);
  };

  /** Moves the window onto the plan's tab, keeping the tabs the store holds now, then makes that tab active. */
  const enterTab = async (plan: LayoutPlan): Promise<void> => {
    sends.acceptedKey = plan.toldKey;
    const state = store.getState();
    const saved = savedTabsOf(state).find((tab) => tab.groupId === plan.target.groupId);
    const target: ChartGroup = { ...(saved ?? plan.target), charts: plan.groupCharts };
    enterPlan(store, plan, target, tabsAfterMove(state, target));
    await attemptSend(() => backend.activateGroup(target.groupId), onFailed);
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
  const undoCreatedTab = (left: ChartGroup | undefined, created: ChartGroup): Promise<void> =>
    attemptSend(async () => {
      if (left !== undefined) {
        await backend.activateGroup(left.groupId);
      }
      await backend.closeGroup(created.groupId);
    }, onFailed);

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
      return { ...created, charts: [chartWithSelection(chart, accountKey, selection)] };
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

  /** One close's turn: the tab on screen first shows a neighbour, and the closed tab leaves the tabs. */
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
    await attemptSend(async () => {
      await backend.closeGroup(groupId);
      store.setState({ groups: savedTabsOf(store.getState()).filter((tab) => tab.groupId !== groupId) });
    }, onFailed);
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
    queueTabSave(options, groupId);
  };

  /** One reorder's turn: a refused order is reported, and the order the backend loads is taken again. */
  const reorderTurn = async (groupIds: readonly string[]): Promise<void> => {
    try {
      await backend.reorderGroups(groupIds);
    } catch (error: unknown) {
      onFailed(error);
      const tabs = await loadTabs();
      if (tabs !== undefined) {
        store.setState({ groups: tabs });
      }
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
