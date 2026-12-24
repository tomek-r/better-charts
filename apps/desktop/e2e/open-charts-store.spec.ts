import { expect, test } from '@playwright/test';
import type { ChartGroup } from '../src/features/chart-groups/chartGroups';
import type { ChartGroupsBackend } from '../src/features/chart-groups/chartGroupsBackend';
import type { OpenChart } from '../src/features/open-charts/openChart';
import { createOpenChartActions } from '../src/features/open-charts/openChartActions';
import type { OpenChartsFields, OpenChartsStore } from '../src/features/open-charts/openChartsStore';
import { createFieldStore } from '../src/shared/store/fieldStore';
import { gotoWithStub, STUB_CHART_ID, stubInvocations, type StubChartGroup } from './helpers/tauriStub';

/** The layout the window draws two charts of, as `single` draws one. */
const TWO_PANE_LAYOUT_ID = 'columns-1-1';
/** The id the stub's own backend gives the second chart of a seeded group. */
const SECOND_CHART_ID = `${STUB_CHART_ID}-2`;
const DEFAULT_TEMPLATE_ID = 'default';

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

/**
 * The store a window with a saved group holds: the actions read only the charts' keys and the group's
 * active chart, so the charts carry their key alone and the group only what the actions read of it.
 */
function savedStore(chartKeys: readonly string[], activeChartId: string): OpenChartsStore {
  const charts = chartKeys.map((key) => ({ key }) as OpenChart);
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
    {
      groupId: 'stub-group',
      name: null,
      layoutId: TWO_PANE_LAYOUT_ID,
      layoutSizes: null,
      sync: { symbol: false, interval: false, crosshair: true, time: false, dateRange: false },
      activeChartId: SECOND_CHART_ID,
      isActive: true,
      charts: [
        { chartId: STUB_CHART_ID, templateId: DEFAULT_TEMPLATE_ID, selections: {} },
        { chartId: SECOND_CHART_ID, templateId: DEFAULT_TEMPLATE_ID, selections: {} },
      ],
    },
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
