// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { BridgeSession } from '../src/features/bridge/bridgeSession';
import type { LastChartSelection } from '../src/features/bridge/lastChartSelection/lastChartSelection';
import { Mt5DataAdapter } from '../src/features/chart/engine/bars/mt5DataAdapter';
import { INITIAL_HISTORY_BARS, INITIAL_HISTORY_SYNC_TIMEOUT_MS } from '../src/shared/bridge/config';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';
import {
  type HistoryAsk,
  mountSavedWindowRig,
  SAVED_ACCOUNT,
  expectRestoreAbandoned,
  SAVED_ACCOUNT_KEY,
  type SavedAccount,
  type SavedWindowRig,
} from './helpers/savedWindowRestoreRig';

/** Another account of the same broker, whose saved window lives beside the first one's. */
const OTHER_ACCOUNT: SavedAccount = { accountLogin: '50123457', brokerServer: 'Broker-Demo' };
const OTHER_ACCOUNT_KEY = '50123457@Broker-Demo';

/** The instant every case starts on, so the pace a retry waits is exact. */
const START_MS = 1_700_000_000_000;

/** The windows a case stores and the sessions show. */
const SAVED: LastChartSelection = { symbol: 'EURUSD', timeframe: 'M5' };
const SAVED_M1: LastChartSelection = { symbol: 'EURUSD', timeframe: 'M1' };
const TICK_SAVED: LastChartSelection = { symbol: 'EURUSD', timeframe: 'T10' };
const START_WINDOW: LastChartSelection = { symbol: 'GBPUSD', timeframe: 'M1' };

/** What the bridge is asked for those windows: the pane default, and the one bar of a tick-built chart. */
const SAVED_ASK: HistoryAsk = { symbol: 'EURUSD', timeframe: 'M5', bars: INITIAL_HISTORY_BARS };
const SAVED_M1_ASK: HistoryAsk = { symbol: 'EURUSD', timeframe: 'M1', bars: INITIAL_HISTORY_BARS };
const TICK_ASK: HistoryAsk = { symbol: 'EURUSD', timeframe: 'M1', bars: 1 };
const START_ASK: HistoryAsk = { symbol: 'GBPUSD', timeframe: 'M1', bars: INITIAL_HISTORY_BARS };

type RestoreRig = SavedWindowRig;

/** The host of the case that runs now, taken down after it however the case ends. */
let liveHost: TauriHost | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START_MS);
});

afterEach(() => {
  liveHost?.restore();
  liveHost = undefined;
  vi.useRealTimers();
});

/** Mounts one restore the way the market effect does: a real session, an adapter and the stored windows. */
function mountRestore(host: TauriHost, stored: Record<string, LastChartSelection>): RestoreRig {
  return mountSavedWindowRig({
    host,
    stored,
    supportedTimeframes: undefined,
    createAdapter: (asks) =>
      new Mt5DataAdapter({
        requestHistory: (ask) => {
          asks.push(ask);
          return Promise.resolve();
        },
        requestHistoryPage: () => Promise.resolve(),
      }),
  });
}

/** Mounts a restore of the saved account on `host` and runs it until the window it saved is asked for. */
async function restoreSavedWindowOn(host: TauriHost): Promise<RestoreRig> {
  const rig = mountRestore(host, { [SAVED_ACCOUNT_KEY]: SAVED });
  await rig.restore.restoreForAccount();
  await drain();
  return rig;
}

/** A host that answers `search_symbols` with `listedSymbols` and holds no saved bars for any window. */
function hostListing(listedSymbols: readonly string[]): TauriHost {
  const host: TauriHost = createTauriHost({
    load_cached_bars: () => [],
    search_symbols: (payload) => {
      void host.emit('symbol-search-result', {
        query: payload.query,
        symbols: listedSymbols.map((symbol) => ({ symbol })),
      });
      return undefined;
    },
  });
  liveHost = host;
  return host;
}

/** A host that records the search commands and answers them only when the case emits the result. */
function hostAwaitingSearch(): TauriHost {
  liveHost = createTauriHost({ load_cached_bars: () => [], search_symbols: () => undefined });
  return liveHost;
}

/** How many times the restore asked the broker for a symbol, which is once per window it tried to open. */
function searches(host: TauriHost): number {
  return host.calls.filter((call) => call.command === 'search_symbols').length;
}

/** Lets the promise chain a settled ask resumes on run to its end. */
async function drain(turns = 32): Promise<void> {
  for (let turn = 0; turn < turns; turn += 1) {
    await Promise.resolve();
  }
}

/** Moves the clock forward and lets every timer it fired run its promise chain to the end. */
async function advance(ms: number): Promise<void> {
  vi.advanceTimersByTime(ms);
  await drain();
}

/** Leaves the chart refs on `shown`, or on nothing, as the host's own reset and reopen leave them. */
function showOnChart(session: BridgeSession, shown: LastChartSelection | undefined): void {
  session.currentSymbol.current = shown?.symbol;
  session.currentTimeframe.current = shown?.timeframe;
  session.requestedTickIntervalRef.current = null;
}

/** Resets the session that showed `live`: the tick interval it read, else the window its chart drew. */
function resetAfterLive(rig: RestoreRig, live: LastChartSelection, tickInterval: boolean): void {
  rig.session.currentSymbol.current = live.symbol;
  rig.session.currentTimeframe.current = tickInterval ? undefined : live.timeframe;
  rig.session.requestedTickIntervalRef.current = tickInterval ? live.timeframe : null;
  rig.restore.resetForSession('connected', true);
  showOnChart(rig.session, undefined);
}

test('the first connected moment asks the bridge for the account saved window', async () => {
  const host = hostListing(['EURUSD']);
  const rig = await restoreSavedWindowOn(host);

  expect(rig.asks).toEqual([SAVED_ASK]);
  expect(rig.session.targetSymbol.current).toBe('EURUSD');
  expect(rig.session.loadingTimeframeRef.current).toBe('M5');
  expect(rig.session.requestedTickIntervalRef.current).toBeNull();
  const market = rig.session.stores.market.getState();
  expect(market.loadingTimeframe).toBe('M5');
  expect(market.symbolLoading).toBe(true);
  expect(market.tickPickPending).toBe(false);
  expect(market.historyWaitStartedAtMs).toBe(START_MS);
  expect(market.historyWaitSymbol).toBe('EURUSD');
  expect(market.retriedSavedSymbol).toBeUndefined();
  // The watch the ask left names the series the bridge answers the window on.
  expect(rig.restore.onWindowFailed('EURUSD', 'M5')).toBe(true);
  expect(rig.session.stores.market.getState().retriedSavedSymbol).toBe('EURUSD');
});

test('a failure names no saved window while the session watches none', () => {
  const rig = mountRestore(hostListing(['EURUSD']), {});

  expect(rig.restore.onWindowFailed('EURUSD', 'M5')).toBe(false);
});

test('a failed saved window is asked for again one sync deadline after its last ask', async () => {
  const host = hostListing(['EURUSD']);
  const rig = await restoreSavedWindowOn(host);
  expect(rig.asks).toEqual([SAVED_ASK]);

  // Four seconds later the watch's pace has three quarters of its deadline left to count.
  await advance(4_000);
  expect(rig.restore.onWindowFailed('EURUSD', 'M5')).toBe(true);

  await advance(INITIAL_HISTORY_SYNC_TIMEOUT_MS - 4_000 - 1);
  expect(searches(host)).toBe(1);
  await advance(1);
  expect(searches(host)).toBe(2);
});

/** One next session whose restore must decide whether the host reopens the saved window itself. */
interface ReopenCase {
  readonly name: string;
  /** The window the live session showed: the tick interval it read, else its chart's window. */
  readonly live: LastChartSelection;
  readonly liveIsTickInterval: boolean;
  readonly stored: Record<string, LastChartSelection>;
  /** The account connected when the next session's restore runs. */
  readonly account: SavedAccount;
  /** What the chart shows again when the restore runs. */
  readonly shown: LastChartSelection | undefined;
  /** The windows the restore asks the bridge for; the host reopening it asks for none. */
  readonly asks: readonly HistoryAsk[];
}

const REOPEN_CASES: readonly ReopenCase[] = [
  {
    name: 'a tick-built window with the chart cleared',
    live: TICK_SAVED,
    liveIsTickInterval: true,
    stored: { [SAVED_ACCOUNT_KEY]: TICK_SAVED },
    account: SAVED_ACCOUNT,
    shown: undefined,
    asks: [],
  },
  {
    name: 'an MT5 window with the chart cleared',
    live: SAVED,
    liveIsTickInterval: false,
    stored: { [SAVED_ACCOUNT_KEY]: SAVED },
    account: SAVED_ACCOUNT,
    shown: undefined,
    asks: [],
  },
  {
    name: 'a tick-built window whose symbol shows an MT5 timeframe',
    live: TICK_SAVED,
    liveIsTickInterval: true,
    stored: { [SAVED_ACCOUNT_KEY]: TICK_SAVED },
    account: SAVED_ACCOUNT,
    shown: SAVED_M1,
    asks: [],
  },
  {
    name: 'a window whose symbol shows another symbol',
    live: SAVED,
    liveIsTickInterval: false,
    stored: { [SAVED_ACCOUNT_KEY]: SAVED },
    account: SAVED_ACCOUNT,
    shown: START_WINDOW,
    asks: [SAVED_ASK],
  },
  {
    name: 'an MT5 window whose symbol shows another timeframe',
    live: SAVED,
    liveIsTickInterval: false,
    stored: { [SAVED_ACCOUNT_KEY]: SAVED },
    account: SAVED_ACCOUNT,
    shown: SAVED_M1,
    asks: [SAVED_ASK],
  },
  {
    name: 'a tick-built window whose symbol shows another symbol',
    live: TICK_SAVED,
    liveIsTickInterval: true,
    stored: { [SAVED_ACCOUNT_KEY]: TICK_SAVED },
    account: SAVED_ACCOUNT,
    shown: START_WINDOW,
    asks: [TICK_ASK],
  },
  {
    name: 'a window the live session did not show',
    live: SAVED,
    liveIsTickInterval: false,
    stored: { [SAVED_ACCOUNT_KEY]: SAVED_M1 },
    account: SAVED_ACCOUNT,
    shown: undefined,
    asks: [SAVED_M1_ASK],
  },
  {
    name: 'a window whose timeframe the live session showed for another symbol',
    live: { ...SAVED, symbol: 'GBPUSD' },
    liveIsTickInterval: false,
    stored: { [SAVED_ACCOUNT_KEY]: SAVED },
    account: SAVED_ACCOUNT,
    shown: undefined,
    asks: [SAVED_ASK],
  },
  {
    name: 'a window another account saved',
    live: SAVED,
    liveIsTickInterval: false,
    stored: { [OTHER_ACCOUNT_KEY]: SAVED },
    account: OTHER_ACCOUNT,
    shown: undefined,
    asks: [SAVED_ASK],
  },
];

/** Resets the session that showed the case's live window and restores the next session on its account. */
async function restoreAfterReset(reopenCase: ReopenCase): Promise<RestoreRig> {
  const rig = mountRestore(hostListing(['EURUSD']), reopenCase.stored);
  resetAfterLive(rig, reopenCase.live, reopenCase.liveIsTickInterval);
  showOnChart(rig.session, reopenCase.shown);
  rig.state.connectedAccount = reopenCase.account;
  await rig.restore.restoreForAccount();
  await drain();
  return rig;
}

for (const reopenCase of REOPEN_CASES) {
  test(`the next session reopens the saved window itself: ${reopenCase.name}`, async () => {
    const rig = await restoreAfterReset(reopenCase);

    expect(rig.asks, reopenCase.name).toEqual(reopenCase.asks);
    // One broker search stands before each ask, and the host reopens the window without one.
    expect(searches(rig.host), reopenCase.name).toBe(reopenCase.asks.length);
  });
}

test('a window the host reopens is watched on the series the bridge answers it on', async () => {
  const host = hostListing(['EURUSD']);
  const rig = mountRestore(host, { [SAVED_ACCOUNT_KEY]: TICK_SAVED });
  resetAfterLive(rig, TICK_SAVED, true);

  await rig.restore.restoreForAccount();
  expect(rig.asks).toEqual([]);
  // A tick-built window moves the bridge on its last MT5 timeframe, so no other series is its own.
  expect(rig.restore.onWindowFailed('GBPUSD', 'M1')).toBe(false);
  expect(rig.restore.onWindowFailed('EURUSD', 'M5')).toBe(false);
  expect(rig.restore.onWindowFailed('EURUSD', 'M1')).toBe(true);

  await advance(INITIAL_HISTORY_SYNC_TIMEOUT_MS);
  expect(rig.asks).toEqual([TICK_ASK]);
  expect(rig.session.requestedTickIntervalRef.current).toBe('T10');
  expect(rig.session.loadingTimeframeRef.current).toBeUndefined();
  expect(rig.session.stores.market.getState().tickPickPending).toBe(true);
});

test('a window another window preceded asks for the watched window at once', async () => {
  const host = hostListing(['EURUSD']);
  const rig = mountRestore(host, { [SAVED_ACCOUNT_KEY]: SAVED });
  resetAfterLive(rig, SAVED, false);
  await rig.restore.restoreForAccount();
  expect(rig.asks).toEqual([]);

  rig.restore.onWindowAccepted('GBPUSD', 'M5');
  await drain();
  expect(rig.asks).toEqual([SAVED_ASK]);

  // The watched series' own acceptance ends the retries and drops the watch.
  rig.restore.onWindowAccepted('EURUSD', 'M5');
  expect(rig.restore.onWindowFailed('EURUSD', 'M5')).toBe(false);
});

test('a listing answered after the restore ended opens no window', async () => {
  const host = hostAwaitingSearch();
  const rig = mountRestore(host, { [SAVED_ACCOUNT_KEY]: SAVED });

  const restoring = rig.restore.restoreForAccount();
  await drain();
  expect(searches(host)).toBe(1);
  rig.restore.dispose();
  await host.emit('symbol-search-result', { query: 'EURUSD', symbols: [{ symbol: 'EURUSD' }] });
  await restoring;
  await drain();

  expectRestoreAbandoned(rig);
});

/** One session whose saved symbol the broker's search either lists or answers with none. */
interface StartWindowCase {
  readonly name: string;
  readonly listed: readonly string[];
  /** The windows asked for: the saved one when it opened, else the session's own start window. */
  readonly asks: readonly HistoryAsk[];
  readonly retriedSavedSymbol: string | undefined;
  /** How many broker searches the case's retry pace adds to the one the start made. */
  readonly searchesAfterPace: number;
}

const START_WINDOW_CASES: readonly StartWindowCase[] = [
  {
    name: 'the saved symbol is not listed',
    listed: [],
    asks: [START_ASK],
    retriedSavedSymbol: 'EURUSD',
    searchesAfterPace: 2,
  },
  {
    name: 'the saved symbol is listed',
    listed: ['EURUSD'],
    asks: [SAVED_ASK],
    retriedSavedSymbol: undefined,
    searchesAfterPace: 1,
  },
];

for (const startCase of START_WINDOW_CASES) {
  test(`the session's own start window is asked for as the saved one settled: ${startCase.name}`, async () => {
    const rig = mountRestore(hostListing(startCase.listed), { [SAVED_ACCOUNT_KEY]: SAVED });

    await rig.restore.openStartWindow(rig.adapter, {
      shownWindow: START_WINDOW,
      account: SAVED_ACCOUNT,
      supportedTimeframes: undefined,
    });
    await drain();

    expect(rig.asks).toEqual(startCase.asks);
    expect(rig.session.stores.market.getState().retriedSavedSymbol).toBe(startCase.retriedSavedSymbol);
    // Only a symbol the broker did not list asks again on the retry pace.
    await advance(INITIAL_HISTORY_SYNC_TIMEOUT_MS);
    expect(searches(rig.host)).toBe(startCase.searchesAfterPace);
  });
}

/** One condition the scheduled retry asks under, broken before its timer fires. */
interface GuardCase {
  readonly name: string;
  breakCondition(rig: RestoreRig): void;
  /** Whether the retry then asks the bridge for the watched window again. */
  readonly asksAgain: boolean;
}

const GUARD_CASES: readonly GuardCase[] = [
  {
    name: 'nothing is broken',
    breakCondition: () => undefined,
    asksAgain: true,
  },
  {
    name: 'the run is disposed',
    breakCondition: (rig) => {
      rig.run.disposed = true;
    },
    asksAgain: false,
  },
  {
    name: 'the bridge is disconnected',
    breakCondition: (rig) => {
      rig.run.bridgeState = 'disconnected';
    },
    asksAgain: false,
  },
  {
    name: 'the chart has no adapter',
    breakCondition: (rig) => {
      rig.workspace.adapterRef.current = null;
    },
    asksAgain: false,
  },
  {
    name: 'no account is connected',
    breakCondition: (rig) => {
      rig.state.connectedAccount = undefined;
    },
    asksAgain: false,
  },
  {
    name: 'the watched window is on screen again',
    breakCondition: (rig) => {
      rig.session.currentSymbol.current = SAVED.symbol;
      rig.session.currentTimeframe.current = SAVED.timeframe;
    },
    asksAgain: false,
  },
];

for (const guardCase of GUARD_CASES) {
  test(`the retry asks for the watched window again: ${guardCase.name}`, async () => {
    const host = hostListing(['EURUSD']);
    const rig = mountRestore(host, { [SAVED_ACCOUNT_KEY]: SAVED });
    await rig.restore.restoreForAccount();
    await drain();
    expect(rig.restore.onWindowFailed('EURUSD', 'M5')).toBe(true);
    guardCase.breakCondition(rig);

    await advance(INITIAL_HISTORY_SYNC_TIMEOUT_MS);

    expect(searches(host)).toBe(guardCase.asksAgain ? 2 : 1);
  });
}
