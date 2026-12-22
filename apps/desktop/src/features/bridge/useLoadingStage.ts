import { useStore } from 'zustand';
import type { BridgeStatus } from '../../shared/bridge/types';
import { useBridgeStoresOf } from './BridgeSessionProvider';

/** What the loading screen's words are decided by: the bridge's state and the chart's pending load. */
export interface LoadingStage {
  state: BridgeStatus['state'];
  historyReaderConnected: boolean | undefined;
  tickPickPending: boolean;
  /** Undefined once the pending window landed; a tick-built chart then still waits for its ticks. */
  historyWaitStartedAtMs: number | undefined;
  /** The symbol the last history request asked for; undefined while no request has named one. */
  symbol: string | undefined;
}

/** The loading screen's hint for the stage the app is in, checked in the order the waits end. */
export function loadingStageText(stage: LoadingStage): string {
  if (stage.state !== 'connected') {
    return 'Connecting to MetaTrader 5…';
  }
  if (stage.historyReaderConnected === false) {
    return 'Connected to MetaTrader 5. Waiting for its history reader…';
  }
  const symbol = stage.symbol ?? 'chart';
  if (stage.tickPickPending && stage.historyWaitStartedAtMs === undefined) {
    return `Loading ${symbol} ticks…`;
  }
  return `Loading ${symbol} data…`;
}

/**
 * The stage the app is in, as the loading screen's hint. Every subscription is one primitive, so a heartbeat
 * that leaves the stage as it was reaches no render.
 */
export function useLoadingStageText(): string {
  const stores = useBridgeStoresOf('useLoadingStageText');
  const state = useStore(stores.connection, (connection) => connection.status.state);
  const historyReaderConnected = useStore(stores.connection, (connection) => connection.status.historyReaderConnected);
  const tickPickPending = useStore(stores.market, (market) => market.tickPickPending);
  const historyWaitStartedAtMs = useStore(stores.market, (market) => market.historyWaitStartedAtMs);
  const symbol = useStore(stores.market, (market) => market.historyWaitSymbol);
  return loadingStageText({ state, historyReaderConnected, tickPickPending, historyWaitStartedAtMs, symbol });
}
