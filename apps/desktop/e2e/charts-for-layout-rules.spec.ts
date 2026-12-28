import { expect, test } from '@playwright/test';

import type { BrokerSymbol } from '../src/shared/bridge/types';
import type { ChartGroup, ChartSelection, ChartSync, SavedChart } from '../src/features/chart-groups/chartGroups';
import type { ChartGroupsBackend } from '../src/features/chart-groups/chartGroupsBackend';
import type { ChartLayout } from '../src/features/chart/layout/chartLayouts';
import { createBridgeStartup } from '../src/features/bridge/bridgeStartup';
import { createSharedBridgeStores } from '../src/features/bridge/bridgeSessionStores';
import { chartsForLayout } from '../src/features/open-charts/chartsForLayout';
import { handOverChart } from '../src/features/open-charts/handOverChart';
import { createOpenChart, type OpenChart } from '../src/features/open-charts/openChart';
import { shownSelectionOf, type ShownSelection } from '../src/features/open-charts/shownSelection';
import { chartPicksOf } from '../src/features/open-charts/syncedChartPicks';
import { DEFAULT_CHART_TOOL_ID, type ChartToolId } from '../src/features/tools/registry';

// chartsForLayout

const noSync: ChartSync = { symbol: false, interval: false, crosshair: false, time: false, dateRange: false };

function syncWith(changes: Partial<ChartSync>): ChartSync {
  return { ...noSync, ...changes };
}

const onePaneLayout: ChartLayout = {
  id: 'single',
  direction: 'columns',
  groups: [1],
  paneCount: 1,
  iconNumber: undefined,
};

function savedChart(chartId: string, selections: readonly (readonly [string, ChartSelection])[] = []): SavedChart {
  return { chartId, templateId: 'default', selections: new Map(selections) };
}

function chartGroup(charts: readonly SavedChart[], activeChartId: string, sync: ChartSync = noSync): ChartGroup {
  return {
    groupId: 'group-1',
    name: undefined,
    layout: onePaneLayout,
    sizes: { groups: [1], panes: [[1]] },
    sync,
    activeChartId,
    isActive: true,
    charts,
  };
}

function chartBackend(): ChartGroupsBackend {
  const unexpected = async (): Promise<never> => {
    throw new Error('Unexpected chart groups backend call.');
  };
  return {
    loadGroups: unexpected,
    createGroup: unexpected,
    activateGroup: unexpected,
    reorderGroups: unexpected,
    closeGroup: unexpected,
    closeChart: unexpected,
    showCharts: unexpected,
    saveGroup: unexpected,
    createChart: unexpected,
    saveSelection: () => Promise.resolve(),
  };
}

test('chartsForLayout rejects when the group has no active chart', async () => {
  const group = chartGroup([savedChart('chart-a')], 'chart-missing');
  await expect(chartsForLayout(chartBackend(), group, onePaneLayout)).rejects.toThrow(
    /^The chart group "group-1" holds no active chart\.$/,
  );
});

test('chartsForLayout seeds from the active chart rather than the first chart', async () => {
  const firstChart = savedChart('chart-first');
  const activeChart = savedChart('chart-active', [['account-1', { symbol: 'EURUSD', timeframe: 'H1' }]]);
  const group = chartGroup([firstChart, activeChart], activeChart.chartId);
  const layoutCharts = await chartsForLayout(chartBackend(), group, onePaneLayout);
  expect(layoutCharts.shownCharts[0].selections.get('account-1')).toEqual({ symbol: 'EURUSD', timeframe: 'H1' });
});

type IncompleteShownCase = { readonly name: string; readonly shown: ShownSelection };

const incompleteShownCases: readonly IncompleteShownCase[] = [
  {
    name: 'missing account key',
    shown: { accountKey: undefined, symbol: 'EURUSD', timeframe: 'H1' },
  },
  {
    name: 'missing symbol',
    shown: { accountKey: 'account-1', symbol: undefined, timeframe: 'H1' },
  },
  {
    name: 'missing timeframe',
    shown: { accountKey: 'account-1', symbol: 'EURUSD', timeframe: undefined },
  },
];

test('chartsForLayout seeds only a complete shown selection', async () => {
  for (const shownCase of incompleteShownCases) {
    const group = chartGroup([savedChart('chart-a')], 'chart-a');
    const layoutCharts = await chartsForLayout(chartBackend(), group, onePaneLayout, {
      shown: shownCase.shown,
    });
    expect(Array.from(layoutCharts.shownCharts[0].selections.keys()), shownCase.name).toEqual([]);
  }
});

test('chartsForLayout seeds the shown timeframe when the group syncs intervals', async () => {
  for (const chartId of ['chart-a', 'Stryker was here']) {
    const chart = savedChart(chartId, [['account-1', { symbol: 'EURUSD', timeframe: 'M1' }]]);
    const group = chartGroup([chart], chartId, syncWith({ interval: true }));
    const layoutCharts = await chartsForLayout(chartBackend(), group, onePaneLayout, {
      shown: { accountKey: 'account-1', symbol: 'EURUSD', timeframe: 'H1' },
    });
    expect(layoutCharts.shownCharts[0].selections.get('account-1'), chartId).toEqual({
      symbol: 'EURUSD',
      timeframe: 'H1',
    });
  }
});

// handOverChart

type ChartToolCall = { readonly chart: string; readonly tool: ChartToolId };

type HandOverCalls = {
  readonly fieldTools: ChartToolCall[];
  readonly rendererTools: ChartToolCall[];
  readonly clearedDrawings: string[];
  readonly clearedIndicators: string[];
};

function freshHandOverCalls(): HandOverCalls {
  return { fieldTools: [], rendererTools: [], clearedDrawings: [], clearedIndicators: [] };
}

function openChartForTool(
  key: string,
  initialTool: ChartToolId,
  calls: HandOverCalls,
  hasIndicatorSelection = true,
): OpenChart {
  let activeTool = initialTool;
  const workspace = {
    fieldStore: { getState: () => ({ activeChartToolId: activeTool }) },
    selectChartTool: (tool: ChartToolId) => {
      activeTool = tool;
      calls.fieldTools.push({ chart: key, tool });
    },
    chart: {
      current: {
        toolInput: {
          selectTool: (tool: ChartToolId) => {
            calls.rendererTools.push({ chart: key, tool });
          },
        },
        drawings: {
          clearSelection: () => {
            calls.clearedDrawings.push(key);
          },
        },
        indicatorSelection: hasIndicatorSelection
          ? {
              clear: () => {
                calls.clearedIndicators.push(key);
              },
            }
          : undefined,
      },
    },
  };
  return { key, workspace } as unknown as OpenChart;
}

test('handOverChart leaves a chart handed to itself untouched', () => {
  const calls = freshHandOverCalls();
  const chart = openChartForTool('chart-a', 'trendline', calls);
  handOverChart(chart, chart);
  expect(calls).toEqual({ fieldTools: [], rendererTools: [], clearedDrawings: [], clearedIndicators: [] });
});

test('handOverChart skips an absent indicator selection', () => {
  const calls = freshHandOverCalls();
  const fromChart = openChartForTool('chart-from', 'trendline', calls, false);
  const toChart = openChartForTool('chart-to', DEFAULT_CHART_TOOL_ID, calls);
  handOverChart(fromChart, toChart);
  expect(calls.clearedIndicators).toEqual([]);
});

// openChart

test('createOpenChart builds every record of the chart', () => {
  const shared = { stores: createSharedBridgeStores(), startup: createBridgeStartup() };
  const chart = createOpenChart({ shared, key: 'chart-1', chartId: 'saved-1' });
  expect(chart.key).toBe('chart-1');
  expect(chart.workspace.fieldStore.getState().activeChartToolId).toBe(DEFAULT_CHART_TOOL_ID);
  expect(chart.session.stores.connection).toBe(shared.stores.connection);
  expect(chart.session.startup).toBe(shared.startup);
  expect(chart.settings.fieldStore.getState().chartId).toBe('saved-1');
  expect(chart.history.restoringRef.current).toBe(false);
});

// shownSelection

type ShownChartParts = {
  readonly targetSymbol?: string;
  readonly snapshotSymbol?: string;
  readonly snapshotTimeframe?: string;
  readonly requestedTickInterval?: string | null;
  readonly loadingTimeframe?: string;
  readonly account?: { readonly accountLogin?: string; readonly brokerServer?: string };
};

function chartShowing(parts: ShownChartParts): OpenChart {
  const session = {
    targetSymbol: { current: parts.targetSymbol },
    requestedTickIntervalRef: { current: parts.requestedTickInterval ?? null },
    loadingTimeframeRef: { current: parts.loadingTimeframe },
    stores: {
      market: {
        getState: () => ({
          snapshot: { symbol: parts.snapshotSymbol, timeframe: parts.snapshotTimeframe },
        }),
      },
      account: {
        getState: () => ({ account: parts.account }),
      },
    },
  };
  return { session } as unknown as OpenChart;
}

test('shownSelectionOf ignores an empty symbol as nothing shown', () => {
  const chart = chartShowing({ snapshotSymbol: '', snapshotTimeframe: 'M1' });
  expect(shownSelectionOf(chart)).toEqual({ symbol: undefined, timeframe: 'M1', accountKey: undefined });
});

type TimeframeCase = {
  readonly name: string;
  readonly requestedTickInterval?: string | null;
  readonly loadingTimeframe?: string;
  readonly snapshotTimeframe: string;
  readonly expected: string;
};

const timeframeCases: readonly TimeframeCase[] = [
  {
    name: 'owed tick interval wins over loading and snapshot',
    requestedTickInterval: 'M1',
    loadingTimeframe: 'M5',
    snapshotTimeframe: 'H1',
    expected: 'M1',
  },
  {
    name: 'loading interval wins over snapshot when no tick interval is owed',
    requestedTickInterval: null,
    loadingTimeframe: 'M5',
    snapshotTimeframe: 'H1',
    expected: 'M5',
  },
  {
    name: 'snapshot timeframe is the fallback',
    requestedTickInterval: null,
    snapshotTimeframe: 'H1',
    expected: 'H1',
  },
];

test('shownSelectionOf follows the tick interval chain to its timeframe', () => {
  for (const timeframeCase of timeframeCases) {
    const chart = chartShowing({
      targetSymbol: 'EURUSD',
      requestedTickInterval: timeframeCase.requestedTickInterval,
      loadingTimeframe: timeframeCase.loadingTimeframe,
      snapshotTimeframe: timeframeCase.snapshotTimeframe,
    });
    expect(shownSelectionOf(chart).timeframe, timeframeCase.name).toBe(timeframeCase.expected);
  }
});

test('shownSelectionOf leaves the account key absent while no account is known', () => {
  const chart = chartShowing({ targetSymbol: 'EURUSD', snapshotTimeframe: 'H1', account: undefined });
  expect(shownSelectionOf(chart).accountKey).toBeUndefined();
});

test('shownSelectionOf drops the account key while no symbol is shown', () => {
  const chart = chartShowing({
    snapshotTimeframe: 'H1',
    account: { accountLogin: '12345', brokerServer: 'Broker-Demo' },
  });
  const shown = shownSelectionOf(chart);
  expect(shown.symbol).toBeUndefined();
  expect(shown.timeframe).toBe('H1');
  expect(shown.accountKey).toBeUndefined();
});

// syncedChartPicks

type PickCall = { readonly chart: string; readonly argument: string };

type PickCalls = {
  readonly symbols: PickCall[];
  readonly intervals: PickCall[];
};

function freshPickCalls(): PickCalls {
  return { symbols: [], intervals: [] };
}

const brokerSymbol: BrokerSymbol = {
  symbol: 'EURUSD',
  description: 'Euro / US Dollar',
  digits: 5,
  tickSize: '0.00001',
  pointSize: '0.00001',
  contractSize: '100000',
  volumeMin: '0.01',
  volumeMax: '100',
  volumeStep: '0.01',
  stopsLevel: 0,
  freezeLevel: 0,
  fillingMode: 1,
  orderMode: 1,
  expirationMode: 1,
  tradeExecution: 1,
  tradeMode: 4,
};

function pickChart(key: string, calls: PickCalls): OpenChart {
  const session = {
    actions: {
      chooseSymbol: async (selected: BrokerSymbol) => {
        calls.symbols.push({ chart: key, argument: selected.symbol });
      },
      chooseSymbolByName: async (symbol: string) => {
        calls.symbols.push({ chart: key, argument: symbol });
      },
      requestInterval: async (wire: string) => {
        calls.intervals.push({ chart: key, argument: wire });
      },
    },
  };
  return { key, session } as unknown as OpenChart;
}

function chartPicksFor(calls: PickCalls, sync: ChartSync): ReturnType<typeof chartPicksOf> {
  const activeChart = pickChart('chart-active', calls);
  const otherChart = pickChart('chart-other', calls);
  return chartPicksOf({ activeChart, charts: [activeChart, otherChart], sync });
}

type PickCase = {
  readonly name: string;
  readonly kind: 'symbol' | 'interval';
  readonly sync: ChartSync;
  readonly expectedCharts: readonly string[];
};

const pickCases: readonly PickCase[] = [
  {
    name: 'symbol synced',
    kind: 'symbol',
    sync: syncWith({ symbol: true }),
    expectedCharts: ['chart-active', 'chart-other'],
  },
  {
    name: 'symbol not synced',
    kind: 'symbol',
    sync: syncWith({ symbol: false }),
    expectedCharts: ['chart-active'],
  },
  {
    name: 'interval synced',
    kind: 'interval',
    sync: syncWith({ interval: true }),
    expectedCharts: ['chart-active', 'chart-other'],
  },
  {
    name: 'interval not synced',
    kind: 'interval',
    sync: syncWith({ interval: false }),
    expectedCharts: ['chart-active'],
  },
];

test('chartPicksOf picks on the charts the group syncs', async () => {
  for (const pickCase of pickCases) {
    const calls = freshPickCalls();
    const actions = chartPicksFor(calls, pickCase.sync);
    if (pickCase.kind === 'symbol') {
      await actions.chooseSymbol(brokerSymbol);
      expect(calls.symbols, pickCase.name).toEqual(
        pickCase.expectedCharts.map((chart) => ({ chart, argument: brokerSymbol.symbol })),
      );
    } else {
      await actions.requestInterval('M5');
      expect(calls.intervals, pickCase.name).toEqual(
        pickCase.expectedCharts.map((chart) => ({ chart, argument: 'M5' })),
      );
    }
  }
});
