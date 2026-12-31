// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { SelectionStorage } from '../src/features/bridge/lastChartSelection/chartSelectionRecord';
import type { LastChartSelection } from '../src/features/bridge/lastChartSelection/lastChartSelection';
import { INITIAL_HISTORY_BARS, INITIAL_HISTORY_SYNC_TIMEOUT_MS } from '../src/shared/bridge/config';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';
import {
  type HistoryAsk,
  mountSavedWindowRig,
  SAVED_ACCOUNT,
  expectSavedEurusdM15Opened,
  SAVED_ACCOUNT_KEY,
  type SavedWindowRig,
} from './helpers/savedWindowRestoreRig';

/** The intervals the terminal offers; a saved window whose interval is not listed here is never asked for. */
const SUPPORTED = ['M5', 'M15'];
/** The window stored for the account, drawn on its own series. */
const SAVED: LastChartSelection = { symbol: 'EURUSD', timeframe: 'M15' };
/** The window the chart shows when the session starts over. */
const SHOWN: LastChartSelection = { symbol: 'GBPUSD', timeframe: 'M5' };
/** The window a session starts on when it owes no saved one. */
const START: LastChartSelection = { symbol: 'USDJPY', timeframe: 'M5' };

type RestoreRig = SavedWindowRig & {
  /** Every window the restore asked the adapter for, oldest first. */
  readonly requests: HistoryAsk[];
  readonly supported: readonly string[];
};

const hosts: TauriHost[] = [];

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  for (const host of hosts.splice(0)) {
    host.restore();
  }
  vi.useRealTimers();
});

/** The history ask of `window` on this rig's unmeasured chart: it asks for the configured bars. */
const askOf = (window: LastChartSelection): HistoryAsk => ({
  symbol: window.symbol,
  timeframe: window.timeframe,
  bars: INITIAL_HISTORY_BARS,
});

/** Lets every queued microtask and zero-delay timer run, so an answer reaches its caller. */
async function flush(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

/** The symbols the restore looked up at the host, oldest first. */
function searchCalls(host: TauriHost): string[] {
  return host.calls.filter((call) => call.command === 'search_symbols').map((call) => String(call.payload.query));
}

/** Answers the host's lookup of `symbol` once the restore has sent its `searches`-th one. */
async function answerLookup(host: TauriHost, searches: number, symbol: string, listed: boolean): Promise<void> {
  for (let tick = 0; tick < 20 && searchCalls(host).length < searches; tick += 1) {
    await flush();
  }
  await host.emit('symbol-search-result', { source: 'live', query: symbol, symbols: listed ? [{ symbol }] : [] });
  await flush();
}

/** Runs a restore, answering the host's lookup of the saved symbol "not listed" whenever it asks for one. */
async function restoreUnlisted(rig: RestoreRig, start: () => Promise<void>): Promise<void> {
  const restoring = start();
  await answerLookup(rig.host, 1, SAVED.symbol, false);
  await restoring;
}

/** The saved selections the session reads; the case owns them. */
function storageOf(stored: Record<string, LastChartSelection>): SelectionStorage {
  return {
    load: (accountKey) => (accountKey === undefined ? undefined : stored[accountKey]),
    save: () => undefined,
  };
}

/** A restore on a real session of the account, over a chart that draws no bars and has no controller yet. */
function createRestoreRig(
  stored: Record<string, LastChartSelection> = {},
  supported: readonly string[] = SUPPORTED,
): RestoreRig {
  const host = createTauriHost({ search_symbols: () => undefined, load_cached_bars: () => [] });
  hosts.push(host);
  const rig = mountSavedWindowRig({ host, selectionStorage: storageOf(stored), supportedTimeframes: supported });
  return { ...rig, requests: rig.asks, supported };
}

/** Puts `window` on the chart's selection refs; undefined empties the chart, as a session reset does. */
function showChart(rig: RestoreRig, window: LastChartSelection | undefined): void {
  rig.session.currentSymbol.current = window?.symbol;
  rig.session.currentTimeframe.current = window?.timeframe;
}

/** What the app knows when it asks a session to open the window that session starts on. */
interface StartWindowFacts {
  readonly shownWindow: LastChartSelection | undefined;
  readonly account: typeof SAVED_ACCOUNT;
  readonly supportedTimeframes: readonly string[];
}

/** The start the app hands a session when it opens the window that session starts on. */
function startOf(rig: RestoreRig, shownWindow: LastChartSelection | undefined): StartWindowFacts {
  return { shownWindow, account: SAVED_ACCOUNT, supportedTimeframes: rig.supported };
}

/** Resets a live session that showed the saved window, so the next session watches it as the host's to reopen. */
async function startHostReopenedSession(rig: RestoreRig): Promise<void> {
  showChart(rig, SAVED);
  // The host reopens the window the live session showed, so the reset says the next session owes none.
  expect(rig.restore.resetForSession('disconnected', false)).toBe(false);
  showChart(rig, undefined);
  await restoreUnlisted(rig, rig.restore.restoreForAccount);
  expect(rig.requests).toEqual([]);
  expect(searchCalls(rig.host)).toEqual([]);
}

/** A rig whose session watches the saved window the host reopened, and has asked for nothing yet. */
async function hostReopenedRig(): Promise<RestoreRig> {
  const rig = createRestoreRig({ [SAVED_ACCOUNT_KEY]: SAVED });
  await startHostReopenedSession(rig);
  return rig;
}

test('a saved window the host does not reopen is looked up and then asked for on its saved series', async () => {
  const rig = createRestoreRig({ [SAVED_ACCOUNT_KEY]: SAVED });
  const restoring = rig.restore.restoreForAccount();
  expect(rig.requests).toEqual([]);
  await answerLookup(rig.host, 1, 'EURUSD', true);
  await restoring;

  expect(rig.requests).toEqual([askOf(SAVED)]);
  expect(searchCalls(rig.host)).toEqual(['EURUSD']);
  expectSavedEurusdM15Opened(rig);
  const market = rig.session.stores.market.getState();
  expect(market.historyWaitSymbol).toBe('EURUSD');
  expect(market.historyWaitStartedAtMs).toBe(Date.now());
  expect(market.unservedSavedChart).toBeUndefined();
  expect(market.retriedSavedSymbol).toBeUndefined();

  // The watch is the session's own ask, not the host's: another window accepted asks for nothing at once.
  rig.restore.onWindowAccepted('GBPUSD', 'M5');
  await flush();
  expect(searchCalls(rig.host)).toEqual(['EURUSD']);
  expect(rig.requests).toEqual([askOf(SAVED)]);
});

test('a saved timeframe the terminal does not offer holds the chart empty and stored', async () => {
  const rig = createRestoreRig({ [SAVED_ACCOUNT_KEY]: SAVED }, ['M5']);
  showChart(rig, SHOWN);
  rig.session.dataKeyRef.current = 'GBPUSD|M5';
  await rig.restore.restoreForAccount();

  const market = rig.session.stores.market.getState();
  expect(market.unservedSavedChart).toEqual(SAVED);
  expect(market.snapshot).toEqual({ complete: false, candles: [] });
  expect(market.historyWaitStartedAtMs).toBeUndefined();
  expect(rig.session.targetSymbol.current).toBe('EURUSD');
  expect(rig.session.loadingTimeframeRef.current).toBe('M15');
  expect(rig.session.currentSymbol.current).toBeUndefined();
  expect(rig.session.currentTimeframe.current).toBeUndefined();
  expect(rig.session.dataKeyRef.current).toBe('');
  expect(rig.requests).toEqual([]);
  expect(searchCalls(rig.host)).toEqual([]);

  // The session already decided, so a start window it does not owe is never asked for.
  await rig.restore.openStartWindow(rig.adapter, startOf(rig, START));
  expect(rig.requests).toEqual([]);
  expect(searchCalls(rig.host)).toEqual([]);
});

test('a saved window already on screen is left as it is', async () => {
  const rig = createRestoreRig({ [SAVED_ACCOUNT_KEY]: SAVED });
  showChart(rig, SAVED);
  await restoreUnlisted(rig, rig.restore.restoreForAccount);

  expect(rig.requests).toEqual([]);
  expect(searchCalls(rig.host)).toEqual([]);
  expect(rig.session.currentSymbol.current).toBe('EURUSD');
  expect(rig.session.currentTimeframe.current).toBe('M15');
  expect(rig.session.stores.market.getState().unservedSavedChart).toBeUndefined();
});

test('a session with nothing stored waives and asks the window it starts on', async () => {
  const rig = createRestoreRig();
  showChart(rig, SHOWN);
  await rig.restore.openStartWindow(rig.adapter, startOf(rig, START));

  expect(rig.requests).toEqual([askOf(START)]);
  expect(searchCalls(rig.host)).toEqual([]);
  expect(rig.session.currentSymbol.current).toBe('GBPUSD');
  expect(rig.restore.onWindowFailed('EURUSD', 'M15')).toBe(false);

  // No window is watched, so an accepted window asks for nothing.
  rig.restore.onWindowAccepted('GBPUSD', 'M5');
  await flush();
  expect(searchCalls(rig.host)).toEqual([]);
  expect(rig.requests).toEqual([askOf(START)]);
});

test('a waived session still owes the window it starts on when it restores again', async () => {
  const rig = createRestoreRig({ [SAVED_ACCOUNT_KEY]: SAVED });
  showChart(rig, SAVED);
  await restoreUnlisted(rig, () => rig.restore.openStartWindow(rig.adapter, startOf(rig, undefined)));
  expect(rig.requests).toEqual([]);
  expect(searchCalls(rig.host)).toEqual([]);
  showChart(rig, undefined);

  await restoreUnlisted(rig, () => rig.restore.openStartWindow(rig.adapter, startOf(rig, START)));

  expect(rig.requests).toEqual([askOf(START)]);
  expect(searchCalls(rig.host)).toEqual([]);
});

test('a host-reopened window is watched, and its failure is asked for again on the sync pace', async () => {
  const rig = await hostReopenedRig();

  expect(rig.restore.onWindowFailed('EURUSD', 'M15')).toBe(true);
  expect(rig.session.stores.market.getState().retriedSavedSymbol).toBe('EURUSD');
  expect(rig.restore.onWindowFailed('EURUSD', 'M5')).toBe(false);
  expect(rig.restore.onWindowFailed('GBPUSD', 'M15')).toBe(false);
  expect(rig.session.stores.market.getState().retriedSavedSymbol).toBe('EURUSD');

  await vi.advanceTimersByTimeAsync(INITIAL_HISTORY_SYNC_TIMEOUT_MS - 1);
  expect(searchCalls(rig.host)).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  await answerLookup(rig.host, 1, 'EURUSD', true);

  expect(rig.requests).toEqual([askOf(SAVED)]);
  expect(searchCalls(rig.host)).toEqual(['EURUSD']);
});

test('an accepted window of the host ask retries the watch, and the watched series ends it', async () => {
  const rig = await hostReopenedRig();
  expect(rig.restore.onWindowFailed('EURUSD', 'M15')).toBe(true);

  rig.restore.onWindowAccepted('GBPUSD', 'M5');
  await answerLookup(rig.host, 1, 'EURUSD', true);
  expect(rig.requests).toEqual([askOf(SAVED)]);
  expect(rig.session.stores.market.getState().retriedSavedSymbol).toBe('EURUSD');

  rig.restore.onWindowAccepted('EURUSD', 'M15');
  expect(rig.session.stores.market.getState().retriedSavedSymbol).toBeUndefined();
  expect(rig.restore.onWindowFailed('EURUSD', 'M15')).toBe(false);
});
