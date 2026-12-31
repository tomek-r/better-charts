import type { BridgeActions } from '../../src/features/bridge/bridgeSession';
import type { ChartGroup, ChartSelection, SavedChart } from '../../src/features/chart-groups/chartGroups';
import type { ChartGroupsBackend } from '../../src/features/chart-groups/chartGroupsBackend';
import type { ChartPointerPosition } from '../../src/features/chart/engine/legend/pointerPosition';
import type { ShownRange } from '../../src/features/chart/engine/viewport/syncedView';
import { evenLayoutSizes } from '../../src/features/chart/layout/chartLayoutSizes';
import { findChartLayout } from '../../src/features/chart/layout/chartLayouts';
import type { ChartWorkspace, ChartWorkspaceFields } from '../../src/features/chart/workspace/chartWorkspace';
import { createChartTabActions, type ChartTabActions } from '../../src/features/open-charts/chartTabActions';
import type { OpenChart } from '../../src/features/open-charts/openChart';
import { createOpenChartActions } from '../../src/features/open-charts/openChartActions';
import {
  openChartOfKey,
  type OpenChartsFields,
  type OpenChartsStore,
} from '../../src/features/open-charts/openChartsStore';
import { createWindowSends } from '../../src/features/open-charts/windowSends';
import { DEFAULT_CHART_TOOL_ID, type ChartToolId } from '../../src/features/tools/registry';
import { createFieldStore } from '../../src/shared/store/fieldStore';
import { savedGroupOf } from './savedChartGroups';
import { STUB_CHART_ID, type StubChartGroup } from './tauriStub';

/** The layout the window draws two charts of. */
export const TWO_PANE_LAYOUT_ID = 'columns-1-1';
/** The id the stub's own backend gives the second chart of a seeded group. */
export const SECOND_CHART_ID = `${STUB_CHART_ID}-2`;
/** The group a window's saved tab is kept under, as the stub's own backend names it. */
export const GROUP_ID = 'stub-group';
/** A tool other than the pointer, to see it move with the active chart. */
export const PICKED_TOOL: ChartToolId = 'trendline';
/** The selections the fixture charts show. */
export const EURUSD_M5: ChartSelection = { symbol: 'EURUSD', timeframe: 'M5' };
export const GBPUSD_M15: ChartSelection = { symbol: 'GBPUSD', timeframe: 'M15' };
/** A symbol no saved selection holds, as a fresh pick shows it. */
export const USDJPY_H1: ChartSelection = { symbol: 'USDJPY', timeframe: 'H1' };

const DEFAULT_TEMPLATE_ID = 'default';
const SINGLE_LAYOUT_ID = 'single';

export function createdChartId(number: number): string {
  return `created-chart-${number}`;
}

export function createdGroupId(number: number): string {
  return `created-group-${number}`;
}

export type Sent =
  | { readonly cmd: 'loadGroups' }
  | { readonly cmd: 'createGroup'; readonly groupId: string }
  | { readonly cmd: 'activateGroup'; readonly groupId: string }
  | { readonly cmd: 'reorderGroups'; readonly groupIds: readonly string[] }
  | { readonly cmd: 'closeGroup'; readonly groupId: string }
  | { readonly cmd: 'closeChart'; readonly groupId: string; readonly chartId: string }
  | { readonly cmd: 'createChart'; readonly groupId: string; readonly chartId: string }
  | {
      readonly cmd: 'saveSelection';
      readonly chartId: string;
      readonly accountKey: string;
      readonly symbol: string;
      readonly timeframe: string;
    }
  | { readonly cmd: 'showCharts'; readonly chartIds: readonly string[]; readonly activeChartId: string }
  | { readonly cmd: 'saveGroup'; readonly activeChartId: string };

export interface BackendProbe {
  readonly backend: ChartGroupsBackend;
  /** Every send the backend answered, oldest first. */
  readonly sends: Sent[];
}

/** A backend answering the chart group calls, recording the sends the actions make. */
export function recordingBackend(overrides: Partial<ChartGroupsBackend> = {}): BackendProbe {
  const sends: Sent[] = [];
  const record = (send: Sent): Promise<void> => {
    sends.push(send);
    return Promise.resolve();
  };
  let createdCharts = 0;
  let createdGroups = 0;
  const backend: ChartGroupsBackend = {
    loadGroups: () => Promise.resolve([]),
    createGroup: () => {
      createdGroups += 1;
      const groupId = createdGroupId(createdGroups);
      sends.push({ cmd: 'createGroup', groupId });
      const layout = findChartLayout(SINGLE_LAYOUT_ID);
      if (layout === undefined) {
        throw new Error(`The single chart layout "${SINGLE_LAYOUT_ID}" is missing.`);
      }
      const chartId = `${groupId}-chart`;
      return Promise.resolve({
        groupId,
        name: undefined,
        layout,
        sizes: evenLayoutSizes(layout),
        sync: { symbol: false, interval: false, crosshair: true, time: false, dateRange: false },
        activeChartId: chartId,
        isActive: true,
        charts: [{ chartId, templateId: DEFAULT_TEMPLATE_ID, selections: new Map() }],
      });
    },
    activateGroup: (groupId) => record({ cmd: 'activateGroup', groupId }),
    reorderGroups: (groupIds) => record({ cmd: 'reorderGroups', groupIds }),
    closeGroup: (groupId) => record({ cmd: 'closeGroup', groupId }),
    closeChart: (groupId, chartId) => record({ cmd: 'closeChart', groupId, chartId }),
    showCharts: (chartIds, activeChartId) => record({ cmd: 'showCharts', chartIds, activeChartId }),
    saveGroup: (group) => record({ cmd: 'saveGroup', activeChartId: group.activeChartId }),
    createChart: (groupId) => {
      createdCharts += 1;
      const chartId = createdChartId(createdCharts);
      sends.push({ cmd: 'createChart', groupId, chartId });
      return Promise.resolve({ chartId, templateId: DEFAULT_TEMPLATE_ID, selections: new Map() });
    },
    saveSelection: ({ chartId, accountKey }, { symbol, timeframe }) =>
      record({ cmd: 'saveSelection', chartId, accountKey, symbol, timeframe }),
    ...overrides,
  };
  return { backend, sends };
}

const RESOLVING_ACTIONS: BridgeActions = {
  chooseSymbol: () => Promise.resolve(),
  chooseSymbolByName: () => Promise.resolve(),
  requestInterval: () => Promise.resolve(),
};

export interface TestChartSessionOptions {
  /** The symbol and timeframe the market snapshot holds; absent while the chart shows nothing. */
  readonly shown?: { readonly symbol?: string | undefined; readonly timeframe?: string | undefined };
  /** The account the account store answers; absent while no account is known. */
  readonly account?: { readonly accountLogin: string; readonly brokerServer: string };
  /** The picks the session answers; a pick left out resolves without asking the bridge. */
  readonly actions?: Partial<BridgeActions>;
}

export function testChartSession({ shown, account, actions = {} }: TestChartSessionOptions): OpenChart['session'] {
  return {
    stores: {
      market: { getState: () => ({ snapshot: shown ?? {} }) },
      account: { getState: () => ({ account }) },
    },
    targetSymbol: { current: undefined },
    loadingTimeframeRef: { current: undefined },
    requestedTickIntervalRef: { current: null },
    actions: { ...RESOLVING_ACTIONS, ...actions },
  } as unknown as OpenChart['session'];
}

export function minimalChart(key: string, renderer: unknown = null): OpenChart {
  const fieldStore = createFieldStore<ChartWorkspaceFields>({
    activeChartToolId: DEFAULT_CHART_TOOL_ID,
    pendingModification: undefined,
    tradingSyncTick: 0,
  });
  const workspace = {
    fieldStore,
    selectChartTool: fieldStore.setters.setActiveChartToolId,
    chart: { current: renderer },
    pointerMovedRef: { current: undefined },
    momentPickedRef: { current: undefined },
    rangeShownRef: { current: undefined },
  } as unknown as ChartWorkspace;
  return { key, workspace, session: testChartSession({}) } as OpenChart;
}

export interface RecordingPointerChart {
  readonly chart: OpenChart;
  readonly shown: (ChartPointerPosition | null)[];
}

export function recordingPointerCharts(keys: readonly string[]): RecordingPointerChart[] {
  return keys.map((key) => {
    const shown: (ChartPointerPosition | null)[] = [];
    const pointer = { showSynced: (position: ChartPointerPosition | null) => shown.push(position) };
    return { chart: minimalChart(key, { pointer }), shown };
  });
}

export interface RecordingTimeChart {
  readonly chart: OpenChart;
  /** The moments the chart's synced view was told to go to. */
  readonly shownMoments: number[];
  /** Every range the chart's synced view was told to follow, null included. */
  readonly followedRanges: (ShownRange | null)[];
  /** Makes the chart's synced view answer that it shows `range`, or no range with null. */
  showRange(range: ShownRange | null): void;
}

export function recordingTimeCharts(keys: readonly string[]): RecordingTimeChart[] {
  return keys.map((key) => {
    const shownMoments: number[] = [];
    const followedRanges: (ShownRange | null)[] = [];
    let shownRange: ShownRange | null = null;
    const showRange = (range: ShownRange | null): void => {
      shownRange = range;
    };
    const syncedView = {
      shownRange: () => shownRange,
      goToMoment: (timeSeconds: number) => shownMoments.push(timeSeconds),
      followRange: (range: ShownRange | null) => followedRanges.push(range),
    };
    return { chart: minimalChart(key, { syncedView }), shownMoments, followedRanges, showRange };
  });
}

/** Lets the sends the actions chained answer, as the turns they wait on settle. */
export async function settleSends(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

export function twoPaneGroups(): StubChartGroup[] {
  const charts = [STUB_CHART_ID, SECOND_CHART_ID];
  return [savedGroupOf({ layoutId: TWO_PANE_LAYOUT_ID, charts, activeChartId: SECOND_CHART_ID })];
}

export function refusingShows(refusal: Error): Partial<ChartGroupsBackend> {
  return { showCharts: () => Promise.reject(refusal) };
}

export function shownThenSaved(chartIds: readonly string[], activeChartId: string): Sent[] {
  return [
    { cmd: 'showCharts', chartIds, activeChartId },
    { cmd: 'saveGroup', activeChartId },
  ];
}

export interface WindowOptions {
  readonly charts: readonly string[];
  readonly active: string;
  /** The saved group the window shows; absent for the hand-over tests, which read its active chart alone. */
  readonly group?: ChartGroup;
  /** Every saved group in tab order; the group on screen alone when absent. */
  readonly groups?: readonly ChartGroup[];
  readonly overrides?: Partial<ChartGroupsBackend>;
}

export interface OpenedWindow {
  readonly store: OpenChartsStore;
  readonly sends: Sent[];
  readonly failures: unknown[];
  readonly actions: ReturnType<typeof createOpenChartActions>;
  readonly tabActions: ChartTabActions;
}

/** A window whose actions record the sends they make and the failures they report. */
export function openWindow({ charts, active, group, groups, overrides }: WindowOptions): OpenedWindow {
  const { backend, sends } = recordingBackend(overrides);
  const onScreen = group ?? ({ groupId: GROUP_ID, activeChartId: active } as ChartGroup);
  const store = createFieldStore<OpenChartsFields>({
    charts: charts.map((key) => minimalChart(key)),
    activeKey: active,
    group: onScreen,
    groups: groups ?? [onScreen],
  });
  const failures: unknown[] = [];
  const queue = createWindowSends(active);
  const openChart = (_groups: readonly ChartGroup[], chart: SavedChart): OpenChart => minimalChart(chart.chartId);
  const onFailed = (error: unknown) => failures.push(error);
  const actions = createOpenChartActions({ store, backend, openChart, onFailed, sends: queue });
  const tabActions = createChartTabActions({ store, backend, openChart, onFailed, sends: queue });
  return { store, sends, failures, actions, tabActions };
}

export interface HandOverWindow {
  readonly actions: ReturnType<typeof createOpenChartActions>;
  readonly pickedToolOf: (key: string) => ChartToolId;
}

/** The window the hand-over tests start from: `chart-1` active with the picked tool, `chart-2` on the pointer. */
export function openHandOverWindow(overrides: Partial<ChartGroupsBackend> = {}): HandOverWindow {
  const { store, actions } = openWindow({ charts: ['chart-1', 'chart-2'], active: 'chart-1', overrides });
  openChartOfKey(store.getState(), 'chart-1').workspace.selectChartTool(PICKED_TOOL);
  const pickedToolOf = (key: string): ChartToolId =>
    openChartOfKey(store.getState(), key).workspace.fieldStore.getState().activeChartToolId;
  return { actions, pickedToolOf };
}
