import { expect, test } from '@playwright/test';
import type { ChartGroup } from '../src/features/chart-groups/chartGroups';
import type { ChartGroupsBackend } from '../src/features/chart-groups/chartGroupsBackend';
import type { ChartWorkspace, ChartWorkspaceFields } from '../src/features/chart/workspace/chartWorkspace';
import { handOverChart } from '../src/features/open-charts/handOverChart';
import type { OpenChart } from '../src/features/open-charts/openChart';
import { createOpenChartActions } from '../src/features/open-charts/openChartActions';
import {
  openChartOfKey,
  type OpenChartsFields,
  type OpenChartsStore,
} from '../src/features/open-charts/openChartsStore';
import { DEFAULT_CHART_TOOL_ID, type ChartToolId } from '../src/features/tools/registry';
import { createFieldStore } from '../src/shared/store/fieldStore';
import { savedGroupOf } from './helpers/savedChartGroups';
import { gotoWithStub, STUB_CHART_ID, stubInvocations, type StubChartGroup } from './helpers/tauriStub';

/** The layout the window draws two charts of, as `single` draws one. */
const TWO_PANE_LAYOUT_ID = 'columns-1-1';
/** The id the stub's own backend gives the second chart of a seeded group. */
const SECOND_CHART_ID = `${STUB_CHART_ID}-2`;
/** A tool other than the pointer, to see it move with the active chart. */
const PICKED_TOOL: ChartToolId = 'trendline';

/** One send the actions made, in the order they made it. */
type Sent =
  | { readonly cmd: 'showCharts'; readonly chartIds: readonly string[]; readonly activeChartId: string }
  | { readonly cmd: 'saveGroup'; readonly activeChartId: string };

interface BackendProbe {
  readonly backend: ChartGroupsBackend;
  /** Every send the backend answered, oldest first. */
  readonly sends: Sent[];
}

/** A backend answering the chart group calls, recording the sends the actions make. */
function recordingBackend(overrides: Partial<ChartGroupsBackend> = {}): BackendProbe {
  const sends: Sent[] = [];
  const backend: ChartGroupsBackend = {
    loadGroups: async () => [],
    showCharts: async (chartIds, activeChartId) => {
      sends.push({ cmd: 'showCharts', chartIds, activeChartId });
    },
    saveGroup: async (group) => {
      sends.push({ cmd: 'saveGroup', activeChartId: group.activeChartId });
    },
    createChart: async () => {
      throw new Error('these tests add no chart');
    },
    saveSelection: async () => undefined,
    ...overrides,
  };
  return { backend, sends };
}

/** The smallest workspace the hand-over reads: its picked tool, its setter and the renderer, if any. */
function workspaceFor(renderer: unknown = null): ChartWorkspace {
  const fieldStore = createFieldStore<ChartWorkspaceFields>({
    activeChartToolId: DEFAULT_CHART_TOOL_ID,
    pendingModification: undefined,
    tradingSyncTick: 0,
  });
  return {
    fieldStore,
    selectChartTool: fieldStore.setters.setActiveChartToolId,
    chart: { current: renderer },
  } as unknown as ChartWorkspace;
}

/** One chart of the minimal store the hand-over reads names `key`, with a renderer when it has one. */
function minimalChart(key: string, renderer: unknown = null): OpenChart {
  return { key, workspace: workspaceFor(renderer) } as OpenChart;
}

/**
 * The store a window with a saved group holds: each chart keeps only what the hand-over and the
 * actions read of it, and the group only what the actions read of it.
 */
function savedStore(chartKeys: readonly string[], activeChartId: string): OpenChartsStore {
  const charts = chartKeys.map((key) => minimalChart(key));
  const group = { groupId: 'stub-group', activeChartId } as ChartGroup;
  return createFieldStore<OpenChartsFields>({ charts, activeKey: activeChartId, group });
}

/** Lets the sends the actions chained answer, as the turns they wait on settle. */
async function settleSends(): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

/** A saved group the layout shows two charts of, the second of them active. */
function twoPaneGroups(): StubChartGroup[] {
  return [
    savedGroupOf({
      layoutId: TWO_PANE_LAYOUT_ID,
      charts: [STUB_CHART_ID, SECOND_CHART_ID],
      activeChartId: SECOND_CHART_ID,
    }),
  ];
}

/** The backend answers of a window whose backend refuses every chart id it is asked to show. */
function refusingShows(refusal: Error): Partial<ChartGroupsBackend> {
  return {
    showCharts: async () => {
      throw refusal;
    },
  };
}

/** The sends activating the given chart makes: the open charts shown, then the group saved. */
function shownThenSaved(chartIds: readonly string[], activeChartId: string): Sent[] {
  return [
    { cmd: 'showCharts', chartIds, activeChartId },
    { cmd: 'saveGroup', activeChartId },
  ];
}

/** The charts a window has open, the chart it has active, and the backend answers it replaces. */
interface WindowOptions {
  readonly charts: readonly string[];
  readonly active: string;
  readonly overrides?: Partial<ChartGroupsBackend>;
}

/** A window over a saved group: its store, its sends, its reported failures, and its actions. */
interface OpenedWindow {
  readonly store: OpenChartsStore;
  readonly sends: Sent[];
  readonly failures: unknown[];
  readonly actions: ReturnType<typeof createOpenChartActions>;
}

/** A window over a saved group, recording the sends its actions make and the failures they report. */
function openWindow({ charts, active, overrides }: WindowOptions): OpenedWindow {
  const { backend, sends } = recordingBackend(overrides);
  const store = savedStore(charts, active);
  const failures: unknown[] = [];
  const actions = createOpenChartActions({
    store,
    backend,
    onFailed: (error) => {
      failures.push(error);
    },
  });
  return { store, sends, failures, actions };
}

/** A window of the two hand-over charts, the first active with the picked tool, and a reader of their tools. */
interface HandOverWindow {
  readonly actions: ReturnType<typeof createOpenChartActions>;
  /** The tool the open chart with `key` has picked. */
  readonly pickedToolOf: (key: string) => ChartToolId;
}

/**
 * The window the tool hand-over tests start from: `chart-1` active with the picked tool, `chart-2` on the
 * pointer, over the backend answers `overrides` replaces.
 */
function openHandOverWindow(overrides: Partial<ChartGroupsBackend> = {}): HandOverWindow {
  const { store, actions } = openWindow({ charts: ['chart-1', 'chart-2'], active: 'chart-1', overrides });
  openChartOfKey(store.getState(), 'chart-1').workspace.selectChartTool(PICKED_TOOL);
  const pickedToolOf = (key: string): ChartToolId =>
    openChartOfKey(store.getState(), key).workspace.fieldStore.getState().activeChartToolId;
  return { actions, pickedToolOf };
}

test('activating a chart changes the store, then shows the open charts, then saves the group', async () => {
  const chartKeys = ['chart-1', 'chart-2'];
  const { store, sends, actions } = openWindow({ charts: chartKeys, active: 'chart-1' });

  actions.activateChart('chart-2');
  expect(store.getState().activeKey).toBe('chart-2');
  expect(store.getState().group?.activeChartId).toBe('chart-2');
  expect(sends).toEqual([]);

  await settleSends();
  expect(sends).toEqual(shownThenSaved(chartKeys, 'chart-2'));
});

test('activating the chart that is already active sends nothing', async () => {
  const { store, sends, failures, actions } = openWindow({ charts: ['chart-1', 'chart-2'], active: 'chart-1' });

  actions.activateChart('chart-1');
  await settleSends();

  expect(sends).toEqual([]);
  expect(failures).toEqual([]);
  expect(store.getState().activeKey).toBe('chart-1');
});

test('two quick activations reach the backend one send after the other', async () => {
  const chartKeys = ['chart-1', 'chart-2', 'chart-3'];
  const { store, sends, actions } = openWindow({ charts: chartKeys, active: 'chart-1' });

  actions.activateChart('chart-2');
  actions.activateChart('chart-3');
  await settleSends();

  expect(sends).toEqual([...shownThenSaved(chartKeys, 'chart-2'), ...shownThenSaved(chartKeys, 'chart-3')]);
  expect(store.getState().activeKey).toBe('chart-3');
  expect(store.getState().group?.activeChartId).toBe('chart-3');
});

test('a refused show goes back to the chart shown before and saves nothing', async () => {
  const refusal = new Error('the open charts could not be shown');
  const { store, sends, failures, actions } = openWindow({
    charts: ['chart-1', 'chart-2'],
    active: 'chart-1',
    overrides: refusingShows(refusal),
  });

  actions.activateChart('chart-2');
  expect(store.getState().activeKey).toBe('chart-2');
  await settleSends();

  expect(store.getState().activeKey).toBe('chart-1');
  expect(store.getState().group?.activeChartId).toBe('chart-1');
  expect(failures).toEqual([refusal]);
  expect(sends).toEqual([]);
});

test('two quick activations whose shows are both refused end on the chart the window started with', async () => {
  const refusal = new Error('the open charts could not be shown');
  const { store, sends, failures, actions } = openWindow({
    charts: ['chart-1', 'chart-2', 'chart-3'],
    active: 'chart-1',
    overrides: refusingShows(refusal),
  });

  actions.activateChart('chart-2');
  actions.activateChart('chart-3');
  await settleSends();

  expect(store.getState().activeKey).toBe('chart-1');
  expect(store.getState().group?.activeChartId).toBe('chart-1');
  expect(failures).toEqual([refusal, refusal]);
  expect(sends).toEqual([]);
});

test('a refusal answered after a later activation leaves the later chart active', async () => {
  const refusal = new Error('the open charts could not be shown');
  const { store, sends, failures, actions } = openWindow({
    charts: ['chart-1', 'chart-2', 'chart-3'],
    active: 'chart-1',
    overrides: {
      showCharts: async (_chartIds, activeChartId) => {
        if (activeChartId === 'chart-2') {
          throw refusal;
        }
      },
    },
  });

  actions.activateChart('chart-2');
  actions.activateChart('chart-3');
  await settleSends();

  expect(store.getState().activeKey).toBe('chart-3');
  expect(store.getState().group?.activeChartId).toBe('chart-3');
  expect(failures).toEqual([refusal]);
  expect(sends).toEqual([{ cmd: 'saveGroup', activeChartId: 'chart-3' }]);
});

test('activating another chart hands its tool over and returns the chart left behind to the pointer', () => {
  const { actions, pickedToolOf } = openHandOverWindow();

  actions.activateChart('chart-2');

  expect(pickedToolOf('chart-1')).toBe(DEFAULT_CHART_TOOL_ID);
  expect(pickedToolOf('chart-2')).toBe(PICKED_TOOL);
});

test('a refused show hands the chart back the tool the refused chart had picked', async () => {
  const refusal = new Error('the open charts could not be shown');
  const { actions, pickedToolOf } = openHandOverWindow(refusingShows(refusal));

  actions.activateChart('chart-2');
  await settleSends();

  expect(pickedToolOf('chart-1')).toBe(PICKED_TOOL);
  expect(pickedToolOf('chart-2')).toBe(DEFAULT_CHART_TOOL_ID);
});

test('handing a chart over clears the drawing and indicator selections of the chart left behind', () => {
  const cleared: string[] = [];
  const renderer = {
    toolInput: { selectTool: () => undefined },
    drawings: { clearSelection: () => cleared.push('drawing') },
    indicatorSelection: { clear: () => cleared.push('indicator') },
  };
  const from = minimalChart('chart-1', renderer);
  const to = minimalChart('chart-2');

  handOverChart(from, to);

  expect(cleared).toEqual(['drawing', 'indicator']);
});

test('activating a chart no chart has throws and sends nothing', async () => {
  const { store, sends, actions } = openWindow({ charts: ['chart-1', 'chart-2'], active: 'chart-1' });

  expect(() => actions.activateChart('chart-9')).toThrow('No open chart has the key "chart-9".');
  await settleSends();

  expect(sends).toEqual([]);
  expect(store.getState().activeKey).toBe('chart-1');
});

test('a saved group of two charts opens naming both of them to the backend before asking for history', async ({
  page,
}) => {
  await gotoWithStub(page, { chartGroups: twoPaneGroups() });
  await expect
    .poll(async () => {
      const commands = (await stubInvocations(page)).map((entry) => entry.cmd);
      return commands.includes('show_charts') && commands.includes('request_history');
    })
    .toBe(true);

  const commands = (await stubInvocations(page)).map((entry) => entry.cmd);
  const shown = (await stubInvocations(page)).find((entry) => entry.cmd === 'show_charts');
  expect(shown?.args).toEqual({ chartIds: [STUB_CHART_ID, SECOND_CHART_ID], activeChartId: SECOND_CHART_ID });
  expect(commands.indexOf('show_charts')).toBeLessThan(commands.indexOf('request_history'));
});
