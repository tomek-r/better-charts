// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, test } from 'vitest';

import type { BridgeSession } from '../src/features/bridge/bridgeSession';
import {
  createBridgeSessionStores,
  createSharedBridgeStores,
  type BridgeSessionStores,
} from '../src/features/bridge/bridgeSessionStores';
import {
  useChartCannotBeDrawn,
  useChartLoadWait,
  useChartLoadingMarketData,
  useEveryChartLoadingMarketData,
  type ChartLoadWait,
} from '../src/features/bridge/useChartCannotBeDrawn';
import { OpenChartsScope } from '../src/features/open-charts/OpenChartsProvider';
import type { OpenChart } from '../src/features/open-charts/openChart';
import type { OpenChartsFields } from '../src/features/open-charts/openChartsStore';
import { createFieldStore, type FieldStore } from '../src/shared/store/fieldStore';
import { bridgeSessionWrapperOf } from './helpers/isolatedBridgeSession';
import { candleOf, marketSnapshotOf } from './helpers/tradingData';

afterEach(cleanup);

type ConnectionState = ReturnType<BridgeSessionStores['connection']['getState']>;
type MarketState = ReturnType<BridgeSessionStores['market']['getState']>;
type BridgeStatusState = ConnectionState['status']['state'];
type UnservedChart = NonNullable<MarketState['unservedSavedChart']>;

type ConnectionCase = {
  tauriAvailable: boolean;
  statusState: BridgeStatusState;
};

type MarketCase = {
  symbolLoading?: boolean;
  savedBarsShown?: boolean;
  retriedSavedSymbol?: string;
  unservedSavedChart?: UnservedChart;
  snapshotHasCandles?: boolean;
  latestCandle?: boolean;
  chartError?: string;
};

type ExpectedCase<Answer> = {
  name: string;
  expected: Answer;
};

type ChartCannotCase = ExpectedCase<boolean> & {
  connection: ConnectionCase;
  chartMarkets: readonly MarketCase[];
};

type LoadingCase = ExpectedCase<boolean> & {
  connection: ConnectionCase;
  market: MarketCase;
};

type EveryLoadingCase = ExpectedCase<boolean> & {
  connection: ConnectionCase;
  chartMarkets: readonly MarketCase[];
};

type LoadWaitCase = ExpectedCase<ChartLoadWait> & {
  connection: ConnectionCase;
  activeMarket: MarketCase;
  chartMarkets: readonly MarketCase[];
};

const CONNECTED: ConnectionCase = { tauriAvailable: true, statusState: 'connected' };
const DISCONNECTED: ConnectionCase = { tauriAvailable: true, statusState: 'disconnected' };
const CONNECTING: ConnectionCase = { tauriAvailable: true, statusState: 'connecting' };
const NO_TAURI_CONNECTED: ConnectionCase = { tauriAvailable: false, statusState: 'connected' };
const NO_TAURI_DISCONNECTED: ConnectionCase = { tauriAvailable: false, statusState: 'disconnected' };

const EMPTY_MARKET: MarketCase = {};
const LOADING_MARKET: MarketCase = { symbolLoading: true };
const SNAPSHOT_CANDLE_MARKET: MarketCase = { snapshotHasCandles: true };
const LATEST_CANDLE_MARKET: MarketCase = { latestCandle: true };
const SAVED_BARS_MARKET: MarketCase = { savedBarsShown: true };
const RETRIED_SAVED_MARKET: MarketCase = { retriedSavedSymbol: 'EURUSD' };
const UNSERVED_SAVED_MARKET: MarketCase = {
  unservedSavedChart: { symbol: 'EURUSD', timeframe: 'M15' },
};
const LOADING_CANDLE_MARKET: MarketCase = { ...LOADING_MARKET, ...SNAPSHOT_CANDLE_MARKET };
const LOADING_SAVED_BARS_MARKET: MarketCase = { ...LOADING_MARKET, ...SAVED_BARS_MARKET };
const LOADING_RETRIED_MARKET: MarketCase = { ...LOADING_MARKET, ...RETRIED_SAVED_MARKET };
const LOADING_UNSERVED_MARKET: MarketCase = { ...LOADING_MARKET, ...UNSERVED_SAVED_MARKET };
const CHART_ERROR_MESSAGE = 'No ticks were found for this interval.';
const CHART_ERROR_MARKET: MarketCase = { chartError: CHART_ERROR_MESSAGE };
const LOADING_CHART_ERROR_MARKET: MarketCase = { ...LOADING_MARKET, ...CHART_ERROR_MARKET };

const CANDLE: NonNullable<MarketState['latestCandle']> = candleOf({
  timeMs: 1,
  open: '1',
  high: '1',
  low: '1',
  close: '1',
  tickVolume: 1,
  spread: 0,
  realVolume: 0,
});

const baseMarketState = createBridgeSessionStores(createSharedBridgeStores()).market.getInitialState();
const baseSessionStores = createBridgeSessionStores(createSharedBridgeStores());

function connectionStore(connection: ConnectionCase): FieldStore<ConnectionState> {
  return createFieldStore<ConnectionState>({
    status: { state: connection.statusState },
    tauriAvailable: connection.tauriAvailable,
  });
}

function marketStore(market: MarketCase): FieldStore<MarketState> {
  return createFieldStore<MarketState>({
    ...baseMarketState,
    symbolLoading: market.symbolLoading ?? false,
    savedBarsShown: market.savedBarsShown ?? false,
    retriedSavedSymbol: market.retriedSavedSymbol,
    unservedSavedChart: market.unservedSavedChart,
    snapshot: market.snapshotHasCandles
      ? marketSnapshotOf({ complete: true, candles: [CANDLE], symbol: undefined, timeframe: undefined })
      : marketSnapshotOf({ complete: false, symbol: undefined, timeframe: undefined }),
    latestCandle: market.latestCandle ? CANDLE : undefined,
    chartError: market.chartError,
  });
}

function sessionOf(connection: FieldStore<ConnectionState>, market: FieldStore<MarketState>): BridgeSession {
  const stores: BridgeSessionStores = { ...baseSessionStores, connection, market };
  return { stores } as unknown as BridgeSession;
}

function openChartOf(chartKey: string, market: FieldStore<MarketState>): OpenChart {
  return { key: chartKey, session: { stores: { market } } } as unknown as OpenChart;
}

function openChartsStore(chartMarkets: readonly MarketCase[]): FieldStore<OpenChartsFields> {
  const charts = chartMarkets.map((chartMarket, index) => openChartOf(`chart-${index + 1}`, marketStore(chartMarket)));
  return createFieldStore<OpenChartsFields>({
    charts,
    activeKey: charts[0]?.key ?? 'chart-1',
    group: undefined,
    groups: [],
  });
}

function readHook<T>(
  connection: ConnectionCase,
  activeMarket: MarketCase,
  chartMarkets: readonly MarketCase[],
  readHookValue: () => T,
): T {
  const session = sessionOf(connectionStore(connection), marketStore(activeMarket));
  const openCharts = openChartsStore(chartMarkets);
  const SessionScope = bridgeSessionWrapperOf(session);
  const ChartScopes = ({ children }: { children: ReactNode }) => (
    <OpenChartsScope store={openCharts}>
      <SessionScope>{children}</SessionScope>
    </OpenChartsScope>
  );
  const { result } = renderHook(readHookValue, { wrapper: ChartScopes });
  return result.current;
}

const chartCannotCases: readonly ChartCannotCase[] = [
  {
    name: 'without Tauri a candle chart still cannot be drawn',
    connection: NO_TAURI_CONNECTED,
    chartMarkets: [SNAPSHOT_CANDLE_MARKET],
    expected: true,
  },
  {
    name: 'without Tauri no charts still cannot be drawn',
    connection: NO_TAURI_DISCONNECTED,
    chartMarkets: [],
    expected: true,
  },
  {
    name: 'with Tauri a disconnected bridge and empty chart waits',
    connection: DISCONNECTED,
    chartMarkets: [EMPTY_MARKET],
    expected: true,
  },
  {
    name: 'with Tauri a connecting bridge and empty chart waits',
    connection: CONNECTING,
    chartMarkets: [EMPTY_MARKET],
    expected: true,
  },
  {
    name: 'with Tauri a connected bridge and empty chart draws',
    connection: CONNECTED,
    chartMarkets: [EMPTY_MARKET],
    expected: false,
  },
  {
    name: 'with Tauri a disconnected bridge and snapshot candle draws',
    connection: DISCONNECTED,
    chartMarkets: [SNAPSHOT_CANDLE_MARKET],
    expected: false,
  },
  {
    name: 'with Tauri a connected bridge and snapshot candle draws',
    connection: CONNECTED,
    chartMarkets: [SNAPSHOT_CANDLE_MARKET],
    expected: false,
  },
  {
    name: 'with Tauri a disconnected bridge and only a latest candle draws',
    connection: DISCONNECTED,
    chartMarkets: [LATEST_CANDLE_MARKET],
    expected: false,
  },
  {
    name: 'with Tauri a disconnected bridge waits when both charts are empty',
    connection: DISCONNECTED,
    chartMarkets: [EMPTY_MARKET, EMPTY_MARKET],
    expected: true,
  },
  {
    name: 'with Tauri a disconnected bridge draws when one chart has candles',
    connection: DISCONNECTED,
    chartMarkets: [EMPTY_MARKET, SNAPSHOT_CANDLE_MARKET],
    expected: false,
  },
];

const loadingCases: readonly LoadingCase[] = [
  {
    name: 'without Tauri and without a connection nothing loads',
    connection: NO_TAURI_DISCONNECTED,
    market: EMPTY_MARKET,
    expected: false,
  },
  {
    name: 'without Tauri a connected bridge without candles does not load',
    connection: NO_TAURI_CONNECTED,
    market: EMPTY_MARKET,
    expected: false,
  },
  {
    name: 'a connected bridge without candles loads',
    connection: CONNECTED,
    market: EMPTY_MARKET,
    expected: true,
  },
  {
    name: 'a connected bridge with a snapshot candle does not load',
    connection: CONNECTED,
    market: SNAPSHOT_CANDLE_MARKET,
    expected: false,
  },
  {
    name: 'a connected bridge with only a latest candle does not load',
    connection: CONNECTED,
    market: LATEST_CANDLE_MARKET,
    expected: false,
  },
  {
    name: 'a disconnected bridge with an empty chart does not load',
    connection: DISCONNECTED,
    market: EMPTY_MARKET,
    expected: false,
  },
  {
    name: 'a symbol loading without Tauri still loads',
    connection: NO_TAURI_DISCONNECTED,
    market: LOADING_MARKET,
    expected: true,
  },
  {
    name: 'a symbol loading on a connected candle chart still loads',
    connection: CONNECTED,
    market: LOADING_CANDLE_MARKET,
    expected: true,
  },
  {
    name: 'saved bars shown while loading do not load',
    connection: NO_TAURI_DISCONNECTED,
    market: LOADING_SAVED_BARS_MARKET,
    expected: false,
  },
  {
    name: 'saved bars shown without loading do not load',
    connection: CONNECTED,
    market: SAVED_BARS_MARKET,
    expected: false,
  },
  {
    name: 'a retried saved symbol while loading does not load',
    connection: NO_TAURI_DISCONNECTED,
    market: LOADING_RETRIED_MARKET,
    expected: false,
  },
  {
    name: 'a retried saved symbol without loading does not load',
    connection: CONNECTED,
    market: RETRIED_SAVED_MARKET,
    expected: false,
  },
  {
    name: 'an unserved saved chart while loading does not load',
    connection: NO_TAURI_DISCONNECTED,
    market: LOADING_UNSERVED_MARKET,
    expected: false,
  },
  {
    name: 'an unserved saved chart without loading does not load',
    connection: CONNECTED,
    market: UNSERVED_SAVED_MARKET,
    expected: false,
  },
  {
    name: 'a connected bridge with a chart error and no candles does not load',
    connection: CONNECTED,
    market: CHART_ERROR_MARKET,
    expected: false,
  },
  {
    name: 'a symbol loading with a chart error still loads',
    connection: CONNECTED,
    market: LOADING_CHART_ERROR_MARKET,
    expected: true,
  },
];

const everyLoadingCases: readonly EveryLoadingCase[] = [
  {
    name: 'a connected bridge with one empty chart waits',
    connection: CONNECTED,
    chartMarkets: [EMPTY_MARKET],
    expected: true,
  },
  {
    name: 'a connected bridge with two empty charts waits',
    connection: CONNECTED,
    chartMarkets: [EMPTY_MARKET, EMPTY_MARKET],
    expected: true,
  },
  {
    name: 'a connected bridge with a waiting candle chart does not wait',
    connection: CONNECTED,
    chartMarkets: [EMPTY_MARKET, SNAPSHOT_CANDLE_MARKET],
    expected: false,
  },
  {
    name: 'no open charts wait vacuously',
    connection: CONNECTED,
    chartMarkets: [],
    expected: true,
  },
  {
    name: 'a connected chart with a snapshot candle does not wait',
    connection: CONNECTED,
    chartMarkets: [SNAPSHOT_CANDLE_MARKET],
    expected: false,
  },
  {
    name: 'a connected chart with only a latest candle does not wait',
    connection: CONNECTED,
    chartMarkets: [LATEST_CANDLE_MARKET],
    expected: false,
  },
  {
    name: 'Tauri without connection with an empty chart does not wait',
    connection: DISCONNECTED,
    chartMarkets: [EMPTY_MARKET],
    expected: false,
  },
  {
    name: 'no Tauri with a connected status and empty chart does not wait',
    connection: NO_TAURI_CONNECTED,
    chartMarkets: [EMPTY_MARKET],
    expected: false,
  },
  {
    name: 'no Tauri and no connection with an empty chart does not wait',
    connection: NO_TAURI_DISCONNECTED,
    chartMarkets: [EMPTY_MARKET],
    expected: false,
  },
  {
    name: 'a symbol loading waits without Tauri or connection',
    connection: NO_TAURI_DISCONNECTED,
    chartMarkets: [LOADING_MARKET],
    expected: true,
  },
  {
    name: 'a symbol loading waits on a connected candle chart',
    connection: CONNECTED,
    chartMarkets: [LOADING_CANDLE_MARKET],
    expected: true,
  },
  {
    name: 'a symbol loading waits on a disconnected chart',
    connection: DISCONNECTED,
    chartMarkets: [LOADING_MARKET],
    expected: true,
  },
  {
    name: 'saved bars do not wait while loading on a connected chart',
    connection: CONNECTED,
    chartMarkets: [LOADING_SAVED_BARS_MARKET],
    expected: false,
  },
  {
    name: 'saved bars do not wait on a connected chart without loading',
    connection: CONNECTED,
    chartMarkets: [SAVED_BARS_MARKET],
    expected: false,
  },
  {
    name: 'a retried saved symbol does not wait while loading',
    connection: CONNECTED,
    chartMarkets: [LOADING_RETRIED_MARKET],
    expected: false,
  },
  {
    name: 'a retried saved symbol does not wait without loading',
    connection: CONNECTED,
    chartMarkets: [RETRIED_SAVED_MARKET],
    expected: false,
  },
  {
    name: 'a blank retried saved symbol still counts as saved',
    connection: CONNECTED,
    chartMarkets: [{ ...LOADING_MARKET, retriedSavedSymbol: '' }],
    expected: false,
  },
  {
    name: 'an unserved saved chart does not wait while loading',
    connection: CONNECTED,
    chartMarkets: [LOADING_UNSERVED_MARKET],
    expected: false,
  },
  {
    name: 'an unserved saved chart does not wait without loading',
    connection: CONNECTED,
    chartMarkets: [UNSERVED_SAVED_MARKET],
    expected: false,
  },
  {
    name: 'two charts wait when both load',
    connection: CONNECTED,
    chartMarkets: [LOADING_MARKET, EMPTY_MARKET],
    expected: true,
  },
  {
    name: 'one loading chart does not make a candle chart wait',
    connection: CONNECTED,
    chartMarkets: [LOADING_MARKET, SNAPSHOT_CANDLE_MARKET],
    expected: false,
  },
  {
    name: 'a connected empty chart with a chart error does not wait',
    connection: CONNECTED,
    chartMarkets: [CHART_ERROR_MARKET],
    expected: false,
  },
  {
    name: 'a symbol loading with a chart error still waits',
    connection: CONNECTED,
    chartMarkets: [LOADING_CHART_ERROR_MARKET],
    expected: true,
  },
];

const loadWaitCases: readonly LoadWaitCase[] = [
  {
    name: 'a connected empty active chart with an idle candle chart says its load',
    connection: CONNECTED,
    activeMarket: EMPTY_MARKET,
    chartMarkets: [EMPTY_MARKET, SNAPSHOT_CANDLE_MARKET],
    expected: { loading: true, saidByPane: true },
  },
  {
    name: 'a connected active chart with a candle does not say a load',
    connection: CONNECTED,
    activeMarket: SNAPSHOT_CANDLE_MARKET,
    chartMarkets: [SNAPSHOT_CANDLE_MARKET],
    expected: { loading: false, saidByPane: false },
  },
  {
    name: 'a connected empty active chart with a waiting candle chart leaves the load to the window',
    connection: CONNECTED,
    activeMarket: EMPTY_MARKET,
    chartMarkets: [EMPTY_MARKET, LOADING_CANDLE_MARKET],
    expected: { loading: true, saidByPane: false },
  },
  {
    name: 'without Tauri a symbol loading beside an idle chart is hidden by the window',
    connection: NO_TAURI_DISCONNECTED,
    activeMarket: LOADING_MARKET,
    chartMarkets: [LOADING_MARKET, EMPTY_MARKET],
    expected: { loading: true, saidByPane: false },
  },
  {
    name: 'without Tauri an idle empty chart says no load',
    connection: NO_TAURI_DISCONNECTED,
    activeMarket: EMPTY_MARKET,
    chartMarkets: [EMPTY_MARKET],
    expected: { loading: false, saidByPane: false },
  },
  {
    name: 'a connected saved bars chart says no load',
    connection: CONNECTED,
    activeMarket: SAVED_BARS_MARKET,
    chartMarkets: [SAVED_BARS_MARKET],
    expected: { loading: false, saidByPane: false },
  },
];

function assertCases<Case extends { name: string; expected: unknown }>(
  cases: readonly Case[],
  readOf: (testCase: Case) => unknown,
): void {
  for (const testCase of cases) {
    expect(readOf(testCase), testCase.name).toEqual(testCase.expected);
  }
}

function readChartCannotCase(chartCannotCase: ChartCannotCase): boolean {
  return readHook(chartCannotCase.connection, EMPTY_MARKET, chartCannotCase.chartMarkets, useChartCannotBeDrawn);
}

function readLoadingCase(loadingCase: LoadingCase): boolean {
  return readHook(loadingCase.connection, loadingCase.market, [loadingCase.market], useChartLoadingMarketData);
}

function readEveryLoadingCase(everyLoadingCase: EveryLoadingCase): boolean {
  return readHook(
    everyLoadingCase.connection,
    EMPTY_MARKET,
    everyLoadingCase.chartMarkets,
    useEveryChartLoadingMarketData,
  );
}

function readLoadWaitCase(loadWaitCase: LoadWaitCase): ChartLoadWait {
  return readHook(loadWaitCase.connection, loadWaitCase.activeMarket, loadWaitCase.chartMarkets, useChartLoadWait);
}

test('useChartCannotBeDrawn answers whether the window has nothing to draw', () => {
  assertCases(chartCannotCases, readChartCannotCase);
});

test('useChartLoadingMarketData answers whether the chart waits for data', () => {
  assertCases(loadingCases, readLoadingCase);
});

test('useEveryChartLoadingMarketData answers whether every open chart waits', () => {
  assertCases(everyLoadingCases, readEveryLoadingCase);
});

test('useChartLoadWait answers the chart load and whether its pane says it', () => {
  assertCases(loadWaitCases, readLoadWaitCase);
});
