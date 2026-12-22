import type { BridgeSessionStores } from '../bridgeSessionStores';

export type HistoryWaitSetters = Pick<
  BridgeSessionStores['market']['setters'],
  'setHistoryWaitStartedAtMs' | 'setHistoryUnavailable'
>;

export type HistoryWaitBeginSetters = HistoryWaitSetters &
  Pick<BridgeSessionStores['market']['setters'], 'setHistoryWaitSymbol'>;

/** A new initial history request supersedes any earlier wait or "no data" outcome. */
export function beginHistoryWait(setters: HistoryWaitBeginSetters, symbol: string | undefined): void {
  setters.setHistoryUnavailable(undefined);
  setters.setHistoryWaitStartedAtMs(Date.now());
  setters.setHistoryWaitSymbol(symbol);
}

/** Snapshot arrived, request failed, or the session was reset: nothing is pending any more. */
export function endHistoryWait(setters: HistoryWaitSetters): void {
  setters.setHistoryUnavailable(undefined);
  setters.setHistoryWaitStartedAtMs(undefined);
}
