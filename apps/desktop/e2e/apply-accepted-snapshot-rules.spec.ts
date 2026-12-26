import { expect, test } from '@playwright/test';

import {
  applyAcceptedSnapshot,
  NONE_VALID_CANDLES_MESSAGE,
  recordMt5Timeframe,
  snapshotViewportMode,
} from '../src/features/bridge/market/applyAcceptedSnapshot';
import { HistoryViewportMode } from '../src/features/chart/engine/bars/historyViewportMode';
import type { Mt5DataAdapter } from '../src/features/chart/engine/bars/mt5DataAdapter';
import type { RenderBar } from '../src/features/chart/engine/bars/renderBar';
import type { ChartController } from '../src/features/chart/engine/surface/chartController';
import type { ReplaceHistoryOptions } from '../src/features/chart/engine/surface/chartHistory';
import { DEFAULT_TIMEFRAME } from '../src/shared/bridge/timeframes';
import type { Candle, MarketSnapshot } from '../src/shared/bridge/types';

const firstCandle: Candle = {
  timeMs: 1_700_000_000_000,
  open: '1.1000',
  high: '1.1050',
  low: '1.0950',
  close: '1.1020',
  tickVolume: 12,
  spread: 2,
  realVolume: 3,
};

const secondCandle: Candle = {
  timeMs: 1_700_000_060_000,
  open: '1.1020',
  high: '1.1080',
  low: '1.1010',
  close: '1.1070',
  tickVolume: 15,
  spread: 2,
  realVolume: 4,
};

type ViewportCase = {
  name: string;
  shownSymbol: string | undefined;
  hasBars: boolean;
  symbol: string | undefined;
  expected: HistoryViewportMode;
};

const viewportCases: ViewportCase[] = [
  {
    name: 'the shown symbol with bars keeps the end view',
    shownSymbol: 'EURUSD',
    hasBars: true,
    symbol: 'EURUSD',
    expected: HistoryViewportMode.BarsFromEnd,
  },
  {
    name: 'the shown symbol without bars resets',
    shownSymbol: 'EURUSD',
    hasBars: false,
    symbol: 'EURUSD',
    expected: HistoryViewportMode.Reset,
  },
  {
    name: 'another symbol with bars resets',
    shownSymbol: 'EURUSD',
    hasBars: true,
    symbol: 'GBPUSD',
    expected: HistoryViewportMode.Reset,
  },
  {
    name: 'another symbol without bars resets',
    shownSymbol: 'GBPUSD',
    hasBars: false,
    symbol: 'EURUSD',
    expected: HistoryViewportMode.Reset,
  },
  {
    name: 'two undefined symbols with bars keep the end view',
    shownSymbol: undefined,
    hasBars: true,
    symbol: undefined,
    expected: HistoryViewportMode.BarsFromEnd,
  },
  {
    name: 'an undefined shown symbol against a named one resets',
    shownSymbol: undefined,
    hasBars: true,
    symbol: 'EURUSD',
    expected: HistoryViewportMode.Reset,
  },
];

test('snapshotViewportMode keeps the end view only for the same symbol with bars', () => {
  for (const viewportCase of viewportCases) {
    expect(
      snapshotViewportMode(viewportCase.shownSymbol, viewportCase.hasBars, viewportCase.symbol),
      viewportCase.name,
    ).toBe(viewportCase.expected);
  }
});

type IntervalRecordCase = {
  name: string;
  timeframe: string | undefined;
  recorded: string;
  expected: string;
};

const intervalRecordCases: IntervalRecordCase[] = [
  { name: 'a native timeframe is recorded', timeframe: 'M15', recorded: 'H1', expected: 'M15' },
  {
    name: 'an omitted timeframe records the default',
    timeframe: undefined,
    recorded: 'H1',
    expected: DEFAULT_TIMEFRAME,
  },
  { name: 'a ticks interval leaves the last MT5 series', timeframe: 'T10', recorded: 'H1', expected: 'H1' },
  { name: 'a seconds interval leaves the last MT5 series', timeframe: 'S5', recorded: 'H4', expected: 'H4' },
  { name: 'a range interval leaves the last MT5 series', timeframe: 'R10', recorded: 'M5', expected: 'M5' },
];

test('recordMt5Timeframe records the series MT5 serves and keeps the last one for tick-built intervals', () => {
  for (const intervalCase of intervalRecordCases) {
    const mt5Timeframe = { current: intervalCase.recorded };
    recordMt5Timeframe(mt5Timeframe, intervalCase.timeframe);
    expect(mt5Timeframe.current, intervalCase.name).toBe(intervalCase.expected);
  }
});

type ChartSetup = { barCount: number; preserved: boolean };

type AdapterSetup = 'present' | 'null' | 'missing';

type SnapshotScenario = {
  accepted: MarketSnapshot;
  receivedCandleCount: number;
  viewportMode: HistoryViewportMode;
  withAfterReplace: boolean;
  chart: ChartSetup | null;
  adapter: AdapterSetup;
  shownDataKey: string;
};

type Replacement = { candles: readonly Candle[]; options: ReplaceHistoryOptions | undefined };

type ChartCalls = {
  shownSymbols: string[];
  replacements: Replacement[];
  resets: number;
  events: string[];
};

type SnapshotOutcome = {
  dataKey: string;
  currentSymbol: string | undefined;
  currentTimeframe: string | undefined;
  mt5Timeframe: string;
  latestCandle: Candle | undefined;
  latestCandleUpdates: unknown[];
  chartErrors: unknown[];
  savedBarsShown: unknown[];
  adapterSnapshots: MarketSnapshot[];
  chartCalls: ChartCalls;
  afterReplaceKeys: string[];
};

const sampleBar: RenderBar = { time: 1, open: 1, high: 1, low: 1, close: 1, volume: 1 };

function barsOf(setup: ChartSetup): readonly RenderBar[] {
  if (setup.barCount === 0) {
    return [];
  }
  return Array.from({ length: setup.barCount }, () => sampleBar);
}

function chartDoubleOf(setup: ChartSetup, calls: ChartCalls): ChartController {
  const bars = barsOf(setup);
  return {
    getData: () => bars,
    setSymbol: (symbol: string) => {
      calls.shownSymbols.push(symbol);
      calls.events.push('setSymbol');
    },
    replaceHistory: (candles: readonly Candle[], options?: ReplaceHistoryOptions) => {
      calls.replacements.push({ candles, options });
      calls.events.push('replaceHistory');
      return setup.preserved;
    },
    resetView: () => {
      calls.resets += 1;
      calls.events.push('resetView');
    },
  } as unknown as ChartController;
}

function adapterOf(setup: AdapterSetup, snapshots: MarketSnapshot[]): Mt5DataAdapter | null | undefined {
  if (setup === 'present') {
    return {
      acceptSnapshot: (snapshot: MarketSnapshot) => {
        snapshots.push(snapshot);
      },
    } as unknown as Mt5DataAdapter;
  }
  return setup === 'null' ? null : undefined;
}

const snapshotOnM15: MarketSnapshot = {
  symbol: 'EURUSD',
  timeframe: 'M15',
  complete: true,
  candles: [firstCandle, secondCandle],
};

const snapshotOnM1: MarketSnapshot = {
  symbol: 'EURUSD',
  timeframe: 'M1',
  complete: false,
  candles: [firstCandle],
};

const baseScenario: SnapshotScenario = {
  accepted: snapshotOnM15,
  receivedCandleCount: 2,
  viewportMode: HistoryViewportMode.Reset,
  withAfterReplace: true,
  chart: { barCount: 2, preserved: false },
  adapter: 'present',
  shownDataKey: 'GBPUSD:H1',
};

function scenarioOf(overrides: Partial<SnapshotScenario>): SnapshotScenario {
  return { ...baseScenario, ...overrides };
}

type SnapshotOptionsOf = Parameters<typeof applyAcceptedSnapshot>[2];

function applySnapshotScenario(scenario: SnapshotScenario): SnapshotOutcome {
  const chartCalls: ChartCalls = { shownSymbols: [], replacements: [], resets: 0, events: [] };
  const dataKeyRef = { current: scenario.shownDataKey };
  const currentSymbol: { current: string | undefined } = { current: undefined };
  const currentTimeframe: { current: string | undefined } = { current: undefined };
  const mt5TimeframeRef = { current: 'H1' };
  const latestCandleRef: { current: Candle | undefined } = { current: undefined };
  const latestCandleUpdates: unknown[] = [];
  const chartErrors: unknown[] = [];
  const savedBarsShown: unknown[] = [];
  const adapterSnapshots: MarketSnapshot[] = [];
  const afterReplaceKeys: string[] = [];
  const chartRef: { current: ChartController | null } = {
    current: scenario.chart === null ? null : chartDoubleOf(scenario.chart, chartCalls),
  };
  const adapter = adapterOf(scenario.adapter, adapterSnapshots);
  const options: SnapshotOptionsOf = {
    receivedCandleCount: scenario.receivedCandleCount,
    viewportMode: scenario.viewportMode,
  };
  if (scenario.withAfterReplace) {
    options.afterReplace = (dataKey: string) => {
      chartCalls.events.push('afterReplace');
      afterReplaceKeys.push(dataKey);
    };
  }
  const session = {
    dataKeyRef,
    currentSymbol,
    currentTimeframe,
    latestCandleRef,
    mt5TimeframeRef,
    setLatestCandle: (value: unknown) => {
      latestCandleUpdates.push(value);
    },
    setChartError: (value: unknown) => {
      chartCalls.events.push('setChartError');
      chartErrors.push(value);
    },
    setSavedBarsShown: (value: unknown) => {
      savedBarsShown.push(value);
    },
  };
  applyAcceptedSnapshot({ chart: chartRef, adapter, session }, scenario.accepted, options);
  return {
    dataKey: dataKeyRef.current,
    currentSymbol: currentSymbol.current,
    currentTimeframe: currentTimeframe.current,
    mt5Timeframe: mt5TimeframeRef.current,
    latestCandle: latestCandleRef.current,
    latestCandleUpdates,
    chartErrors,
    savedBarsShown,
    adapterSnapshots,
    chartCalls,
    afterReplaceKeys,
  };
}

test('applyAcceptedSnapshot shows the candles, records the selection and resets the view', () => {
  const outcome = applySnapshotScenario(scenarioOf({}));
  expect(outcome.adapterSnapshots).toEqual([
    { symbol: 'EURUSD', timeframe: 'M15', complete: true, candles: [firstCandle, secondCandle] },
  ]);
  expect(outcome.dataKey).toBe('EURUSD:M15');
  expect(outcome.currentSymbol).toBe('EURUSD');
  expect(outcome.currentTimeframe).toBe('M15');
  expect(outcome.mt5Timeframe).toBe('M15');
  expect(outcome.latestCandle).toBe(secondCandle);
  expect(outcome.latestCandleUpdates).toEqual([secondCandle]);
  expect(outcome.savedBarsShown).toEqual([false]);
  expect(outcome.chartCalls.shownSymbols).toEqual(['EURUSD']);
  expect(outcome.chartCalls.replacements).toEqual([
    { candles: [firstCandle, secondCandle], options: { timeframe: 'M15', viewportMode: HistoryViewportMode.Reset } },
  ]);
  expect(outcome.chartCalls.resets).toBe(1);
  expect(outcome.afterReplaceKeys).toEqual(['EURUSD:M15']);
  expect(outcome.chartErrors).toEqual([undefined]);
  expect(outcome.chartCalls.events).toEqual([
    'setSymbol',
    'replaceHistory',
    'resetView',
    'afterReplace',
    'setChartError',
  ]);
});

test('applyAcceptedSnapshot draws an omitted timeframe on the default one without an adapter', () => {
  const outcome = applySnapshotScenario(
    scenarioOf({
      accepted: { symbol: 'EURUSD', complete: false, candles: [firstCandle] },
      receivedCandleCount: 1,
      adapter: 'missing',
      chart: { barCount: 1, preserved: false },
      shownDataKey: 'EURUSD:M1',
    }),
  );
  expect(outcome.dataKey).toBe('EURUSD:M1');
  expect(outcome.currentTimeframe).toBe(DEFAULT_TIMEFRAME);
  expect(outcome.currentTimeframe).toBe('M1');
  expect(outcome.mt5Timeframe).toBe('M1');
  expect(outcome.adapterSnapshots).toEqual([]);
  expect(outcome.chartCalls.replacements).toEqual([
    { candles: [firstCandle], options: { timeframe: 'M1', viewportMode: HistoryViewportMode.Reset } },
  ]);
  expect(outcome.chartCalls.resets).toBe(0);
  expect(outcome.latestCandle).toBe(firstCandle);
  expect(outcome.chartErrors).toEqual([undefined]);
});

test('applyAcceptedSnapshot treats an empty chart as a replaced series and resets the view', () => {
  const outcome = applySnapshotScenario(
    scenarioOf({ accepted: snapshotOnM1, chart: { barCount: 0, preserved: false }, shownDataKey: 'EURUSD:M1' }),
  );
  expect(outcome.chartCalls.resets).toBe(1);
  expect(outcome.chartErrors).toEqual([undefined]);
});

test('applyAcceptedSnapshot keeps a preserved viewport instead of resetting it', () => {
  const outcome = applySnapshotScenario(
    scenarioOf({ viewportMode: HistoryViewportMode.BarsFromEnd, chart: { barCount: 2, preserved: true } }),
  );
  expect(outcome.chartCalls.resets).toBe(0);
  expect(outcome.chartCalls.replacements).toEqual([
    {
      candles: [firstCandle, secondCandle],
      options: { timeframe: 'M15', viewportMode: HistoryViewportMode.BarsFromEnd },
    },
  ]);
  expect(outcome.chartCalls.events).toEqual(['setSymbol', 'replaceHistory', 'afterReplace', 'setChartError']);
});

test('applyAcceptedSnapshot records an unchanged selection on an omitted chart', () => {
  const outcome = applySnapshotScenario(
    scenarioOf({
      accepted: { symbol: 'EURUSD', timeframe: 'M1', complete: false, candles: [] },
      receivedCandleCount: 0,
      chart: null,
      shownDataKey: 'EURUSD:M1',
    }),
  );
  expect(outcome.dataKey).toBe('EURUSD:M1');
  expect(outcome.currentTimeframe).toBe('M1');
  expect(outcome.mt5Timeframe).toBe('M1');
  expect(outcome.latestCandle).toBeUndefined();
  expect(outcome.latestCandleUpdates).toEqual([undefined]);
  expect(outcome.savedBarsShown).toEqual([false]);
  expect(outcome.afterReplaceKeys).toEqual(['EURUSD:M1']);
  expect(outcome.chartErrors).toEqual([undefined]);
});

test('applyAcceptedSnapshot reports the exact message when received candles left no valid bar', () => {
  const outcome = applySnapshotScenario(
    scenarioOf({
      accepted: { symbol: 'EURUSD', timeframe: 'M1', complete: true, candles: [] },
      receivedCandleCount: 1,
      adapter: 'null',
      withAfterReplace: false,
      chart: { barCount: 1, preserved: false },
      shownDataKey: 'EURUSD:M1',
    }),
  );
  expect(NONE_VALID_CANDLES_MESSAGE).toBe('MT5 returned candles, but none of them contain valid OHLC values.');
  expect(outcome.chartErrors).toEqual(['MT5 returned candles, but none of them contain valid OHLC values.']);
  expect(outcome.afterReplaceKeys).toEqual([]);
  expect(outcome.adapterSnapshots).toEqual([]);
  expect(outcome.chartCalls.resets).toBe(0);
});

test('applyAcceptedSnapshot shows an empty symbol tag when the snapshot names none', () => {
  const outcome = applySnapshotScenario(
    scenarioOf({
      accepted: { timeframe: 'M1', complete: false, candles: [firstCandle] },
      chart: { barCount: 1, preserved: false },
      shownDataKey: 'undefined:M1',
    }),
  );
  expect(outcome.chartCalls.shownSymbols).toEqual(['']);
  expect(outcome.currentSymbol).toBeUndefined();
  expect(outcome.dataKey).toBe('undefined:M1');
});

test('applyAcceptedSnapshot acknowledges an aggregated interval as its base series', () => {
  const outcome = applySnapshotScenario(
    scenarioOf({
      accepted: { symbol: 'EURUSD', timeframe: 'M7', complete: true, candles: [firstCandle, secondCandle] },
    }),
  );
  expect(outcome.adapterSnapshots).toEqual([
    { symbol: 'EURUSD', timeframe: 'M1', complete: true, candles: [firstCandle, secondCandle] },
  ]);
  expect(outcome.dataKey).toBe('EURUSD:M7');
  expect(outcome.currentTimeframe).toBe('M7');
  expect(outcome.mt5Timeframe).toBe('M1');
  expect(outcome.chartCalls.replacements).toEqual([
    { candles: [firstCandle, secondCandle], options: { timeframe: 'M7', viewportMode: HistoryViewportMode.Reset } },
  ]);
});

test('applyAcceptedSnapshot leaves the recorded MT5 series when the snapshot names a tick-built interval', () => {
  const outcome = applySnapshotScenario(
    scenarioOf({
      accepted: { symbol: 'EURUSD', timeframe: 'T10', complete: true, candles: [firstCandle] },
      receivedCandleCount: 1,
      chart: { barCount: 1, preserved: false },
      shownDataKey: 'EURUSD:T10',
    }),
  );
  expect(outcome.adapterSnapshots).toEqual([
    { symbol: 'EURUSD', timeframe: 'T10', complete: true, candles: [firstCandle] },
  ]);
  expect(outcome.mt5Timeframe).toBe('H1');
  expect(outcome.currentTimeframe).toBe('T10');
});
