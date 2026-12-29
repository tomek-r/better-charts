import { expect, test } from '@playwright/test';
import type { ChartGroup, ChartSelection, SavedChart } from '../src/features/chart-groups/chartGroups';
import type { ChartGroupsBackend } from '../src/features/chart-groups/chartGroupsBackend';
import { evenLayoutSizes, type ChartLayoutSizes } from '../src/features/chart/layout/chartLayoutSizes';
import { DEFAULT_CHART_LAYOUT, type ChartLayout } from '../src/features/chart/layout/chartLayouts';
import { openChartOfKey, type OpenChartsStore } from '../src/features/open-charts/openChartsStore';
import { DEFAULT_CHART_TOOL_ID } from '../src/features/tools/registry';
import { layoutOf } from './helpers/chartLayoutFixtures';
import {
  createdChartId,
  GROUP_ID,
  minimalChart,
  openWindow,
  PICKED_TOOL,
  settleSends,
  shownThenSaved,
  TWO_PANE_LAYOUT_ID,
  type OpenedWindow,
} from './helpers/openChartsWindow';
import { STUB_ACCOUNT_KEY } from './helpers/savedSelection';

/** The layout the window draws three charts of. */
const THREE_PANE_LAYOUT_ID = 'columns-1-1-1';
/** The account the active chart was saved for besides the stub's own account. */
const SECOND_ACCOUNT_KEY = 'second-account';
/** The selection the active chart shows the stub's own account. */
const EURUSD: ChartSelection = { symbol: 'EURUSD', timeframe: '1h' };
/** The selection the active chart shows the second account. */
const GBPUSD: ChartSelection = { symbol: 'GBPUSD', timeframe: '4h' };
/** The selections the active chart was saved with, in the order they were saved. */
const ACTIVE_SELECTIONS: Record<string, ChartSelection> = {
  [STUB_ACCOUNT_KEY]: EURUSD,
  [SECOND_ACCOUNT_KEY]: GBPUSD,
};
/** The id the test backend gives the first chart it creates. */
const CREATED_CHART_ID = createdChartId(1);
/** Sizes the two-pane column layout holds, uneven so a move of its divider shows. */
const TWO_COLUMN_SIZES: ChartLayoutSizes = { groups: [0.35, 0.65], panes: [[1], [1]] };

/** One saved chart of a fixture group, on the default template, showing `selections`. */
function savedChart(chartId: string, selections: Record<string, ChartSelection> = {}): SavedChart {
  return { chartId, templateId: 'default', selections: new Map(Object.entries(selections)) };
}

/** A saved group over `charts` in `layout`, showing `activeChartId`. */
function groupOf(layout: ChartLayout, charts: readonly SavedChart[], activeChartId: string): ChartGroup {
  return {
    groupId: GROUP_ID,
    name: undefined,
    layout,
    sizes: evenLayoutSizes(layout),
    sync: { symbol: false, interval: false, crosshair: true, time: false, dateRange: false },
    activeChartId,
    isActive: true,
    charts,
  };
}

/** The group a window starts on: one chart, saved with one selection per account. */
function singleGroup(): ChartGroup {
  return groupOf(DEFAULT_CHART_LAYOUT, [savedChart('chart-1', ACTIVE_SELECTIONS)], 'chart-1');
}

/** The two charts of the two-pane column layout, `active` showing. */
function twoColumnGroup(active = 'chart-1'): ChartGroup {
  return groupOf(layoutOf(TWO_PANE_LAYOUT_ID), [savedChart('chart-1'), savedChart('chart-2')], active);
}

/** The group a window starts on: three charts in the layout that draws them all, `active` showing. */
function threeChartGroup(active: string): ChartGroup {
  const charts = ['chart-1', 'chart-2', 'chart-3'].map((chartId) => savedChart(chartId));
  return groupOf(layoutOf(THREE_PANE_LAYOUT_ID), charts, active);
}

/** A window over `group`, its charts open on its active chart, the backend answering `overrides`. */
function openSavedWindow(group: ChartGroup, overrides: Partial<ChartGroupsBackend> = {}): OpenedWindow {
  return openWindow({
    charts: group.charts.map((chart) => chart.chartId),
    active: group.activeChartId,
    group,
    overrides: { loadGroups: async () => [group], ...overrides },
  });
}

/** The keys of the charts the window has open, in position order. */
function openChartKeysOf(store: OpenChartsStore): string[] {
  return store.getState().charts.map((chart) => chart.key);
}

/** The stages a layout change reaches the backend at. */
type LayoutStage = 'createChart' | 'saveSelection' | 'showCharts';

/** The backend answers of a layout change whose `stage` refuses with `refusal`. */
function refusingAt(refusal: Error, stage: LayoutStage): Partial<ChartGroupsBackend> {
  const refuse = (): Promise<never> => Promise.reject(refusal);
  if (stage === 'createChart') {
    return { createChart: refuse };
  }
  if (stage === 'saveSelection') {
    return { saveSelection: refuse };
  }
  return { showCharts: refuse };
}

/** Changes the window's layout and lets the sends the change queues settle. */
async function settleLayoutChange(actions: OpenedWindow['actions'], layout: ChartLayout): Promise<void> {
  actions.changeLayout(layout);
  await settleSends();
}

/** Lets the queued sends through, then asserts the window shows the first two charts, `active` active. */
async function settleShowingTwoCharts(store: OpenChartsStore, active: string): Promise<void> {
  await settleSends();
  expect(openChartKeysOf(store)).toEqual(['chart-1', 'chart-2']);
  expect(store.getState().activeKey).toBe(active);
  expect(store.getState().group?.activeChartId).toBe(active);
}

/** A window over the two-pane column group whose save turn records the sizes it saves, oldest first. */
function openSizingWindow(): OpenedWindow & { readonly savedSizes: ChartLayoutSizes[] } {
  const savedSizes: ChartLayoutSizes[] = [];
  const opened = openSavedWindow(twoColumnGroup(), {
    saveGroup: async (group) => {
      savedSizes.push(group.sizes);
    },
  });
  return { ...opened, savedSizes };
}

test('a larger layout creates exactly the missing chart and seeds it per account, sending in order', async () => {
  const { store, sends, failures, actions } = openSavedWindow(singleGroup());

  actions.changeLayout(layoutOf(TWO_PANE_LAYOUT_ID));
  expect(openChartKeysOf(store)).toEqual(['chart-1']);
  await settleSends();
  expect(sends).toEqual([
    { cmd: 'createChart', groupId: GROUP_ID, chartId: CREATED_CHART_ID },
    { cmd: 'saveSelection', chartId: CREATED_CHART_ID, accountKey: STUB_ACCOUNT_KEY, ...EURUSD },
    { cmd: 'saveSelection', chartId: CREATED_CHART_ID, accountKey: SECOND_ACCOUNT_KEY, ...GBPUSD },
    { cmd: 'showCharts', chartIds: ['chart-1', CREATED_CHART_ID], activeChartId: 'chart-1' },
    { cmd: 'saveGroup', activeChartId: 'chart-1' },
  ]);
  expect(failures).toEqual([]);
  expect(openChartKeysOf(store)).toEqual(['chart-1', CREATED_CHART_ID]);
  const groupChartIds = (store.getState().group?.charts ?? []).map((chart) => chart.chartId);
  expect(groupChartIds).toEqual(['chart-1', CREATED_CHART_ID]);
  const seededChart = store.getState().group?.charts.find((chart) => chart.chartId === CREATED_CHART_ID);
  expect([...(seededChart?.selections ?? [])]).toEqual(Object.entries(ACTIVE_SELECTIONS));
  expect(store.getState().group?.layout.id).toBe(TWO_PANE_LAYOUT_ID);
  expect(store.getState().group?.sizes).toEqual(evenLayoutSizes(layoutOf(TWO_PANE_LAYOUT_ID)));
});

test('the store keeps its charts and its group while showCharts is still on its way', async () => {
  let releaseShow: () => void = () => undefined;
  const showIsOnItsWay = new Promise<void>((resolve) => {
    releaseShow = () => resolve(undefined);
  });
  const { store, failures, actions } = openSavedWindow(singleGroup(), { showCharts: () => showIsOnItsWay });
  const before = store.getState();

  actions.changeLayout(layoutOf(TWO_PANE_LAYOUT_ID));
  await settleSends();
  expect(store.getState()).toBe(before);

  releaseShow();
  await settleSends();
  expect(failures).toEqual([]);
  expect(openChartKeysOf(store)).toEqual(['chart-1', CREATED_CHART_ID]);
});

test('a smaller layout keeps the open charts it still shows and drops the rest', async () => {
  const { store, sends, actions } = openSavedWindow(threeChartGroup('chart-2'));
  const before = store.getState().charts;

  await settleLayoutChange(actions, layoutOf(TWO_PANE_LAYOUT_ID));

  const after = store.getState().charts;
  expect(after.map((chart) => chart.key)).toEqual(['chart-1', 'chart-2']);
  expect(after[0]).toBe(before[0]);
  expect(after[1]).toBe(before[1]);
  expect(store.getState().activeKey).toBe('chart-2');
  expect(store.getState().group?.activeChartId).toBe('chart-2');
  expect(sends).toEqual(shownThenSaved(['chart-1', 'chart-2'], 'chart-2'));
});

test('the first chart becomes active when a smaller layout hides the active one', async () => {
  const { store, sends, actions } = openSavedWindow(threeChartGroup('chart-3'));

  await settleLayoutChange(actions, layoutOf(TWO_PANE_LAYOUT_ID));
  await settleShowingTwoCharts(store, 'chart-1');
  expect(sends).toEqual(shownThenSaved(['chart-1', 'chart-2'], 'chart-1'));
});

test('a smaller layout hands the tool of the chart it hides to the chart that takes over', async () => {
  const { store, actions } = openSavedWindow(twoColumnGroup('chart-2'));
  const hidden = openChartOfKey(store.getState(), 'chart-2');
  hidden.workspace.selectChartTool(PICKED_TOOL);

  await settleLayoutChange(actions, DEFAULT_CHART_LAYOUT);

  const shown = openChartOfKey(store.getState(), 'chart-1');
  expect(shown.workspace.fieldStore.getState().activeChartToolId).toBe(PICKED_TOOL);
  expect(hidden.workspace.fieldStore.getState().activeChartToolId).toBe(DEFAULT_CHART_TOOL_ID);
});

test('a larger layout again reopens the charts it hid, creating none', async () => {
  const { store, sends, actions } = openSavedWindow(threeChartGroup('chart-1'));
  const dropped = openChartOfKey(store.getState(), 'chart-3');

  await settleLayoutChange(actions, layoutOf(TWO_PANE_LAYOUT_ID));
  expect(openChartKeysOf(store)).toEqual(['chart-1', 'chart-2']);

  await settleLayoutChange(actions, layoutOf(THREE_PANE_LAYOUT_ID));
  expect(openChartKeysOf(store)).toEqual(['chart-1', 'chart-2', 'chart-3']);
  expect(openChartOfKey(store.getState(), 'chart-3')).not.toBe(dropped);
  expect(sends.filter((send) => send.cmd === 'createChart')).toEqual([]);
  expect(store.getState().activeKey).toBe('chart-1');
  const groupChartIds = (store.getState().group?.charts ?? []).map((chart) => chart.chartId);
  expect(groupChartIds).toEqual(['chart-1', 'chart-2', 'chart-3']);
});

for (const stage of ['createChart', 'saveSelection', 'showCharts'] as const) {
  test(`a refused ${stage} leaves the charts, the active chart and the group as they were`, async () => {
    const refusal = new Error(`the backend refused the ${stage}`);
    const { store, failures, actions } = openSavedWindow(singleGroup(), refusingAt(refusal, stage));
    const before = store.getState();

    await settleLayoutChange(actions, layoutOf(TWO_PANE_LAYOUT_ID));

    expect(failures).toEqual([refusal]);
    expect(store.getState().charts).toBe(before.charts);
    expect(store.getState().activeKey).toBe('chart-1');
    expect(store.getState().group).toBe(before.group);
  });
}

test('an activation asked before a smaller layout reaches its turn with no chart to show', async () => {
  const { store, sends, failures, actions } = openSavedWindow(threeChartGroup('chart-1'));

  actions.changeLayout(layoutOf(TWO_PANE_LAYOUT_ID));
  actions.activateChart('chart-3');
  await settleSends();

  expect(openChartKeysOf(store)).toEqual(['chart-1', 'chart-2']);
  expect(store.getState().activeKey).toBe('chart-1');
  expect(sends).toEqual(shownThenSaved(['chart-1', 'chart-2'], 'chart-1'));
  expect(failures).toEqual([]);
});

test('a refused activation after a smaller layout goes back to a chart the window still shows', async () => {
  const refusal = new Error('the open charts could not be shown');
  const { store, failures, actions } = openSavedWindow(threeChartGroup('chart-3'), {
    showCharts: async (_chartIds, activeChartId) => {
      if (activeChartId === 'chart-2') {
        throw refusal;
      }
    },
  });

  await settleLayoutChange(actions, layoutOf(TWO_PANE_LAYOUT_ID));
  expect(openChartKeysOf(store)).toEqual(['chart-1', 'chart-2']);

  actions.activateChart('chart-2');
  await settleShowingTwoCharts(store, 'chart-1');
  expect(failures).toEqual([refusal]);
});

async function expectNoOp(
  { store, sends, failures }: Pick<OpenedWindow, 'store' | 'sends' | 'failures'>,
  run: () => Promise<void>,
): Promise<void> {
  const before = store.getState();
  await run();
  expect(sends).toEqual([]);
  expect(failures).toEqual([]);
  expect(store.getState()).toBe(before);
}

test('changing to the layout the window already shows sends nothing', async () => {
  const window = openSavedWindow(singleGroup());
  await expectNoOp(window, () => settleLayoutChange(window.actions, DEFAULT_CHART_LAYOUT));
});

test('sizes put on the group reach the store at once and the save turn saves them once', async () => {
  const { store, failures, actions, savedSizes } = openSizingWindow();
  actions.resizeLayout(TWO_PANE_LAYOUT_ID, TWO_COLUMN_SIZES);
  expect(store.getState().group?.sizes).toEqual(TWO_COLUMN_SIZES);
  expect(savedSizes).toEqual([]);

  actions.saveLayoutSizes();
  await settleSends();
  expect(savedSizes).toEqual([TWO_COLUMN_SIZES]);
  expect(failures).toEqual([]);
});

test('a refused save of the sizes is reported and leaves the sizes on screen', async () => {
  const refusal = new Error('the window could not save its group');
  const { store, failures, actions } = openSavedWindow(twoColumnGroup(), {
    saveGroup: () => Promise.reject(refusal),
  });
  actions.resizeLayout(TWO_PANE_LAYOUT_ID, TWO_COLUMN_SIZES);
  actions.saveLayoutSizes();
  await settleSends();

  expect(failures).toEqual([refusal]);
  expect(store.getState().group?.sizes).toEqual(TWO_COLUMN_SIZES);
});

test('sizes handed in for another layout than the window drawing are ignored and never saved', async () => {
  const { store, failures, actions, savedSizes } = openSizingWindow();
  const before = store.getState().group;
  actions.resizeLayout(THREE_PANE_LAYOUT_ID, TWO_COLUMN_SIZES);
  expect(store.getState().group).toBe(before);

  actions.saveLayoutSizes();
  await settleSends();
  expect(savedSizes).toEqual([evenLayoutSizes(layoutOf(TWO_PANE_LAYOUT_ID))]);
  expect(failures).toEqual([]);
});

test('a layout change asked before the save makes it save the even sizes of the new layout', async () => {
  const { store, failures, actions, savedSizes } = openSizingWindow();
  actions.resizeLayout(TWO_PANE_LAYOUT_ID, TWO_COLUMN_SIZES);
  actions.changeLayout(DEFAULT_CHART_LAYOUT);
  actions.saveLayoutSizes();
  await settleSends();

  const even = evenLayoutSizes(DEFAULT_CHART_LAYOUT);
  expect(store.getState().group?.sizes).toEqual(even);
  expect(savedSizes).toEqual([even, even]);
  expect(failures).toEqual([]);
});

test('closing the active pane of a two-chart layout promotes its neighbour and saves the reduced layout', async () => {
  const { store, sends, failures, actions } = openSavedWindow(twoColumnGroup());

  actions.closeChart('chart-1');
  await settleSends();

  expect(openChartKeysOf(store)).toEqual(['chart-2']);
  expect(store.getState().activeKey).toBe('chart-2');
  expect(store.getState().group?.layout.id).toBe('single');
  expect(sends).toEqual([
    { cmd: 'showCharts', chartIds: ['chart-2'], activeChartId: 'chart-2' },
    { cmd: 'closeChart', groupId: 'stub-group', chartId: 'chart-1' },
    { cmd: 'saveGroup', activeChartId: 'chart-2' },
  ]);
  expect(failures).toEqual([]);
});

test('closing an inactive pane preserves the active chart and sends closeChart', async () => {
  const { store, sends, failures, actions } = openSavedWindow(twoColumnGroup());

  actions.closeChart('chart-2');
  await settleSends();

  expect(openChartKeysOf(store)).toEqual(['chart-1']);
  expect(store.getState().activeKey).toBe('chart-1');
  expect(store.getState().group?.layout.id).toBe('single');
  expect(sends.some((send) => send.cmd === 'closeChart' && send.chartId === 'chart-2')).toBe(true);
  expect(failures).toEqual([]);
});

test('closing the last chart of a layout sends nothing', async () => {
  const window = openSavedWindow(singleGroup());
  await expectNoOp(window, async () => {
    window.actions.closeChart('chart-1');
    await settleSends();
  });
});

async function runRefusedClose(
  stage: 'closeChart' | 'showCharts' | 'saveGroup',
  key: string,
  message: string,
): Promise<{
  readonly refusal: Error;
  readonly before: ReturnType<OpenChartsStore['getState']>;
  readonly store: OpenChartsStore;
  readonly failures: unknown[];
}> {
  const refusal = new Error(message);
  const { store, failures, actions } = openSavedWindow(twoColumnGroup(), {
    [stage]: () => Promise.reject(refusal),
  });
  const before = store.getState();
  actions.closeChart(key);
  await settleSends();
  return { refusal, before, store, failures };
}

test('a refused closeChart leaves the open charts and layout unchanged', async () => {
  const { refusal, before, store, failures } = await runRefusedClose(
    'closeChart',
    'chart-2',
    'the backend refused closeChart',
  );
  expect(failures).toEqual([refusal]);
  expect(store.getState().charts).toBe(before.charts);
  expect(store.getState().group).toBe(before.group);
});

test('closing a chart key the window does not hold sends nothing', async () => {
  const window = openSavedWindow(threeChartGroup('chart-1'));

  await expectNoOp(window, async () => {
    window.actions.closeChart('chart-missing');
    await settleSends();
  });
});

test('closing a chart in a window with no group sends nothing', async () => {
  const window = openSavedWindow(twoColumnGroup());
  window.store.setState({ group: undefined });

  await expectNoOp(window, async () => {
    window.actions.closeChart('chart-1');
    await settleSends();
  });
});

test('closing the active middle chart promotes the next chart and keeps the group', async () => {
  const group = threeChartGroup('chart-2');
  const { store, sends, failures, actions } = openSavedWindow(group);
  const closed = openChartOfKey(store.getState(), 'chart-2');
  closed.workspace.selectChartTool(PICKED_TOOL);
  store.setState({
    group: {
      ...group,
      name: 'Desk',
      sync: { symbol: true, interval: true, crosshair: true, time: true, dateRange: true },
    },
  });

  actions.closeChart('chart-2');
  await settleSends();

  const promoted = openChartOfKey(store.getState(), 'chart-3');
  expect(openChartKeysOf(store)).toEqual(['chart-1', 'chart-3']);
  expect(store.getState().activeKey).toBe('chart-3');
  expect(store.getState().group?.layout.id).toBe('columns-1-1');
  expect(store.getState().group?.sizes).toEqual(evenLayoutSizes(layoutOf('columns-1-1')));
  expect(store.getState().group?.name).toBe('Desk');
  expect(store.getState().group?.sync.symbol).toBe(true);
  expect(promoted.workspace.fieldStore.getState().activeChartToolId).toBe(PICKED_TOOL);
  expect(closed.workspace.fieldStore.getState().activeChartToolId).toBe(DEFAULT_CHART_TOOL_ID);
  expect(sends).toEqual([
    { cmd: 'showCharts', chartIds: ['chart-1', 'chart-3'], activeChartId: 'chart-3' },
    { cmd: 'closeChart', groupId: GROUP_ID, chartId: 'chart-2' },
    { cmd: 'saveGroup', activeChartId: 'chart-3' },
  ]);
  expect(failures).toEqual([]);
});

test('closing the last active chart of a row of three promotes its neighbour', async () => {
  const { store, failures, actions } = openSavedWindow(threeChartGroup('chart-3'));

  actions.closeChart('chart-3');
  await settleSends();

  expect(openChartKeysOf(store)).toEqual(['chart-1', 'chart-2']);
  expect(store.getState().activeKey).toBe('chart-2');
  expect(store.getState().group?.activeChartId).toBe('chart-2');
  expect(store.getState().group?.layout.id).toBe('columns-1-1');
  expect(failures).toEqual([]);
});

test('closing a chart keeps another group cached in hiddenTabs live', async () => {
  const hiddenTab = { groupId: 'hidden-tab', charts: [minimalChart('hidden-1')] };
  const { store, sends, failures, actions } = openSavedWindow(twoColumnGroup());
  store.setState({ hiddenTabs: [hiddenTab] });

  actions.closeChart('chart-2');
  await settleSends();

  expect(sends[0]).toEqual({ cmd: 'showCharts', chartIds: ['chart-1', 'hidden-1'], activeChartId: 'chart-1' });
  expect(store.getState().hiddenTabs).toEqual([hiddenTab]);
  expect(failures).toEqual([]);
});

test('a refused showCharts during a close reports the failure and keeps the store', async () => {
  const { refusal, before, store, failures } = await runRefusedClose(
    'showCharts',
    'chart-1',
    'the open charts could not be shown',
  );
  expect(failures).toEqual([refusal]);
  expect(store.getState().charts).toBe(before.charts);
  expect(store.getState().group).toBe(before.group);
  expect(store.getState().activeKey).toBe('chart-1');
});

test('a refused saveGroup during a close reports the failure', async () => {
  const { refusal, store, failures } = await runRefusedClose(
    'saveGroup',
    'chart-2',
    'the window could not save its group',
  );
  expect(failures).toEqual([refusal]);
  expect(openChartKeysOf(store)).toEqual(['chart-1']);
});
