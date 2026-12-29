import type { ChartGroup, ChartSync, SavedChart } from '../chart-groups/chartGroups';
import type { ChartGroupsBackend } from '../chart-groups/chartGroupsBackend';
import { evenLayoutSizes, type ChartLayoutSizes } from '../chart/layout/chartLayoutSizes';
import { layoutAfterRemovingPane, type ChartLayout } from '../chart/layout/chartLayouts';
import { chartsForLayout } from './chartsForLayout';
import { handOverChart } from './handOverChart';
import { mergeValidChartSelections } from './mergeSelections';
import type { OpenChart } from './openChart';
import {
  activeChartOf,
  hiddenTabsOf,
  liveChartIdsOf,
  openChartOfKey,
  openingChartOf,
  savedTabsOf,
  trimHiddenTabs,
  type HiddenTabCache,
  type OpenChartsFields,
  type OpenChartsStore,
} from './openChartsStore';
import { shownSelectionOf } from './shownSelection';
import { attemptSend, createWindowSends, type WindowSends } from './windowSends';

/** What a window can change about its open charts: which of them is active, and the layout they take. */
export interface OpenChartActions {
  /** Makes the open chart `key` names the active one; a key no chart has throws. */
  activateChart(key: string): void;
  /**
   * Draws the window's charts in `layout`: the charts the layout needs are created and shown, the ones it
   * has no pane for leave the window. A window with no group, or one already showing `layout`, sends nothing.
   */
  changeLayout(layout: ChartLayout): void;
  /**
   * Closes the single chart `key` names from a multi-chart layout and adjusts the layout to the remaining
   * charts, keeping them live in place. A lone chart or a window with no group sends nothing.
   */
  closeChart(key: string): void;
  /**
   * Gives the window's group `sizes` at once, for the dividers of the layout `layoutId` names: a window with
   * no group, or one drawing another layout since, keeps the sizes it has. Nothing is sent until they are saved.
   */
  resizeLayout(layoutId: string, sizes: ChartLayoutSizes): void;
  /**
   * Queues one save of the group on screen now, as the store holds it when the save's turn comes, so the
   * sizes of a group that took another layout in the meantime are never saved over it.
   */
  saveLayoutSizes(): void;
  /**
   * Takes the group's sync switches: the store at once, then one save of the group on screen at that moment,
   * as the store holds it at the save's turn. A window with no group keeps no switches. Turning the symbol
   * (or interval) switch on hands the active chart's shown symbol (or interval) to every other open chart;
   * turning it off changes no chart.
   */
  setSync(sync: ChartSync): void;
}

/** What changing a window's charts and tabs takes: store, backend, where a chart opens, refusals, queue. */
export interface OpenChartActionsOptions {
  readonly store: OpenChartsStore;
  readonly backend: ChartGroupsBackend;
  /** Opens one saved chart of `groups`, which the charts a window needs come from. */
  readonly openChart: (groups: readonly ChartGroup[], chart: SavedChart) => OpenChart;
  /** Optionally loads cached bars onto newly opened charts before they replace the ones on screen. */
  readonly preloadSavedBars?: (charts: readonly OpenChart[]) => Promise<void>;
  readonly onFailed: (error: unknown) => void;
  /**
   * The queue the window's sends take their turns in, shared with its tab actions. A window that passes none
   * sends in a queue of its own.
   */
  readonly sends?: WindowSends;
}

/** A window's action options once the queue it sends in is known: what a queued save of a tab runs with. */
export type QueuedChartActions = OpenChartActionsOptions & { readonly sends: WindowSends };

/** The saved group `loaded` with the name and switches the store holds now, which may have changed meantime. */
function groupWithStoredNameAndSync(loaded: ChartGroup, stored: ChartGroup | undefined): ChartGroup {
  return stored === undefined ? loaded : { ...loaded, name: stored.name, sync: stored.sync };
}

/** The ids the saved charts `charts` are drawn under, in position order. */
export function chartIdsOf(charts: readonly SavedChart[]): string[] {
  return charts.map((chart) => chart.chartId);
}

/** The saved group `groupId` names; a group the saved list no longer holds is an error naming it. */
export function savedGroupById(groups: readonly ChartGroup[], groupId: string): ChartGroup {
  const group = groups.find((entry) => entry.groupId === groupId);
  if (group === undefined) {
    throw new Error(`The saved chart groups hold no group "${groupId}".`);
  }
  return group;
}

/** The tab `groupId` names as the store holds it now, or the group on screen when its tabs lack it. */
function savedTabById(state: OpenChartsFields, groupId: string): ChartGroup | undefined {
  const tab = savedTabsOf(state).find((entry) => entry.groupId === groupId);
  if (tab !== undefined) {
    return tab;
  }
  return state.group?.groupId === groupId ? state.group : undefined;
}

/** The loaded tabs keeping the selections the window's charts show, whose saves may still be in flight. */
function tabsWithShownSelections(state: OpenChartsFields, groups: readonly ChartGroup[]): readonly ChartGroup[] {
  const open = [...state.charts, ...hiddenTabsOf(state).flatMap((tab) => tab.charts)];
  const storedTabs = savedTabsOf(state);
  return groups.map((group) => {
    const stored = storedTabs.find((tab) => tab.groupId === group.groupId);
    const charts = group.charts.map((chart) =>
      mergeValidChartSelections(
        chart,
        stored?.charts.find((entry) => entry.chartId === chart.chartId),
        open.find((entry) => entry.key === chart.chartId),
      ),
    );
    return { ...group, charts };
  });
}

/** Queues one save of the tab `groupId` names, saved as the store holds it at the save's turn. */
export function queueTabSave(actions: QueuedChartActions, groupId: string): void {
  actions.sends.queue(async () => {
    const tab = savedTabById(actions.store.getState(), groupId);
    if (tab === undefined) {
      return;
    }
    await attemptSend(() => actions.backend.saveGroup(tab), actions.onFailed);
  });
}

/** What a move onto other charts takes: the tabs, the group moved onto, its charts and the ones opened. */
export interface LayoutPlan {
  /** The saved groups the charts the window opens anew come from. */
  readonly groups: readonly ChartGroup[];
  /** The saved group the window moves onto. */
  readonly target: ChartGroup;
  /** Every saved chart of the target, the created ones and the seeded selections in, in position order. */
  readonly groupCharts: readonly SavedChart[];
  /** The charts the window has open after the move, in position order. */
  readonly openCharts: readonly OpenChart[];
  /** The chart the backend was told the window shows. */
  readonly toldKey: string;
  /** The cached hidden tabs kept live after this move; preserves current cache when omitted. */
  readonly hiddenTabs?: readonly HiddenTabCache[];
}

/**
 * Moves the window onto the charts `plan` opens in one store change, handing the active chart's tool over, and
 * answers the group the window holds: `group` showing the chart the window is left on.
 */
export function enterPlan(
  store: OpenChartsStore,
  plan: LayoutPlan,
  group: ChartGroup,
  tabs: readonly ChartGroup[],
): ChartGroup {
  const state = store.getState();
  const stillShown = plan.openCharts.some((chart) => chart.key === state.activeKey);
  const activeChartId = stillShown ? state.activeKey : plan.toldKey;
  const held: ChartGroup = { ...group, activeChartId };
  const next: OpenChartsFields = {
    charts: plan.openCharts,
    activeKey: activeChartId,
    group: held,
    groups: tabs,
    hiddenTabs: plan.hiddenTabs ?? hiddenTabsOf(state),
  };
  handOverChart(activeChartOf(state), openChartOfKey(next, activeChartId));
  store.setState(next);
  return held;
}

/**
 * How a window changes its active chart and its layout: the store moves at once, then the backend hears
 * which charts are open, then the group is saved. Sends run one after another, so the backend keeps the
 * last choice.
 */
export function createOpenChartActions(options: OpenChartActionsOptions): OpenChartActions {
  const { store, backend, openChart, onFailed } = options;
  const sends = options.sends ?? createWindowSends(store.getState().activeKey);
  const actions: QueuedChartActions = { ...options, sends };

  /** Moves the active chart to `key`: the store change and the charts' picked tool move in one step. */
  const showActiveChart = (key: string, group: ChartGroup | undefined): void => {
    const state = store.getState();
    handOverChart(activeChartOf(state), openChartOfKey(state, key));
    store.setState(group === undefined ? { activeKey: key } : { activeKey: key, group });
  };

  /** Puts the store back on the chart the backend last accepted, unless another chart became active since. */
  const goBack = (askedKey: string): void => {
    const state = store.getState();
    if (state.activeKey !== askedKey) {
      return;
    }
    const group = state.group;
    const accepted = sends.acceptedKey;
    showActiveChart(accepted, group === undefined ? undefined : { ...group, activeChartId: accepted });
  };

  /** Shows the charts the window has open and then saves its group; a refused show sends no save. */
  const sendActivation = async (askedKey: string): Promise<void> => {
    const state = store.getState();
    const group = state.group;
    if (group === undefined || !state.charts.some((chart) => chart.key === askedKey)) {
      return;
    }
    try {
      await backend.showCharts(liveChartIdsOf(state.charts, hiddenTabsOf(state)), askedKey);
    } catch (error: unknown) {
      goBack(askedKey);
      onFailed(error);
      return;
    }
    sends.acceptedKey = askedKey;
    await attemptSend(() => backend.saveGroup({ ...group, activeChartId: askedKey }), onFailed);
  };

  /** Creates and seeds the charts `layout` needs and shows them, answering what the window then moves to. */
  const showLayoutCharts = async (group: ChartGroup, layout: ChartLayout): Promise<LayoutPlan> => {
    const loadedTabs = await backend.loadGroups();
    const state = store.getState();
    const groups = tabsWithShownSelections(state, loadedTabs);
    const loaded = groupWithStoredNameAndSync(savedGroupById(groups, group.groupId), state.group);
    const target = { ...loaded, activeChartId: state.activeKey };
    const { shownCharts, groupCharts } = await chartsForLayout(backend, target, layout, {
      openChartKeys: state.charts.map((chart) => chart.key),
      shown: shownSelectionOf(activeChartOf(state)),
    });
    const toldKey = openingChartOf(target, shownCharts).chartId;
    const keptHidden = trimHiddenTabs(
      shownCharts.length,
      hiddenTabsOf(state).filter((tab) => tab.groupId !== group.groupId),
    );
    await backend.showCharts(liveChartIdsOf(shownCharts, keptHidden), toldKey);
    const openCharts = shownCharts.map(
      (chart) => store.getState().charts.find((open) => open.key === chart.chartId) ?? openChart(groups, chart),
    );
    return { groups, target, groupCharts, openCharts, toldKey, hiddenTabs: keptHidden };
  };

  /** Moves the window onto the plan's charts in one store change, handing the tool over, then saves it. */
  const moveOntoLayout = async (plan: LayoutPlan, layout: ChartLayout): Promise<void> => {
    sends.acceptedKey = plan.toldKey;
    const state = store.getState();
    const target = groupWithStoredNameAndSync(
      { ...plan.target, layout, sizes: evenLayoutSizes(layout), charts: plan.groupCharts },
      state.group,
    );
    const tabs = state.groups.map((tab) => (tab.groupId === target.groupId ? target : tab));
    const held = enterPlan(store, plan, target, tabs);
    await backend.saveGroup(held);
  };

  /** One layout change's turn: nothing for a window with no group, or one already showing `layout`. */
  const changeLayoutTurn = async (layout: ChartLayout): Promise<void> => {
    const group = store.getState().group;
    if (group === undefined || group.layout.id === layout.id) {
      return;
    }
    await attemptSend(async () => {
      const plan = await showLayoutCharts(group, layout);
      await moveOntoLayout(plan, layout);
    }, onFailed);
  };

  const activateChart = (key: string): void => {
    const state = store.getState();
    openChartOfKey(state, key);
    const group = state.group;
    if (key === state.activeKey || group === undefined) {
      return;
    }
    showActiveChart(key, { ...group, activeChartId: key });
    sends.queue(() => sendActivation(key));
  };

  const changeLayout = (layout: ChartLayout): void => {
    sends.queue(() => changeLayoutTurn(layout));
  };

  const closeChartTurn = async (key: string): Promise<void> => {
    const state = store.getState();
    const group = state.group;
    if (group === undefined || state.charts.length <= 1) {
      return;
    }
    const closedIndex = state.charts.findIndex((chart) => chart.key === key);
    if (closedIndex < 0) {
      return;
    }
    const nextLayout = layoutAfterRemovingPane(group.layout, closedIndex);
    const remainingOpen = state.charts.filter((chart) => chart.key !== key);
    const nextActiveKey =
      state.activeKey === key ? remainingOpen[Math.min(closedIndex, remainingOpen.length - 1)].key : state.activeKey;
    const keptHidden = trimHiddenTabs(
      remainingOpen.length,
      hiddenTabsOf(state).filter((tab) => tab.groupId !== group.groupId),
    );
    await attemptSend(async () => {
      await backend.showCharts(liveChartIdsOf(remainingOpen, keptHidden), nextActiveKey);
      await backend.closeChart(group.groupId, key);
      const loadedTabs = await backend.loadGroups();
      const current = store.getState();
      const groups = tabsWithShownSelections(current, loadedTabs);
      const loaded = groupWithStoredNameAndSync(savedGroupById(groups, group.groupId), current.group);
      const nextGroup: ChartGroup = {
        ...loaded,
        layout: nextLayout,
        sizes: evenLayoutSizes(nextLayout),
        activeChartId: nextActiveKey,
      };
      sends.acceptedKey = nextActiveKey;
      const nextTabs = groups.map((tab) => (tab.groupId === nextGroup.groupId ? nextGroup : tab));
      const plan: LayoutPlan = {
        groups: nextTabs,
        target: nextGroup,
        groupCharts: nextGroup.charts,
        openCharts: remainingOpen,
        toldKey: nextActiveKey,
        hiddenTabs: keptHidden,
      };
      const held = enterPlan(store, plan, nextGroup, nextTabs);
      await backend.saveGroup(held);
    }, onFailed);
  };

  const closeChart = (key: string): void => {
    sends.queue(() => closeChartTurn(key));
  };

  /** Queues one save of the group on screen now, as savedTabsOf holds it at the save's turn. */
  const saveLayoutSizes = (): void => {
    const group = store.getState().group;
    if (group === undefined) {
      return;
    }
    queueTabSave(actions, group.groupId);
  };

  const resizeLayout = (layoutId: string, sizes: ChartLayoutSizes): void => {
    const group = store.getState().group;
    if (group === undefined || group.layout.id !== layoutId) {
      return;
    }
    store.setState({ group: { ...group, sizes } });
  };

  /**
   * Hands the active chart's shown symbol and interval to every other open chart the switches just turned on,
   * starting every pick in the same turn, each chart's symbol before its interval, so a later pick can never
   * overtake an earlier one.
   */
  const adoptShownSelection = async (sync: ChartSync, previous: ChartSync): Promise<void> => {
    const state = store.getState();
    const active = activeChartOf(state);
    const shown = shownSelectionOf(active);
    const symbol = sync.symbol && !previous.symbol ? shown.symbol : undefined;
    const timeframe = sync.interval && !previous.interval ? shown.timeframe : undefined;
    if (symbol === undefined && timeframe === undefined) {
      return;
    }
    const picks: Promise<void>[] = [];
    for (const chart of state.charts) {
      if (chart.key === active.key) {
        continue;
      }
      if (symbol !== undefined) {
        picks.push(chart.session.actions.chooseSymbolByName(symbol));
      }
      if (timeframe !== undefined) {
        picks.push(chart.session.actions.requestInterval(timeframe));
      }
    }
    await Promise.all(picks);
  };

  const setSync = (sync: ChartSync): void => {
    const group = store.getState().group;
    if (group === undefined) {
      return;
    }
    store.setState({ group: { ...group, sync } });
    void adoptShownSelection(sync, group.sync).catch(onFailed);
    saveLayoutSizes();
  };

  return { activateChart, changeLayout, closeChart, resizeLayout, saveLayoutSizes, setSync };
}
