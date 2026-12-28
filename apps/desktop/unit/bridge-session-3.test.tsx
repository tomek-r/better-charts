// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { createBridgeSession, type BridgeSession } from '../src/features/bridge/bridgeSession';
import { createSharedBridgeStores, type BridgeSessionStores } from '../src/features/bridge/bridgeSessionStores';
import { createBridgeStartup } from '../src/features/bridge/bridgeStartup';
import { ChartTickBars } from '../src/features/bridge/market/chartTickBars';
import type { ChartTickBarsPort } from '../src/features/bridge/market/chartTickBarsTransport';
import { Mt5DataAdapter, type HistoryTransport } from '../src/features/chart/engine/bars/mt5DataAdapter';
import { createChartWorkspace } from '../src/features/chart/workspace/chartWorkspace';
import { INITIAL_HISTORY_BARS } from '../src/shared/bridge/config';
import type { BrokerSymbol, MarketSnapshot } from '../src/shared/bridge/types';
import { brokerSymbolOf, marketSnapshotOf } from './helpers/tradingData';

/** The instant the frozen clock reads at, so the history wait a pick opens is known to the millisecond. */
const FROZEN_NOW_MS = 1_700_000_000_000;

/** The symbol and timeframe the chart shows before a case picks another symbol. */
const SHOWN_SYMBOL = 'EURUSD';
const SHOWN_TIMEFRAME = 'M15';

/** The symbol a case picks, and the symbol a later pick of the same run asks for. */
const PICKED_SYMBOL = 'GBPUSD';
const LATER_SYMBOL = 'USDJPY';

/** The metadata a portfolio row's pick carries for {@link PICKED_SYMBOL}. */
const PICKED_METADATA: BrokerSymbol = brokerSymbolOf({
  symbol: PICKED_SYMBOL,
  description: 'Great British Pound vs US Dollar',
  volumeMax: '100.00',
  expirationMode: 1,
  tickValueProfit: undefined,
  tickValueLoss: undefined,
  tickValueCurrency: undefined,
});

/** The same metadata for {@link LATER_SYMBOL}, so a later pick names a symbol of its own. */
const LATER_METADATA: BrokerSymbol = { ...PICKED_METADATA, symbol: LATER_SYMBOL };

/** The message a pick reports when its history request could not be sent. */
const HISTORY_FAILURE_MESSAGE = 'History request could not be sent.';

/** The timeframe `config/timeframes.json` names as its default, asked while no shown timeframe is known. */
const CONFIGURED_DEFAULT_TIMEFRAME = 'M1';

/** Every field the session hands the effects of its chart; a session that dropped one is caught here. */
const SESSION_KEYS: readonly string[] = [
  'actions',
  'chartPriceBasisRef',
  'currentSymbol',
  'currentTimeframe',
  'dataKeyRef',
  'historyWaitSetters',
  'latestCandleRef',
  'loadingTimeframeRef',
  'marketData',
  'mounted',
  'mt5TimeframeRef',
  'pendingMetadata',
  'preloadedSavedBarsRef',
  'requestGeneration',
  'requestedTickIntervalRef',
  'selection',
  'setAccount',
  'setChartError',
  'setHistoryUnavailable',
  'setHistoryWaitStartedAtMs',
  'setHistoryWaitSymbol',
  'setInstrument',
  'setLastSymbolSelection',
  'setLatestCandle',
  'setLoadingTimeframe',
  'setOlderBarsProgress',
  'setPortfolio',
  'setQuote',
  'setRetriedSavedSymbol',
  'setSavedBarsShown',
  'setSnapshot',
  'setStatus',
  'setSymbolLoading',
  'setTauriAvailable',
  'setTickPickPending',
  'setUnservedSavedChart',
  'startup',
  'stores',
  'targetSymbol',
  'tickBarsRef',
];

/** One history window the chart adapter asked the bridge for, as the host received it. */
interface AskedWindow {
  readonly symbol: string;
  readonly timeframe: string;
  readonly bars: number;
}

/** A window the host has not answered yet: the case decides whether it lands or is refused. */
interface HistoryGate {
  readonly window: AskedWindow;
  /** The host answers with the window, so the request resolves. */
  land(): void;
  /** The host refuses the request, so the adapter rejects. */
  refuse(): void;
}

/** The bridge side of the chart's history adapter: every window asked waits for the case's own answer. */
function createHistoryBoundary(): { transport: HistoryTransport; gates: HistoryGate[] } {
  const gates: HistoryGate[] = [];
  const transport: HistoryTransport = {
    requestHistory: (asked) =>
      new Promise<void>((land, refuse) => {
        gates.push({
          window: asked,
          land: () => land(),
          refuse: () => refuse(new Error('the host refused the history window')),
        });
      }),
    requestHistoryPage: () => Promise.reject(new Error('no older history page is asked in these cases')),
  };
  return { transport, gates };
}

interface SessionRig {
  readonly session: BridgeSession;
  readonly stores: BridgeSessionStores;
  /** The windows the chart asked the host for, oldest first, each still waiting for its answer. */
  readonly gates: HistoryGate[];
}

/** The chart adapter of the case now running, disposed after the case so no deadline outlives it. */
let adapter: Mt5DataAdapter | undefined;

afterEach(() => {
  adapter?.dispose();
  adapter = undefined;
  vi.useRealTimers();
});

/** A session on its own chart, whose history adapter answers through the boundary the case controls. */
function createRig(connected: boolean): SessionRig {
  const workspace = createChartWorkspace();
  const { transport, gates } = createHistoryBoundary();
  const chartAdapter = new Mt5DataAdapter(transport);
  workspace.adapterRef.current = chartAdapter;
  adapter = chartAdapter;
  const session = createBridgeSession({
    shared: { stores: createSharedBridgeStores(), startup: createBridgeStartup() },
    workspace,
  });
  if (connected) {
    session.setStatus({ state: 'connected' });
  }
  return { session, stores: session.stores, gates };
}

/** The market snapshot a case starts from: the chart showing {@link SHOWN_SYMBOL} on {@link SHOWN_TIMEFRAME}. */
function shownSnapshot(): MarketSnapshot {
  return marketSnapshotOf({ symbol: SHOWN_SYMBOL, timeframe: SHOWN_TIMEFRAME });
}

/**
 * The turn the chart adapter takes before it hands the window it was asked for to the host boundary, so a
 * case can answer that window.
 */
async function handOver(): Promise<void> {
  await Promise.resolve();
}

/** The chart's tick read over a host port that counts only the reads the session stops. */
function createTickRead(session: BridgeSession, stopped: { count: number }): ChartTickBars {
  const port: ChartTickBarsPort = {
    show: async () => undefined,
    requestOlder: async () => undefined,
    stop: async () => {
      stopped.count += 1;
    },
    subscribe: () => () => undefined,
  };
  return new ChartTickBars({
    chart: { current: null },
    session,
    bars: port,
    priceBasis: () => null,
    brokerNowMs: () => FROZEN_NOW_MS,
  });
}

interface TickReadCase {
  readonly name: string;
  /** The tick interval the chart shows or owes: null while it draws MT5 bars. */
  readonly owedInterval: string | null;
  /** Whether the chart holds a tick read to stop. */
  readonly readInstalled: boolean;
  /** How many tick reads the pick must stop on the host. */
  readonly expectedStops: number;
}

const TICK_READ_CASES: readonly TickReadCase[] = [
  {
    name: 'a tick interval is owed and its read is installed',
    owedInterval: 'T10',
    readInstalled: true,
    expectedStops: 1,
  },
  {
    name: 'a tick interval is owed and no read is installed',
    owedInterval: 'T10',
    readInstalled: false,
    expectedStops: 0,
  },
  { name: 'MT5 bars are drawn and a read is installed', owedInterval: null, readInstalled: true, expectedStops: 0 },
  { name: 'MT5 bars are drawn and no read is installed', owedInterval: null, readInstalled: false, expectedStops: 0 },
];

interface TimeframeCase {
  readonly name: string;
  /** The timeframe whose history the chart is still loading; undefined while none is. */
  readonly loadingTimeframe: string | undefined;
  /** The timeframe the market snapshot carries; undefined when the snapshot names none. */
  readonly snapshotTimeframe: string | undefined;
  /** The MT5 series the pick must ask the bridge for. */
  readonly expectedTimeframe: string;
}

const TIMEFRAME_CASES: readonly TimeframeCase[] = [
  {
    name: 'the timeframe whose history is loading',
    loadingTimeframe: 'M15',
    snapshotTimeframe: 'M5',
    expectedTimeframe: 'M15',
  },
  {
    name: 'the snapshot timeframe while none is loading',
    loadingTimeframe: undefined,
    snapshotTimeframe: 'H1',
    expectedTimeframe: 'H1',
  },
  {
    name: 'the default timeframe while neither names one',
    loadingTimeframe: undefined,
    snapshotTimeframe: undefined,
    expectedTimeframe: CONFIGURED_DEFAULT_TIMEFRAME,
  },
];

interface NamePickCase {
  readonly name: string;
  /** The symbol an earlier pick of the same session asked for; undefined while none was asked. */
  readonly targetSymbol: string | undefined;
  /** Whether the chart holds a saved chart whose timeframe the terminal does not serve. */
  readonly emptySavedChart: boolean;
  /** The name the user picked. */
  readonly picked: string;
  /** The symbol the pick must ask the bridge for; undefined when the pick must be ignored. */
  readonly expectedPick: string | undefined;
}

const NAME_PICK_CASES: readonly NamePickCase[] = [
  {
    name: 'the symbol the snapshot already shows',
    targetSymbol: undefined,
    emptySavedChart: false,
    picked: SHOWN_SYMBOL,
    expectedPick: undefined,
  },
  {
    name: 'the symbol an earlier pick asked for while no saved chart is empty',
    targetSymbol: PICKED_SYMBOL,
    emptySavedChart: false,
    picked: PICKED_SYMBOL,
    expectedPick: undefined,
  },
  {
    name: 'the symbol an earlier pick asked for while a saved chart is empty',
    targetSymbol: PICKED_SYMBOL,
    emptySavedChart: true,
    picked: PICKED_SYMBOL,
    expectedPick: PICKED_SYMBOL,
  },
  {
    name: 'the symbol the snapshot shows while a saved chart is empty',
    targetSymbol: PICKED_SYMBOL,
    emptySavedChart: true,
    picked: SHOWN_SYMBOL,
    expectedPick: undefined,
  },
  {
    name: 'a symbol the chart neither shows nor asked for',
    targetSymbol: undefined,
    emptySavedChart: false,
    picked: PICKED_SYMBOL,
    expectedPick: PICKED_SYMBOL,
  },
  {
    name: 'a name of spaces only',
    targetSymbol: undefined,
    emptySavedChart: false,
    picked: '   ',
    expectedPick: undefined,
  },
];

interface PickCase {
  readonly name: string;
  /** The pick as the caller makes it. */
  pick(session: BridgeSession): Promise<void>;
  /** The symbol the session must hold as its target while that symbol's window is on its way. */
  readonly expectedSymbol: string;
  /** The metadata the pick carries; undefined on the path a portfolio row takes. */
  readonly expectedMetadata: BrokerSymbol | undefined;
}

const PICK_CASES: readonly PickCase[] = [
  {
    name: 'a broker symbol with the metadata a portfolio row carries',
    pick: (session) => session.actions.chooseSymbol(PICKED_METADATA),
    expectedSymbol: PICKED_SYMBOL,
    expectedMetadata: PICKED_METADATA,
  },
  {
    name: 'a symbol name with spaces around it',
    pick: (session) => session.actions.chooseSymbolByName(`  ${PICKED_SYMBOL}  `),
    expectedSymbol: PICKED_SYMBOL,
    expectedMetadata: undefined,
  },
];

test('the session exposes every store, ref and action a chart effect binds to', () => {
  const rig = createRig(true);

  expect(Object.keys(rig.session).sort()).toEqual(SESSION_KEYS);
  expect(Object.keys(rig.session.actions).sort()).toEqual(['chooseSymbol', 'chooseSymbolByName', 'requestInterval']);
});

test('a symbol pick clears the chart error and opens a history wait of its own', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(FROZEN_NOW_MS);
  const rig = createRig(true);
  rig.session.setChartError(HISTORY_FAILURE_MESSAGE);
  rig.session.setHistoryUnavailable({ symbol: SHOWN_SYMBOL, timeframe: SHOWN_TIMEFRAME });
  rig.session.setHistoryWaitStartedAtMs(1);

  const pick = rig.session.actions.chooseSymbol(PICKED_METADATA);
  const picked = rig.stores.market.getState();

  expect(picked.chartError).toBeUndefined();
  expect(picked.historyUnavailable).toBeUndefined();
  expect(picked.historyWaitStartedAtMs).toBe(FROZEN_NOW_MS);
  expect(picked.historyWaitSymbol).toBe(PICKED_SYMBOL);

  await handOver();
  rig.gates[0].land();
  await pick;
});

test('each pick takes the next request generation, so a late answer of an older one can be told apart', async () => {
  const rig = createRig(true);
  rig.session.setSnapshot(shownSnapshot());
  expect(rig.session.requestGeneration.current).toBe(0);

  const firstPick = rig.session.actions.chooseSymbol(PICKED_METADATA);
  expect(rig.session.requestGeneration.current).toBe(1);
  const secondPick = rig.session.actions.chooseSymbol(LATER_METADATA);
  expect(rig.session.requestGeneration.current).toBe(2);

  await handOver();
  rig.gates[0].land();
  await Promise.all([firstPick, secondPick]);
});

for (const tickCase of TICK_READ_CASES) {
  test(`a symbol pick stops the tick read of the symbol left behind when ${tickCase.name}`, async () => {
    const rig = createRig(true);
    const stopped = { count: 0 };
    rig.session.setSnapshot(shownSnapshot());
    rig.session.requestedTickIntervalRef.current = tickCase.owedInterval;
    if (tickCase.readInstalled) {
      rig.session.tickBarsRef.current = createTickRead(rig.session, stopped);
    }

    const pick = rig.session.actions.chooseSymbol(PICKED_METADATA);

    expect(stopped.count, tickCase.name).toBe(tickCase.expectedStops);
    expect(rig.stores.market.getState().tickPickPending).toBe(tickCase.owedInterval !== null);
    expect(rig.session.targetSymbol.current).toBe(PICKED_SYMBOL);

    await handOver();
    rig.gates[0].land();
    await pick;
  });
}

for (const timeframeCase of TIMEFRAME_CASES) {
  test(`a symbol pick asks the bridge for ${timeframeCase.name}`, async () => {
    const rig = createRig(true);
    rig.session.setSnapshot(marketSnapshotOf({ symbol: SHOWN_SYMBOL, timeframe: timeframeCase.snapshotTimeframe }));
    rig.session.loadingTimeframeRef.current = timeframeCase.loadingTimeframe;

    const pick = rig.session.actions.chooseSymbol(PICKED_METADATA);
    await handOver();

    expect(rig.gates[0].window, timeframeCase.name).toEqual({
      symbol: PICKED_SYMBOL,
      timeframe: timeframeCase.expectedTimeframe,
      bars: INITIAL_HISTORY_BARS,
    });

    rig.gates[0].land();
    await pick;
  });
}

test('a pick whose history request could not be sent reports it and ends the wait it opened', async () => {
  const rig = createRig(true);
  rig.session.setSnapshot(shownSnapshot());
  rig.session.requestedTickIntervalRef.current = 'T10';

  const pick = rig.session.actions.chooseSymbol(PICKED_METADATA);
  const picking = rig.stores.market.getState();
  expect(picking.instrument).toBe(PICKED_METADATA);
  expect(picking.symbolLoading).toBe(true);
  expect(picking.tickPickPending).toBe(true);

  await handOver();
  rig.gates[0].refuse();
  await pick;

  const failed = rig.stores.market.getState();
  expect(failed.chartError).toBe(HISTORY_FAILURE_MESSAGE);
  expect(failed.instrument).toBeUndefined();
  expect(failed.symbolLoading).toBe(false);
  expect(failed.tickPickPending).toBe(false);
  expect(failed.historyWaitStartedAtMs).toBeUndefined();
  // The wait keeps the symbol it asked for, so a tick chart still knows whose ticks it waits on.
  expect(failed.historyWaitSymbol).toBe(PICKED_SYMBOL);
  expect(rig.session.pendingMetadata.current).toBeUndefined();
  expect(rig.session.targetSymbol.current).toBeUndefined();
});

test('a failed name pick leaves the instrument metadata another source published meanwhile', async () => {
  const rig = createRig(true);
  rig.session.setSnapshot(shownSnapshot());

  const pick = rig.session.actions.chooseSymbolByName(PICKED_SYMBOL);
  expect(rig.stores.market.getState().instrument).toBeUndefined();
  // The bridge publishes the picked symbol's metadata while that symbol's window is still on its way.
  rig.session.setInstrument(PICKED_METADATA);

  await handOver();
  rig.gates[0].refuse();
  await pick;

  expect(rig.session.pendingMetadata.current).toBeUndefined();
  expect(rig.session.targetSymbol.current).toBeUndefined();
  expect(rig.stores.market.getState().instrument).toBe(PICKED_METADATA);
});

test('a failed history of a superseded pick leaves the newer pick waiting', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(FROZEN_NOW_MS);
  const rig = createRig(true);
  rig.session.setSnapshot(shownSnapshot());

  const stalePick = rig.session.actions.chooseSymbol(PICKED_METADATA);
  await handOver();
  const freshPick = rig.session.actions.chooseSymbol(LATER_METADATA);
  await handOver();
  expect(rig.gates.map((gate) => gate.window.symbol)).toEqual([PICKED_SYMBOL, LATER_SYMBOL]);

  rig.gates[0].refuse();
  await stalePick;

  const waiting = rig.stores.market.getState();
  expect(waiting.chartError).toBeUndefined();
  expect(waiting.symbolLoading).toBe(true);
  expect(waiting.historyWaitStartedAtMs).toBe(FROZEN_NOW_MS);
  expect(waiting.historyWaitSymbol).toBe(LATER_SYMBOL);
  expect(rig.session.targetSymbol.current).toBe(LATER_SYMBOL);
  expect(rig.session.pendingMetadata.current).toBe(LATER_METADATA);

  rig.gates[1].land();
  await freshPick;
});

for (const namePick of NAME_PICK_CASES) {
  test(`choosing ${namePick.name} by name asks for a window only when the user may pick it`, async () => {
    const rig = createRig(true);
    rig.session.setSnapshot(shownSnapshot());
    rig.session.targetSymbol.current = namePick.targetSymbol;
    if (namePick.emptySavedChart) {
      rig.session.setUnservedSavedChart({ symbol: SHOWN_SYMBOL, timeframe: 'M30' });
    }

    const pick = rig.session.actions.chooseSymbolByName(namePick.picked);
    await handOver();

    const asked = rig.gates.map((gate) => gate.window.symbol);
    expect(asked, namePick.name).toEqual(namePick.expectedPick === undefined ? [] : [namePick.expectedPick]);
    // An ignored pick asks for nothing and leaves the target it matched as the symbol the chart asked for.
    const targetAfterPick = namePick.expectedPick ?? namePick.targetSymbol;
    expect(rig.session.targetSymbol.current, namePick.name).toBe(targetAfterPick);
    expect(rig.session.requestGeneration.current, namePick.name).toBe(namePick.expectedPick === undefined ? 0 : 1);

    if (rig.gates.length > 0) {
      rig.gates[0].land();
    }
    await pick;
  });
}

test('a name pick while the bridge is disconnected asks for nothing', async () => {
  const rig = createRig(false);
  rig.session.setSnapshot(shownSnapshot());

  await rig.session.actions.chooseSymbolByName(PICKED_SYMBOL);

  expect(rig.session.targetSymbol.current).toBeUndefined();
  expect(rig.session.requestGeneration.current).toBe(0);
  expect(rig.gates).toHaveLength(0);
});

for (const pickCase of PICK_CASES) {
  test(`choosing ${pickCase.name} picks that symbol and asks for its history window`, async () => {
    const rig = createRig(true);
    rig.session.setSnapshot(shownSnapshot());

    const pick = pickCase.pick(rig.session);
    expect(rig.session.targetSymbol.current, pickCase.name).toBe(pickCase.expectedSymbol);
    expect(rig.session.pendingMetadata.current, pickCase.name).toBe(pickCase.expectedMetadata);
    expect(rig.session.requestGeneration.current, pickCase.name).toBe(1);
    expect(rig.stores.market.getState().instrument, pickCase.name).toBe(pickCase.expectedMetadata);

    await handOver();
    expect(rig.gates[0].window, pickCase.name).toEqual({
      symbol: pickCase.expectedSymbol,
      timeframe: SHOWN_TIMEFRAME,
      bars: INITIAL_HISTORY_BARS,
    });

    rig.gates[0].land();
    await pick;
  });
}
