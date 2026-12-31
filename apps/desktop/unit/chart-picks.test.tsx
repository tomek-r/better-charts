// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { DEFAULT_TIMEFRAME } from '../src/shared/bridge/timeframes';
import { createFieldStore } from '../src/shared/store/fieldStore';
import type { BridgeActions } from '../src/features/bridge/bridgeSession';
import type { ChartGroup, ChartSync } from '../src/features/chart-groups/chartGroups';
import type { ChartPointerPosition } from '../src/features/chart/engine/legend/pointerPosition';
import type { ChartController } from '../src/features/chart/engine/surface/chartController';
import type { ShownRange } from '../src/features/chart/engine/viewport/syncedView';
import { createChartWorkspace } from '../src/features/chart/workspace/chartWorkspace';
import type { ChartTabActions } from '../src/features/open-charts/chartTabActions';
import {
  useAddSymbolTab,
  useChartTabActions,
  useChartTabs,
  useShownTabId,
} from '../src/features/open-charts/chartTabs';
import { useChartPicks } from '../src/features/open-charts/chartPicks';
import { linkCrosshairs } from '../src/features/open-charts/linkedCrosshairs';
import { linkDateRange } from '../src/features/open-charts/linkedTimes';
import type { OpenChart } from '../src/features/open-charts/openChart';
import { OpenChartsScope } from '../src/features/open-charts/OpenChartsProvider';
import type { OpenChartsFields, OpenChartsStore } from '../src/features/open-charts/openChartsStore';

afterEach(cleanup);

const SYNC_OFF: ChartSync = { symbol: false, interval: false, crosshair: false, time: false, dateRange: false };

const SHOWN_FIRST: ShownRange = { fromSeconds: 100, toSeconds: 200 };
const SHOWN_SECOND: ShownRange = { fromSeconds: 300, toSeconds: 400 };

function savedGroup(groupId: string, sync: ChartSync = SYNC_OFF): ChartGroup {
  return { groupId, sync } as unknown as ChartGroup;
}

function actionSpies() {
  const requestInterval = vi.fn((): Promise<void> => Promise.resolve());
  const chooseSymbol = vi.fn((): Promise<void> => Promise.resolve());
  const chooseSymbolByName = vi.fn((): Promise<void> => Promise.resolve());
  const actions: BridgeActions = { requestInterval, chooseSymbol, chooseSymbolByName };
  return { actions, requestInterval, chooseSymbol, chooseSymbolByName };
}

function addTabSpy() {
  const addTab = vi.fn();
  const actions: ChartTabActions = {
    showTab: vi.fn(),
    addTab,
    closeTab: vi.fn(),
    renameTab: vi.fn(),
    reorderTabs: vi.fn(),
  };
  return { actions, addTab };
}

interface ChartStubInput {
  readonly key: string;
  readonly actions?: BridgeActions;
  readonly symbol?: string;
  readonly timeframe?: string;
}

function chartStub({ key, actions, symbol, timeframe }: ChartStubInput): OpenChart {
  const session = {
    actions: actions ?? actionSpies().actions,
    targetSymbol: { current: symbol },
    requestedTickIntervalRef: { current: null },
    loadingTimeframeRef: { current: undefined },
    stores: {
      market: { getState: () => ({ snapshot: { symbol, timeframe } }) },
      account: { getState: () => ({ account: undefined }) },
    },
  };
  return { key, session } as unknown as OpenChart;
}

function openChartsStore(
  charts: readonly OpenChart[],
  activeKey: string,
  fields: Partial<Pick<OpenChartsFields, 'group' | 'groups'>> = {},
): OpenChartsStore {
  return createFieldStore<OpenChartsFields>({
    charts,
    activeKey,
    group: fields.group,
    groups: fields.groups ?? [],
  });
}

function tabsStore(groups: readonly ChartGroup[], group?: ChartGroup): OpenChartsStore {
  return openChartsStore([], 'chart-1', { group, groups });
}

function scopeFor(store: OpenChartsStore, tabActions?: ChartTabActions) {
  return function Scope({ children }: { children: ReactNode }) {
    return (
      <OpenChartsScope store={store} tabActions={tabActions}>
        {children}
      </OpenChartsScope>
    );
  };
}

// chartPicks.ts
function picksCharts() {
  const activeSpies = actionSpies();
  const otherSpies = actionSpies();
  const active = chartStub({ key: 'a', actions: activeSpies.actions });
  const other = chartStub({ key: 'b', actions: otherSpies.actions });
  return { charts: [active, other], activeSpies, otherSpies };
}

async function requestPicksInterval(picks: BridgeActions, timeframe: string) {
  await act(async () => {
    await picks.requestInterval(timeframe);
  });
}

test('chartPicks without a group offers the active chart actions', () => {
  const activeSpies = actionSpies();
  const active = chartStub({ key: 'a', actions: activeSpies.actions });
  const other = chartStub({ key: 'b' });
  const store = openChartsStore([active, other], 'a');
  const hook = renderHook(() => useChartPicks(), { wrapper: scopeFor(store) });
  expect(hook.result.current).toBe(activeSpies.actions);
});

test('chartPicks with a group picks through every chart the sync covers', async () => {
  const { charts, activeSpies, otherSpies } = picksCharts();
  const group = savedGroup('g1', { ...SYNC_OFF, interval: true });
  const store = openChartsStore(charts, 'a', { group, groups: [group] });
  const hook = renderHook(() => useChartPicks(), { wrapper: scopeFor(store) });
  expect(hook.result.current).not.toBe(activeSpies.actions);
  await requestPicksInterval(hook.result.current, 'M15');
  expect(activeSpies.requestInterval).toHaveBeenCalledWith('M15');
  expect(otherSpies.requestInterval).toHaveBeenCalledWith('M15');
});

test('chartPicks recomputes when the group sync appears', async () => {
  const { charts, activeSpies, otherSpies } = picksCharts();
  const store = openChartsStore(charts, 'a');
  const hook = renderHook(() => useChartPicks(), { wrapper: scopeFor(store) });
  expect(hook.result.current).toBe(activeSpies.actions);
  const group = savedGroup('g1', { ...SYNC_OFF, interval: true });
  act(() => {
    store.setState({ group, groups: [group] });
  });
  expect(hook.result.current).not.toBe(activeSpies.actions);
  await requestPicksInterval(hook.result.current, 'M15');
  expect(otherSpies.requestInterval).toHaveBeenCalledWith('M15');
});

// chartTabs.ts
test('chartTabs follows saved group changes', () => {
  const first = savedGroup('g1');
  const second = savedGroup('g2');
  const third = savedGroup('g3');
  const store = tabsStore([first, second]);
  const hook = renderHook(() => useChartTabs(), { wrapper: scopeFor(store) });
  expect(hook.result.current).toBe(store.getState().groups);
  const replacement = [first, third];
  act(() => {
    store.setState({ groups: replacement });
  });
  expect(hook.result.current).toBe(replacement);
});

test('chartTabs shows the group on screen inside its own tab entry', () => {
  const first = savedGroup('g1');
  const second = savedGroup('g2');
  const store = tabsStore([first, second], first);
  const hook = renderHook(() => useChartTabs(), { wrapper: scopeFor(store) });
  expect(hook.result.current[0]).toBe(first);
  expect(hook.result.current[1]).toBe(second);
  const renamed = savedGroup('g1');
  act(() => {
    store.setState({ group: renamed });
  });
  expect(hook.result.current[0]).toBe(renamed);
  expect(hook.result.current[1]).toBe(second);
});

test('chartTabs answers the same array while neither groups nor group change', () => {
  const first = savedGroup('g1');
  const store = tabsStore([first], first);
  const hook = renderHook(({ revision }: { revision: number }) => ({ revision, tabs: useChartTabs() }), {
    wrapper: scopeFor(store),
    initialProps: { revision: 0 },
  });
  const tabsBefore = hook.result.current.tabs;
  hook.rerender({ revision: 1 });
  expect(hook.result.current.tabs).toBe(tabsBefore);
});

test('chartTabs binds to the store of the scope it is given', () => {
  const firstA = savedGroup('a1');
  const firstB = savedGroup('b1');
  const secondB = savedGroup('b2');
  const storeA = tabsStore([firstA]);
  const storeB = tabsStore([firstB]);
  let boundStore = storeA;
  const Scope = ({ children }: { children: ReactNode }) => (
    <OpenChartsScope store={boundStore}>{children}</OpenChartsScope>
  );
  const hook = renderHook(() => useChartTabs(), { wrapper: Scope });
  expect(hook.result.current).toBe(storeA.getState().groups);
  boundStore = storeB;
  hook.rerender();
  expect(hook.result.current).toBe(storeB.getState().groups);
  act(() => {
    storeB.setState({ groups: [firstB, secondB] });
  });
  expect(hook.result.current).toBe(storeB.getState().groups);
});

test('shownTabId reads the shown group and stays undefined without one', () => {
  const group = savedGroup('g1');
  const withGroup = renderHook(() => useShownTabId(), { wrapper: scopeFor(tabsStore([group], group)) });
  expect(withGroup.result.current).toBe('g1');
  const withoutGroup = renderHook(() => useShownTabId(), { wrapper: scopeFor(tabsStore([])) });
  expect(withoutGroup.result.current).toBeUndefined();
});

test('chartTabActions hands back the tab actions of the scope', () => {
  const tabSpies = addTabSpy();
  const hook = renderHook(() => useChartTabActions(), {
    wrapper: scopeFor(tabsStore([]), tabSpies.actions),
  });
  expect(hook.result.current).toBe(tabSpies.actions);
});

const ADD_SYMBOL_CASES: readonly { name: string; timeframe: string | undefined; expected: string }[] = [
  { name: 'the shown timeframe', timeframe: 'H1', expected: 'H1' },
  { name: 'the default timeframe without one', timeframe: undefined, expected: DEFAULT_TIMEFRAME },
];

for (const scenario of ADD_SYMBOL_CASES) {
  test(`addSymbolTab passes ${scenario.name}`, () => {
    const tabSpies = addTabSpy();
    const chart = chartStub({ key: 'chart-1', symbol: 'EURUSD', timeframe: scenario.timeframe });
    const store = openChartsStore([chart], 'chart-1');
    const hook = renderHook(() => useAddSymbolTab(), {
      wrapper: scopeFor(store, tabSpies.actions),
    });
    hook.result.current('GBPUSD', '50123456@Demo-Server');
    expect(tabSpies.addTab).toHaveBeenCalledWith({
      symbol: 'GBPUSD',
      timeframe: scenario.expected,
      accountKey: '50123456@Demo-Server',
    });
  });
}

test('addSymbolTab uses the tab actions of the latest render', () => {
  const firstTabs = addTabSpy();
  const secondTabs = addTabSpy();
  const chart = chartStub({ key: 'chart-1', symbol: 'EURUSD', timeframe: 'H1' });
  const store = openChartsStore([chart], 'chart-1');
  let boundTabs = firstTabs.actions;
  const Scope = ({ children }: { children: ReactNode }) => (
    <OpenChartsScope store={store} tabActions={boundTabs}>
      {children}
    </OpenChartsScope>
  );
  const hook = renderHook(() => useAddSymbolTab(), { wrapper: Scope });
  boundTabs = secondTabs.actions;
  hook.rerender();
  hook.result.current('GBPUSD', 'acct');
  expect(secondTabs.addTab).toHaveBeenCalledTimes(1);
  expect(firstTabs.addTab).not.toHaveBeenCalled();
});

// linkedCrosshairs.ts, linkedTimes.ts
function workspaceChart(key: string) {
  const workspace = createChartWorkspace();
  return { chart: { key, workspace } as unknown as OpenChart, workspace };
}

function pointerChart(key: string, showSynced: (position: ChartPointerPosition | null) => void) {
  const open = workspaceChart(key);
  open.workspace.chart.current = { pointer: { showSynced } } as unknown as ChartController;
  return open;
}

function viewChart(key: string, shown: ShownRange | null) {
  const open = workspaceChart(key);
  const followRange = vi.fn();
  const shownRange = vi.fn(() => shown);
  open.workspace.chart.current = {
    syncedView: { followRange, shownRange, goToMoment: vi.fn() },
  } as unknown as ChartController;
  return { ...open, followRange, shownRange };
}

// linkedCrosshairs.ts
test('crosshairs skip a chart without a controller on a move and on unlink', () => {
  const showOrigin = vi.fn();
  const showOther = vi.fn();
  const origin = pointerChart('a', showOrigin);
  const bare = workspaceChart('b');
  const other = pointerChart('c', showOther);
  const unlink = linkCrosshairs([origin.chart, bare.chart, other.chart]);
  const position: ChartPointerPosition = { symbol: 'EURUSD', timeSeconds: 20, price: null };
  expect(() => origin.workspace.pointerMovedRef.current?.(position)).not.toThrow();
  expect(showOther).toHaveBeenCalledWith(position);
  expect(showOrigin).not.toHaveBeenCalled();
  expect(() => unlink()).not.toThrow();
  expect(showOrigin).toHaveBeenCalledWith(null);
  expect(showOther).toHaveBeenCalledWith(null);
  expect(bare.workspace.pointerMovedRef.current).toBeUndefined();
  expect(other.workspace.pointerMovedRef.current).toBeUndefined();
});

// linkedTimes.ts
test('linkDateRange follows the range of the chart the active key names', () => {
  const first = viewChart('a', SHOWN_FIRST);
  const second = viewChart('b', SHOWN_SECOND);
  const unlink = linkDateRange([first.chart, second.chart], 'b');
  expect(second.followRange.mock.calls).toEqual([[null]]);
  expect(first.followRange.mock.calls).toEqual([[SHOWN_SECOND]]);
  expect(second.shownRange).toHaveBeenCalledTimes(1);
  expect(first.workspace.rangeShownRef.current).toBeUndefined();
  expect(typeof second.workspace.rangeShownRef.current).toBe('function');
  unlink();
  expect(second.workspace.rangeShownRef.current).toBeUndefined();
  expect(first.followRange).toHaveBeenLastCalledWith(null);
  expect(second.followRange).toHaveBeenLastCalledWith(null);
});

test('linkDateRange without the active chart returns a no-op unlink', () => {
  const first = viewChart('a', SHOWN_FIRST);
  const unlink = linkDateRange([first.chart], 'missing');
  expect(typeof unlink).toBe('function');
  expect(() => unlink()).not.toThrow();
  expect(first.followRange).not.toHaveBeenCalled();
  expect(first.workspace.rangeShownRef.current).toBeUndefined();
});

test('linkDateRange tolerates an active chart with no controller', () => {
  const open = workspaceChart('a');
  const unlink = linkDateRange([open.chart], 'a');
  expect(typeof open.workspace.rangeShownRef.current).toBe('function');
  expect(() => unlink()).not.toThrow();
  expect(open.workspace.rangeShownRef.current).toBeUndefined();
});
