import { expect } from 'vitest';
import type { BridgeSession } from '../../src/features/bridge/bridgeSession';
import type { SelectionStorage } from '../../src/features/bridge/lastChartSelection/chartSelectionRecord';
import type { LastChartSelection } from '../../src/features/bridge/lastChartSelection/lastChartSelection';
import {
  createSavedWindowRestore,
  createSavedWindowRestoreState,
  type SavedWindowRestoreState,
} from '../../src/features/bridge/lastChartSelection/savedWindowRestore';
import type { BridgeEffectRun } from '../../src/features/bridge/market/bridgeMarketRuntime';
import type { Mt5DataAdapter } from '../../src/features/chart/engine/bars/mt5DataAdapter';
import { createChartWorkspace, type ChartWorkspace } from '../../src/features/chart/workspace/chartWorkspace';
import { createIsolatedBridgeSession } from './isolatedBridgeSession';
import type { TauriHost } from './tauriHost';

/** The account a saved window belongs to, as the restore state names it. */
export type SavedAccount = NonNullable<SavedWindowRestoreState['connectedAccount']>;

/** The account whose saved window the saved-window cases restore. */
export const SAVED_ACCOUNT: SavedAccount = { accountLogin: '50123456', brokerServer: 'Broker-Demo' };
/** The storage key the selection record builds for that account. */
export const SAVED_ACCOUNT_KEY = '50123456@Broker-Demo';

/** One history window the restore asked the chart's adapter for. */
export interface HistoryAsk {
  readonly symbol: string;
  readonly timeframe: string;
  readonly bars: number;
}

/** The saved selections held in memory for one case; a save is kept for the loads that follow it. */
function createSelectionStorage(entries: Record<string, LastChartSelection>): SelectionStorage {
  const stored: Record<string, LastChartSelection> = { ...entries };
  return {
    load: (accountKey) => (accountKey === undefined ? undefined : stored[accountKey]),
    save: (accountKey, selection) => {
      stored[accountKey] = selection;
    },
  };
}

/** A data adapter that records every window the restore asks for, and answers each request at once. */
function recordingAdapter(asks: HistoryAsk[]): Mt5DataAdapter {
  return {
    requestHistory: (symbol: string, timeframe: string, bars: number): Promise<void> => {
      asks.push({ symbol, timeframe, bars });
      return Promise.resolve();
    },
  } as unknown as Mt5DataAdapter;
}

/** One restore mounted the way the market effect mounts it: a real session over a chart workspace. */
export interface SavedWindowRig {
  readonly host: TauriHost;
  readonly run: BridgeEffectRun;
  readonly state: SavedWindowRestoreState;
  readonly restore: ReturnType<typeof createSavedWindowRestore>;
  readonly session: BridgeSession;
  readonly workspace: ChartWorkspace;
  readonly adapter: Mt5DataAdapter;
  /** Every window the restore asked the adapter for, oldest first. */
  readonly asks: HistoryAsk[];
}

/** What one case hands the restore: its host, the windows it stored, and the intervals the terminal offers. */
export interface SavedWindowMount {
  readonly host: TauriHost;
  /** The windows stored per account identity; the session reads them through its selection storage. */
  readonly stored?: Record<string, LastChartSelection>;
  /** The storage a case brings itself, in place of the one built from `stored`. */
  readonly selectionStorage?: SelectionStorage;
  /** The intervals the terminal's handshake offered; undefined when it offered none. */
  readonly supportedTimeframes: readonly string[] | undefined;
  /** The adapter the restore asks through, built over the array its asks go in; a recording adapter by default. */
  readonly createAdapter?: (asks: HistoryAsk[]) => Mt5DataAdapter;
}

/** Mounts a restore for the saved account, on a real session that reads the case's storage and adapter. */
export function mountSavedWindowRig(mount: SavedWindowMount): SavedWindowRig {
  const asks: HistoryAsk[] = [];
  const adapter = mount.createAdapter?.(asks) ?? recordingAdapter(asks);
  const workspace = createChartWorkspace();
  workspace.adapterRef.current = adapter;
  const session = createIsolatedBridgeSession({
    workspace,
    selectionStorage: mount.selectionStorage ?? createSelectionStorage(mount.stored ?? {}),
  });
  const run: BridgeEffectRun = { disposed: false, bridgeState: 'connected' };
  const state = createSavedWindowRestoreState();
  state.connectedAccount = SAVED_ACCOUNT;
  state.supportedTimeframes = mount.supportedTimeframes;
  return {
    host: mount.host,
    run,
    state,
    restore: createSavedWindowRestore(run, session, workspace, state),
    session,
    workspace,
    adapter,
    asks,
  };
}

/** A restore that was abandoned asks for no window, and leaves the session's target and loading state empty. */
export function expectRestoreAbandoned(rig: SavedWindowRig): void {
  expect(rig.asks).toEqual([]);
  expect(rig.session.targetSymbol.current).toBeUndefined();
  expect(rig.session.stores.market.getState().symbolLoading).toBe(false);
}

/** The session and market state of a restore that opened the saved EURUSD window on M15 at once. */
export function expectSavedEurusdM15Opened(rig: SavedWindowRig): void {
  expect(rig.session.targetSymbol.current).toBe('EURUSD');
  expect(rig.session.loadingTimeframeRef.current).toBe('M15');
  expect(rig.session.requestedTickIntervalRef.current).toBeNull();
  const market = rig.session.stores.market.getState();
  expect(market.loadingTimeframe).toBe('M15');
  expect(market.symbolLoading).toBe(true);
  expect(market.tickPickPending).toBe(false);
}
