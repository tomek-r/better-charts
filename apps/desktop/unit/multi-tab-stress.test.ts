import { expect, test } from 'vitest';
import { minimalChart, testChartSession } from '../e2e/helpers/openChartsWindow';

import {
  accountIdentityKey,
  type LastChartSelection,
} from '../src/features/bridge/lastChartSelection/lastChartSelection';
import { normalizeSnapshot } from '../src/features/bridge/bridgePayloadNormalizers';
import type { ChartGroup, ChartSelection, ChartSync, SavedChart } from '../src/features/chart-groups/chartGroups';
import type { ChartGroupsBackend } from '../src/features/chart-groups/chartGroupsBackend';
import { createSavedChartSelections } from '../src/features/chart-groups/savedChartSelections';
import { evenLayoutSizes } from '../src/features/chart/layout/chartLayoutSizes';
import { findChartLayout, type ChartLayout } from '../src/features/chart/layout/chartLayouts';
import { createChartTabActions } from '../src/features/open-charts/chartTabActions';
import { mergeValidChartSelections } from '../src/features/open-charts/mergeSelections';
import type { OpenChart } from '../src/features/open-charts/openChart';
import { createOpenChartActions } from '../src/features/open-charts/openChartActions';
import {
  MAX_LIVE_CHARTS,
  type OpenChartsFields,
  type OpenChartsStore,
} from '../src/features/open-charts/openChartsStore';
import { shownSelectionOf } from '../src/features/open-charts/shownSelection';
import { createWindowSends } from '../src/features/open-charts/windowSends';
import type { MarketSnapshot } from '../src/shared/bridge/types';
import { createFieldStore } from '../src/shared/store/fieldStore';

type Account = { readonly accountLogin: string; readonly brokerServer: string };

type ChartSpec = { readonly chartId: string; readonly selection: ChartSelection };

const ACCOUNT: Account = { accountLogin: '7001', brokerServer: 'Demo-Server' };
const NO_SYNC: ChartSync = { symbol: false, interval: false, crosshair: false, time: false, dateRange: false };
const EURUSD_M5: ChartSelection = { symbol: 'EURUSD', timeframe: 'M5' };
const USDJPY_H1: ChartSelection = { symbol: 'USDJPY', timeframe: 'H1' };

const TAB_ONE_SPECS: readonly ChartSpec[] = [
  { chartId: 't1-c1', selection: { symbol: 'US100.pro', timeframe: 'T1000' } },
  { chartId: 't1-c2', selection: { symbol: 'GOLD.pro', timeframe: 'R400' } },
  { chartId: 't1-c3', selection: { symbol: 'EURUSD', timeframe: 'M5' } },
  { chartId: 't1-c4', selection: { symbol: 'DE30.pro', timeframe: 'R400' } },
];

const TAB_TWO_SPECS: readonly ChartSpec[] = [
  { chartId: 't2-c1', selection: { symbol: 'GBPUSD', timeframe: 'M15' } },
  { chartId: 't2-c2', selection: { symbol: 'USDJPY', timeframe: 'H1' } },
  { chartId: 't2-c3', selection: { symbol: 'XAGUSD', timeframe: 'M1' } },
  { chartId: 't2-c4', selection: { symbol: 'BTCUSD', timeframe: 'H4' } },
];

function accountKey(): string {
  const key = accountIdentityKey(ACCOUNT.accountLogin, ACCOUNT.brokerServer);
  if (key === undefined) {
    throw new Error('The test account has no identity key.');
  }
  return key;
}

const ACCOUNT_KEY = accountKey();

/** The layout ids that may provide a pane count, tried after the preferred id. */
const LAYOUT_IDS_BY_PANES = new Map<number, readonly string[]>([
  [1, ['single', 'columns-1', 'rows-1']],
  [3, ['columns-1-1-1', 'rows-1-1-1', 'columns-2-1', 'rows-3']],
  [4, ['rows-2-2', 'columns-2-2', 'columns-1-1-1-1', 'rows-1-1-1-1']],
  [5, ['columns-1-1-1-1-1', 'rows-1-1-1-1-1', 'rows-2-1-1-1']],
]);

function layoutOfPaneCount(paneCount: number, preferredId: string): ChartLayout {
  const ids = [preferredId, ...(LAYOUT_IDS_BY_PANES.get(paneCount) ?? [])];
  for (const id of ids) {
    const layout = findChartLayout(id);
    if (layout?.paneCount === paneCount) {
      return layout;
    }
  }
  throw new Error(`No chart layout holds ${paneCount} panes.`);
}

function poisonedSnapshot(): MarketSnapshot {
  return { symbol: null, timeframe: null, complete: false, candles: [] } as unknown as MarketSnapshot;
}

function snapshotOf(selection: ChartSelection | undefined): MarketSnapshot {
  return {
    symbol: selection?.symbol,
    timeframe: selection?.timeframe,
    complete: false,
    candles: [],
  } as unknown as MarketSnapshot;
}

function chartWithSnapshot(key: string, snapshot: MarketSnapshot, account?: Account): OpenChart {
  const base = minimalChart(key);
  return { ...base, session: testChartSession({ shown: snapshot, account }) };
}

function savedChartOf(chartId: string, selection: ChartSelection): SavedChart {
  return { templateId: 'default', chartId, selections: new Map([[ACCOUNT_KEY, selection]]) };
}

function chartListOf(specs: readonly ChartSpec[]): SavedChart[] {
  return specs.map((spec) => ({
    selections: new Map([[ACCOUNT_KEY, spec.selection]]),
    chartId: spec.chartId,
    templateId: 'default',
  }));
}

function tabOf(
  groupId: string,
  layout: ChartLayout,
  charts: readonly SavedChart[],
  activeChartId: string,
  isActive: boolean,
): ChartGroup {
  const sizes = evenLayoutSizes(layout);
  return {
    activeChartId,
    charts: [...charts],
    groupId,
    isActive,
    layout,
    name: undefined,
    sizes,
    sync: NO_SYNC,
  };
}

type ShowChartsCall = { readonly chartIds: readonly string[]; readonly activeChartId: string };

type SavedSelectionCall = {
  readonly chartId: string;
  readonly accountKey: string;
  readonly selection: ChartSelection;
};

interface StressBackend {
  readonly backend: ChartGroupsBackend;
  readonly groups: ChartGroup[];
  readonly showChartsCalls: ShowChartsCall[];
  readonly savedSelections: SavedSelectionCall[];
  inFlight(): number;
}

function cloneGroup(tab: ChartGroup): ChartGroup {
  return {
    ...tab,
    charts: tab.charts.map((chart) => ({ ...chart, selections: new Map(chart.selections) })),
  };
}

/** A stateful backend whose saved selections answer a turn later, as the real bridge does. */
function stressBackend(
  seeded: readonly ChartGroup[],
  onShowCharts: (call: ShowChartsCall) => void = () => undefined,
): StressBackend {
  const groups: ChartGroup[] = seeded.map(cloneGroup);
  const showChartsCalls: ShowChartsCall[] = [];
  const savedSelections: SavedSelectionCall[] = [];
  let inFlight = 0;
  let createdCharts = 0;
  let createdGroups = 0;

  const replaceGroup = (group: ChartGroup): void => {
    const index = groups.findIndex((tab) => tab.groupId === group.groupId);
    if (index === -1) {
      groups.push(group);
      return;
    }
    groups[index] = group;
  };

  const backend: ChartGroupsBackend = {
    loadGroups: async () => groups.map(cloneGroup),
    createGroup: async () => {
      createdGroups += 1;
      const groupId = `created-group-${createdGroups}`;
      const chartId = `${groupId}-chart`;
      const layout = layoutOfPaneCount(1, 'single');
      const group: ChartGroup = {
        groupId,
        name: undefined,
        layout,
        sizes: evenLayoutSizes(layout),
        sync: NO_SYNC,
        activeChartId: chartId,
        isActive: true,
        charts: [{ chartId, templateId: 'default', selections: new Map() }],
      };
      groups.push(group);
      return cloneGroup(group);
    },
    createChart: async (groupId) => {
      createdCharts += 1;
      const chart: SavedChart = {
        chartId: `created-chart-${createdCharts}`,
        templateId: 'default',
        selections: new Map(),
      };
      const group = groups.find((tab) => tab.groupId === groupId);
      if (group !== undefined) {
        replaceGroup({ ...group, charts: [...group.charts, chart] });
      }
      return { ...chart, selections: new Map(chart.selections) };
    },
    activateGroup: async (groupId) => {
      for (const tab of [...groups]) {
        replaceGroup({ ...tab, isActive: tab.groupId === groupId });
      }
    },
    reorderGroups: async (groupIds) => {
      groups.sort((left, right) => groupIds.indexOf(left.groupId) - groupIds.indexOf(right.groupId));
    },
    closeGroup: async (groupId) => {
      const index = groups.findIndex((tab) => tab.groupId === groupId);
      if (index !== -1) {
        groups.splice(index, 1);
      }
    },
    closeChart: async (groupId, chartId) => {
      const group = groups.find((tab) => tab.groupId === groupId);
      if (group !== undefined) {
        replaceGroup({ ...group, charts: group.charts.filter((chart) => chart.chartId !== chartId) });
      }
    },
    showCharts: async (chartIds, activeChartId) => {
      const call: ShowChartsCall = { chartIds: [...chartIds], activeChartId };
      showChartsCalls.push(call);
      onShowCharts(call);
    },
    saveGroup: async (group) => {
      replaceGroup(cloneGroup(group));
    },
    saveSelection: (target, selection) => {
      savedSelections.push({
        chartId: target.chartId,
        accountKey: target.accountKey,
        selection: { symbol: selection.symbol, timeframe: selection.timeframe },
      });
      inFlight += 1;
      return new Promise<void>((resolve) => {
        setTimeout(() => {
          inFlight -= 1;
          resolve();
        }, 0);
      });
    },
  };

  return { backend, groups, showChartsCalls, savedSelections, inFlight: () => inFlight };
}

interface TestWindow {
  readonly store: OpenChartsStore;
  readonly actions: ReturnType<typeof createOpenChartActions>;
  readonly tabActions: ReturnType<typeof createChartTabActions>;
  readonly failures: unknown[];
}

interface TestWindowOptions {
  readonly backend: ChartGroupsBackend;
  readonly charts: readonly OpenChart[];
  readonly active: string;
  readonly group: ChartGroup;
  readonly groups: readonly ChartGroup[];
  readonly openChart: (groups: readonly ChartGroup[], chart: SavedChart) => OpenChart;
  readonly preloadSavedBars?: () => Promise<void>;
}

function testWindow(options: TestWindowOptions): TestWindow {
  const store = createFieldStore<OpenChartsFields>({
    charts: [...options.charts],
    activeKey: options.active,
    group: options.group,
    groups: [...options.groups],
  });
  const failures: unknown[] = [];
  const sends = createWindowSends(options.active);
  const onFailed = (error: unknown): void => {
    failures.push(error);
  };
  const shared = { store, backend: options.backend, openChart: options.openChart, onFailed, sends };
  const tabActions =
    options.preloadSavedBars === undefined
      ? createChartTabActions(shared)
      : createChartTabActions({ ...shared, preloadSavedBars: options.preloadSavedBars });
  return { store, failures, actions: createOpenChartActions(shared), tabActions };
}

async function settle(turns = 4): Promise<void> {
  for (let turn = 0; turn < turns; turn += 1) {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
  }
}

/** Waits until every delayed save has answered and the queued sends have run dry. */
async function flush(stress: StressBackend): Promise<void> {
  for (let turn = 0; turn < 2_000 && stress.inFlight() > 0; turn += 1) {
    await settle(1);
  }
  await settle();
}

function deferred(): { readonly promise: Promise<void>; readonly open: () => void } {
  let open = (): void => undefined;
  const promise = new Promise<void>((resolve) => {
    open = () => resolve();
  });
  return { promise, open: () => open() };
}

function liveChartCount(store: OpenChartsStore): number {
  const state = store.getState();
  const hidden = state.hiddenTabs ?? [];
  return state.charts.length + hidden.reduce((total, tab) => total + tab.charts.length, 0);
}

function hiddenGroupIds(store: OpenChartsStore): string[] {
  return (store.getState().hiddenTabs ?? []).map((tab) => tab.groupId);
}

function validText(value: unknown): boolean {
  return typeof value === 'string' && value.length > 0;
}

function invalidSelections(groups: readonly ChartGroup[]): SavedSelectionCall[] {
  return groups.flatMap((tab) =>
    tab.charts.flatMap((chart) =>
      [...chart.selections.entries()]
        .filter(([, selection]) => !validText(selection.symbol) || !validText(selection.timeframe))
        .map(([key, selection]) => ({ chartId: chart.chartId, accountKey: key, selection })),
    ),
  );
}

function selectionOf(groups: readonly ChartGroup[], groupId: string, chartId: string): ChartSelection | undefined {
  return groups
    .find((tab) => tab.groupId === groupId)
    ?.charts.find((chart) => chart.chartId === chartId)
    ?.selections.get(ACCOUNT_KEY);
}

test('null snapshot from Rust never poisons shownSelectionOf, mergeValidChartSelections, or savedChartSelections', async () => {
  const snapshot = normalizeSnapshot(poisonedSnapshot());

  expect(snapshot.symbol).toBeUndefined();
  expect(snapshot.timeframe).toBeUndefined();

  const chart = chartWithSnapshot('chart-1', snapshot);
  expect(shownSelectionOf(chart)).toEqual({ symbol: undefined, timeframe: undefined, accountKey: undefined });

  const loaded = savedChartOf('chart-1', EURUSD_M5);
  const poisoned = savedChartOf('chart-1', { symbol: null, timeframe: null } as unknown as ChartSelection);
  const merged = mergeValidChartSelections(loaded, poisoned, chart);
  expect(merged.selections.get(ACCOUNT_KEY)).toEqual(EURUSD_M5);

  const valid: LastChartSelection = { symbol: 'EURUSD', timeframe: 'M5' };
  let saves = 0;
  const backend = {
    saveSelection: async () => {
      saves += 1;
    },
  } as unknown as ChartGroupsBackend;
  const saved = createSavedChartSelections({
    backend,
    chart: savedChartOf('chart-1', valid),
    onSaveFailed: () => undefined,
  });

  await saved.save(ACCOUNT_KEY, { symbol: null, timeframe: null } as unknown as LastChartSelection);

  expect(saves).toBe(0);
  expect(await saved.load(ACCOUNT_KEY)).toEqual(valid);
});

test('showCharts runs before preloadSavedBars when switching tabs and evicting a hidden tab', async () => {
  const events: string[] = [];
  let gate = deferred();
  const preloadSavedBars = async (): Promise<void> => {
    events.push('preload-start');
    await gate.promise;
    events.push('preload-end');
  };

  const fivePane = layoutOfPaneCount(5, 'columns-1-1-1-1-1');
  const threePane = layoutOfPaneCount(3, 'columns-1-1-1');
  const singlePane = layoutOfPaneCount(1, 'single');
  const tabA = tabOf(
    'tab-a',
    fivePane,
    ['a1', 'a2', 'a3', 'a4', 'a5'].map((chartId) => savedChartOf(chartId, EURUSD_M5)),
    'a1',
    true,
  );
  const tabB = tabOf(
    'tab-b',
    threePane,
    ['b1', 'b2', 'b3'].map((chartId) => savedChartOf(chartId, USDJPY_H1)),
    'b1',
    false,
  );
  const tabC = tabOf('tab-c', singlePane, [savedChartOf('c1', EURUSD_M5)], 'c1', false);

  const stress = stressBackend([tabA, tabB, tabC], () => events.push('showCharts'));
  const openChart = (_groups: readonly ChartGroup[], chart: SavedChart): OpenChart => {
    const selection = chart.selections.get(ACCOUNT_KEY);
    return chartWithSnapshot(chart.chartId, snapshotOf(selection), ACCOUNT);
  };
  const window = testWindow({
    backend: stress.backend,
    charts: tabA.charts.map((chart) => openChart([tabA], chart)),
    active: tabA.activeChartId,
    group: tabA,
    groups: [tabA, tabB, tabC],
    openChart,
    preloadSavedBars,
  });

  window.tabActions.showTab('tab-b');
  await settle();
  gate.open();
  await settle();
  expect(window.failures).toEqual([]);
  expect(events).toContain('preload-start');

  events.length = 0;
  stress.showChartsCalls.length = 0;
  gate = deferred();

  window.tabActions.showTab('tab-c');
  await settle();

  expect(events).toEqual(['showCharts', 'preload-start']);
  expect(stress.showChartsCalls).toEqual([{ chartIds: ['c1', 'b1', 'b2', 'b3'], activeChartId: 'c1' }]);

  gate.open();
  await settle();

  expect(window.failures).toEqual([]);
  expect(events).toEqual(['showCharts', 'preload-start', 'preload-end']);
  expect(stress.showChartsCalls).toEqual([{ chartIds: ['c1', 'b1', 'b2', 'b3'], activeChartId: 'c1' }]);
});

test('high-churn 2 tabs x 4 charts -> 5 charts eviction -> 3rd tab -> rapid switches', async () => {
  const fourPane = layoutOfPaneCount(4, 'rows-2-2');
  const fivePane = layoutOfPaneCount(5, 'columns-1-1-1-1-1');
  const tabOne = tabOf('tab-1', fourPane, chartListOf(TAB_ONE_SPECS), 't1-c1', true);
  const tabTwo = tabOf('tab-2', fourPane, chartListOf(TAB_TWO_SPECS), 't2-c1', false);
  const originals = [
    ...TAB_ONE_SPECS.map((spec) => ({ ...spec, groupId: 'tab-1' })),
    ...TAB_TWO_SPECS.map((spec) => ({ ...spec, groupId: 'tab-2' })),
  ];
  const originalIds = new Set(originals.map((original) => original.chartId));

  const stress = stressBackend([tabOne, tabTwo]);
  let poisonSnapshots = false;
  const openChart = (_groups: readonly ChartGroup[], chart: SavedChart): OpenChart => {
    const snapshot = poisonSnapshots ? poisonedSnapshot() : snapshotOf(chart.selections.get(ACCOUNT_KEY));
    return chartWithSnapshot(chart.chartId, snapshot, ACCOUNT);
  };
  const window = testWindow({
    backend: stress.backend,
    charts: tabOne.charts.map((chart) => openChart([tabOne], chart)),
    active: tabOne.activeChartId,
    group: tabOne,
    groups: [tabOne, tabTwo],
    openChart,
  });

  // Warm and cold switches between the two four-chart tabs keep all eight charts live.
  window.tabActions.showTab('tab-2');
  await flush(stress);
  window.tabActions.showTab('tab-1');
  window.tabActions.showTab('tab-2');
  window.tabActions.showTab('tab-1');
  await flush(stress);
  expect(liveChartCount(window.store)).toBeLessThanOrEqual(MAX_LIVE_CHARTS);

  // Expanding the tab on screen to five panes pushes the window past eight live charts.
  window.actions.changeLayout(fivePane);
  await flush(stress);
  expect(hiddenGroupIds(window.store)).not.toContain('tab-2');
  expect(liveChartCount(window.store)).toBeLessThanOrEqual(MAX_LIVE_CHARTS);

  // A third tab arrives while the second one has been evicted.
  window.tabActions.addTab({ ...EURUSD_M5, accountKey: ACCOUNT_KEY });
  await flush(stress);
  expect(window.store.getState().groups).toHaveLength(3);
  expect(liveChartCount(window.store)).toBeLessThanOrEqual(MAX_LIVE_CHARTS);

  // Thirty rapid switches while snapshots are unresolved and saves are still in flight.
  poisonSnapshots = true;
  const rapidTabs = ['tab-1', 'tab-2', 'created-group-1'] as const;
  for (let turn = 0; turn < 30; turn += 1) {
    window.tabActions.showTab(rapidTabs[turn % rapidTabs.length] ?? rapidTabs[0]);
  }
  await flush(stress);
  expect(liveChartCount(window.store)).toBeLessThanOrEqual(MAX_LIVE_CHARTS);

  window.tabActions.showTab('tab-1');
  await flush(stress);
  const added = window.store.getState().group?.charts.find((chart) => !originalIds.has(chart.chartId));
  if (added === undefined) {
    throw new Error('The layout change left no added chart to close.');
  }
  window.actions.closeChart(added.chartId);
  await flush(stress);

  window.tabActions.showTab('tab-2');
  window.tabActions.showTab('tab-1');
  await flush(stress);

  expect(window.failures).toEqual([]);

  const brokenShows = stress.showChartsCalls.filter(
    (call) =>
      call.chartIds.length === 0 ||
      call.chartIds.length > MAX_LIVE_CHARTS ||
      new Set(call.chartIds).size !== call.chartIds.length ||
      !call.chartIds.includes(call.activeChartId),
  );
  expect(brokenShows).toEqual([]);

  const invalidSaved = stress.savedSelections.filter(
    (saved) => !validText(saved.selection.symbol) || !validText(saved.selection.timeframe),
  );
  expect(invalidSaved).toEqual([]);

  const state = window.store.getState();
  const inMemory = [state.group, ...state.groups].filter((tab): tab is ChartGroup => tab !== undefined);
  expect(invalidSelections(inMemory)).toEqual([]);
  expect(invalidSelections(stress.groups)).toEqual([]);

  for (const groups of [state.groups, stress.groups]) {
    const drifted = originals.flatMap((original) => {
      const stored = selectionOf(groups, original.groupId, original.chartId);
      if (stored?.symbol === original.selection.symbol && stored.timeframe === original.selection.timeframe) {
        return [];
      }
      return [{ ...original, stored }];
    });
    expect(drifted).toEqual([]);
  }
});
