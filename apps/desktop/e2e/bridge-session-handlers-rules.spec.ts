import { expect, test } from '@playwright/test';
import type { SetStateAction } from 'react';

import { createChartSessionHandlers } from '../src/features/bridge/bridgeSessionHandlers';
import type {
  AccountSnapshot,
  BridgeState,
  BrokerSymbol,
  Candle,
  HistoryUnavailable,
} from '../src/shared/bridge/types';

type HandlerDependencies = Parameters<typeof createChartSessionHandlers>[0];
type SessionPorts = HandlerDependencies['session'];
type ResourcePorts = HandlerDependencies['resources'];
type BridgeRun = HandlerDependencies['run'];

/** The market-runtime calls one session reset makes, in the order the handlers make them. */
const resetCalls = ['cancelCandles', 'cancelPrefetch', 'resetTickBars', 'forgetAwaitingInstrument', 'resetPageState'];

interface HarnessOptions {
  disposed?: boolean;
  bridgeState?: BridgeState;
  savedWindowOwed?: boolean;
  withoutChart?: boolean;
  withoutAdapter?: boolean;
}

interface RecordedWrites {
  symbolLoading: boolean[];
  tickPickPending: boolean[];
  loadingTimeframe: Array<string | undefined>;
  latestCandle: Array<Candle | undefined>;
  lastSymbolSelection: Array<BrokerSymbol | undefined>;
  historyWaitStartedAtMs: Array<number | undefined>;
  historyWaitSymbol: Array<string | undefined>;
  historyUnavailable: Array<HistoryUnavailable | undefined>;
}

interface RecordedCalls {
  chartToolResets: string[];
  marketRuntime: string[];
  adapter: string[];
  resetForSession: Array<{ nextState: BridgeState; sameBridgeIdentity: boolean }>;
}

interface HandlerHarness {
  run: BridgeRun;
  handlers: ReturnType<typeof createChartSessionHandlers>;
  session: SessionPorts;
  restoreState: HandlerDependencies['restoreState'];
  writes: RecordedWrites;
  calls: RecordedCalls;
  counts: { restoreForAccount: number; clearUserPick: number };
  status: (state: BridgeState, terminal: string) => void;
}

/** Records the concrete value handed to a store setter: these handlers never pass updater functions. */
function recorder<Value>(writes: Value[]): (action: SetStateAction<Value>) => void {
  return (action) => {
    writes.push(action as Value);
  };
}

const accountSnapshot = (): AccountSnapshot => ({
  accountLogin: '5012345',
  brokerServer: 'Broker-Demo',
  currency: 'USD',
  balance: '1000.00',
  equity: '1000.00',
  margin: '0.00',
  freeMargin: '1000.00',
  marginLevel: '0.00',
  leverage: 100,
  marginMode: 0,
  tradeAllowed: true,
  expertAllowed: true,
});

function createHarness(options: HarnessOptions = {}): HandlerHarness {
  const run: BridgeRun = {
    disposed: options.disposed ?? false,
    bridgeState: options.bridgeState ?? 'connected',
  };
  const writes: RecordedWrites = {
    symbolLoading: [],
    tickPickPending: [],
    loadingTimeframe: [],
    latestCandle: [],
    lastSymbolSelection: [],
    historyWaitStartedAtMs: [],
    historyWaitSymbol: [],
    historyUnavailable: [],
  };
  const calls: RecordedCalls = { chartToolResets: [], marketRuntime: [], adapter: [], resetForSession: [] };
  const counts = { restoreForAccount: 0, clearUserPick: 0 };

  const session: SessionPorts = {
    setLoadingTimeframe: recorder(writes.loadingTimeframe),
    setSymbolLoading: recorder(writes.symbolLoading),
    setLatestCandle: recorder(writes.latestCandle),
    setLastSymbolSelection: recorder(writes.lastSymbolSelection),
    setTickPickPending: recorder(writes.tickPickPending),
    loadingTimeframeRef: { current: 'M1' },
    targetSymbol: { current: undefined },
    pendingMetadata: { current: undefined },
    currentSymbol: { current: 'EURUSD' },
    currentTimeframe: { current: 'M1' },
    dataKeyRef: { current: 'EURUSD|M1' },
    latestCandleRef: { current: undefined },
    requestedTickIntervalRef: { current: null },
    historyWaitSetters: {
      setHistoryWaitStartedAtMs: recorder(writes.historyWaitStartedAtMs),
      setHistoryWaitSymbol: recorder(writes.historyWaitSymbol),
      setHistoryUnavailable: recorder(writes.historyUnavailable),
    },
    selection: {
      clearUserPick: () => {
        counts.clearUserPick += 1;
      },
      hasUserPicked: () => false,
      recordUserPick: () => undefined,
      subscribeToUserPicks: () => () => undefined,
      load: () => undefined,
      save: () => undefined,
    },
  };

  const chart = {
    resetTools: (tools: string): void => {
      calls.chartToolResets.push(tools);
    },
  };
  const adapter = {
    resetRequests: (): void => {
      calls.adapter.push('resetRequests');
    },
    setHistoryReaderBound: (bound: boolean): void => {
      calls.adapter.push(`setHistoryReaderBound:${String(bound)}`);
    },
  };
  const resources = {
    chart: { current: options.withoutChart ? null : chart },
    adapterRef: { current: options.withoutAdapter ? null : adapter },
    chartBridge: {},
  } as unknown as ResourcePorts;

  const recordMarketCall = (name: string) => (): void => {
    calls.marketRuntime.push(name);
  };
  const marketRuntime: HandlerDependencies['marketRuntime'] = {
    cancelCandles: recordMarketCall('cancelCandles'),
    cancelPrefetch: recordMarketCall('cancelPrefetch'),
    resetTickBars: recordMarketCall('resetTickBars'),
    forgetAwaitingInstrument: recordMarketCall('forgetAwaitingInstrument'),
    resetPageState: recordMarketCall('resetPageState'),
  };
  const restore: HandlerDependencies['restore'] = {
    restoreForAccount: () => {
      counts.restoreForAccount += 1;
      return Promise.resolve();
    },
    resetForSession: (nextState, sameBridgeIdentity) => {
      calls.resetForSession.push({ nextState, sameBridgeIdentity });
      return options.savedWindowOwed ?? false;
    },
  };
  const restoreState: HandlerDependencies['restoreState'] = {
    connectedAccount: undefined,
    supportedTimeframes: undefined,
  };
  const handlers = createChartSessionHandlers({ run, session, resources, marketRuntime, restore, restoreState });
  const status = (state: BridgeState, terminal: string): void => {
    handlers.onBridgeStatus({ payload: { state, terminal } });
  };
  return { run, handlers, session, restoreState, writes, calls, counts, status };
}

test('the status and account listeners come with the session identity memory', () => {
  const harness = createHarness();
  expect(Object.keys(harness.handlers).sort()).toEqual([
    'onAccountSnapshot',
    'onBridgeStatus',
    'rememberBridgeIdentity',
  ]);
});

test('the next connected session of the same identity reopens the tick chart the live session showed', () => {
  const harness = createHarness();
  harness.session.requestedTickIntervalRef.current = 'tick15';

  harness.status('connected', 'A');
  expect(harness.calls.resetForSession).toEqual([]);

  harness.status('disconnected', 'A');
  expect(harness.session.targetSymbol.current).toBeUndefined();
  expect(harness.writes.symbolLoading).toEqual([false]);
  expect(harness.writes.tickPickPending).toEqual([false]);
  expect(harness.writes.historyWaitSymbol).toEqual([]);
  expect(harness.writes.historyWaitStartedAtMs).toEqual([undefined]);

  harness.status('connected', 'A');
  expect(harness.session.targetSymbol.current).toBe('EURUSD');
  expect(harness.session.requestedTickIntervalRef.current).toBe('tick15');
  expect(harness.writes.historyWaitSymbol).toEqual([undefined, 'EURUSD']);
  expect(harness.writes.symbolLoading).toEqual([false, false, true]);
  expect(harness.writes.tickPickPending).toEqual([false, false, true]);
  expect(typeof harness.writes.historyWaitStartedAtMs[1]).toBe('number');
  expect(harness.writes.historyUnavailable).toEqual([undefined, undefined]);
  expect(harness.writes.loadingTimeframe).toEqual([undefined, undefined]);
  expect(harness.writes.latestCandle).toEqual([undefined, undefined]);
  expect(harness.writes.lastSymbolSelection).toEqual([undefined, undefined]);
  expect(harness.session.dataKeyRef.current).toBe('');
  expect(harness.session.loadingTimeframeRef.current).toBeUndefined();
  expect(harness.calls.chartToolResets).toEqual(['session', 'session']);
  expect(harness.calls.marketRuntime).toEqual([...resetCalls, ...resetCalls]);
  expect(harness.calls.adapter).toEqual([
    'setHistoryReaderBound:true',
    'resetRequests',
    'setHistoryReaderBound:true',
    'resetRequests',
    'setHistoryReaderBound:true',
  ]);
  expect(harness.counts.clearUserPick).toBe(2);
  expect(harness.counts.restoreForAccount).toBe(3);
});

test('a reconnect that carries no tick chart leaves the target symbol alone', () => {
  const harness = createHarness({ bridgeState: 'disconnected' });
  harness.status('connected', 'A');

  expect(harness.calls.resetForSession).toEqual([{ nextState: 'connected', sameBridgeIdentity: false }]);
  expect(harness.session.targetSymbol.current).toBeUndefined();
  expect(harness.writes.symbolLoading).toEqual([false]);
  expect(harness.writes.tickPickPending).toEqual([false]);
  expect(harness.writes.historyWaitSymbol).toEqual([undefined]);
  expect(typeof harness.writes.historyWaitStartedAtMs[0]).toBe('number');
});

test('a carried tick chart is reopened only by the identity that showed it', () => {
  const harness = createHarness();
  harness.session.requestedTickIntervalRef.current = 'tick15';
  harness.status('connected', 'A');
  harness.status('disconnected', 'A');
  harness.status('connected', 'B');

  expect(harness.calls.resetForSession).toEqual([
    { nextState: 'disconnected', sameBridgeIdentity: true },
    { nextState: 'connected', sameBridgeIdentity: false },
  ]);
  expect(harness.session.targetSymbol.current).toBeUndefined();
  expect(harness.writes.symbolLoading).toEqual([false, false]);
  expect(harness.writes.tickPickPending).toEqual([false, false]);
  expect(harness.writes.historyWaitSymbol).toEqual([undefined]);
});

test('an owed saved window keeps the live tick chart from being carried over', () => {
  const harness = createHarness({ savedWindowOwed: true });
  harness.session.requestedTickIntervalRef.current = 'tick15';
  harness.status('connected', 'A');
  harness.status('disconnected', 'A');
  harness.status('connected', 'A');

  expect(harness.session.targetSymbol.current).toBeUndefined();
  expect(harness.writes.symbolLoading).toEqual([false, false]);
  expect(harness.writes.historyWaitSymbol).toEqual([undefined]);
});

interface NoCarryCase {
  name: string;
  tickInterval: string | null;
  symbol: string | undefined;
}

const noCarryCases: NoCarryCase[] = [
  { name: 'no tick interval', tickInterval: null, symbol: 'EURUSD' },
  { name: 'no chart symbol', tickInterval: 'tick15', symbol: undefined },
];

test('a live session missing its tick interval or chart symbol carries no tick chart over a reconnect', () => {
  for (const carryCase of noCarryCases) {
    const harness = createHarness();
    harness.session.requestedTickIntervalRef.current = carryCase.tickInterval;
    harness.session.currentSymbol.current = carryCase.symbol;
    harness.status('connected', 'A');
    harness.status('disconnected', 'A');
    harness.status('connected', 'A');

    expect(harness.session.targetSymbol.current, carryCase.name).toBeUndefined();
    expect(harness.session.requestedTickIntervalRef.current, carryCase.name).toBe(carryCase.tickInterval);
    expect(harness.writes.symbolLoading, carryCase.name).toEqual([false, false]);
    expect(harness.writes.tickPickPending, carryCase.name).toEqual([false, false]);
  }
});

test('a session reset without a chart or adapter still clears the chart state', () => {
  const harness = createHarness({ withoutChart: true, withoutAdapter: true });
  harness.status('connected', 'A');
  harness.status('disconnected', 'A');

  expect(harness.calls.marketRuntime).toEqual(resetCalls);
  expect(harness.session.targetSymbol.current).toBeUndefined();
  expect(harness.session.loadingTimeframeRef.current).toBeUndefined();
  expect(harness.writes.loadingTimeframe).toEqual([undefined]);
});

test('a disposed run ignores both the status and the account snapshot', () => {
  const harness = createHarness({ disposed: true });
  harness.status('disconnected', 'A');
  harness.handlers.onAccountSnapshot({ payload: accountSnapshot() });

  expect(harness.calls.resetForSession).toEqual([]);
  expect(harness.calls.adapter).toEqual([]);
  expect(harness.calls.marketRuntime).toEqual([]);
  expect(harness.counts.restoreForAccount).toBe(0);
  expect(harness.restoreState.connectedAccount).toBeUndefined();
  expect(harness.run.bridgeState).toBe('connected');
});

interface BoundCase {
  name: string;
  historyReaderConnected: boolean | undefined;
  bound: string;
}

const boundCases: BoundCase[] = [
  { name: 'not reported', historyReaderConnected: undefined, bound: 'setHistoryReaderBound:true' },
  { name: 'reported bound', historyReaderConnected: true, bound: 'setHistoryReaderBound:true' },
  { name: 'reported unbound', historyReaderConnected: false, bound: 'setHistoryReaderBound:false' },
];

test('the history reader is bound for every status except an explicit false', () => {
  for (const boundCase of boundCases) {
    const harness = createHarness();
    harness.handlers.onBridgeStatus({
      payload: { state: 'connected', terminal: 'A', historyReaderConnected: boundCase.historyReaderConnected },
    });
    expect(harness.calls.adapter, boundCase.name).toEqual([boundCase.bound]);
  }
});

test('an account snapshot stores the normalized account and asks for its restore', () => {
  const harness = createHarness();
  const snapshot = accountSnapshot();
  harness.handlers.onAccountSnapshot({ payload: snapshot });

  const restored = harness.restoreState.connectedAccount;
  expect(restored).not.toBe(snapshot);
  expect(restored?.accountLogin).toBe('5012345');
  expect(restored?.brokerServer).toBe('Broker-Demo');
  expect(harness.counts.restoreForAccount).toBe(1);
});
