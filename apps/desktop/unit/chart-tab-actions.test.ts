import { afterEach, describe, expect, it, vi } from 'vitest';
import { minimalChart, recordingBackend, settleSends } from '../e2e/helpers/openChartsWindow';
import { evenLayoutSizes } from '../src/features/chart/layout/chartLayoutSizes';
import { DEFAULT_CHART_LAYOUT, findChartLayout } from '../src/features/chart/layout/chartLayouts';
import { createChartTabActions } from '../src/features/open-charts/chartTabActions';
import { createWindowSends } from '../src/features/open-charts/windowSends';
import { createFieldStore } from '../src/shared/store/fieldStore';

// The action options own every shape used here, so the shapes are derived instead of restated.
type ActionOptions = Parameters<typeof createChartTabActions>[0];
type OpenChartsState = ReturnType<ActionOptions['store']['getState']>;
type ChartGroup = OpenChartsState['groups'][number];
type SavedChart = ChartGroup['charts'][number];
type ChartSelection = SavedChart['selections'] extends ReadonlyMap<string, infer Selection> ? Selection : never;
type HiddenTabCache = NonNullable<OpenChartsState['hiddenTabs']>[number];
type Backend = ReturnType<typeof recordingBackend>['backend'];
type SavedChartCalls = ReadonlyArray<readonly [readonly ChartGroup[], SavedChart]>;
type ShowChartsCalls = ReadonlyArray<readonly [readonly string[], ...unknown[]]>;

const ACTIVE_ACCOUNT = '7001@Demo-Server';
const OTHER_ACCOUNT = '7002@Demo-Server';
const FIRST_TAB = 'g1';
const SECOND_TAB = 'g2';
const THIRD_TAB = 'g3';
const CREATED_TAB = 'g-created';
const UNKNOWN_TAB = 'g-unknown';
const MARKET_TAB_NAME = 'Market';

afterEach(() => {
  vi.restoreAllMocks();
});

/** Actions may resolve lazily through the send queue; drain both before asserting. */
async function drain(result: unknown): Promise<void> {
  await Promise.resolve(result);
  await settleSends();
}

function makeSavedChart(
  chartId: string,
  selections: SavedChart['selections'] = new Map<string, ChartSelection>(),
): SavedChart {
  return { chartId, templateId: 'default', selections };
}

function selections(entries: ReadonlyArray<readonly [string, ChartSelection]>): SavedChart['selections'] {
  return new Map(entries);
}

function makeGroup(
  groupId: string,
  overrides: {
    name?: string;
    isActive?: boolean;
    charts?: SavedChart[];
    activeChartId?: string;
  } = {},
): ChartGroup {
  const charts = overrides.charts ?? [makeSavedChart(`${groupId}-chart`)];
  const layout = charts.length >= 2 ? (findChartLayout('columns-1-1') ?? DEFAULT_CHART_LAYOUT) : DEFAULT_CHART_LAYOUT;
  return {
    groupId,
    name: overrides.name,
    layout,
    sizes: evenLayoutSizes(layout),
    sync: { symbol: false, interval: false, crosshair: false, time: false, dateRange: false },
    activeChartId: overrides.activeChartId ?? charts[0]?.chartId ?? '',
    isActive: overrides.isActive ?? false,
    charts,
  };
}

function makeTabWindow(groupId: string, chartKeys: readonly string[]): HiddenTabCache {
  return { groupId, charts: chartKeys.map((key) => minimalChart(key)) };
}

function makeState(overrides: Partial<OpenChartsState> = {}): OpenChartsState {
  return {
    charts: overrides.charts ?? [],
    activeKey: overrides.activeKey ?? '',
    group: overrides.group,
    groups: overrides.groups ?? [],
    hiddenTabs: overrides.hiddenTabs ?? [],
  };
}

function makeThreeTabs(): [ChartGroup, ChartGroup, ChartGroup] {
  return [
    makeGroup(FIRST_TAB, { isActive: true, charts: [makeSavedChart('c1')] }),
    makeGroup(SECOND_TAB, { charts: [makeSavedChart('c2a')] }),
    makeGroup(THIRD_TAB, { charts: [makeSavedChart('c3')] }),
  ];
}

/** Two tabs, the first one active, with an optional warm cache for the second. */
function twoTabSetup(secondTab: ChartGroup, hiddenTabs: HiddenTabCache[] = []) {
  const firstTab = makeGroup(FIRST_TAB, { isActive: true, charts: [makeSavedChart('c1')] });
  const state = makeState({
    charts: [minimalChart('c1')],
    activeKey: 'c1',
    group: firstTab,
    groups: [firstTab, secondTab],
    hiddenTabs,
  });
  return { firstTab, state };
}

function createTabActions(state: OpenChartsState, backendOverrides: Partial<Backend> = {}) {
  const { backend } = recordingBackend(backendOverrides);
  const store = createFieldStore(state);
  const onFailed = vi.fn();
  const openChart = vi.fn((_groups: readonly ChartGroup[], saved: SavedChart) => minimalChart(saved.chartId));
  const preloadSavedBars = vi.fn(async () => {});
  const actions = createChartTabActions({
    store,
    backend,
    openChart,
    preloadSavedBars,
    onFailed,
    sends: createWindowSends(state.activeKey ?? ''),
  });
  return {
    actions,
    store,
    onFailed,
    openChart,
    preloadSavedBars,
    showCharts: vi.spyOn(backend, 'showCharts'),
    loadGroups: vi.spyOn(backend, 'loadGroups'),
    activateGroup: vi.spyOn(backend, 'activateGroup'),
    closeGroup: vi.spyOn(backend, 'closeGroup'),
    saveGroup: vi.spyOn(backend, 'saveGroup'),
    reorderGroups: vi.spyOn(backend, 'reorderGroups'),
  };
}

function hiddenTabIds(store: { getState(): OpenChartsState }): string[] {
  return (store.getState().hiddenTabs ?? []).map((tab) => tab.groupId);
}

/** Chart ids are compared as a sorted set: their emission order is not part of the contract. */
function sortedChartIds(calls: ShowChartsCalls): string[] {
  return [...(calls.at(-1)?.[0] ?? [])].sort();
}

function openedSelections(calls: SavedChartCalls, chartId: string): SavedChart['selections'] | undefined {
  return calls.find(([, saved]) => saved.chartId === chartId)?.[1].selections;
}

describe('showTab on a cold tab', () => {
  it('merges stored selections over loaded ones and shows the entering tab', async () => {
    const storedSecondTab = makeGroup(SECOND_TAB, {
      charts: [
        makeSavedChart('c2a', selections([[ACTIVE_ACCOUNT, { symbol: 'EURUSD', timeframe: 'H1' }]])),
        makeSavedChart('c2b'),
      ],
    });
    const loadedSecondTab = makeGroup(SECOND_TAB, {
      charts: [
        makeSavedChart(
          'c2a',
          selections([
            [ACTIVE_ACCOUNT, { symbol: 'EURUSD', timeframe: 'M5' }],
            [OTHER_ACCOUNT, { symbol: 'GBPUSD', timeframe: 'M15' }],
          ]),
        ),
        makeSavedChart('c2b', selections([[ACTIVE_ACCOUNT, { symbol: 'USDJPY', timeframe: 'H1' }]])),
      ],
    });
    const { state, firstTab } = twoTabSetup(storedSecondTab);
    const { actions, store, openChart, preloadSavedBars, showCharts, activateGroup } = createTabActions(state, {
      loadGroups: async () => [firstTab, loadedSecondTab],
    });

    await drain(actions.showTab(SECOND_TAB));

    expect(openedSelections(openChart.mock.calls, 'c2a')).toEqual(
      selections([
        [ACTIVE_ACCOUNT, { symbol: 'EURUSD', timeframe: 'H1' }],
        [OTHER_ACCOUNT, { symbol: 'GBPUSD', timeframe: 'M15' }],
      ]),
    );
    expect(openedSelections(openChart.mock.calls, 'c2b')).toEqual(
      selections([
        [ACTIVE_ACCOUNT, { symbol: 'USDJPY', timeframe: 'H1' }],
        [OTHER_ACCOUNT, { symbol: 'GBPUSD', timeframe: 'M15' }],
      ]),
    );
    expect(sortedChartIds(showCharts.mock.calls)).toEqual(['c1', 'c2a', 'c2b']);
    expect(preloadSavedBars).toHaveBeenCalledTimes(1);
    expect(activateGroup).toHaveBeenCalled();
    expect(hiddenTabIds(store)).toEqual([FIRST_TAB]);
    expect(store.getState().group?.groupId).toBe(SECOND_TAB);
  });
});

describe('showTab on a warm tab', () => {
  const warmCharts = () => [makeSavedChart('c2a'), makeSavedChart('c2b')];

  it('enters the cached tab without reloading groups or bars', async () => {
    const secondTab = makeGroup(SECOND_TAB, { charts: warmCharts(), activeChartId: 'c2b' });
    const { state } = twoTabSetup(secondTab, [makeTabWindow(SECOND_TAB, ['c2a', 'c2b'])]);
    const { actions, store, loadGroups, preloadSavedBars, showCharts, activateGroup } = createTabActions(state);

    await drain(actions.showTab(SECOND_TAB));

    expect(loadGroups).not.toHaveBeenCalled();
    expect(preloadSavedBars).not.toHaveBeenCalled();
    expect(sortedChartIds(showCharts.mock.calls)).toEqual(['c1', 'c2a', 'c2b']);
    expect(showCharts.mock.calls.at(-1)?.[1]).toBe('c2b');
    expect(activateGroup).toHaveBeenCalled();
    expect(store.getState().group?.groupId).toBe(SECOND_TAB);
    expect(hiddenTabIds(store)).toEqual([FIRST_TAB]);
  });

  it('falls back to the first cached chart when the stored active chart is unknown', async () => {
    const secondTab = makeGroup(SECOND_TAB, { charts: warmCharts(), activeChartId: '' });
    const { state } = twoTabSetup(secondTab, [makeTabWindow(SECOND_TAB, ['c2a', 'c2b'])]);
    const { actions, showCharts } = createTabActions(state);

    await drain(actions.showTab(SECOND_TAB));

    expect(showCharts.mock.calls.at(-1)?.[1]).toBe('c2a');
  });

  it('falls back to the cold path when the cached tab holds no charts', async () => {
    const secondTab = makeGroup(SECOND_TAB, { charts: warmCharts(), activeChartId: 'c2a' });
    const { state, firstTab } = twoTabSetup(secondTab, [makeTabWindow(SECOND_TAB, [])]);
    const { actions, loadGroups, preloadSavedBars } = createTabActions(state, {
      loadGroups: async () => [firstTab, secondTab],
    });

    await drain(actions.showTab(SECOND_TAB));

    expect(loadGroups).toHaveBeenCalled();
    expect(preloadSavedBars).toHaveBeenCalledTimes(1);
  });

  it('keeps the latest renamed tab metadata of the cached tab', async () => {
    const renamedTab = makeGroup(SECOND_TAB, { name: MARKET_TAB_NAME, charts: warmCharts() });
    const { state } = twoTabSetup(renamedTab, [makeTabWindow(SECOND_TAB, ['c2a', 'c2b'])]);
    const { actions, store } = createTabActions(state);

    await drain(actions.showTab(SECOND_TAB));

    expect(store.getState().group?.name).toBe(MARKET_TAB_NAME);
  });

  it('reports a failure and stays put when the window refuses the cached charts', async () => {
    const secondTab = makeGroup(SECOND_TAB, { charts: [makeSavedChart('c2a')] });
    const { state } = twoTabSetup(secondTab, [makeTabWindow(SECOND_TAB, ['c2a'])]);
    const { actions, store, onFailed, activateGroup } = createTabActions(state, {
      showCharts: async () => {
        throw new Error('show failed');
      },
    });

    await drain(actions.showTab(SECOND_TAB));

    expect(onFailed).toHaveBeenCalledTimes(1);
    expect(store.getState().group?.groupId).toBe(FIRST_TAB);
    expect(store.getState().activeKey).toBe('c1');
    expect(activateGroup).not.toHaveBeenCalled();
  });
});

describe('showTab guards', () => {
  it('does nothing without an active tab', async () => {
    const { actions, loadGroups, showCharts, activateGroup, onFailed } = createTabActions(
      makeState({ groups: [makeGroup(FIRST_TAB)], group: undefined }),
    );

    await drain(actions.showTab(FIRST_TAB));

    expect(loadGroups).not.toHaveBeenCalled();
    expect(showCharts).not.toHaveBeenCalled();
    expect(activateGroup).not.toHaveBeenCalled();
    expect(onFailed).not.toHaveBeenCalled();
  });

  it('does nothing when the target tab is already active', async () => {
    const firstTab = makeGroup(FIRST_TAB, { isActive: true });
    const { actions, loadGroups, showCharts } = createTabActions(
      makeState({ groups: [firstTab, makeGroup(SECOND_TAB)], group: firstTab }),
    );

    await drain(actions.showTab(FIRST_TAB));

    expect(loadGroups).not.toHaveBeenCalled();
    expect(showCharts).not.toHaveBeenCalled();
  });

  it('reports a failure when the tabs cannot be loaded', async () => {
    const { state } = twoTabSetup(makeGroup(SECOND_TAB));
    const { actions, onFailed, activateGroup } = createTabActions(state, {
      loadGroups: async () => {
        throw new Error('load failed');
      },
    });

    await drain(actions.showTab(SECOND_TAB));

    expect(onFailed).toHaveBeenCalledTimes(1);
    expect(activateGroup).not.toHaveBeenCalled();
  });

  it('reports a failure when the target tab is missing from the loaded tabs', async () => {
    const { state, firstTab } = twoTabSetup(makeGroup(SECOND_TAB));
    const { actions, onFailed, showCharts } = createTabActions(state, {
      loadGroups: async () => [firstTab],
    });

    await drain(actions.showTab(SECOND_TAB));

    expect(onFailed).toHaveBeenCalledTimes(1);
    expect(showCharts).not.toHaveBeenCalled();
  });
});

describe('closeTab', () => {
  it('ignores the last remaining tab', async () => {
    const onlyTab = makeGroup(FIRST_TAB, { isActive: true });
    const { actions, closeGroup, showCharts } = createTabActions(
      makeState({
        charts: [minimalChart('c1')],
        activeKey: 'c1',
        group: onlyTab,
        groups: [onlyTab],
      }),
    );

    await drain(actions.closeTab(FIRST_TAB));

    expect(closeGroup).not.toHaveBeenCalled();
    expect(showCharts).not.toHaveBeenCalled();
  });

  function threeTabSetup(
    options: {
      readonly active?: 'first' | 'last';
      readonly hiddenTabs?: HiddenTabCache[];
      readonly backend?: Partial<Backend>;
      readonly loadCurrent?: boolean;
    } = {},
  ) {
    const [firstTab, secondTab, thirdTab] = makeThreeTabs();
    const activeLast = options.active === 'last';
    const activeKey = activeLast ? 'c3' : 'c1';
    const overrides: Partial<Backend> = options.loadCurrent
      ? { ...options.backend, loadGroups: async () => [firstTab, secondTab, thirdTab] }
      : (options.backend ?? {});
    return createTabActions(
      makeState({
        charts: [minimalChart(activeKey)],
        activeKey,
        group: activeLast ? thirdTab : firstTab,
        groups: [firstTab, secondTab, thirdTab],
        hiddenTabs: options.hiddenTabs,
      }),
      overrides,
    );
  }

  it('ignores an unknown tab', async () => {
    const { actions, closeGroup } = threeTabSetup();

    await drain(actions.closeTab(UNKNOWN_TAB));

    expect(closeGroup).not.toHaveBeenCalled();
  });

  it('closes the active first tab through its right neighbour without keeping it', async () => {
    const { actions, store, closeGroup, showCharts } = threeTabSetup({ loadCurrent: true });

    await drain(actions.closeTab(FIRST_TAB));

    expect(sortedChartIds(showCharts.mock.calls)).toEqual(['c2a']);
    expect(hiddenTabIds(store)).toEqual([]);
    expect(store.getState().group?.groupId).toBe(SECOND_TAB);
    expect(closeGroup).toHaveBeenCalledWith(FIRST_TAB);
  });

  it('closes the active last tab through its left neighbour without keeping it', async () => {
    const { actions, store, closeGroup } = threeTabSetup({ active: 'last', loadCurrent: true });

    await drain(actions.closeTab(THIRD_TAB));

    expect(store.getState().group?.groupId).toBe(SECOND_TAB);
    expect(hiddenTabIds(store)).toEqual([]);
    expect(closeGroup).toHaveBeenCalledWith(THIRD_TAB);
  });

  it('keeps the active tab open when the neighbour switch fails', async () => {
    const { actions, onFailed, closeGroup } = threeTabSetup({
      backend: {
        loadGroups: async () => {
          throw new Error('load failed');
        },
      },
    });

    await drain(actions.closeTab(FIRST_TAB));

    expect(onFailed).toHaveBeenCalledTimes(1);
    expect(closeGroup).not.toHaveBeenCalled();
  });

  it('drops the charts of a closed cached tab from the window', async () => {
    const { actions, store, closeGroup, showCharts } = threeTabSetup({
      hiddenTabs: [makeTabWindow(SECOND_TAB, ['c2a']), makeTabWindow(THIRD_TAB, ['c3'])],
    });

    await drain(actions.closeTab(SECOND_TAB));

    expect(sortedChartIds(showCharts.mock.calls)).toEqual(['c1', 'c3']);
    expect(showCharts.mock.calls.at(-1)?.[1]).toBe('c1');
    expect(hiddenTabIds(store)).toEqual([THIRD_TAB]);
    expect(closeGroup).toHaveBeenCalledWith(SECOND_TAB);
  });

  it('keeps a cached tab when the window refuses the new chart set', async () => {
    const { actions, store, onFailed, closeGroup } = threeTabSetup({
      hiddenTabs: [makeTabWindow(SECOND_TAB, ['c2a']), makeTabWindow(THIRD_TAB, ['c3'])],
      backend: {
        showCharts: async () => {
          throw new Error('show failed');
        },
      },
    });

    await drain(actions.closeTab(SECOND_TAB));

    expect(onFailed).toHaveBeenCalledTimes(1);
    expect(hiddenTabIds(store)).toEqual([SECOND_TAB, THIRD_TAB]);
    expect(closeGroup).not.toHaveBeenCalled();
  });

  it('closes an uncached background tab without touching the window', async () => {
    const { actions, closeGroup, showCharts } = threeTabSetup();

    await drain(actions.closeTab(SECOND_TAB));

    expect(showCharts).not.toHaveBeenCalled();
    expect(closeGroup).toHaveBeenCalledWith(SECOND_TAB);
  });
});

describe('renameTab', () => {
  function createRenameSetup() {
    const firstTab = makeGroup(FIRST_TAB, { isActive: true, charts: [makeSavedChart('c1')] });
    const secondTab = makeGroup(SECOND_TAB, { charts: [makeSavedChart('c2a')] });
    return createTabActions(
      makeState({
        charts: [minimalChart('c1')],
        activeKey: 'c1',
        group: firstTab,
        groups: [firstTab, secondTab],
      }),
    );
  }

  it('trims the new name onto the active tab and the tab list', async () => {
    const { actions, store, saveGroup } = createRenameSetup();

    await drain(actions.renameTab(FIRST_TAB, `  ${MARKET_TAB_NAME}  `));

    expect(store.getState().group?.name).toBe(MARKET_TAB_NAME);
    expect(store.getState().groups.find((tab) => tab.groupId === FIRST_TAB)?.name).toBe(MARKET_TAB_NAME);
    expect(saveGroup).toHaveBeenCalledTimes(1);
  });

  it('clears a blank name', async () => {
    const { actions, store } = createRenameSetup();

    await drain(actions.renameTab(FIRST_TAB, MARKET_TAB_NAME));
    await drain(actions.renameTab(FIRST_TAB, '   '));

    expect(store.getState().group?.name).toBeUndefined();
    expect(store.getState().groups.find((tab) => tab.groupId === FIRST_TAB)?.name).toBeUndefined();
  });

  it('clears a missing name', async () => {
    const { actions, store, saveGroup } = createRenameSetup();

    await drain(actions.renameTab(FIRST_TAB, MARKET_TAB_NAME));
    await drain(actions.renameTab(FIRST_TAB, undefined));

    expect(store.getState().group?.name).toBeUndefined();
    expect(store.getState().groups.find((tab) => tab.groupId === FIRST_TAB)?.name).toBeUndefined();
    expect(saveGroup).toHaveBeenCalledTimes(2);
  });
});

describe('addTab', () => {
  function createAddSetup(backendOverrides: Partial<Backend> = {}) {
    const firstTab = makeGroup(FIRST_TAB, { isActive: true, charts: [makeSavedChart('c1')] });
    return createTabActions(
      makeState({
        charts: [minimalChart('c1')],
        activeKey: 'c1',
        group: firstTab,
        groups: [firstTab],
      }),
      backendOverrides,
    );
  }

  it('ignores a request that misses the account, symbol or timeframe', async () => {
    const { actions, showCharts, onFailed } = createAddSetup();

    await drain(actions.addTab({ accountKey: undefined, symbol: 'EURUSD', timeframe: 'M5' }));
    await drain(actions.addTab({ accountKey: ACTIVE_ACCOUNT, symbol: undefined, timeframe: 'M5' }));
    await drain(actions.addTab({ accountKey: ACTIVE_ACCOUNT, symbol: 'EURUSD', timeframe: undefined }));

    expect(showCharts).not.toHaveBeenCalled();
    expect(onFailed).not.toHaveBeenCalled();
  });

  async function expectAddUndone(overrides: Partial<Backend>) {
    const setup = createAddSetup(overrides);
    await drain(setup.actions.addTab({ accountKey: ACTIVE_ACCOUNT, symbol: 'EURUSD', timeframe: 'M5' }));
    expect(setup.onFailed).toHaveBeenCalledTimes(1);
    expect(setup.activateGroup).toHaveBeenCalledWith(FIRST_TAB);
    expect(setup.closeGroup).toHaveBeenCalledWith(CREATED_TAB);
    return setup;
  }

  it('undoes the created tab when it comes back without charts', async () => {
    const { showCharts } = await expectAddUndone({
      createGroup: async () => makeGroup(CREATED_TAB, { charts: [] }),
    });
    expect(showCharts).not.toHaveBeenCalled();
  });

  it('undoes the created tab when the window refuses the new charts', async () => {
    await expectAddUndone({
      createGroup: async () => makeGroup(CREATED_TAB, { charts: [makeSavedChart('c4')] }),
      showCharts: async () => {
        throw new Error('show failed');
      },
    });
  });
});

describe('reorderTabs', () => {
  function createReorderSetup(backendOverrides: Partial<Backend> = {}) {
    const [firstTab, secondTab, thirdTab] = makeThreeTabs();
    return createTabActions(
      makeState({
        charts: [minimalChart('c1')],
        activeKey: 'c1',
        group: firstTab,
        groups: [firstTab, secondTab, thirdTab],
      }),
      backendOverrides,
    );
  }

  const tabOrder = (store: { getState(): OpenChartsState }): string[] =>
    store.getState().groups.map((tab) => tab.groupId);

  it('ignores an order that does not cover every tab', async () => {
    const { actions, store, reorderGroups } = createReorderSetup();

    await drain(actions.reorderTabs([THIRD_TAB, SECOND_TAB]));

    expect(reorderGroups).not.toHaveBeenCalled();
    expect(tabOrder(store)).toEqual([FIRST_TAB, SECOND_TAB, THIRD_TAB]);
  });

  it('ignores an order that names an unknown tab', async () => {
    const { actions, reorderGroups } = createReorderSetup();

    await drain(actions.reorderTabs([THIRD_TAB, SECOND_TAB, UNKNOWN_TAB]));

    expect(reorderGroups).not.toHaveBeenCalled();
  });

  it('restores the loaded order when the window rejects the new one', async () => {
    const [firstTab, secondTab, thirdTab] = makeThreeTabs();
    const { actions, store, onFailed } = createReorderSetup({
      reorderGroups: async () => {
        throw new Error('reorder failed');
      },
      loadGroups: async () => [firstTab, secondTab, thirdTab],
    });

    await drain(actions.reorderTabs([THIRD_TAB, SECOND_TAB, FIRST_TAB]));

    expect(onFailed).toHaveBeenCalledTimes(1);
    expect(tabOrder(store)).toEqual([FIRST_TAB, SECOND_TAB, THIRD_TAB]);
  });
});
