import type { ChartGroup } from '../chart-groups/chartGroups';
import type { ChartGroupsBackend } from '../chart-groups/chartGroupsBackend';
import { handOverChart } from './handOverChart';
import { activeChartOf, openChartOfKey, type OpenChartsStore } from './openChartsStore';

/** What a window can change about its open charts: which of them is its active chart. */
export interface OpenChartActions {
  /** Makes the open chart `key` names the active one; a key no chart has throws. */
  activateChart(key: string): void;
}

/** What changing the active chart takes: the store it changes, the backend it tells, where a refusal goes. */
export interface OpenChartActionsOptions {
  readonly store: OpenChartsStore;
  readonly backend: ChartGroupsBackend;
  readonly onFailed: (error: unknown) => void;
}

/** One activation on its way to the backend: the charts to show and the group to save. */
interface Activation {
  readonly chartIds: readonly string[];
  readonly activeKey: string;
  readonly group: ChartGroup;
}

/** The group `group` with `activeChartId` as the chart it shows. */
function groupShowing(group: ChartGroup, activeChartId: string): ChartGroup {
  return { ...group, activeChartId };
}

/**
 * How a window changes its active chart: the store moves at once, then the backend hears which charts
 * are open, then the group is saved. Sends run one after another, so the backend keeps the last choice.
 */
export function createOpenChartActions({ store, backend, onFailed }: OpenChartActionsOptions): OpenChartActions {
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
  const goBack = (activation: Activation): void => {
    const state = store.getState();
    if (state.activeKey !== activation.activeKey) {
      return;
    }
    const group = state.group;
    showActiveChart(acceptedKey, group === undefined ? undefined : groupShowing(group, acceptedKey));
  };

  /** Shows the activation's charts and then saves its group; a refused show sends no save. */
  const send = async (activation: Activation): Promise<void> => {
    try {
      await backend.showCharts(activation.chartIds, activation.activeKey);
    } catch (error: unknown) {
      goBack(activation);
      onFailed(error);
      return;
    }
    acceptedKey = activation.activeKey;
    try {
      await backend.saveGroup(activation.group);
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
    const activation: Activation = {
      chartIds: state.charts.map((chart) => chart.key),
      activeKey: key,
      group: groupShowing(group, key),
    };
    showActiveChart(key, activation.group);
    sends = sends.then(() => send(activation));
  };

  return { activateChart };
}
