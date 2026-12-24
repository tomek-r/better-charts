import type { ChartGroup, SavedChart } from '../chart-groups/chartGroups';
import type { ChartGroupsBackend } from '../chart-groups/chartGroupsBackend';
import { evenLayoutSizes, type ChartLayoutSizes } from '../chart/layout/chartLayoutSizes';
import type { ChartLayout } from '../chart/layout/chartLayouts';
import { chartsForLayout } from './chartsForLayout';
import { handOverChart } from './handOverChart';
import type { OpenChart } from './openChart';
import {
  activeChartOf,
  openChartOfKey,
  openingChartOf,
  type OpenChartsFields,
  type OpenChartsStore,
} from './openChartsStore';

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
   * Gives the window's group `sizes` at once, for the dividers of the layout `layoutId` names: a window with
   * no group, or one drawing another layout since, keeps the sizes it has. Nothing is sent until they are saved.
   */
  resizeLayout(layoutId: string, sizes: ChartLayoutSizes): void;
  /**
   * Queues one save of the group the window holds when the save's turn comes, so the sizes of a group that
   * took another layout in the meantime are never saved over it.
   */
  saveLayoutSizes(): void;
}

/** What changing the open charts takes: the store, the backend, where a new chart is opened, refusals. */
export interface OpenChartActionsOptions {
  readonly store: OpenChartsStore;
  readonly backend: ChartGroupsBackend;
  /** Opens one saved chart of `groups`, which the store reads to recognise the window's first chart. */
  readonly openChart: (groups: readonly ChartGroup[], chart: SavedChart) => OpenChart;
  readonly onFailed: (error: unknown) => void;
}

/** The group `group` with `activeChartId` as the chart it shows. */
function groupShowing(group: ChartGroup, activeChartId: string): ChartGroup {
  return { ...group, activeChartId };
}

/** Whether the window has the chart `key` open: a chart that left the window answers no command of its own. */
function chartsHoldKey(charts: readonly OpenChart[], key: string): boolean {
  return charts.some((chart) => chart.key === key);
}

/** The keys the open charts `charts` are known by, in position order. */
function keysOf(charts: readonly OpenChart[]): string[] {
  return charts.map((chart) => chart.key);
}

/** The ids the saved charts `charts` are drawn under, in position order. */
function chartIdsOf(charts: readonly SavedChart[]): string[] {
  return charts.map((chart) => chart.chartId);
}

/** The saved group `groupId` names; a group the saved list no longer holds is an error naming it. */
function savedGroupById(groups: readonly ChartGroup[], groupId: string): ChartGroup {
  const group = groups.find((entry) => entry.groupId === groupId);
  if (group === undefined) {
    throw new Error(`The saved chart groups hold no group "${groupId}".`);
  }
  return group;
}

/** What a layout change takes to the backend before the window moves: its charts, and whose chart is shown. */
interface LayoutPlan {
  /** The saved groups the charts the window opens anew come from. */
  readonly groups: readonly ChartGroup[];
  /** The saved group the layout is drawn over, showing the chart the window has active. */
  readonly target: ChartGroup;
  readonly shownCharts: readonly SavedChart[];
  readonly groupCharts: readonly SavedChart[];
  /** The chart the backend was told the window shows. */
  readonly toldKey: string;
}

/**
 * How a window changes its active chart and its layout: the store moves at once, then the backend hears
 * which charts are open, then the group is saved. Sends run one after another, so the backend keeps the
 * last choice.
 */
export function createOpenChartActions({
  store,
  backend,
  openChart,
  onFailed,
}: OpenChartActionsOptions): OpenChartActions {
  let sends: Promise<void> = Promise.resolve();
  /** The chart the backend last accepted, which a refused show goes back to. */
  let acceptedKey = store.getState().activeKey;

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
    showActiveChart(acceptedKey, group === undefined ? undefined : groupShowing(group, acceptedKey));
  };

  /** Shows the charts the window has open and then saves its group; a refused show sends no save. */
  const sendActivation = async (askedKey: string): Promise<void> => {
    const state = store.getState();
    const group = state.group;
    if (group === undefined || !chartsHoldKey(state.charts, askedKey)) {
      return;
    }
    try {
      await backend.showCharts(keysOf(state.charts), askedKey);
    } catch (error: unknown) {
      goBack(askedKey);
      onFailed(error);
      return;
    }
    acceptedKey = askedKey;
    try {
      await backend.saveGroup(groupShowing(group, askedKey));
    } catch (error: unknown) {
      onFailed(error);
    }
  };

  /** The window's open charts after a layout change: the ones already open kept, the others opened anew. */
  const openShownCharts = (openCharts: readonly OpenChart[], plan: LayoutPlan): OpenChart[] =>
    plan.shownCharts.map(
      (chart) => openCharts.find((open) => open.key === chart.chartId) ?? openChart(plan.groups, chart),
    );

  /** Creates and seeds the charts `layout` needs and shows them, answering what the window then moves to. */
  const showLayoutCharts = async (group: ChartGroup, layout: ChartLayout): Promise<LayoutPlan> => {
    const groups = await backend.loadGroups();
    const target = groupShowing(savedGroupById(groups, group.groupId), store.getState().activeKey);
    const { shownCharts, groupCharts } = await chartsForLayout(backend, target, layout);
    const toldKey = openingChartOf(target, shownCharts).chartId;
    await backend.showCharts(chartIdsOf(shownCharts), toldKey);
    return { groups, target, shownCharts, groupCharts, toldKey };
  };

  /** Moves the window onto the plan's charts in one store change, handing the tool over, then saves it. */
  const moveOntoLayout = async (plan: LayoutPlan, layout: ChartLayout): Promise<void> => {
    acceptedKey = plan.toldKey;
    const state = store.getState();
    const stillShown = plan.shownCharts.some((chart) => chart.chartId === state.activeKey);
    const activeChartId = stillShown ? state.activeKey : plan.toldKey;
    const nextGroup: ChartGroup = {
      ...plan.target,
      layout,
      sizes: evenLayoutSizes(layout),
      charts: plan.groupCharts,
      activeChartId,
    };
    const next: OpenChartsFields = {
      charts: openShownCharts(state.charts, plan),
      activeKey: activeChartId,
      group: nextGroup,
    };
    handOverChart(activeChartOf(state), openChartOfKey(next, activeChartId));
    store.setState(next);
    await backend.saveGroup(nextGroup);
  };

  /** One layout change's turn: nothing for a window with no group, or one already showing `layout`. */
  const changeLayoutTurn = async (layout: ChartLayout): Promise<void> => {
    const group = store.getState().group;
    if (group === undefined || group.layout.id === layout.id) {
      return;
    }
    try {
      const plan = await showLayoutCharts(group, layout);
      await moveOntoLayout(plan, layout);
    } catch (error: unknown) {
      onFailed(error);
    }
  };

  const activateChart = (key: string): void => {
    const state = store.getState();
    openChartOfKey(state, key);
    const group = state.group;
    if (key === state.activeKey || group === undefined) {
      return;
    }
    showActiveChart(key, groupShowing(group, key));
    sends = sends.then(() => sendActivation(key));
  };

  const changeLayout = (layout: ChartLayout): void => {
    sends = sends.then(() => changeLayoutTurn(layout));
  };

  /** The sizes turn: saves the group the store holds now, whichever layout it draws by then. */
  const saveLayoutSizesTurn = async (): Promise<void> => {
    const group = store.getState().group;
    if (group === undefined) {
      return;
    }
    try {
      await backend.saveGroup(group);
    } catch (error: unknown) {
      // The sizes stay on screen: the window keeps what the divider left it until a later save takes.
      onFailed(error);
    }
  };

  const resizeLayout = (layoutId: string, sizes: ChartLayoutSizes): void => {
    const group = store.getState().group;
    if (group === undefined || group.layout.id !== layoutId) {
      return;
    }
    store.setState({ group: { ...group, sizes } });
  };

  const saveLayoutSizes = (): void => {
    sends = sends.then(() => saveLayoutSizesTurn());
  };

  return { activateChart, changeLayout, resizeLayout, saveLayoutSizes };
}
