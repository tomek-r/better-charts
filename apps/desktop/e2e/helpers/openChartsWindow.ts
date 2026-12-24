import type { BridgeActions } from '../../src/features/bridge/bridgeSession';
import type { ChartGroup, ChartSync, SavedChart } from '../../src/features/chart-groups/chartGroups';
import type { ChartGroupsBackend } from '../../src/features/chart-groups/chartGroupsBackend';
import type { ChartPointerPosition } from '../../src/features/chart/engine/legend/pointerPosition';
import type { ShownRange } from '../../src/features/chart/engine/viewport/syncedView';
import { evenLayoutSizes } from '../../src/features/chart/layout/chartLayoutSizes';
import { findChartLayout, type ChartLayout } from '../../src/features/chart/layout/chartLayouts';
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

/** The layout the window draws two charts of, as `single` draws one. */
export const TWO_PANE_LAYOUT_ID = 'columns-1-1';
/** The id the stub's own backend gives the second chart of a seeded group. */
export const SECOND_CHART_ID = `${STUB_CHART_ID}-2`;
/** The group a window's saved tab is kept under, as the stub's own backend names it. */
export const GROUP_ID = 'stub-group';
/** A tool other than the pointer, to see it move with the active chart. */
export const PICKED_TOOL: ChartToolId = 'trendline';

/** The template the charts a test backend creates start on. */
const DEFAULT_TEMPLATE_ID = 'default';
/** The layout a group a test backend creates starts on. */
const SINGLE_LAYOUT_ID = 'single';
/** The switches a group a test backend creates starts with: the crosshair its only one. */
const CROSSHAIR_ONLY_SYNC: ChartSync = {
  symbol: false,
  interval: false,
  crosshair: true,
  time: false,
  dateRange: false,
};

/** The id a test backend gives the `number`th chart its `createChart` answers. */
export function createdChartId(number: number): string {
  return `created-chart-${number}`;
}

/** The id a test backend gives the `number`th group its `createGroup` answers. */
export function createdGroupId(number: number): string {
  return `created-group-${number}`;
}

/** The single-chart layout a group a test backend creates draws. */
function singleChartLayout(): ChartLayout {
  const layout = findChartLayout(SINGLE_LAYOUT_ID);
  if (layout === undefined) {
    throw new Error(`The single chart layout "${SINGLE_LAYOUT_ID}" is missing.`);
  }
  return layout;
}

/** One send the actions made, in the order they made it. */
export type Sent =
  | { readonly cmd: 'loadGroups' }
  | { readonly cmd: 'createGroup'; readonly groupId: string }
  | { readonly cmd: 'activateGroup'; readonly groupId: string }
  | { readonly cmd: 'reorderGroups'; readonly groupIds: readonly string[] }
  | { readonly cmd: 'closeGroup'; readonly groupId: string }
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
  let created = 0;
  let createdGroups = 0;
  const backend: ChartGroupsBackend = {
    loadGroups: async () => [],
    createGroup: async () => {
      createdGroups += 1;
      const groupId = createdGroupId(createdGroups);
      sends.push({ cmd: 'createGroup', groupId });
      const layout = singleChartLayout();
      const chartId = `${groupId}-chart`;
      return {
        groupId,
        name: undefined,
        layout,
        sizes: evenLayoutSizes(layout),
        sync: CROSSHAIR_ONLY_SYNC,
        activeChartId: chartId,
        isActive: true,
        charts: [{ chartId, templateId: DEFAULT_TEMPLATE_ID, selections: new Map() }],
      };
    },
    activateGroup: async (groupId) => {
      sends.push({ cmd: 'activateGroup', groupId });
    },
    reorderGroups: async (groupIds) => {
      sends.push({ cmd: 'reorderGroups', groupIds });
    },
    closeGroup: async (groupId) => {
      sends.push({ cmd: 'closeGroup', groupId });
    },
    showCharts: async (chartIds, activeChartId) => {
      sends.push({ cmd: 'showCharts', chartIds, activeChartId });
    },
    saveGroup: async (group) => {
      sends.push({ cmd: 'saveGroup', activeChartId: group.activeChartId });
    },
    createChart: async (groupId) => {
      created += 1;
      const chartId = createdChartId(created);
      sends.push({ cmd: 'createChart', groupId, chartId });
      return { chartId, templateId: DEFAULT_TEMPLATE_ID, selections: new Map() };
    },
    saveSelection: async ({ chartId, accountKey }, { symbol, timeframe }) => {
      sends.push({ cmd: 'saveSelection', chartId, accountKey, symbol, timeframe });
    },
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
    pointerMovedRef: { current: undefined },
    momentPickedRef: { current: undefined },
    rangeShownRef: { current: undefined },
  } as unknown as ChartWorkspace;
}

/** What a test chart session reads and answers: its snapshot's selection, its account, its picks. */
export interface TestChartSessionOptions {
  /** The symbol and timeframe the market snapshot holds; absent while the chart shows nothing. */
  readonly shown?: { readonly symbol?: string | undefined; readonly timeframe?: string | undefined };
  /** The account the account store answers; absent while no account is known. */
  readonly account?: { readonly accountLogin: string; readonly brokerServer: string };
  /** The picks the session answers; a pick left out resolves without asking the bridge. */
  readonly actions?: Partial<BridgeActions>;
}

/** The picks a test session answers when a spec records none: each resolves without asking the bridge. */
const RESOLVING_ACTIONS: BridgeActions = {
  chooseSymbol: () => Promise.resolve(),
  chooseSymbolByName: () => Promise.resolve(),
  requestInterval: () => Promise.resolve(),
};

/** A chart session for tests: it shows `shown` for `account` and answers `actions`, asking nothing by default. */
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

/** One chart of the minimal store the hand-over reads names `key`, with a renderer when it has one. */
export function minimalChart(key: string, renderer: unknown = null): OpenChart {
  return { key, workspace: workspaceFor(renderer), session: testChartSession({}) } as OpenChart;
}

/** One minimal chart and the synced crosshair positions its pointer was told, in the order it was told. */
export interface RecordingPointerChart {
  readonly chart: OpenChart;
  readonly shown: (ChartPointerPosition | null)[];
}

/** One minimal chart per key whose pointer records every synced crosshair position it is shown. */
export function recordingPointerCharts(keys: readonly string[]): RecordingPointerChart[] {
  return keys.map((key) => {
    const shown: (ChartPointerPosition | null)[] = [];
    const chart = minimalChart(key, {
      pointer: {
        showSynced: (position: ChartPointerPosition | null) => {
          shown.push(position);
        },
      },
    });
    return { chart, shown };
  });
}

/** One minimal chart and the moments and ranges its synced view was handed, in the order it was handed them. */
export interface RecordingTimeChart {
  readonly chart: OpenChart;
  /** The moments the chart's synced view was told to go to. */
  readonly shownMoments: number[];
  /** Every range the chart's synced view was told to follow, null included. */
  readonly followedRanges: (ShownRange | null)[];
  /** Makes the chart's synced view answer that it shows `range`, or no range with null. */
  showRange(range: ShownRange | null): void;
}

/** One minimal chart per key whose synced view records what it is handed and answers the range a test sets. */
export function recordingTimeCharts(keys: readonly string[]): RecordingTimeChart[] {
  return keys.map((key) => {
    const shownMoments: number[] = [];
    const followedRanges: (ShownRange | null)[] = [];
    let shownRange: ShownRange | null = null;
    const chart = minimalChart(key, {
      syncedView: {
        shownRange: () => shownRange,
        goToMoment: (timeSeconds: number) => {
          shownMoments.push(timeSeconds);
        },
        followRange: (range: ShownRange | null) => {
          followedRanges.push(range);
        },
      },
    });
    return {
      chart,
      shownMoments,
      followedRanges,
      showRange: (range: ShownRange | null) => {
        shownRange = range;
      },
    };
  });
}

/** The group shell a window's actions read the active chart of, with no other field a test needs. */
function stubGroup(activeChartId: string): ChartGroup {
  return { groupId: GROUP_ID, activeChartId } as ChartGroup;
}

/** One window's open charts: `charts` in position order, `activeChartId` active, over `group` and its tabs. */
function windowStore(
  charts: readonly OpenChart[],
  activeChartId: string,
  group: ChartGroup,
  groups: readonly ChartGroup[],
): OpenChartsStore {
  return createFieldStore<OpenChartsFields>({ charts, activeKey: activeChartId, group, groups });
}

/** Lets the sends the actions chained answer, as the turns they wait on settle. */
export async function settleSends(): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

/** A saved group the layout shows two charts of, the second of them active. */
export function twoPaneGroups(): StubChartGroup[] {
  return [
    savedGroupOf({
      layoutId: TWO_PANE_LAYOUT_ID,
      charts: [STUB_CHART_ID, SECOND_CHART_ID],
      activeChartId: SECOND_CHART_ID,
    }),
  ];
}

/** The backend answers of a window whose backend refuses every chart id it is asked to show. */
export function refusingShows(refusal: Error): Partial<ChartGroupsBackend> {
  return {
    showCharts: async () => {
      throw refusal;
    },
  };
}

/** The sends activating the given chart makes: the open charts shown, then the group saved. */
export function shownThenSaved(chartIds: readonly string[], activeChartId: string): Sent[] {
  return [
    { cmd: 'showCharts', chartIds, activeChartId },
    { cmd: 'saveGroup', activeChartId },
  ];
}

/** The charts a window has open, the chart it has active, the group they belong to, the backend answers. */
export interface WindowOptions {
  readonly charts: readonly string[];
  readonly active: string;
  /** The saved group the window shows; absent for the hand-over tests, which read its active chart alone. */
  readonly group?: ChartGroup;
  /** Every saved group in tab order; the group on screen alone when absent. */
  readonly groups?: readonly ChartGroup[];
  readonly overrides?: Partial<ChartGroupsBackend>;
}

/** A window over a saved group: its store, its sends, its reported failures, and its actions. */
export interface OpenedWindow {
  readonly store: OpenChartsStore;
  readonly sends: Sent[];
  readonly failures: unknown[];
  readonly actions: ReturnType<typeof createOpenChartActions>;
  readonly tabActions: ChartTabActions;
}

/** A window over a saved group, recording the sends its actions make and the failures they report. */
export function openWindow({ charts, active, group, groups, overrides }: WindowOptions): OpenedWindow {
  const { backend, sends } = recordingBackend(overrides);
  const onScreen = group ?? stubGroup(active);
  const store = windowStore(
    charts.map((key) => minimalChart(key)),
    active,
    onScreen,
    groups ?? [onScreen],
  );
  const failures: unknown[] = [];
  const queue = createWindowSends(active);
  const openChart = (_groups: readonly ChartGroup[], chart: SavedChart): OpenChart => minimalChart(chart.chartId);
  const onFailed = (error: unknown): void => {
    failures.push(error);
  };
  const actions = createOpenChartActions({ store, backend, openChart, onFailed, sends: queue });
  const tabActions = createChartTabActions({ store, backend, openChart, onFailed, sends: queue });
  return { store, sends, failures, actions, tabActions };
}

/** A window of the two hand-over charts, the first active with the picked tool, and a reader of their tools. */
export interface HandOverWindow {
  readonly actions: ReturnType<typeof createOpenChartActions>;
  /** The tool the open chart with `key` has picked. */
  readonly pickedToolOf: (key: string) => ChartToolId;
}

/**
 * The window the tool hand-over tests start from: `chart-1` active with the picked tool, `chart-2` on the
 * pointer, over the backend answers `overrides` replaces.
 */
export function openHandOverWindow(overrides: Partial<ChartGroupsBackend> = {}): HandOverWindow {
  const { store, actions } = openWindow({ charts: ['chart-1', 'chart-2'], active: 'chart-1', overrides });
  openChartOfKey(store.getState(), 'chart-1').workspace.selectChartTool(PICKED_TOOL);
  const pickedToolOf = (key: string): ChartToolId =>
    openChartOfKey(store.getState(), key).workspace.fieldStore.getState().activeChartToolId;
  return { actions, pickedToolOf };
}
