// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createBridgeSession, type BridgeSession } from '../src/features/bridge/bridgeSession';
import { createBridgeStartup } from '../src/features/bridge/bridgeStartup';
import { createSharedBridgeStores } from '../src/features/bridge/bridgeSessionStores';
import type { SelectionStorage } from '../src/features/bridge/lastChartSelection/chartSelectionRecord';
import type { ChartTickBars } from '../src/features/bridge/market/chartTickBars';
import { Mt5DataAdapter, type HistoryTransport } from '../src/features/chart/engine/bars/mt5DataAdapter';
import { createChartWorkspace } from '../src/features/chart/workspace/chartWorkspace';
import type { BridgeState } from '../src/shared/bridge/types';

/** The symbol every case charts. */
const SYMBOL = 'EURUSD';
/** An MT5 timeframe: picking it draws candles rather than reading ticks. */
const MT5_TIMEFRAME = 'M15';
/** A tick-built interval: its bars are read from the chart symbol's own ticks, never from a series. */
const TICK_INTERVAL = 'T10';

/** One history request the session's adapter sent. */
interface SentHistory {
  readonly symbol: string;
  readonly timeframe: string;
  readonly bars: number;
}

/** One interval the tick source was asked to show. */
interface ShownInterval {
  readonly symbol: string;
  readonly interval: string;
}

interface SessionRig {
  readonly session: BridgeSession;
  /** The history requests the adapter sent, oldest first. */
  readonly sent: SentHistory[];
}

/** A session on this storage reads and writes no window of its own. */
const NO_SAVED_SELECTIONS: SelectionStorage = { load: () => undefined, save: () => undefined };

/** Records every history request the session sends, and answers it as the host would. */
function recordingTransport(sent: SentHistory[]): HistoryTransport {
  return {
    requestHistory: (request) => {
      sent.push({ symbol: request.symbol, timeframe: request.timeframe, bars: request.bars });
      return Promise.resolve();
    },
    requestHistoryPage: () => Promise.resolve(),
  };
}

/** A session on a chart workspace of its own, with an adapter that records the history it asks for. */
function createSessionRig(): SessionRig {
  const sent: SentHistory[] = [];
  const workspace = createChartWorkspace();
  workspace.adapterRef.current = new Mt5DataAdapter(recordingTransport(sent));
  const session = createBridgeSession({
    shared: { stores: createSharedBridgeStores(), startup: createBridgeStartup() },
    workspace,
    selectionStorage: NO_SAVED_SELECTIONS,
  });
  return { session, sent };
}

beforeEach(() => {
  // The adapter starts a history deadline per request; no case waits for one to expire.
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

/** One ref of a session, with the object it starts as. */
type RefExpectation = readonly [field: keyof BridgeSession, expected: unknown];

/** What every ref of a fresh session holds, before any bridge event or pick has reached it. */
const INITIAL_REFS: readonly RefExpectation[] = [
  ['pendingMetadata', { current: undefined }],
  ['dataKeyRef', { current: '' }],
  ['latestCandleRef', { current: undefined }],
  ['currentSymbol', { current: undefined }],
  ['currentTimeframe', { current: undefined }],
  ['loadingTimeframeRef', { current: undefined }],
  ['mounted', { current: false }],
  ['targetSymbol', { current: undefined }],
  // The timeframe `config/timeframes.json` defaults to, which a symbol switch asks for while a tick
  // interval is shown.
  ['mt5TimeframeRef', { current: 'M1' }],
  ['tickBarsRef', { current: null }],
  ['chartPriceBasisRef', { current: null }],
];

test('a fresh session holds each ref at the value its listeners read before any event', () => {
  const { session } = createSessionRig();

  for (const [name, expected] of INITIAL_REFS) {
    expect(session[name], name).toStrictEqual(expected);
  }
});

/** A pick the session must ignore: no symbol to read yet, or no connection to read it on. */
const IGNORED_INTERVAL_CASES: readonly {
  readonly name: string;
  readonly state: BridgeState;
  readonly symbol: string | undefined;
}[] = [
  { name: 'no symbol has been picked yet', state: 'connected', symbol: undefined },
  { name: 'the bridge is not connected', state: 'disconnected', symbol: SYMBOL },
];

for (const ignored of IGNORED_INTERVAL_CASES) {
  test(`requestInterval ignores an MT5 pick when ${ignored.name}`, async () => {
    const { session, sent } = createSessionRig();
    session.setStatus({ state: ignored.state });
    if (ignored.symbol !== undefined) {
      session.setSnapshot({ symbol: ignored.symbol, complete: false, candles: [] });
    }

    await session.actions.requestInterval(MT5_TIMEFRAME);

    const market = session.stores.market.getState();
    expect(session.requestGeneration.current, 'request generation').toBe(0);
    expect(session.loadingTimeframeRef.current, 'loading timeframe ref').toBeUndefined();
    expect(market.loadingTimeframe, 'loading timeframe').toBeUndefined();
    expect(market.chartError, 'chart error').toBeUndefined();
    expect(sent, 'history requests').toEqual([]);
  });
}

/** A tick source answering whether it already shows the pick, recording the shows it is asked for. */
function tickBarsSource(shows: ShownInterval[], showing: boolean): ChartTickBars {
  return {
    isShowing: () => showing,
    show: (symbol: string, interval: string) => {
      shows.push({ symbol, interval });
    },
  } as unknown as ChartTickBars;
}

/** A tick pick the source already shows is ignored; a pick it does not show starts its read. */
const TICK_PICK_CASES: readonly {
  readonly name: string;
  readonly showing: boolean;
  readonly expectedShows: readonly ShownInterval[];
}[] = [
  { name: 'one the tick source already shows is ignored', showing: true, expectedShows: [] },
  {
    name: 'one the tick source does not show starts its read',
    showing: false,
    expectedShows: [{ symbol: SYMBOL, interval: TICK_INTERVAL }],
  },
];

for (const pick of TICK_PICK_CASES) {
  test(`requestInterval with a tick interval: ${pick.name}`, async () => {
    const { session } = createSessionRig();
    const shows: ShownInterval[] = [];
    session.setStatus({ state: 'connected' });
    session.setSnapshot({ symbol: SYMBOL, complete: false, candles: [] });
    session.requestedTickIntervalRef.current = TICK_INTERVAL;
    session.tickBarsRef.current = tickBarsSource(shows, pick.showing);

    await session.actions.requestInterval(TICK_INTERVAL);

    expect(shows, 'shows asked of the tick source').toEqual(pick.expectedShows);
  });
}
