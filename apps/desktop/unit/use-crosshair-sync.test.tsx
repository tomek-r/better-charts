// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, test } from 'vitest';
import type { ChartGroup, ChartSync } from '../src/features/chart-groups/chartGroups';
import type { ChartPointerPosition } from '../src/features/chart/engine/legend/pointerPosition';
import type { ShownRange } from '../src/features/chart/engine/viewport/syncedView';
import { OpenChartsScope } from '../src/features/open-charts/OpenChartsProvider';
import type { OpenChart } from '../src/features/open-charts/openChart';
import type { OpenChartsFields, OpenChartsStore } from '../src/features/open-charts/openChartsStore';
import { useCrosshairSync } from '../src/features/open-charts/useCrosshairSync';
import { useTimeSync } from '../src/features/open-charts/useTimeSync';
import { createFieldStore } from '../src/shared/store/fieldStore';

/** The range the fake active chart shows and hands to every other chart. */
const SHOWN_RANGE: ShownRange = { fromSeconds: 1_700_000_000, toSeconds: 1_700_000_300 };

/** A pointer position one chart reports, shown on every other linked chart. */
const POINTER_POSITION: ChartPointerPosition = { symbol: 'EURUSD', timeSeconds: 1_700_000_060, price: 1.085 };

const DEFAULT_SYNC: ChartSync = { symbol: false, interval: false, crosshair: false, time: false, dateRange: false };

interface FakeSyncedView {
  followRange(range: ShownRange | null): void;
  goToMoment(timeSeconds: number): void;
  shownRange(): ShownRange | null;
}

interface FakeWorkspace {
  readonly chart: {
    readonly current: {
      readonly pointer: { showSynced(position: ChartPointerPosition | null): void };
      readonly syncedView: FakeSyncedView;
    };
  };
  readonly pointerMovedRef: { current: ((position: ChartPointerPosition | null) => void) | undefined };
  readonly momentPickedRef: { current: ((timeSeconds: number) => void) | undefined };
  readonly rangeShownRef: { current: ((range: ShownRange) => void) | undefined };
}

interface ChartSpy {
  readonly chart: OpenChart;
  readonly pointerShown: readonly (ChartPointerPosition | null)[];
  readonly moments: readonly number[];
  readonly ranges: readonly (ShownRange | null)[];
  readonly pointerMovedRef: FakeWorkspace['pointerMovedRef'];
  readonly momentPickedRef: FakeWorkspace['momentPickedRef'];
  readonly rangeShownRef: FakeWorkspace['rangeShownRef'];
}

/** One open chart with the refs and synced view the hooks read, recording every call. */
function createChartSpy(key: string): ChartSpy {
  const pointerShown: (ChartPointerPosition | null)[] = [];
  const moments: number[] = [];
  const ranges: (ShownRange | null)[] = [];
  const pointerMovedRef: FakeWorkspace['pointerMovedRef'] = { current: undefined };
  const momentPickedRef: FakeWorkspace['momentPickedRef'] = { current: undefined };
  const rangeShownRef: FakeWorkspace['rangeShownRef'] = { current: undefined };
  const workspace: FakeWorkspace = {
    chart: {
      current: {
        pointer: { showSynced: (position) => pointerShown.push(position) },
        syncedView: {
          followRange: (range) => ranges.push(range),
          goToMoment: (timeSeconds) => moments.push(timeSeconds),
          shownRange: () => SHOWN_RANGE,
        },
      },
    },
    pointerMovedRef,
    momentPickedRef,
    rangeShownRef,
  };
  const chart = { key, workspace } as unknown as OpenChart;
  return { chart, pointerShown, moments, ranges, pointerMovedRef, momentPickedRef, rangeShownRef };
}

function makeChartSpies(count: number): readonly ChartSpy[] {
  return Array.from({ length: count }, (_, slot) => createChartSpy(`chart-${slot + 1}`));
}

/** The group switches a hook reads, with every field the hook does not read left absent. */
function syncGroup(flags: Partial<ChartSync>): ChartGroup {
  return { sync: { ...DEFAULT_SYNC, ...flags } } as unknown as ChartGroup;
}

interface SyncRig {
  readonly store: OpenChartsStore;
  readonly charts: readonly ChartSpy[];
  readonly unmount: () => void;
}

interface SyncSetup {
  readonly charts?: readonly ChartSpy[];
  readonly activeKey?: string;
}

/** Mounts a sync hook on a real open charts store holding `charts` and `group`. */
function mountSync(useSync: () => void, group: ChartGroup | undefined, setup: SyncSetup = {}): SyncRig {
  const charts = setup.charts ?? makeChartSpies(2);
  const store = createFieldStore<OpenChartsFields>({
    charts: charts.map((spy) => spy.chart),
    activeKey: setup.activeKey ?? charts[0].chart.key,
    group,
    groups: [],
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <OpenChartsScope store={store}>{children}</OpenChartsScope>
  );
  const hook = renderHook(useSync, { wrapper });
  return { store, charts, unmount: () => hook.unmount() };
}

interface SyncPatch {
  readonly charts?: readonly ChartSpy[];
  readonly activeKey?: string;
  readonly group?: ChartGroup;
}

function updateSync(store: OpenChartsStore, patch: SyncPatch): void {
  act(() => {
    if (patch.charts !== undefined) {
      store.setField(
        'charts',
        patch.charts.map((spy) => spy.chart),
      );
    }
    if (patch.activeKey !== undefined) {
      store.setField('activeKey', patch.activeKey);
    }
    if (patch.group !== undefined) {
      store.setField('group', patch.group);
    }
  });
}

type SyncAssertion = (charts: readonly ChartSpy[], linked: boolean) => void;

function expectLinked(charts: readonly ChartSpy[], linked: boolean): void {
  for (const chart of charts) {
    expect(typeof chart.pointerMovedRef.current, chart.chart.key).toBe(linked ? 'function' : 'undefined');
  }
}

function expectCrosshairsCleared(charts: readonly ChartSpy[]): void {
  for (const chart of charts) {
    expect(chart.pointerShown, chart.chart.key).toEqual([null]);
  }
}

function expectDateRangeSync(charts: readonly ChartSpy[], linked: boolean): void {
  const active = charts[0];
  if (!linked) {
    for (const chart of charts) {
      expect(chart.rangeShownRef.current, chart.chart.key).toBeUndefined();
      expect(chart.ranges, chart.chart.key).toEqual([]);
    }
    return;
  }
  expect(typeof active.rangeShownRef.current, active.chart.key).toBe('function');
  expect(active.ranges, active.chart.key).toEqual([null]);
  for (const chart of charts.slice(1)) {
    expect(chart.rangeShownRef.current, chart.chart.key).toBeUndefined();
    expect(chart.ranges, chart.chart.key).toEqual([SHOWN_RANGE]);
  }
}

function expectMomentSync(charts: readonly ChartSpy[], linked: boolean): void {
  for (const chart of charts) {
    expect(typeof chart.momentPickedRef.current, chart.chart.key).toBe(linked ? 'function' : 'undefined');
  }
}

function expectSecondChartLinks(useSync: () => void, group: ChartGroup, assertSync: SyncAssertion): void {
  const first = createChartSpy('chart-1');
  const second = createChartSpy('chart-2');
  const rig = mountSync(useSync, group, { charts: [first] });
  assertSync([first], false);
  updateSync(rig.store, { charts: [first, second] });
  assertSync([first, second], true);
}

function expectSwitchLinks(
  useSync: () => void,
  off: Partial<ChartSync>,
  on: Partial<ChartSync>,
  assertSync: SyncAssertion,
): void {
  const rig = mountSync(useSync, syncGroup(off));
  assertSync(rig.charts, false);
  updateSync(rig.store, { group: syncGroup(on) });
  assertSync(rig.charts, true);
}

afterEach(cleanup);

// useCrosshairSync

interface CrosshairCase {
  readonly name: string;
  readonly group: ChartGroup | undefined;
  readonly chartCount: number;
  readonly linked: boolean;
}

const CROSSHAIR_CASES: readonly CrosshairCase[] = [
  { name: 'no group: two charts unlinked', group: undefined, chartCount: 2, linked: false },
  { name: 'Crosshair on: two charts linked', group: syncGroup({ crosshair: true }), chartCount: 2, linked: true },
  { name: 'Crosshair off: two charts unlinked', group: syncGroup({}), chartCount: 2, linked: false },
  { name: 'Crosshair on: one chart unlinked', group: syncGroup({ crosshair: true }), chartCount: 1, linked: false },
];

for (const testCase of CROSSHAIR_CASES) {
  test(`useCrosshairSync ${testCase.name}`, () => {
    const rig = mountSync(useCrosshairSync, testCase.group, { charts: makeChartSpies(testCase.chartCount) });
    expectLinked(rig.charts, testCase.linked);
    if (testCase.linked) {
      rig.charts[0].pointerMovedRef.current?.(POINTER_POSITION);
      expect(rig.charts[1].pointerShown).toEqual([POINTER_POSITION]);
      expect(rig.charts[0].pointerShown).toEqual([]);
    }
  });
}

test('useCrosshairSync links the charts when Crosshair turns on', () => {
  expectSwitchLinks(useCrosshairSync, {}, { crosshair: true }, expectLinked);
});

test('useCrosshairSync links the charts when a second chart opens', () => {
  expectSecondChartLinks(useCrosshairSync, syncGroup({ crosshair: true }), expectLinked);
});

test('useCrosshairSync unlinks and clears the crosshairs when Crosshair turns off', () => {
  const rig = mountSync(useCrosshairSync, syncGroup({ crosshair: true }));
  expectLinked(rig.charts, true);
  updateSync(rig.store, { group: syncGroup({}) });
  expectLinked(rig.charts, false);
  expectCrosshairsCleared(rig.charts);
});

test('useCrosshairSync unlinks and clears the crosshairs on unmount', () => {
  const rig = mountSync(useCrosshairSync, syncGroup({ crosshair: true }));
  expectLinked(rig.charts, true);
  rig.unmount();
  expectLinked(rig.charts, false);
  expectCrosshairsCleared(rig.charts);
});

// useTimeSync

interface TimeSyncCase {
  readonly name: string;
  readonly sync: Partial<ChartSync>;
  readonly charts: number;
  readonly ranges: boolean;
  readonly moments: boolean;
}

const TIME_SYNC_CASES: readonly TimeSyncCase[] = [
  { name: 'only Date range links', sync: { dateRange: true }, charts: 2, ranges: true, moments: false },
  { name: 'only Time links moments', sync: { time: true }, charts: 2, ranges: false, moments: true },
  { name: 'range outranks Time', sync: { time: true, dateRange: true }, charts: 2, ranges: true, moments: false },
  { name: 'switches off link nothing', sync: {}, charts: 2, ranges: false, moments: false },
  { name: 'one chart, Date range on', sync: { dateRange: true }, charts: 1, ranges: false, moments: false },
  { name: 'one chart, Time on', sync: { time: true }, charts: 1, ranges: false, moments: false },
];

for (const testCase of TIME_SYNC_CASES) {
  test(`useTimeSync ${testCase.name}`, () => {
    const rig = mountSync(useTimeSync, syncGroup(testCase.sync), { charts: makeChartSpies(testCase.charts) });
    expectDateRangeSync(rig.charts, testCase.ranges);
    expectMomentSync(rig.charts, testCase.moments);
  });
}

test('useTimeSync leaves the charts unlinked without a group', () => {
  const rig = mountSync(useTimeSync, undefined);
  expectDateRangeSync(rig.charts, false);
  expectMomentSync(rig.charts, false);
});

test('useTimeSync links the ranges when Date range turns on', () => {
  expectSwitchLinks(useTimeSync, {}, { dateRange: true }, expectDateRangeSync);
});

test('useTimeSync links the moments when Time turns on', () => {
  expectSwitchLinks(useTimeSync, {}, { time: true }, expectMomentSync);
});

test('useTimeSync links the ranges when a second chart opens', () => {
  expectSecondChartLinks(useTimeSync, syncGroup({ dateRange: true }), expectDateRangeSync);
});

test('useTimeSync links the moments when a second chart opens', () => {
  expectSecondChartLinks(useTimeSync, syncGroup({ time: true }), expectMomentSync);
});

test('useTimeSync moves the range link to the chart that becomes active', () => {
  const first = createChartSpy('chart-1');
  const second = createChartSpy('chart-2');
  const rig = mountSync(useTimeSync, syncGroup({ dateRange: true }), { charts: [first, second] });
  expect(typeof first.rangeShownRef.current).toBe('function');
  expect(second.rangeShownRef.current).toBeUndefined();
  updateSync(rig.store, { activeKey: second.chart.key });
  expect(first.rangeShownRef.current).toBeUndefined();
  expect(typeof second.rangeShownRef.current).toBe('function');
});

test('useTimeSync unlinks the moments when Date range turns on', () => {
  const rig = mountSync(useTimeSync, syncGroup({ time: true }));
  expectMomentSync(rig.charts, true);
  updateSync(rig.store, { group: syncGroup({ time: true, dateRange: true }) });
  expectMomentSync(rig.charts, false);
  expectDateRangeSync(rig.charts, true);
});

test('useTimeSync unlinks the ranges on unmount', () => {
  const rig = mountSync(useTimeSync, syncGroup({ dateRange: true }));
  expectDateRangeSync(rig.charts, true);
  rig.unmount();
  expect(rig.charts[0].rangeShownRef.current).toBeUndefined();
  expect(rig.charts[0].ranges).toEqual([null, null]);
  expect(rig.charts[1].ranges).toEqual([SHOWN_RANGE, null]);
});

test('useTimeSync unlinks the moments on unmount', () => {
  const rig = mountSync(useTimeSync, syncGroup({ time: true }));
  expectMomentSync(rig.charts, true);
  rig.unmount();
  expectMomentSync(rig.charts, false);
});
