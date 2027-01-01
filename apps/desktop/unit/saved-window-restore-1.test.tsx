// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { ChartController } from '../src/features/chart/engine/surface/chartController';
import type { LastChartSelection } from '../src/features/bridge/lastChartSelection/lastChartSelection';
import { createSavedWindowRestoreState } from '../src/features/bridge/lastChartSelection/savedWindowRestore';
import { INITIAL_HISTORY_SYNC_TIMEOUT_MS } from '../src/shared/bridge/config';
import type { BrokerSymbol, Candle, QuoteSnapshot } from '../src/shared/bridge/types';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';
import { brokerSymbolOf, candleOf, quoteOf } from './helpers/tradingData';
import {
  mountSavedWindowRig,
  SAVED_ACCOUNT,
  expectRestoreAbandoned,
  expectSavedEurusdM15Opened,
  SAVED_ACCOUNT_KEY,
  type SavedWindowRig,
} from './helpers/savedWindowRestoreRig';

/** The window the previous session saved, on an MT5 timeframe the terminal offers. */
const SAVED_WINDOW: LastChartSelection = { symbol: 'EURUSD', timeframe: 'M15' };
/** A saved window on a tick-built interval, which no MT5 series carries. */
const TICK_WINDOW: LastChartSelection = { symbol: 'EURUSD', timeframe: 'T10' };
/** A saved window on an aggregated interval, whose base series the terminal is told it does not offer. */
const UNSERVED_WINDOW: LastChartSelection = { symbol: 'EURUSD', timeframe: 'M7' };
/** The window the session starts on before any saved one is asked for. */
const START_WINDOW: LastChartSelection = { symbol: 'GBPUSD', timeframe: 'H1' };
/** The instant the fake clock starts at, so every wait and pace is counted from it. */
const CLOCK_MS = 1_700_000_000_000;
/** The bars the chart's pane measures, which the saved window's request asks for. */
const PANE_BARS = 420;

/** The symbol metadata the instrument store holds before the restore drops it. */
const INSTRUMENT: BrokerSymbol = brokerSymbolOf({
  volumeMax: '500',
  orderMode: 1,
  expirationMode: 1,
  tickValueProfit: undefined,
  tickValueLoss: undefined,
  tickValueCurrency: undefined,
});

/** The quote the session last showed, of the symbol the saved window replaces. */
const QUOTE: QuoteSnapshot = quoteOf('GBPUSD', '1.26340', '1.26350', {
  last: '1.26345',
  timeMs: CLOCK_MS - 500,
  volume: 12,
  flags: 6,
});

/** The candle the chart drew before the restore emptied it. */
const CANDLE: Candle = candleOf({
  timeMs: CLOCK_MS - 900_000,
  open: '1.08410',
  high: '1.08490',
  low: '1.08380',
  close: '1.08450',
  tickVolume: 120,
  spread: 12,
  realVolume: 0,
});

/** The answer the bridge publishes on `symbol-search-result` for one lookup. */
interface SymbolSearchAnswer {
  source: 'cached';
  query: string;
  symbols: readonly { symbol: string }[];
}

interface RigSeed {
  /** The selections the chart's record holds, keyed by account identity. */
  saved?: Record<string, LastChartSelection>;
  /** The timeframes the terminal's handshake advertised; absent when it advertised none. */
  supportedTimeframes?: readonly string[];
}

type RestoreRig = SavedWindowRig & { readonly chartCalls: readonly string[] };

/** A restore of the saved window still in flight, with the host already asked to look its symbol up. */
interface SavedRestoreInFlight {
  readonly rig: RestoreRig;
  readonly restoring: Promise<void>;
}

/** The hosts each case talked to, so every one is taken down after it. */
let hosts: TauriHost[] = [];

beforeEach(() => {
  hosts = [];
  vi.useFakeTimers();
  vi.setSystemTime(CLOCK_MS);
});

afterEach(() => {
  for (const host of hosts) {
    host.restore();
  }
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** Lets every promise chain and any zero-delay timer the restore waits on take its next step. */
async function settle(turnsLeft = 60): Promise<void> {
  if (turnsLeft === 0) {
    return;
  }
  await Promise.resolve();
  vi.advanceTimersByTime(0);
  return settle(turnsLeft - 1);
}

/** How many times the app has sent the host `command` so far. */
function callCount(rig: RestoreRig, command: string): number {
  return rig.host.calls.filter((call) => call.command === command).length;
}

/** Waits for the app to send the host its `sent`-th `command`. */
async function untilSent(rig: RestoreRig, command: string, sent = 1, turnsLeft = 60): Promise<void> {
  if (callCount(rig, command) >= sent) {
    return;
  }
  if (turnsLeft === 0) {
    throw new Error(`the app never sent ${command}`);
  }
  await Promise.resolve();
  vi.advanceTimersByTime(0);
  return untilSent(rig, command, sent, turnsLeft - 1);
}

/** The lookup answer the bridge publishes for `query`, listing the `symbols` the broker matched. */
function searchAnswer(query: string, symbols: readonly string[]): SymbolSearchAnswer {
  return { source: 'cached', query, symbols: symbols.map((symbol) => ({ symbol })) };
}

/**
 * Answers the restore's `sent`-th lookup of `symbol` with the `symbols` the broker matched, on the
 * event the bridge publishes a search's results on: its `search_symbols` command only acknowledges.
 */
async function answerSearch(rig: RestoreRig, sent: number, symbol: string, symbols: readonly string[]): Promise<void> {
  await untilSent(rig, 'search_symbols', sent);
  await rig.host.emit('symbol-search-result', searchAnswer(symbol, symbols));
  await settle();
}

/** Waits for the lookup the restore sends, answers it with `symbol` listed, and lets the restore finish. */
async function listSymbol(rig: RestoreRig, restoring: Promise<void>, symbol: string): Promise<void> {
  await answerSearch(rig, 1, symbol, [symbol]);
  await restoring;
  await settle();
}

/** How many symbol lookups the restore has sent so far. */
function searchCount(rig: RestoreRig): number {
  return callCount(rig, 'search_symbols');
}

/** A chart controller that records the drawing calls the restore makes on it. */
function createChartSpy(): { controller: ChartController; calls: string[] } {
  const calls: string[] = [];
  const controller = {
    setSymbol: (symbol: string) => {
      calls.push(`setSymbol:${symbol}`);
    },
    replaceHistory: (candles: readonly Candle[]) => {
      calls.push(`replaceHistory:${candles.length}`);
      return false;
    },
    resetView: () => {
      calls.push('resetView');
    },
    getData: () => [],
    initialHistoryBars: () => PANE_BARS,
  } as unknown as ChartController;
  return { controller, calls };
}

/** A restore that asked for no window and sent the host no command. */
function expectNothingAskedOrSent(rig: RestoreRig): void {
  expect(rig.asks).toEqual([]);
  expect(rig.host.calls).toEqual([]);
}

/** Runs the restore of the saved account, then lets every promise and timer it started settle. */
async function restoreSavedAccount(rig: RestoreRig): Promise<void> {
  await rig.restore.restoreForAccount();
  await settle();
}

/** Runs the restore of the saved account, answering its lookup of the saved symbol as listed. */
async function restoreListingSavedSymbol(rig: RestoreRig): Promise<void> {
  const restoring = rig.restore.restoreForAccount();
  await listSymbol(rig, restoring, 'EURUSD');
}

/** Puts the window the live session showed, EURUSD on M15, on the chart's selection refs. */
function showEurusdM15(rig: RestoreRig): void {
  rig.session.currentSymbol.current = 'EURUSD';
  rig.session.currentTimeframe.current = 'M15';
}

/** Holds GBPUSD back on the chart as the unserved window, picks GBPUSD over it, and expects the pick to hold. */
function pickGbpusdOverHeldChart(rig: RestoreRig): void {
  rig.session.targetSymbol.current = 'GBPUSD';
  rig.session.loadingTimeframeRef.current = 'H1';
  rig.session.setUnservedSavedChart(START_WINDOW);
  rig.session.selection.recordUserPick(SAVED_ACCOUNT_KEY, 'GBPUSD');
  expect(rig.session.targetSymbol.current).toBe('GBPUSD');
  expect(rig.session.loadingTimeframeRef.current).toBe('H1');
  expect(rig.session.stores.market.getState().unservedSavedChart).toStrictEqual(START_WINDOW);
}

function createRig(seed: RigSeed = {}): RestoreRig {
  const host = createTauriHost({
    load_cached_bars: () => [],
    // The bridge publishes a search's results on `symbol-search-result`, so the command only acknowledges it.
    search_symbols: () => undefined,
  });
  hosts.push(host);
  const chart = createChartSpy();
  const rig = mountSavedWindowRig({ host, stored: seed.saved, supportedTimeframes: seed.supportedTimeframes });
  rig.workspace.chart.current = chart.controller;
  return { ...rig, chartCalls: chart.calls };
}

/** A rig whose saved window the terminal offers, as the cases reopening the saved window seed it. */
function createSavedWindowRig(): RestoreRig {
  return createRig({ saved: { [SAVED_ACCOUNT_KEY]: SAVED_WINDOW }, supportedTimeframes: ['M15'] });
}

/** Starts the restore of the saved window and waits until the host is asked to look its symbol up. */
async function startSavedRestoreForLookup(): Promise<SavedRestoreInFlight> {
  const rig = createSavedWindowRig();
  const restoring = rig.restore.restoreForAccount();
  await untilSent(rig, 'search_symbols');
  return { rig, restoring };
}

/** A rig whose restore listed the saved symbol and now watches the window it asked the host to show. */
async function restoreWatchedSavedWindow(): Promise<RestoreRig> {
  const rig = createSavedWindowRig();
  await restoreListingSavedSymbol(rig);
  return rig;
}

/** Runs a live session that showed the saved window and the reset that hands it to the host. */
function resetFromLiveSavedWindow(rig: RestoreRig): void {
  rig.session.currentSymbol.current = SAVED_WINDOW.symbol;
  rig.session.currentTimeframe.current = SAVED_WINDOW.timeframe;
  rig.restore.resetForSession('disconnected', false);
  rig.session.currentSymbol.current = undefined;
  rig.session.currentTimeframe.current = undefined;
}

test('a fresh restore state names no account and no supported timeframes', () => {
  expect(createSavedWindowRestoreState()).toStrictEqual({
    connectedAccount: undefined,
    supportedTimeframes: undefined,
  });
});

test('a connected account reopens its saved window on its saved bars', async () => {
  const rig = createRig({ saved: { [SAVED_ACCOUNT_KEY]: SAVED_WINDOW }, supportedTimeframes: ['M15'] });
  rig.session.setInstrument(INSTRUMENT);
  rig.session.setQuote(QUOTE);
  rig.session.setTickPickPending(true);

  await restoreListingSavedSymbol(rig);

  expect(rig.asks).toEqual([{ symbol: 'EURUSD', timeframe: 'M15', bars: PANE_BARS }]);
  expectSavedEurusdM15Opened(rig);
  const market = rig.session.stores.market.getState();
  expect(market.instrument).toBeUndefined();
  expect(market.historyWaitStartedAtMs).toBe(CLOCK_MS);
  expect(market.historyWaitSymbol).toBe('EURUSD');
  expect(market.historyUnavailable).toBeUndefined();
  expect(market.retriedSavedSymbol).toBeUndefined();
  expect(rig.session.stores.quote.getState().quote).toBeUndefined();
  expect(rig.chartCalls).toEqual([]);
  expect(rig.host.calls.map((call) => call.command)).toEqual(['load_cached_bars', 'search_symbols']);
});

test('a saved window of the symbol already quoted keeps that quote', async () => {
  const rig = createSavedWindowRig();
  const quote = quoteOf('EURUSD', '1.08450', '1.08460');
  rig.session.setQuote(quote);
  await restoreListingSavedSymbol(rig);
  expect(rig.asks).toEqual([{ symbol: 'EURUSD', timeframe: 'M15', bars: PANE_BARS }]);
  expect(rig.session.stores.quote.getState().quote).toBe(quote);
});

test('a saved tick-built window is asked through the MT5 timeframe shown last', async () => {
  const rig = createRig({ saved: { [SAVED_ACCOUNT_KEY]: TICK_WINDOW }, supportedTimeframes: [] });
  rig.session.mt5TimeframeRef.current = 'H1';
  rig.session.setLoadingTimeframe('M5');
  rig.session.loadingTimeframeRef.current = 'M5';
  rig.session.setInstrument(INSTRUMENT);

  await restoreListingSavedSymbol(rig);

  expect(rig.asks).toEqual([{ symbol: 'EURUSD', timeframe: 'H1', bars: 1 }]);
  expect(rig.session.targetSymbol.current).toBe('EURUSD');
  expect(rig.session.loadingTimeframeRef.current).toBeUndefined();
  expect(rig.session.requestedTickIntervalRef.current).toBe('T10');
  const market = rig.session.stores.market.getState();
  expect(market.loadingTimeframe).toBeUndefined();
  expect(market.symbolLoading).toBe(true);
  expect(market.tickPickPending).toBe(true);
  expect(market.instrument).toBeUndefined();
});

test('a saved timeframe the terminal does not offer holds the chart empty and asks nothing', async () => {
  const rig = createRig({ saved: { [SAVED_ACCOUNT_KEY]: UNSERVED_WINDOW }, supportedTimeframes: ['M15'] });
  rig.session.setSavedBarsShown(true);
  rig.session.setHistoryWaitStartedAtMs(CLOCK_MS - 1_000);
  rig.session.setHistoryWaitSymbol('EURUSD');
  rig.session.setHistoryUnavailable({ symbol: 'EURUSD', timeframe: 'M7' });
  rig.session.setInstrument(INSTRUMENT);
  rig.session.setQuote(QUOTE);
  rig.session.setSnapshot({ symbol: 'GBPUSD', timeframe: 'H1', complete: true, candles: [CANDLE] });
  rig.session.setLatestCandle(CANDLE);
  rig.session.currentSymbol.current = 'GBPUSD';
  rig.session.currentTimeframe.current = 'H1';
  rig.session.dataKeyRef.current = 'GBPUSD|H1';
  rig.session.latestCandleRef.current = CANDLE;

  await restoreSavedAccount(rig);

  expectNothingAskedOrSent(rig);
  expect(rig.session.targetSymbol.current).toBe('EURUSD');
  expect(rig.session.loadingTimeframeRef.current).toBe('M7');
  expect(rig.session.currentSymbol.current).toBeUndefined();
  expect(rig.session.currentTimeframe.current).toBeUndefined();
  expect(rig.session.dataKeyRef.current).toBe('');
  expect(rig.session.latestCandleRef.current).toBeUndefined();
  const market = rig.session.stores.market.getState();
  expect(market.unservedSavedChart).toStrictEqual(UNSERVED_WINDOW);
  expect(market.savedBarsShown).toBe(false);
  expect(market.historyWaitStartedAtMs).toBeUndefined();
  expect(market.historyUnavailable).toBeUndefined();
  expect(market.instrument).toBeUndefined();
  expect(market.latestCandle).toBeUndefined();
  expect(market.snapshot).toStrictEqual({ complete: false, candles: [] });
  expect(rig.session.stores.quote.getState().quote).toBeUndefined();
  // The picture the chart drew is emptied, then the chart the restore cleared is emptied again.
  expect(rig.chartCalls).toEqual(['setSymbol:', 'replaceHistory:0', 'setSymbol:', 'replaceHistory:0']);
});

test('the held empty chart is released for the next pick and only while it is held', async () => {
  const rig = createRig({ saved: { [SAVED_ACCOUNT_KEY]: UNSERVED_WINDOW }, supportedTimeframes: ['M15'] });
  await restoreSavedAccount(rig);
  expect(rig.session.stores.market.getState().unservedSavedChart).toStrictEqual(UNSERVED_WINDOW);

  rig.session.selection.recordUserPick(SAVED_ACCOUNT_KEY, 'EURUSD');
  expect(rig.session.targetSymbol.current).toBeUndefined();
  expect(rig.session.loadingTimeframeRef.current).toBeUndefined();
  expect(rig.session.stores.market.getState().unservedSavedChart).toBeUndefined();

  pickGbpusdOverHeldChart(rig);
});

test('releasing a chart that was never held keeps the selection the pick reads', () => {
  const rig = createRig({ saved: {}, supportedTimeframes: ['M15'] });
  pickGbpusdOverHeldChart(rig);
});

test('a user pick abandons the restore already in flight for the saved window', async () => {
  const { rig, restoring } = await startSavedRestoreForLookup();

  rig.session.selection.recordUserPick(SAVED_ACCOUNT_KEY, 'EURUSD');
  await listSymbol(rig, restoring, 'EURUSD');

  expect(rig.asks).toEqual([]);
  expect(rig.session.targetSymbol.current).toBeUndefined();
  expect(rig.session.loadingTimeframeRef.current).toBeUndefined();
  expect(rig.session.stores.market.getState().loadingTimeframe).toBeUndefined();
  expect(rig.session.stores.market.getState().symbolLoading).toBe(false);
});

test('a disposed run abandons the restore it started', async () => {
  const { rig, restoring } = await startSavedRestoreForLookup();

  rig.run.disposed = true;
  await listSymbol(rig, restoring, 'EURUSD');

  expectRestoreAbandoned(rig);
});

test('a window already on screen keeps the saved window from being asked again', async () => {
  const rig = createRig({ saved: { [SAVED_ACCOUNT_KEY]: SAVED_WINDOW }, supportedTimeframes: ['M15'] });
  showEurusdM15(rig);

  await restoreSavedAccount(rig);

  expectNothingAskedOrSent(rig);
  expect(rig.session.targetSymbol.current).toBeUndefined();
  expect(rig.session.stores.market.getState().retriedSavedSymbol).toBeUndefined();
});

test('an MT5 saved window already on screen is left to the window the session starts on', async () => {
  const rig = createRig({ saved: { [SAVED_ACCOUNT_KEY]: SAVED_WINDOW }, supportedTimeframes: ['M15'] });
  rig.session.currentSymbol.current = 'EURUSD';

  await rig.restore.openStartWindow(rig.adapter, {
    shownWindow: SAVED_WINDOW,
    account: SAVED_ACCOUNT,
    supportedTimeframes: ['M15'],
  });
  await settle();

  expect(rig.asks).toEqual([{ symbol: 'EURUSD', timeframe: 'M15', bars: PANE_BARS }]);
  expect(rig.host.calls).toEqual([]);
  expect(rig.session.stores.market.getState().retriedSavedSymbol).toBeUndefined();
});

test('a reset hands the MT5 window the live session showed to the host to reopen', () => {
  const rig = createRig({ saved: { [SAVED_ACCOUNT_KEY]: SAVED_WINDOW } });
  showEurusdM15(rig);

  expect(rig.restore.resetForSession('disconnected', false)).toBe(false);
});

test('a reset hands the tick interval the live session read to the host to reopen', () => {
  const rig = createRig({ saved: { [SAVED_ACCOUNT_KEY]: TICK_WINDOW } });
  rig.session.requestedTickIntervalRef.current = 'T10';
  showEurusdM15(rig);

  expect(rig.restore.resetForSession('disconnected', false)).toBe(false);
});

test('the window the live session showed stays the host to reopen, so the new session only watches', async () => {
  const rig = createRig({ saved: { [SAVED_ACCOUNT_KEY]: SAVED_WINDOW } });
  resetFromLiveSavedWindow(rig);

  await restoreSavedAccount(rig);

  expect(rig.host.calls).toEqual([]);
  expect(rig.asks).toEqual([]);
  expect(rig.restore.onWindowFailed('EURUSD', 'M15')).toBe(true);
  expect(rig.restore.onWindowFailed('EURUSD', 'H1')).toBe(false);
});

test('a reset while disconnected owes the next session the saved window', async () => {
  const rig = createRig({ saved: { [SAVED_ACCOUNT_KEY]: SAVED_WINDOW }, supportedTimeframes: ['M15'] });
  rig.run.bridgeState = 'disconnected';
  rig.session.setRetriedSavedSymbol('EURUSD');

  expect(rig.restore.resetForSession('disconnected', false)).toBe(true);
  expect(rig.session.stores.market.getState().retriedSavedSymbol).toBeUndefined();

  rig.run.bridgeState = 'connected';
  await restoreListingSavedSymbol(rig);
  expect(rig.asks).toEqual([{ symbol: 'EURUSD', timeframe: 'M15', bars: PANE_BARS }]);
});

test('a reset owes nothing of a saved window whose base series the terminal does not offer', () => {
  const rig = createRig({ saved: { [SAVED_ACCOUNT_KEY]: UNSERVED_WINDOW }, supportedTimeframes: ['M15'] });
  rig.run.bridgeState = 'disconnected';

  expect(rig.restore.resetForSession('disconnected', false)).toBe(false);
});

test('a saved window whose symbol is not listed still asks for the session start window', async () => {
  const rig = createRig({ saved: { [SAVED_ACCOUNT_KEY]: SAVED_WINDOW }, supportedTimeframes: ['M15'] });

  const restoring = rig.restore.openStartWindow(rig.adapter, {
    shownWindow: START_WINDOW,
    account: SAVED_ACCOUNT,
    supportedTimeframes: ['M15'],
  });
  await answerSearch(rig, 1, 'EURUSD', []);
  await restoring;
  await settle();

  expect(rig.asks).toEqual([{ symbol: 'GBPUSD', timeframe: 'H1', bars: PANE_BARS }]);
  const market = rig.session.stores.market.getState();
  expect(market.retriedSavedSymbol).toBe('EURUSD');
  expect(market.historyWaitSymbol).toBe('GBPUSD');
});

test('a lookup that lists no symbol schedules its next ask on the pace of the last ask', async () => {
  const rig = createRig({ saved: { [SAVED_ACCOUNT_KEY]: SAVED_WINDOW }, supportedTimeframes: ['M15'] });

  const restoring = rig.restore.restoreForAccount();
  await answerSearch(rig, 1, 'EURUSD', []);

  expect(rig.session.stores.market.getState().retriedSavedSymbol).toBe('EURUSD');

  vi.advanceTimersByTime(INITIAL_HISTORY_SYNC_TIMEOUT_MS - 1);
  await settle();
  expect(searchCount(rig)).toBe(1);

  vi.advanceTimersByTime(1);
  await settle();
  expect(searchCount(rig)).toBe(2);

  // The retry's own lookup is answered too, so this case leaves no lookup in flight for the next.
  await answerSearch(rig, 2, 'EURUSD', ['EURUSD']);
  await restoring;
});

test('a second failure of the watched window keeps the retry already scheduled', async () => {
  const rig = await restoreWatchedSavedWindow();

  expect(rig.restore.onWindowFailed('EURUSD', 'M15')).toBe(true);
  expect(rig.restore.onWindowFailed('EURUSD', 'M15')).toBe(true);

  expect(vi.getTimerCount()).toBe(1);
  expect(rig.session.stores.market.getState().retriedSavedSymbol).toBe('EURUSD');
});

test('an accepted watched window drops the retry its failure scheduled', async () => {
  const rig = await restoreWatchedSavedWindow();
  expect(rig.restore.onWindowFailed('EURUSD', 'M15')).toBe(true);

  rig.restore.onWindowAccepted('EURUSD', 'M15');
  vi.advanceTimersByTime(INITIAL_HISTORY_SYNC_TIMEOUT_MS);
  await settle();

  expect(searchCount(rig)).toBe(1);
  expect(rig.session.stores.market.getState().retriedSavedSymbol).toBeUndefined();
});

test('a watch with no retry scheduled hands nothing to clearTimeout', async () => {
  const rig = createRig({ saved: { [SAVED_ACCOUNT_KEY]: SAVED_WINDOW }, supportedTimeframes: ['M15'] });
  await restoreListingSavedSymbol(rig);
  const clearTimer = vi.spyOn(globalThis, 'clearTimeout');

  rig.restore.dispose();

  expect(clearTimer).not.toHaveBeenCalled();
});

test('a reset forgets the watch, so a failure of its window no longer asks again', async () => {
  const rig = createRig({ saved: { [SAVED_ACCOUNT_KEY]: SAVED_WINDOW }, supportedTimeframes: ['M15'] });
  await restoreListingSavedSymbol(rig);

  rig.restore.resetForSession('disconnected', false);

  expect(rig.restore.onWindowFailed('EURUSD', 'M15')).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
});

test('an accepted window that is not the watched one leaves the session own ask alone', async () => {
  const rig = createRig({ saved: { [SAVED_ACCOUNT_KEY]: SAVED_WINDOW }, supportedTimeframes: ['M15'] });
  await restoreListingSavedSymbol(rig);

  rig.restore.onWindowAccepted('EURUSD', 'H1');
  await settle();

  expect(searchCount(rig)).toBe(1);
  expect(rig.asks).toEqual([{ symbol: 'EURUSD', timeframe: 'M15', bars: PANE_BARS }]);
});

test('another window accepted asks a host-reopened window at once and clears its retry', async () => {
  const rig = createRig({ saved: { [SAVED_ACCOUNT_KEY]: SAVED_WINDOW } });
  resetFromLiveSavedWindow(rig);
  await restoreSavedAccount(rig);
  expect(rig.restore.onWindowFailed('EURUSD', 'M15')).toBe(true);
  expect(vi.getTimerCount()).toBe(1);

  rig.restore.onWindowAccepted('EURUSD', 'H1');
  await answerSearch(rig, 1, 'EURUSD', []);

  // The ask it just made carries the one retry pending: the timer the failure scheduled is gone.
  expect(vi.getTimerCount()).toBe(1);
  expect(searchCount(rig)).toBe(1);
});
