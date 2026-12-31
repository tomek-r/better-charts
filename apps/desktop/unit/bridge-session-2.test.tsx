// @vitest-environment jsdom
// Every module states its own imports, so this block is a deliberately independent copy.
// jscpd:ignore-start
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createBridgeSession, type BridgeSession } from '../src/features/bridge/bridgeSession';
import { createSharedBridgeStores } from '../src/features/bridge/bridgeSessionStores';
import { createBridgeStartup } from '../src/features/bridge/bridgeStartup';
import type { ChartTickBars } from '../src/features/bridge/market/chartTickBars';
import type { Mt5DataAdapter } from '../src/features/chart/engine/bars/mt5DataAdapter';
import { createChartWorkspace } from '../src/features/chart/workspace/chartWorkspace';
import type { AccountSnapshot, BrokerSymbol, MarketSnapshot, QuoteSnapshot } from '../src/shared/bridge/types';
import { accountOf, brokerSymbolOf, marketSnapshotOf, quoteOf } from './helpers/tradingData';
// jscpd:ignore-end

/** The clock the history wait starts at, frozen so its start reads exactly. */
const TEST_NOW = 1_700_000_000_000;

/** The identity of the account the stores hold, which the session files its user picks under. */
const ACCOUNT_KEY = '50123456@Broker-Demo';

/** The account the session holds while its user picks symbols and intervals. */
const ACCOUNT: AccountSnapshot = accountOf({
  accountLogin: '50123456',
  brokerServer: 'Broker-Demo',
  currencyDigits: undefined,
});

/** The quote the symbol left on the chart carried, which a pick drops. */
const STALE_QUOTE: QuoteSnapshot = quoteOf('EURUSD', '1.0850', '1.0852', {
  timeMs: TEST_NOW,
  last: '1.0851',
  volume: 10,
  volumeReal: '0',
});

/** The broker metadata the bridge delivers for `symbol`. */
function brokerSymbol(symbol: string): BrokerSymbol {
  return brokerSymbolOf({
    symbol,
    description: `${symbol} of the test broker`,
    digits: 2,
    tickSize: '0.01',
    pointSize: '0.01',
    contractSize: '1',
    volumeMax: '100',
    fillingMode: 0,
    orderMode: 0,
    tradeExecution: 0,
    tradeMode: 0,
    tickValueProfit: undefined,
    tickValueLoss: undefined,
    tickValueCurrency: undefined,
  });
}

/** One history request the session sent the adapter, as the bridge receives it. */
interface HistoryAsk {
  readonly symbol: string;
  readonly timeframe: string;
  readonly bars: number;
}

/** How one history request answers: accepted at once, or held until the test settles it. */
type HistoryAnswer = () => Promise<void>;

/**
 * The adapter stand-in, with its audit trail: the asks the session made and the answers the
 * next requests receive, oldest first. A request the desk has no answer for is accepted at once.
 */
interface HistoryDesk {
  readonly asks: HistoryAsk[];
  readonly answers: HistoryAnswer[];
}

function historyAdapter(desk: HistoryDesk): Mt5DataAdapter {
  return {
    requestHistory: (symbol: string, timeframe: string, bars: number) => {
      desk.asks.push({ symbol, timeframe, bars });
      return (desk.answers.shift() ?? (() => Promise.resolve()))();
    },
  } as unknown as Mt5DataAdapter;
}

/** A history request in flight that the test settles, as the bridge accepts or refuses it. */
interface HeldHistory {
  readonly answer: HistoryAnswer;
  release(outcome: 'accepted' | 'refused'): void;
}

function heldHistory(): HeldHistory {
  let settle: (outcome: 'accepted' | 'refused') => void = () => undefined;
  const answered = new Promise<void>((resolve, reject) => {
    settle = (outcome) => {
      if (outcome === 'accepted') {
        resolve();
      } else {
        reject(new Error('history request refused'));
      }
    };
  });
  return { answer: () => answered, release: (outcome) => settle(outcome) };
}

/** The tick bar source a bridge run installs, recording the reads the session drives it into. */
interface TickBarsLog {
  /** The reads `show` started, oldest first, each written `symbol interval`. */
  readonly shown: string[];
  /** How many reads `stop` dropped. */
  stops: number;
  /** The read on screen, which `isShowing` answers for; undefined while it drew none. */
  showing: string | undefined;
}

function tickBarsSource(log: TickBarsLog): ChartTickBars {
  return {
    show: (symbol: string, interval: string) => {
      log.shown.push(`${symbol} ${interval}`);
      log.showing = `${symbol} ${interval}`;
    },
    stop: () => {
      log.stops += 1;
      log.showing = undefined;
    },
    isShowing: (symbol: string, interval: string) => log.showing === `${symbol} ${interval}`,
  } as unknown as ChartTickBars;
}

interface RigOptions {
  /** False starts the session on a disconnected bridge; connected by default. */
  connected?: boolean;
  /** The symbol the market snapshot holds before the pick. */
  symbol?: string;
  /** The timeframe the market snapshot holds before the pick. */
  timeframe?: string;
  /** False leaves the tick bar source uninstalled, as it is before the bridge run starts. */
  withTickBars?: boolean;
}

interface BridgeRig {
  readonly session: BridgeSession;
  readonly desk: HistoryDesk;
  readonly tickBars: TickBarsLog;
}

/** A session over a recorded adapter, the account above, and the market `options` names. */
function createRig(options: RigOptions = {}): BridgeRig {
  const workspace = createChartWorkspace();
  const desk: HistoryDesk = { asks: [], answers: [] };
  workspace.adapterRef.current = historyAdapter(desk);
  const session = createBridgeSession({
    shared: { stores: createSharedBridgeStores(), startup: createBridgeStartup() },
    workspace,
  });
  const tickBars: TickBarsLog = { shown: [], stops: 0, showing: undefined };
  if (options.withTickBars ?? true) {
    session.tickBarsRef.current = tickBarsSource(tickBars);
  }
  session.setAccount(ACCOUNT);
  session.setStatus({ state: options.connected === false ? 'disconnected' : 'connected' });
  const snapshot: MarketSnapshot = marketSnapshotOf({
    symbol: options.symbol ?? 'EURUSD',
    timeframe: options.timeframe ?? 'M1',
  });
  session.setSnapshot(snapshot);
  return { session, desk, tickBars };
}

/** Picks `timeframe` on the session and returns the history asks the bridge received. */
async function historyAsksOfIntervalPick(rig: BridgeRig, timeframe: string): Promise<HistoryAsk[]> {
  await rig.session.actions.requestInterval(timeframe);
  return rig.desk.asks;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(TEST_NOW);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

test('a repeated pick of the MT5 timeframe whose bars are shown requests nothing', async () => {
  const rig = createRig({ timeframe: 'M5' });

  await rig.session.actions.requestInterval('M5');

  expect(rig.desk.asks).toEqual([]);
  expect(rig.session.requestGeneration.current).toBe(0);
  expect(rig.session.loadingTimeframeRef.current).toBeUndefined();
  expect(rig.session.selection.hasUserPicked(ACCOUNT_KEY, 'EURUSD')).toBe(false);
  expect(rig.tickBars.stops).toBe(0);
  const market = rig.session.stores.market.getState();
  expect(market.loadingTimeframe).toBeUndefined();
  expect(market.historyWaitStartedAtMs).toBeUndefined();
  expect(market.chartError).toBeUndefined();
});

test('an MT5 pick while a tick interval is owed clears it and requests its own series', async () => {
  const rig = createRig({ timeframe: 'M5' });
  rig.session.requestedTickIntervalRef.current = 'T10';

  expect(await historyAsksOfIntervalPick(rig, 'M5')).toEqual([{ symbol: 'EURUSD', timeframe: 'M5', bars: 300 }]);
  expect(rig.session.requestedTickIntervalRef.current).toBeNull();
  expect(rig.tickBars.stops).toBe(1);
  expect(rig.session.requestGeneration.current).toBe(1);
  expect(rig.session.loadingTimeframeRef.current).toBe('M5');
  expect(rig.session.selection.hasUserPicked(ACCOUNT_KEY, 'EURUSD')).toBe(true);
  const market = rig.session.stores.market.getState();
  expect(market.loadingTimeframe).toBe('M5');
  expect(market.historyWaitStartedAtMs).toBe(TEST_NOW);
  expect(market.historyWaitSymbol).toBe('EURUSD');
  expect(market.chartError).toBeUndefined();
});

test('an MT5 pick the snapshot holds no bar of still requests that interval', async () => {
  const rig = createRig({ timeframe: 'M1' });

  expect(await historyAsksOfIntervalPick(rig, 'M5')).toEqual([{ symbol: 'EURUSD', timeframe: 'M5', bars: 300 }]);
  expect(rig.session.loadingTimeframeRef.current).toBe('M5');
  expect(rig.session.stores.market.getState().loadingTimeframe).toBe('M5');
  expect(rig.session.selection.hasUserPicked(ACCOUNT_KEY, 'EURUSD')).toBe(true);
});

test('a pick of the timeframe already loading requests nothing', async () => {
  const rig = createRig({ timeframe: 'M1' });
  rig.session.loadingTimeframeRef.current = 'M5';

  await rig.session.actions.requestInterval('M5');

  expect(rig.desk.asks).toEqual([]);
  expect(rig.session.loadingTimeframeRef.current).toBe('M5');
  expect(rig.session.stores.market.getState().loadingTimeframe).toBeUndefined();
  expect(rig.session.requestGeneration.current).toBe(0);
  expect(rig.tickBars.stops).toBe(0);
  expect(rig.session.selection.hasUserPicked(ACCOUNT_KEY, 'EURUSD')).toBe(false);
});

test('a pick of another timeframe while one is loading requests the new one', async () => {
  const rig = createRig({ timeframe: 'M15' });
  rig.session.loadingTimeframeRef.current = 'M5';

  await rig.session.actions.requestInterval('M15');

  expect(rig.desk.asks).toEqual([{ symbol: 'EURUSD', timeframe: 'M15', bars: 300 }]);
  expect(rig.session.loadingTimeframeRef.current).toBe('M15');
  expect(rig.session.requestGeneration.current).toBe(1);
});

test('a tick-built pick shows its bars and requests no series', async () => {
  const rig = createRig({ timeframe: 'M15' });

  await rig.session.actions.requestInterval('T10');

  expect(rig.tickBars.shown).toEqual(['EURUSD T10']);
  expect(rig.session.requestedTickIntervalRef.current).toBe('T10');
  expect(rig.desk.asks).toEqual([]);
  expect(rig.session.requestGeneration.current).toBe(0);
  expect(rig.session.selection.hasUserPicked(ACCOUNT_KEY, 'EURUSD')).toBe(true);
  const market = rig.session.stores.market.getState();
  expect(market.loadingTimeframe).toBeUndefined();
  expect(market.historyWaitStartedAtMs).toBeUndefined();
});

test('a tick-built pick with no tick bar source still records the interval owed', async () => {
  const rig = createRig({ timeframe: 'M15', withTickBars: false });

  await expect(rig.session.actions.requestInterval('T10')).resolves.toBeUndefined();

  expect(rig.session.requestedTickIntervalRef.current).toBe('T10');
  expect(rig.desk.asks).toEqual([]);
  expect(rig.session.requestGeneration.current).toBe(0);
});

test('an MT5 pick with no tick bar source stops nothing and requests its series', async () => {
  const rig = createRig({ timeframe: 'M1', withTickBars: false });

  await expect(rig.session.actions.requestInterval('M5')).resolves.toBeUndefined();

  expect(rig.desk.asks).toEqual([{ symbol: 'EURUSD', timeframe: 'M5', bars: 300 }]);
  expect(rig.session.requestGeneration.current).toBe(1);
  expect(rig.session.loadingTimeframeRef.current).toBe('M5');
});

test('a refused history request clears the loading state and reports the failure', async () => {
  const rig = createRig({ timeframe: 'M1' });
  const held = heldHistory();
  rig.desk.answers.push(held.answer);

  const pick = rig.session.actions.requestInterval('M5');
  expect(rig.desk.asks).toHaveLength(1);
  expect(rig.session.stores.market.getState().historyWaitStartedAtMs).toBe(TEST_NOW);

  held.release('refused');
  await pick;

  const market = rig.session.stores.market.getState();
  expect(market.chartError).toBe('History request could not be sent.');
  expect(market.loadingTimeframe).toBeUndefined();
  expect(rig.session.loadingTimeframeRef.current).toBeUndefined();
  expect(market.historyWaitStartedAtMs).toBeUndefined();
  expect(market.historyWaitSymbol).toBe('EURUSD');
  expect(market.historyUnavailable).toBeUndefined();
  expect(rig.session.selection.hasUserPicked(ACCOUNT_KEY, 'EURUSD')).toBe(true);
});

test('a refused request of a superseded pick leaves the newer pick waiting', async () => {
  const rig = createRig({ timeframe: 'M1' });
  const older = heldHistory();
  const newer = heldHistory();
  rig.desk.answers.push(older.answer, newer.answer);

  const firstPick = rig.session.actions.requestInterval('M5');
  const secondPick = rig.session.actions.requestInterval('M15');
  older.release('refused');
  await firstPick;

  const whileWaiting = rig.session.stores.market.getState();
  expect(whileWaiting.chartError).toBeUndefined();
  expect(whileWaiting.loadingTimeframe).toBe('M15');
  expect(whileWaiting.historyWaitStartedAtMs).toBe(TEST_NOW);
  expect(rig.session.loadingTimeframeRef.current).toBe('M15');
  expect(rig.desk.asks.map((ask) => ask.timeframe)).toEqual(['M5', 'M15']);

  newer.release('accepted');
  await secondPick;
  expect(rig.session.stores.market.getState().chartError).toBeUndefined();
  expect(rig.session.loadingTimeframeRef.current).toBe('M15');
});

test('a symbol pick clears the quote and shows the picked instrument while no tick interval is shown', async () => {
  const rig = createRig({ timeframe: 'M5' });
  const left = brokerSymbol('EURUSD');
  const picked = brokerSymbol('NAS100');
  rig.session.setInstrument(left);
  rig.session.setQuote(STALE_QUOTE);

  await rig.session.actions.chooseSymbol(picked);

  expect(rig.desk.asks).toEqual([{ symbol: 'NAS100', timeframe: 'M5', bars: 300 }]);
  expect(rig.tickBars.stops).toBe(0);
  expect(rig.session.pendingMetadata.current).toBe(picked);
  expect(rig.session.targetSymbol.current).toBe('NAS100');
  expect(rig.session.requestGeneration.current).toBe(1);
  expect(rig.session.selection.hasUserPicked(ACCOUNT_KEY, 'NAS100')).toBe(true);
  const market = rig.session.stores.market.getState();
  expect(market.instrument).toBe(picked);
  expect(rig.session.stores.quote.getState().quote).toBeUndefined();
  expect(market.symbolLoading).toBe(true);
  expect(market.tickPickPending).toBe(false);
  expect(market.historyWaitStartedAtMs).toBe(TEST_NOW);
  expect(market.historyWaitSymbol).toBe('NAS100');
});

test('a symbol pick while a tick interval is shown stops its read and waits for the pick', async () => {
  const rig = createRig({ timeframe: 'T10' });
  rig.session.requestedTickIntervalRef.current = 'T10';
  rig.session.mt5TimeframeRef.current = 'H1';

  await rig.session.actions.chooseSymbol(brokerSymbol('NAS100'));

  expect(rig.tickBars.stops).toBe(1);
  expect(rig.desk.asks).toEqual([{ symbol: 'NAS100', timeframe: 'H1', bars: 1 }]);
  expect(rig.session.requestedTickIntervalRef.current).toBe('T10');
  const market = rig.session.stores.market.getState();
  expect(market.tickPickPending).toBe(true);
  expect(market.symbolLoading).toBe(true);
  expect(market.historyWaitSymbol).toBe('NAS100');
});

test('a symbol pick while the bridge is disconnected changes nothing', async () => {
  const rig = createRig({ connected: false, timeframe: 'M5' });
  const held = brokerSymbol('EURUSD');
  rig.session.setInstrument(held);
  rig.session.setQuote(STALE_QUOTE);

  await rig.session.actions.chooseSymbol(brokerSymbol('NAS100'));

  expect(rig.desk.asks).toEqual([]);
  expect(rig.session.targetSymbol.current).toBeUndefined();
  expect(rig.session.pendingMetadata.current).toBeUndefined();
  expect(rig.session.requestGeneration.current).toBe(0);
  expect(rig.session.selection.hasUserPicked(ACCOUNT_KEY, 'NAS100')).toBe(false);
  const market = rig.session.stores.market.getState();
  expect(market.instrument).toBe(held);
  expect(rig.session.stores.quote.getState().quote).toBe(STALE_QUOTE);
  expect(market.symbolLoading).toBe(false);
  expect(market.tickPickPending).toBe(false);
  expect(market.historyWaitStartedAtMs).toBeUndefined();
});
