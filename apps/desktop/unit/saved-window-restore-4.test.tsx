// @vitest-environment jsdom
import { afterEach, expect, test } from 'vitest';
import { createBridgeSession, type BridgeSession } from '../src/features/bridge/bridgeSession';
import { createSharedBridgeStores } from '../src/features/bridge/bridgeSessionStores';
import { createBridgeStartup } from '../src/features/bridge/bridgeStartup';
import type { LastChartSelection } from '../src/features/bridge/lastChartSelection/lastChartSelection';
import {
  createSavedWindowRestore,
  createSavedWindowRestoreState,
  type SavedWindowRestoreState,
} from '../src/features/bridge/lastChartSelection/savedWindowRestore';
import type { BridgeEffectRun } from '../src/features/bridge/market/bridgeMarketRuntime';
import type { Mt5DataAdapter } from '../src/features/chart/engine/bars/mt5DataAdapter';
import type { ChartController } from '../src/features/chart/engine/surface/chartController';
import { createChartWorkspace, type ChartWorkspace } from '../src/features/chart/workspace/chartWorkspace';
import type { AccountSnapshot, Candle } from '../src/shared/bridge/types';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';

type AccountIdentity = Pick<AccountSnapshot, 'accountLogin' | 'brokerServer'>;

/** The window the account saved and the restore asks for, plus another window a chart may already show. */
const SAVED: LastChartSelection = { symbol: 'EURUSD', timeframe: 'M15' };
const OTHER: LastChartSelection = { symbol: 'GBPUSD', timeframe: 'H1' };
/** The window the host boots on, which a session that waived the saved window still asks for. */
const START: LastChartSelection = { symbol: 'USDJPY', timeframe: 'H4' };

/** The account the bridge connects, and the storage key its saved window lives under. */
const ACCOUNT: AccountIdentity = { accountLogin: '50123456', brokerServer: 'Broker-Demo' };
const ACCOUNT_KEY = '50123456@Broker-Demo';

/** The bars the pane measures it needs, which every window request of the test asks for. */
const PANE_BARS = 180;

/** What the host saved for the window: the picture the chart draws while the live window is asked for. */
const SAVED_BARS: Candle[] = [
  {
    timeMs: 1_700_000_000_000,
    open: '1.0850',
    high: '1.0860',
    low: '1.0840',
    close: '1.0855',
    tickVolume: 12,
    spread: 8,
    realVolume: 0,
  },
];

/** One window request the adapter received. */
interface HistoryRequest {
  readonly symbol: string;
  readonly timeframe: string;
  readonly bars: number;
}

/** What the restore asked the one chart to do. */
interface ChartCalls {
  readonly symbols: string[];
  replaced: number;
}

interface Rig {
  readonly restore: ReturnType<typeof createSavedWindowRestore>;
  readonly session: BridgeSession;
  readonly workspace: ChartWorkspace;
  readonly run: BridgeEffectRun;
  readonly state: SavedWindowRestoreState;
  readonly host: TauriHost;
  readonly adapter: Mt5DataAdapter;
  readonly requests: HistoryRequest[];
  readonly chart: ChartCalls;
  /** Lets the scripted host answer the symbol lookup the restore waits on, as listed or not. */
  answerLookup(listed: boolean): Promise<void>;
}

interface RigOptions {
  /** The window the account saved for the live session it showed last. */
  readonly saved?: LastChartSelection | undefined;
  /** The window the chart shows before the restore runs. */
  readonly shown?: LastChartSelection | undefined;
  /** The account the bridge connected; a given undefined means the bridge names none. */
  readonly account?: AccountIdentity | undefined;
}

const rigs: Rig[] = [];

afterEach(async () => {
  for (const rig of rigs.splice(0)) {
    rig.restore.dispose();
    await settleHost();
    await rig.host.emit('symbol-search-result', { query: SAVED.symbol, symbols: [] });
    rig.host.restore();
  }
});

/** Lets the scripted answers land and the lookup they started reach its listener. */
function settleHost(): Promise<void> {
  return new Promise((done) => setTimeout(done, 0));
}

/** A chart that records what the restore draws on it and measures the pane like an empty one. */
function recordingChart(calls: ChartCalls): ChartController {
  return {
    initialHistoryBars: () => PANE_BARS,
    getData: () => [],
    setSymbol: (symbol: string) => {
      calls.symbols.push(symbol);
    },
    setPricePrecision: () => undefined,
    replaceHistory: () => {
      calls.replaced += 1;
      return true;
    },
    resetView: () => undefined,
  } as unknown as ChartController;
}

/** An adapter that records every history request the restore sends it. */
function recordingAdapter(requests: HistoryRequest[]): Mt5DataAdapter {
  return {
    requestHistory: (symbol: string, timeframe: string, bars: number) => {
      requests.push({ symbol, timeframe, bars });
      return Promise.resolve();
    },
  } as unknown as Mt5DataAdapter;
}

/** One restore on a chart of its own, with a scripted host that answers the saved bars and the lookup. */
function createRig(options: RigOptions = {}): Rig {
  const host = createTauriHost({ load_cached_bars: () => SAVED_BARS, search_symbols: () => null });
  const requests: HistoryRequest[] = [];
  const chart: ChartCalls = { symbols: [], replaced: 0 };
  const workspace = createChartWorkspace();
  const adapter = recordingAdapter(requests);
  workspace.chart.current = recordingChart(chart);
  workspace.adapterRef.current = adapter;
  const stored = new Map<string, LastChartSelection>();
  if (options.saved) {
    stored.set(ACCOUNT_KEY, options.saved);
  }
  const session = createBridgeSession({
    shared: { stores: createSharedBridgeStores(), startup: createBridgeStartup() },
    workspace,
    selectionStorage: {
      load: (accountKey) => (accountKey === undefined ? undefined : stored.get(accountKey)),
      save: (accountKey, selection) => {
        stored.set(accountKey, selection);
      },
    },
  });
  if (options.shown) {
    session.currentSymbol.current = options.shown.symbol;
    session.currentTimeframe.current = options.shown.timeframe;
  }
  const run: BridgeEffectRun = { disposed: false, bridgeState: 'connected' };
  const state = createSavedWindowRestoreState();
  state.connectedAccount = 'account' in options ? options.account : ACCOUNT;
  const resources = {
    chart: workspace.chart,
    adapterRef: workspace.adapterRef,
    chartBridge: workspace.chartBridge,
  };
  const restore = createSavedWindowRestore(run, session, resources, state);
  const rig: Rig = {
    restore,
    session,
    workspace,
    run,
    state,
    host,
    adapter,
    requests,
    chart,
    async answerLookup(listed) {
      await settleHost();
      await host.emit('symbol-search-result', {
        query: SAVED.symbol,
        symbols: listed ? [{ symbol: SAVED.symbol }] : [],
      });
    },
  };
  rigs.push(rig);
  return rig;
}

/** What the bootstrap hands openStartWindow: the window it starts on and the account the bridge names. */
function startOf(shownWindow: LastChartSelection | undefined, account: AccountIdentity | undefined) {
  return { shownWindow, account, supportedTimeframes: undefined };
}

/** The window request the adapter receives for a native timeframe, measured like the pane. */
function requestOf(selection: LastChartSelection): HistoryRequest {
  return { symbol: selection.symbol, timeframe: selection.timeframe, bars: PANE_BARS };
}

/** How many times the restore asked the host for the saved bars of the window. */
function savedBarsLoads(rig: Rig): number {
  return rig.host.calls.filter((call) => call.command === 'load_cached_bars').length;
}

test('openStartWindow asks the start window again on every call when the bridge names no account', async () => {
  const rig = createRig();
  const start = startOf(START, undefined);

  await rig.restore.openStartWindow(rig.adapter, start);
  await rig.restore.openStartWindow(rig.adapter, start);

  expect(rig.requests).toStrictEqual([requestOf(START), requestOf(START)]);
});

test('openStartWindow without an account identity or a start window asks nothing', async () => {
  const rig = createRig();

  await rig.restore.openStartWindow(rig.adapter, startOf(undefined, undefined));

  expect(rig.requests).toStrictEqual([]);
});

const STOPPED_RUNS: readonly { name: string; stop: (run: BridgeEffectRun) => void }[] = [
  {
    name: 'a disposed run',
    stop: (run) => {
      run.disposed = true;
    },
  },
  {
    name: 'a run that is not connected',
    stop: (run) => {
      run.bridgeState = 'connecting';
    },
  },
];

for (const stopped of STOPPED_RUNS) {
  test(`openStartWindow asks no window in ${stopped.name}`, async () => {
    const rig = createRig();
    stopped.stop(rig.run);

    await rig.restore.openStartWindow(rig.adapter, startOf(START, undefined));

    expect(rig.requests).toStrictEqual([]);
  });
}

const GUARD_CASES: readonly { name: string; block: (rig: Rig) => void; restores: boolean }[] = [
  {
    name: 'restores the saved window of a connected run with an adapter',
    block: () => undefined,
    restores: true,
  },
  {
    name: 'restores nothing when the run is disposed',
    block: (rig) => {
      rig.run.disposed = true;
    },
    restores: false,
  },
  {
    name: 'restores nothing when the bridge is not connected',
    block: (rig) => {
      rig.run.bridgeState = 'connecting';
    },
    restores: false,
  },
  {
    name: 'restores nothing without an adapter',
    block: (rig) => {
      rig.workspace.adapterRef.current = null;
    },
    restores: false,
  },
  {
    name: 'restores nothing without a connected account',
    block: (rig) => {
      rig.state.connectedAccount = undefined;
    },
    restores: false,
  },
];

for (const guard of GUARD_CASES) {
  test(`restoreForAccount ${guard.name}`, async () => {
    const rig = createRig({ saved: SAVED });
    guard.block(rig);
    const restoring = rig.restore.restoreForAccount();

    await rig.answerLookup(true);
    await restoring;

    expect(savedBarsLoads(rig)).toBe(guard.restores ? 1 : 0);
  });
}

test('restoreForAccount waits for a whole account identity and restores its saved window once', async () => {
  const rig = createRig({ saved: SAVED });
  rig.state.connectedAccount = { accountLogin: ACCOUNT.accountLogin, brokerServer: '' };
  await rig.restore.restoreForAccount();
  expect(savedBarsLoads(rig)).toBe(0);

  rig.state.connectedAccount = ACCOUNT;
  const restoring = rig.restore.restoreForAccount();
  await rig.answerLookup(false);
  await restoring;
  expect(savedBarsLoads(rig)).toBe(1);

  await rig.restore.restoreForAccount();
  expect(savedBarsLoads(rig)).toBe(1);
});

test('a session that showed the saved window watches for the host to reopen it', async () => {
  const rig = createRig({ saved: SAVED, shown: SAVED });
  expect(rig.restore.resetForSession('disconnected', false)).toBe(false);
  // The reset empties the chart before the next session decides its own window.
  rig.session.currentSymbol.current = undefined;
  rig.session.currentTimeframe.current = undefined;

  await rig.restore.openStartWindow(rig.adapter, startOf(undefined, ACCOUNT));

  expect(savedBarsLoads(rig)).toBe(0);
  expect(rig.requests).toStrictEqual([]);
  expect(rig.restore.onWindowFailed(SAVED.symbol, SAVED.timeframe)).toBe(true);
  expect(rig.restore.onWindowFailed(SAVED.symbol, 'M5')).toBe(false);
});

test('a reset while the bridge is not connected keeps the window the live session showed', async () => {
  const rig = createRig({ saved: SAVED, shown: SAVED });
  rig.restore.resetForSession('disconnected', false);
  rig.run.bridgeState = 'disconnected';
  rig.session.currentSymbol.current = undefined;
  rig.session.currentTimeframe.current = undefined;

  rig.restore.resetForSession('disconnected', false);
  rig.run.bridgeState = 'connected';
  await rig.restore.openStartWindow(rig.adapter, startOf(undefined, ACCOUNT));

  expect(savedBarsLoads(rig)).toBe(0);
  expect(rig.restore.onWindowFailed(SAVED.symbol, SAVED.timeframe)).toBe(true);
});

const PICTURE_CASES: readonly { name: string; shown: LastChartSelection | undefined; drawn: boolean }[] = [
  { name: 'is drawn for an empty chart', shown: undefined, drawn: true },
  { name: 'is not drawn for a chart already showing another window', shown: OTHER, drawn: false },
];

for (const picture of PICTURE_CASES) {
  test(`the saved bars picture ${picture.name}`, async () => {
    const rig = createRig({ saved: SAVED, shown: picture.shown });
    const restoring = rig.restore.restoreForAccount();

    await rig.answerLookup(true);
    await restoring;

    expect(rig.chart.symbols).toStrictEqual(picture.drawn ? [SAVED.symbol] : []);
    expect(rig.chart.replaced).toBe(picture.drawn ? 1 : 0);
    expect(rig.session.stores.market.getState().savedBarsShown).toBe(picture.drawn);
  });
}

const POST_ATTEMPT_CASES: readonly { name: string; listed: boolean; asked: LastChartSelection[] }[] = [
  { name: 'asks no start window once it is opened', listed: true, asked: [SAVED] },
  { name: 'asks the start window when the broker does not list it', listed: false, asked: [START] },
];

for (const attempt of POST_ATTEMPT_CASES) {
  test(`a saved window the bridge ${attempt.name}`, async () => {
    const rig = createRig({ saved: SAVED });
    const restoring = rig.restore.openStartWindow(rig.adapter, startOf(START, ACCOUNT));

    await rig.answerLookup(attempt.listed);
    await restoring;

    expect(rig.requests).toStrictEqual(attempt.asked.map(requestOf));
  });
}

test('a restore taken over while its lookup is pending asks no start window', async () => {
  const rig = createRig({ saved: SAVED });
  const restoring = rig.restore.openStartWindow(rig.adapter, startOf(START, ACCOUNT));

  await settleHost();
  rig.restore.dispose();
  await rig.host.emit('symbol-search-result', { query: SAVED.symbol, symbols: [] });
  await restoring;

  expect(rig.requests).toStrictEqual([]);
});

test('a session that waived the saved window still asks the start window it owes', async () => {
  const rig = createRig();

  await rig.restore.openStartWindow(rig.adapter, startOf(undefined, ACCOUNT));
  expect(rig.requests).toStrictEqual([]);

  await rig.restore.openStartWindow(rig.adapter, startOf(START, ACCOUNT));
  expect(rig.requests).toStrictEqual([requestOf(START)]);
});

test('resetForSession without a connected account owes no saved window', () => {
  const rig = createRig({ saved: SAVED, shown: SAVED, account: undefined });

  expect(rig.restore.resetForSession('disconnected', false)).toBe(false);
});
