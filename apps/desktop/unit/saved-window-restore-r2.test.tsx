// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { LastChartSelection } from '../src/features/bridge/lastChartSelection/lastChartSelection';
import { INITIAL_HISTORY_BARS } from '../src/shared/bridge/config';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';
import {
  type HistoryAsk,
  mountSavedWindowRig,
  SAVED_ACCOUNT,
  SAVED_ACCOUNT_KEY,
  type SavedWindowRig,
} from './helpers/savedWindowRestoreRig';

interface RigSeed {
  /** The selections the chart's record holds, keyed by account identity. */
  readonly saved?: Record<string, LastChartSelection>;
  /** The symbols the host's symbol search lists; omitted, the search stays unanswered until the case emits it. */
  readonly listed?: readonly string[];
  readonly supported?: readonly string[];
}

type Rig = SavedWindowRig;

const SAVED: LastChartSelection = { symbol: 'EURUSD', timeframe: 'M15' };
const OTHER_SYMBOL: LastChartSelection = { symbol: 'GBPUSD', timeframe: 'M15' };
const OTHER_TIMEFRAME: LastChartSelection = { symbol: 'EURUSD', timeframe: 'M5' };
const START: LastChartSelection = { symbol: 'USDJPY', timeframe: 'H1' };
const SUPPORTED: readonly string[] = ['M15'];
const CLOCK_MS = 1_700_000_000_000;

const askOf = (selection: LastChartSelection): HistoryAsk => ({
  symbol: selection.symbol,
  timeframe: selection.timeframe,
  bars: INITIAL_HISTORY_BARS,
});

function startOf(shownWindow: LastChartSelection | undefined) {
  return { shownWindow, account: SAVED_ACCOUNT, supportedTimeframes: SUPPORTED };
}

const rigs: Rig[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(CLOCK_MS);
});

afterEach(() => {
  for (const rig of rigs.splice(0)) {
    rig.restore.dispose();
    rig.host.restore();
  }
  vi.useRealTimers();
});

function mountRestore(seed: RigSeed = {}): Rig {
  const host: TauriHost = createTauriHost({
    load_cached_bars: () => [],
    search_symbols: (payload) => {
      const listed = seed.listed;
      if (listed === undefined) {
        return undefined;
      }
      void host.emit('symbol-search-result', {
        query: payload.query,
        symbols: listed.map((symbol) => ({ symbol })),
      });
      return undefined;
    },
  });
  const rig = mountSavedWindowRig({ host, stored: seed.saved, supportedTimeframes: seed.supported ?? SUPPORTED });
  rigs.push(rig);
  return rig;
}

async function settle(turns = 24): Promise<void> {
  for (let turn = 0; turn < turns; turn += 1) {
    await Promise.resolve();
    vi.advanceTimersByTime(0);
  }
}

function sentSearches(host: TauriHost): number {
  return host.calls.filter((call) => call.command === 'search_symbols').length;
}

async function untilSearch(host: TauriHost, sent = 1): Promise<void> {
  for (let turn = 0; turn < 60; turn += 1) {
    if (sentSearches(host) >= sent) {
      return;
    }
    await settle(1);
  }
  throw new Error(`the app never sent search_symbols ${sent}`);
}

async function emitSavedResult(host: TauriHost, listed = true): Promise<void> {
  await host.emit('symbol-search-result', {
    query: SAVED.symbol,
    symbols: listed ? [{ symbol: SAVED.symbol }] : [],
  });
}

async function answerSavedSearch(rig: Rig, listed = true): Promise<void> {
  await untilSearch(rig.host);
  await emitSavedResult(rig.host, listed);
  await settle();
}

/** A rig whose symbol search lists the saved selection and whose saved window has been restored. */
async function restoreSavedWindow(): Promise<Rig> {
  const rig = mountRestore({ saved: { [SAVED_ACCOUNT_KEY]: SAVED }, listed: [SAVED.symbol] });
  await rig.restore.restoreForAccount();
  await settle();
  return rig;
}

test('a failure of no watched window asks for nothing and names no symbol', () => {
  const rig = mountRestore();

  expect(rig.restore.onWindowFailed(SAVED.symbol, SAVED.timeframe)).toBe(false);
  expect(rig.session.stores.market.getState().retriedSavedSymbol).toBeUndefined();
});

interface FailureCase {
  readonly name: string;
  readonly symbol: string;
  readonly timeframe: string;
  readonly askedAgain: boolean;
}

const FAILURE_CASES: readonly FailureCase[] = [
  { name: 'its own series', symbol: SAVED.symbol, timeframe: SAVED.timeframe, askedAgain: true },
  { name: 'another symbol', symbol: OTHER_SYMBOL.symbol, timeframe: OTHER_SYMBOL.timeframe, askedAgain: false },
  {
    name: 'another timeframe',
    symbol: OTHER_TIMEFRAME.symbol,
    timeframe: OTHER_TIMEFRAME.timeframe,
    askedAgain: false,
  },
];

for (const failure of FAILURE_CASES) {
  test(`a watched window fails again only on ${failure.name}`, async () => {
    const rig = await restoreSavedWindow();

    expect(rig.restore.onWindowFailed(failure.symbol, failure.timeframe)).toBe(failure.askedAgain);
    expect(rig.session.stores.market.getState().retriedSavedSymbol).toBe(failure.askedAgain ? SAVED.symbol : undefined);
  });
}

test('an accepted window with no watch asks for nothing', () => {
  const rig = mountRestore();

  rig.restore.onWindowAccepted(START.symbol, START.timeframe);

  expect(sentSearches(rig.host)).toBe(0);
});

test('another accepted window leaves the session own ask alone', async () => {
  const rig = await restoreSavedWindow();
  expect(sentSearches(rig.host)).toBe(1);

  rig.restore.onWindowAccepted(START.symbol, START.timeframe);
  await settle();

  expect(sentSearches(rig.host)).toBe(1);
  expect(rig.asks).toEqual([askOf(SAVED)]);
});

test('a reset with no shown window owes its saved window without remembering one', () => {
  const rig = mountRestore({ saved: { [SAVED_ACCOUNT_KEY]: SAVED } });

  expect(rig.restore.resetForSession('disconnected', false)).toBe(true);
});

test('a reset while disconnected keeps the remembered window only for its own saved window', () => {
  const rig = mountRestore();
  rig.session.currentSymbol.current = SAVED.symbol;
  rig.session.currentTimeframe.current = SAVED.timeframe;

  expect(rig.restore.resetForSession('disconnected', false)).toBe(false);
  rig.run.bridgeState = 'disconnected';
  expect(rig.restore.resetForSession('disconnected', false)).toBe(false);
});

test('a session with no saved window forgets the live window and asks nothing', async () => {
  const rig = mountRestore();
  rig.session.currentSymbol.current = SAVED.symbol;
  rig.session.currentTimeframe.current = SAVED.timeframe;
  rig.restore.resetForSession('disconnected', false);

  await rig.restore.openStartWindow(rig.adapter, startOf(undefined));

  expect(rig.asks).toEqual([]);
});

test('the start window a waived session asks is asked only once', async () => {
  const rig = mountRestore();

  await rig.restore.openStartWindow(rig.adapter, startOf(START));
  await rig.restore.openStartWindow(rig.adapter, startOf(START));

  expect(rig.asks).toEqual([askOf(START)]);
});

test('a restored saved window decides the session so a later start window is not asked', async () => {
  const rig = mountRestore({ saved: { [SAVED_ACCOUNT_KEY]: SAVED }, listed: [SAVED.symbol] });

  await rig.restore.openStartWindow(rig.adapter, startOf(undefined));
  await settle();
  expect(rig.asks).toEqual([askOf(SAVED)]);
  await rig.restore.openStartWindow(rig.adapter, startOf(START));
  await settle();

  expect(rig.asks).toEqual([askOf(SAVED)]);
});

test('a user pick decides the session so a later start window is not asked', async () => {
  const rig = mountRestore({ saved: { [SAVED_ACCOUNT_KEY]: SAVED }, listed: [SAVED.symbol] });
  rig.session.selection.recordUserPick(SAVED_ACCOUNT_KEY, SAVED.symbol);

  await rig.restore.openStartWindow(rig.adapter, startOf(START));
  await settle();

  expect(rig.asks).toEqual([]);
});

test('a restore whose run disposal clears before its recheck still asks the start window', async () => {
  const rig = mountRestore({ saved: { [SAVED_ACCOUNT_KEY]: SAVED } });
  let disposedReads = 0;
  // The lookup's stale check reads the run disposed; the restore's own recheck reads it clear again.
  Object.defineProperty(rig.run, 'disposed', {
    configurable: true,
    get: () => {
      disposedReads += 1;
      return disposedReads === 2;
    },
  });
  const restoring = rig.restore.openStartWindow(rig.adapter, startOf(START));

  await answerSavedSearch(rig, true);
  await restoring;
  await settle();

  expect(rig.asks).toEqual([askOf(START)]);
});

interface CancelCase {
  readonly name: string;
  cancel(rig: Rig): void;
}

const CANCEL_CASES: readonly CancelCase[] = [
  {
    name: 'a session reset',
    cancel: (rig) => {
      rig.restore.resetForSession('disconnected', false);
    },
  },
  {
    name: 'a user pick',
    cancel: (rig) => {
      rig.session.selection.recordUserPick(SAVED_ACCOUNT_KEY, SAVED.symbol);
    },
  },
  { name: 'disposal', cancel: (rig) => rig.restore.dispose() },
];

for (const cancelCase of CANCEL_CASES) {
  test(`a restore cancelled by ${cancelCase.name} opens no window`, async () => {
    const rig = mountRestore({ saved: { [SAVED_ACCOUNT_KEY]: SAVED } });
    const restoring = rig.restore.restoreForAccount();
    await untilSearch(rig.host);

    cancelCase.cancel(rig);
    await emitSavedResult(rig.host);
    await restoring;
    await settle();

    expect(rig.asks).toEqual([]);
    expect(rig.session.targetSymbol.current).toBeUndefined();
  });
}
