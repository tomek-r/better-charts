// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createBridgeSession, type BridgeSession } from '../src/features/bridge/bridgeSession';
import { createBridgeStartup } from '../src/features/bridge/bridgeStartup';
import { createSharedBridgeStores } from '../src/features/bridge/bridgeSessionStores';
import type { LastChartSelection } from '../src/features/bridge/lastChartSelection/lastChartSelection';
import {
  createSavedWindowRestore,
  createSavedWindowRestoreState,
  type SavedWindowRestoreState,
} from '../src/features/bridge/lastChartSelection/savedWindowRestore';
import type { BridgeEffectRun } from '../src/features/bridge/market/bridgeMarketRuntime';
import { Mt5DataAdapter } from '../src/features/chart/engine/bars/mt5DataAdapter';
import type { ChartController } from '../src/features/chart/engine/surface/chartController';
import { createChartWorkspace } from '../src/features/chart/workspace/chartWorkspace';
import type { BridgeStatus } from '../src/shared/bridge/types';

/** The account the bridge published, which the saved window is stored under. */
const CONNECTED_ACCOUNT = { accountLogin: '50123456', brokerServer: 'Broker-Demo' };

/** The storage key that account's saved window is kept under. */
const ACCOUNT_KEY = '50123456@Broker-Demo';

/** The window the account's chart showed last, which every new session asks for again. */
const SAVED_WINDOW: LastChartSelection = { symbol: 'EURUSD', timeframe: 'H1' };

/** Another window, which the live session shows instead of the saved one. */
const OTHER_WINDOW: LastChartSelection = { symbol: 'GBPUSD', timeframe: 'M15' };

/** The timeframes the terminal advertised while it does not offer the saved H1. */
const OFFERED_TIMEFRAMES: readonly string[] = ['M1'];

/** The bars the recorded chart's pane asks a history window for. */
const PANE_BARS = 250;

/** One history window the restore asked the adapter for. */
interface HistoryRequest {
  readonly symbol: string;
  readonly timeframe: string;
  readonly bars: number;
}

/** The history window of the start window the session owes: the chart's pane of the window's own series. */
const START_WINDOW_REQUEST: HistoryRequest = {
  symbol: OTHER_WINDOW.symbol,
  timeframe: OTHER_WINDOW.timeframe,
  bars: PANE_BARS,
};

/** One restore over a chart's real stores, bridge session and history adapter, with what it did recorded. */
interface RestoreRig {
  readonly run: BridgeEffectRun;
  readonly state: SavedWindowRestoreState;
  readonly restore: ReturnType<typeof createSavedWindowRestore>;
  readonly session: BridgeSession;
  readonly adapter: Mt5DataAdapter;
  /** The history windows the restore asked the adapter for, oldest first. */
  readonly requests: HistoryRequest[];
  /** The symbols the chart was told to show, oldest first. */
  readonly chartSymbols: string[];
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

/** Builds one chart's restore over its real stores and session, a recording chart and a recording adapter. */
function createRestoreRig(): RestoreRig {
  const workspace = createChartWorkspace();
  const chartSymbols: string[] = [];
  workspace.chart.current = {
    initialHistoryBars: () => PANE_BARS,
    setSymbol: (symbol: string) => {
      chartSymbols.push(symbol);
    },
    replaceHistory: () => false,
  } as unknown as ChartController;
  const requests: HistoryRequest[] = [];
  const adapter = new Mt5DataAdapter({
    requestHistory: (request) => {
      requests.push(request);
      return Promise.resolve();
    },
    requestHistoryPage: () => Promise.resolve(),
  });
  workspace.adapterRef.current = adapter;
  const selections = new Map<string, LastChartSelection>();
  const session = createBridgeSession({
    shared: { stores: createSharedBridgeStores(), startup: createBridgeStartup() },
    workspace,
    selectionStorage: {
      load: (accountKey) => (accountKey === undefined ? undefined : selections.get(accountKey)),
      save: (accountKey, saved) => {
        selections.set(accountKey, saved);
      },
    },
  });
  const run: BridgeEffectRun = { disposed: false, bridgeState: 'connected' };
  const state = createSavedWindowRestoreState();
  return {
    run,
    state,
    session,
    adapter,
    requests,
    chartSymbols,
    restore: createSavedWindowRestore(run, session, workspace, state),
  };
}

/** Builds one restore whose connected account has the saved window stored. */
function createSavedWindowRig(): RestoreRig {
  const rig = createRestoreRig();
  rig.state.connectedAccount = CONNECTED_ACCOUNT;
  rig.session.selection.save(ACCOUNT_KEY, SAVED_WINDOW);
  return rig;
}

/**
 * Watches the window the host reopens: the live session showed the saved window, the reset that ended it
 * emptied the chart, so the next restore watches what the host brings back instead of asking for it.
 */
async function watchHostReopenedWindow(rig: RestoreRig): Promise<void> {
  rig.session.currentSymbol.current = SAVED_WINDOW.symbol;
  rig.session.currentTimeframe.current = SAVED_WINDOW.timeframe;
  rig.restore.resetForSession('connected', true);
  rig.session.currentSymbol.current = undefined;
  rig.session.currentTimeframe.current = undefined;
  await rig.restore.openStartWindow(rig.adapter, {
    shownWindow: undefined,
    account: CONNECTED_ACCOUNT,
    supportedTimeframes: rig.state.supportedTimeframes,
  });
}

/** One reset of a session that was watching the saved window the host reopened. */
interface WatchedResetCase {
  /** The specification the test reads. */
  readonly name: string;
  /** The bridge state the run was in when the reset arrived. */
  readonly bridgeState: BridgeStatus['state'];
  readonly nextState: BridgeStatus['state'];
  readonly owesSavedWindow: boolean;
}

const WATCHED_RESET_CASES: readonly WatchedResetCase[] = [
  {
    name: 'a protocol error that ends a connected session asking for the saved window leaves it owing nothing',
    bridgeState: 'connected',
    nextState: 'protocol_error',
    owesSavedWindow: false,
  },
  {
    name: 'a protocol error after the asking session lost its bridge leaves the next session owing the window',
    bridgeState: 'disconnected',
    nextState: 'protocol_error',
    owesSavedWindow: true,
  },
  {
    name: 'a reset that is no protocol error leaves the next session owing the saved window it was asked for',
    bridgeState: 'connected',
    nextState: 'disconnected',
    owesSavedWindow: true,
  },
];

for (const resetCase of WATCHED_RESET_CASES) {
  test(resetCase.name, async () => {
    const rig = createSavedWindowRig();
    await watchHostReopenedWindow(rig);
    rig.run.bridgeState = resetCase.bridgeState;

    expect(rig.restore.resetForSession(resetCase.nextState, false)).toBe(resetCase.owesSavedWindow);
  });
}

test('a protocol error with no window asked for leaves the next session owing the saved window', () => {
  const rig = createSavedWindowRig();

  expect(rig.restore.resetForSession('protocol_error', false)).toBe(true);
});

/** One reset of a session whose chart showed `liveWindow` when it arrived. */
interface ReopenCase {
  /** The specification the test reads. */
  readonly name: string;
  readonly liveWindow: LastChartSelection;
  readonly nextState: BridgeStatus['state'];
  readonly sameBridgeIdentity: boolean;
  readonly owesSavedWindow: boolean;
}

const REOPEN_CASES: readonly ReopenCase[] = [
  {
    name: 'the host reopens the saved window the live session showed, so the next session owes nothing',
    liveWindow: SAVED_WINDOW,
    nextState: 'disconnected',
    sameBridgeIdentity: false,
    owesSavedWindow: false,
  },
  {
    name: 'a reconnect on another bridge identity leaves the next session owing the window it showed',
    liveWindow: SAVED_WINDOW,
    nextState: 'connected',
    sameBridgeIdentity: false,
    owesSavedWindow: true,
  },
  {
    name: 'a live session that showed another window leaves the next session owing the saved window',
    liveWindow: OTHER_WINDOW,
    nextState: 'disconnected',
    sameBridgeIdentity: false,
    owesSavedWindow: true,
  },
  {
    name: 'a live session that showed another symbol on the saved timeframe leaves the saved window owed',
    liveWindow: { ...SAVED_WINDOW, symbol: 'GBPUSD' },
    nextState: 'disconnected',
    sameBridgeIdentity: false,
    owesSavedWindow: true,
  },
];

for (const reopenCase of REOPEN_CASES) {
  test(reopenCase.name, () => {
    const rig = createSavedWindowRig();
    rig.session.currentSymbol.current = reopenCase.liveWindow.symbol;
    rig.session.currentTimeframe.current = reopenCase.liveWindow.timeframe;

    expect(rig.restore.resetForSession(reopenCase.nextState, reopenCase.sameBridgeIdentity)).toBe(
      reopenCase.owesSavedWindow,
    );
  });
}

/** One reset of a session that is skipping the saved window a protocol error refused. */
interface RefusalStep {
  readonly nextState: BridgeStatus['state'];
  readonly owesSavedWindow: boolean;
}

const REFUSAL_STEPS: readonly RefusalStep[] = [
  { nextState: 'protocol_error', owesSavedWindow: false },
  { nextState: 'disconnected', owesSavedWindow: false },
  { nextState: 'connected', owesSavedWindow: false },
  { nextState: 'disconnected', owesSavedWindow: true },
];

test('a refused saved window stays skipped until a connected reset clears the refusal', async () => {
  const rig = createSavedWindowRig();
  await watchHostReopenedWindow(rig);

  const answers = REFUSAL_STEPS.map((step) => rig.restore.resetForSession(step.nextState, false));

  expect(answers).toEqual(REFUSAL_STEPS.map((step) => step.owesSavedWindow));
});

test('a reset leaves the next session free to ask for the window it starts on', async () => {
  const rig = createRestoreRig();
  rig.state.connectedAccount = CONNECTED_ACCOUNT;
  rig.restore.resetForSession('connected', true);

  await rig.restore.openStartWindow(rig.adapter, {
    shownWindow: OTHER_WINDOW,
    account: CONNECTED_ACCOUNT,
    supportedTimeframes: [],
  });

  expect(rig.requests).toEqual([START_WINDOW_REQUEST]);
});

/** The ways a session takes the restore's work over: the user's pick, a reset and the dispose. */
const SESSION_ENDINGS: readonly { readonly name: string; end(rig: RestoreRig): void }[] = [
  { name: 'a user pick', end: (rig) => rig.session.selection.recordUserPick(ACCOUNT_KEY, SAVED_WINDOW.symbol) },
  { name: 'a session reset', end: (rig) => rig.restore.resetForSession('connected', true) },
  { name: 'the dispose', end: (rig) => rig.restore.dispose() },
];

for (const ending of SESSION_ENDINGS) {
  test(`${ending.name} drops the saved bars picture, the watch and the retried notice`, async () => {
    const rig = createSavedWindowRig();
    await watchHostReopenedWindow(rig);
    rig.session.stores.market.setters.setSavedBarsShown(true);
    // A failure of the watched series names its symbol, which the notice keeps between the asks.
    expect(rig.restore.onWindowFailed(SAVED_WINDOW.symbol, SAVED_WINDOW.timeframe)).toBe(true);
    expect(rig.session.stores.market.getState().retriedSavedSymbol).toBe(SAVED_WINDOW.symbol);

    ending.end(rig);

    expect(rig.session.stores.market.getState().savedBarsShown).toBe(false);
    expect(rig.chartSymbols).toEqual(['']);
    expect(rig.session.stores.market.getState().retriedSavedSymbol).toBeUndefined();
    expect(rig.restore.onWindowFailed(SAVED_WINDOW.symbol, SAVED_WINDOW.timeframe)).toBe(false);
  });

  test(`${ending.name} releases the empty chart held for a saved window the terminal does not offer`, async () => {
    const rig = createSavedWindowRig();
    rig.state.supportedTimeframes = OFFERED_TIMEFRAMES;
    await rig.restore.openStartWindow(rig.adapter, {
      shownWindow: undefined,
      account: CONNECTED_ACCOUNT,
      supportedTimeframes: OFFERED_TIMEFRAMES,
    });
    expect(rig.session.stores.market.getState().unservedSavedChart).toEqual(SAVED_WINDOW);

    ending.end(rig);

    expect(rig.session.stores.market.getState().unservedSavedChart).toBeUndefined();
    expect(rig.session.targetSymbol.current).toBeUndefined();
  });
}

test('the dispose unsubscribes the pick, so a later pick leaves the picture and the notice alone', () => {
  const rig = createRestoreRig();
  rig.restore.dispose();
  rig.session.stores.market.setters.setSavedBarsShown(true);
  rig.session.stores.market.setters.setRetriedSavedSymbol(SAVED_WINDOW.symbol);

  rig.session.selection.recordUserPick(ACCOUNT_KEY, SAVED_WINDOW.symbol);

  expect(rig.session.stores.market.getState().savedBarsShown).toBe(true);
  expect(rig.session.stores.market.getState().retriedSavedSymbol).toBe(SAVED_WINDOW.symbol);
  expect(rig.chartSymbols).toEqual([]);
});
