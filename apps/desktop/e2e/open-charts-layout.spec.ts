import { expect, test } from '@playwright/test';
import type { ChartGroup, ChartSelection, SavedChart } from '../src/features/chart-groups/chartGroups';
import type { ChartGroupsBackend } from '../src/features/chart-groups/chartGroupsBackend';
import { evenLayoutSizes, type ChartLayoutSizes } from '../src/features/chart/layout/chartLayoutSizes';
import { DEFAULT_CHART_LAYOUT, findChartLayout, type ChartLayout } from '../src/features/chart/layout/chartLayouts';
import type { OpenChart } from '../src/features/open-charts/openChart';
import { openChartOfKey, type OpenChartsStore } from '../src/features/open-charts/openChartsStore';
import { DEFAULT_CHART_TOOL_ID, type ChartToolId } from '../src/features/tools/registry';
import {
  createdChartId,
  GROUP_ID,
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

/** The layout `id` names; an id this build does not know is a broken fixture, so it throws. */
function layoutOf(id: string): ChartLayout {
  const layout = findChartLayout(id);
  if (layout === undefined) {
    throw new Error(`No chart layout has the id "${id}".`);
  }
  return layout;
}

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

/** The group a window starts on: three charts in the layout that draws them all, `active` showing. */
function threeChartGroup(active: string): ChartGroup {
  return groupOf(
    layoutOf(THREE_PANE_LAYOUT_ID),
    [savedChart('chart-1'), savedChart('chart-2'), savedChart('chart-3')],
    active,
  );
}

/** A window over `group`, with all its charts open, `active` active, and the backend answering `overrides`. */
function openSavedWindow(group: ChartGroup, active: string, overrides: Partial<ChartGroupsBackend> = {}): OpenedWindow {
  return openWindow({
    charts: group.charts.map((chart) => chart.chartId),
    active,
    group,
    overrides: { loadGroups: async () => [group], ...overrides },
  });
}

/** The keys of the charts the window has open, in position order. */
function openChartKeysOf(store: OpenChartsStore): string[] {
  return store.getState().charts.map((chart) => chart.key);
}

/** The two charts of the two-pane column layout, the first of them the chart the window follows. */
function twoColumnGroup(): ChartGroup {
  return groupOf(layoutOf(TWO_PANE_LAYOUT_ID), [savedChart('chart-1'), savedChart('chart-2')], 'chart-1');
}

/** Sizes the two-pane column layout holds, uneven so a move of its divider shows. */
const TWO_COLUMN_SIZES: ChartLayoutSizes = { groups: [0.35, 0.65], panes: [[1], [1]] };

/** A backend answer that keeps the sizes of every group it is asked to save, oldest first. */
function sizesSaver(): { readonly saveGroup: ChartGroupsBackend['saveGroup']; readonly saved: ChartLayoutSizes[] } {
  const saved: ChartLayoutSizes[] = [];
  return {
    saveGroup: async (group) => {
      saved.push(group.sizes);
    },
    saved,
  };
}

/** The ids of the charts the window's group holds, in position order. */
function groupChartIdsOf(store: OpenChartsStore): string[] {
  return (store.getState().group?.charts ?? []).map((chart) => chart.chartId);
}

/** Every account's selection of `chartId` in the window's group, in the order the chart holds them. */
function groupSelectionsOf(store: OpenChartsStore, chartId: string): [string, ChartSelection][] {
  const chart = store.getState().group?.charts.find((entry) => entry.chartId === chartId);
  return [...(chart?.selections ?? [])];
}

/** The tool `chart` has picked, as its rail shows it. */
function pickedToolOf(chart: OpenChart): ChartToolId {
  return chart.workspace.fieldStore.getState().activeChartToolId;
}

/** A backend answer that holds every showCharts it is given until the test lets it through. */
interface HeldShow {
  readonly showCharts: ChartGroupsBackend['showCharts'];
  readonly release: () => void;
}

function heldShow(): HeldShow {
  let letThrough: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    letThrough = () => {
      resolve(undefined);
    };
  });
  return {
    showCharts: async () => {
      await held;
    },
    release: letThrough,
  };
}

/** The stages a layout change reaches the backend at, in the order it reaches them. */
type LayoutStage = 'createChart' | 'saveSelection' | 'showCharts';

/** The backend answers of a layout change whose `stage` refuses with `refusal`. */
function refusingAt(refusal: Error, stage: LayoutStage): Partial<ChartGroupsBackend> {
  if (stage === 'createChart') {
    return {
      createChart: async () => {
        throw refusal;
      },
    };
  }
  if (stage === 'saveSelection') {
    return {
      saveSelection: async () => {
        throw refusal;
      },
    };
  }
  return {
    showCharts: async () => {
      throw refusal;
    },
  };
}

/** Lets the queued sends through, then asserts the window shows the first two charts, `active` active, its group agreeing. */
async function settleShowingTwoCharts(store: OpenChartsStore, active: string): Promise<void> {
  await settleSends();
  expect(openChartKeysOf(store)).toEqual(['chart-1', 'chart-2']);
  expect(store.getState().activeKey).toBe(active);
  expect(store.getState().group?.activeChartId).toBe(active);
}

test('a larger layout creates exactly the missing chart and seeds it per account, sending in order', async () => {
  const { store, sends, failures, actions } = openSavedWindow(singleGroup(), 'chart-1');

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
  expect(groupChartIdsOf(store)).toEqual(['chart-1', CREATED_CHART_ID]);
  expect(groupSelectionsOf(store, CREATED_CHART_ID)).toEqual(Object.entries(ACTIVE_SELECTIONS));
  expect(store.getState().group?.layout.id).toBe(TWO_PANE_LAYOUT_ID);
  expect(store.getState().group?.sizes).toEqual(evenLayoutSizes(layoutOf(TWO_PANE_LAYOUT_ID)));
});

test('the store keeps its charts and its group while showCharts is still on its way', async () => {
  const held = heldShow();
  const { store, failures, actions } = openSavedWindow(singleGroup(), 'chart-1', {
    showCharts: held.showCharts,
  });
  const before = store.getState();

  actions.changeLayout(layoutOf(TWO_PANE_LAYOUT_ID));
  await settleSends();
  expect(store.getState()).toBe(before);

  held.release();
  await settleSends();

  expect(failures).toEqual([]);
  expect(openChartKeysOf(store)).toEqual(['chart-1', CREATED_CHART_ID]);
});

test('a smaller layout keeps the open charts it still shows and drops the rest', async () => {
  const { store, sends, actions } = openSavedWindow(threeChartGroup('chart-2'), 'chart-2');
  const before = store.getState().charts;

  actions.changeLayout(layoutOf(TWO_PANE_LAYOUT_ID));
  await settleSends();

  const after = store.getState().charts;
  expect(after.map((chart) => chart.key)).toEqual(['chart-1', 'chart-2']);
  expect(after[0]).toBe(before[0]);
  expect(after[1]).toBe(before[1]);
  expect(store.getState().activeKey).toBe('chart-2');
  expect(store.getState().group?.activeChartId).toBe('chart-2');
  expect(sends).toEqual(shownThenSaved(['chart-1', 'chart-2'], 'chart-2'));
});

test('the first chart becomes active when a smaller layout hides the active one', async () => {
  const { store, sends, actions } = openSavedWindow(threeChartGroup('chart-3'), 'chart-3');

  actions.changeLayout(layoutOf(TWO_PANE_LAYOUT_ID));
  await settleShowingTwoCharts(store, 'chart-1');

  expect(sends).toEqual(shownThenSaved(['chart-1', 'chart-2'], 'chart-1'));
});

test('a smaller layout hands the tool of the chart it hides to the chart that takes over', async () => {
  const { store, actions } = openSavedWindow(
    groupOf(layoutOf(TWO_PANE_LAYOUT_ID), [savedChart('chart-1'), savedChart('chart-2')], 'chart-2'),
    'chart-2',
  );
  const hidden = openChartOfKey(store.getState(), 'chart-2');
  hidden.workspace.selectChartTool(PICKED_TOOL);

  actions.changeLayout(DEFAULT_CHART_LAYOUT);
  await settleSends();

  expect(pickedToolOf(openChartOfKey(store.getState(), 'chart-1'))).toBe(PICKED_TOOL);
  expect(pickedToolOf(hidden)).toBe(DEFAULT_CHART_TOOL_ID);
});

test('a larger layout again reopens the charts it hid, creating none', async () => {
  const { store, sends, actions } = openSavedWindow(threeChartGroup('chart-1'), 'chart-1');
  const dropped = openChartOfKey(store.getState(), 'chart-3');

  actions.changeLayout(layoutOf(TWO_PANE_LAYOUT_ID));
  await settleSends();
  expect(openChartKeysOf(store)).toEqual(['chart-1', 'chart-2']);

  actions.changeLayout(layoutOf(THREE_PANE_LAYOUT_ID));
  await settleSends();

  expect(openChartKeysOf(store)).toEqual(['chart-1', 'chart-2', 'chart-3']);
  expect(openChartOfKey(store.getState(), 'chart-3')).not.toBe(dropped);
  expect(sends.filter((send) => send.cmd === 'createChart')).toEqual([]);
  expect(store.getState().activeKey).toBe('chart-1');
  expect(groupChartIdsOf(store)).toEqual(['chart-1', 'chart-2', 'chart-3']);
});

for (const stage of ['createChart', 'saveSelection', 'showCharts'] as const) {
  test(`a refused ${stage} leaves the charts, the active chart and the group as they were`, async () => {
    const refusal = new Error(`the backend refused the ${stage}`);
    const { store, failures, actions } = openSavedWindow(singleGroup(), 'chart-1', refusingAt(refusal, stage));
    const before = store.getState();

    actions.changeLayout(layoutOf(TWO_PANE_LAYOUT_ID));
    await settleSends();

    expect(failures).toEqual([refusal]);
    expect(store.getState().charts).toBe(before.charts);
    expect(store.getState().activeKey).toBe('chart-1');
    expect(store.getState().group).toBe(before.group);
  });
}

test('an activation asked before a smaller layout reaches its turn with no chart to show', async () => {
  const { store, sends, failures, actions } = openSavedWindow(threeChartGroup('chart-1'), 'chart-1');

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
  const { store, failures, actions } = openSavedWindow(threeChartGroup('chart-3'), 'chart-3', {
    showCharts: async (_chartIds, activeChartId) => {
      if (activeChartId === 'chart-2') {
        throw refusal;
      }
    },
  });

  actions.changeLayout(layoutOf(TWO_PANE_LAYOUT_ID));
  await settleSends();
  expect(openChartKeysOf(store)).toEqual(['chart-1', 'chart-2']);

  actions.activateChart('chart-2');
  await settleShowingTwoCharts(store, 'chart-1');

  expect(failures).toEqual([refusal]);
});

test('changing to the layout the window already shows sends nothing', async () => {
  const { store, sends, failures, actions } = openSavedWindow(singleGroup(), 'chart-1');
  const before = store.getState();

  actions.changeLayout(DEFAULT_CHART_LAYOUT);
  await settleSends();

  expect(sends).toEqual([]);
  expect(failures).toEqual([]);
  expect(store.getState()).toBe(before);
});

/** The window of the two column group whose saves a spec reads, with the saver that holds them. */
function openSizesSaverWindow(): ReturnType<typeof openSavedWindow> & { saver: ReturnType<typeof sizesSaver> } {
  const saver = sizesSaver();
  return { saver, ...openSavedWindow(twoColumnGroup(), 'chart-1', { saveGroup: saver.saveGroup }) };
}

test('sizes put on the group reach the store at once and the save turn saves them once', async () => {
  const { store, failures, actions, saver } = openSizesSaverWindow();

  actions.resizeLayout(TWO_PANE_LAYOUT_ID, TWO_COLUMN_SIZES);
  expect(store.getState().group?.sizes).toEqual(TWO_COLUMN_SIZES);
  expect(saver.saved).toEqual([]);

  actions.saveLayoutSizes();
  await settleSends();

  expect(saver.saved).toEqual([TWO_COLUMN_SIZES]);
  expect(failures).toEqual([]);
});

test('a refused save of the sizes is reported and leaves the sizes on screen', async () => {
  const refusal = new Error('the window could not save its group');
  const { store, failures, actions } = openSavedWindow(twoColumnGroup(), 'chart-1', {
    saveGroup: async () => {
      throw refusal;
    },
  });

  actions.resizeLayout(TWO_PANE_LAYOUT_ID, TWO_COLUMN_SIZES);
  actions.saveLayoutSizes();
  await settleSends();

  expect(failures).toEqual([refusal]);
  expect(store.getState().group?.sizes).toEqual(TWO_COLUMN_SIZES);
});

test('sizes handed in for another layout than the window drawing are ignored and never saved', async () => {
  const { store, failures, actions, saver } = openSizesSaverWindow();
  const before = store.getState().group;

  actions.resizeLayout(THREE_PANE_LAYOUT_ID, TWO_COLUMN_SIZES);
  expect(store.getState().group).toBe(before);

  actions.saveLayoutSizes();
  await settleSends();

  expect(saver.saved).toEqual([evenLayoutSizes(layoutOf(TWO_PANE_LAYOUT_ID))]);
  expect(failures).toEqual([]);
});

test('a layout change asked before the save makes it save the even sizes of the new layout', async () => {
  const { store, failures, actions, saver } = openSizesSaverWindow();

  actions.resizeLayout(TWO_PANE_LAYOUT_ID, TWO_COLUMN_SIZES);
  actions.changeLayout(DEFAULT_CHART_LAYOUT);
  actions.saveLayoutSizes();
  await settleSends();

  const even = evenLayoutSizes(DEFAULT_CHART_LAYOUT);
  expect(store.getState().group?.sizes).toEqual(even);
  expect(saver.saved).toEqual([even, even]);
  expect(failures).toEqual([]);
});
