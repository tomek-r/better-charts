import { useEffect } from 'react';
import type { AccountSnapshot, BridgeStatus } from '../../../shared/bridge/types';
import type { ChartSelectionRecord } from './chartSelectionRecord';
import { accountIdentityKey, isSameChartSelection } from './lastChartSelection';

/** The chart window on screen. */
export interface ChartSelectionWindow {
  symbol?: string | undefined;
  timeframe?: string | undefined;
  /** True while a window pick or account restore is still waiting for its snapshot. */
  pending?: boolean | undefined;
}

/**
 * Keeps the connected account's saved chart selection current, so the next
 * start can reopen it. Only the window itself is stored; the account identity
 * lives in the storage key. Each chart keeps its own record, so several charts
 * never overwrite each other's saved selection.
 */
export function useLastChartSelectionEffects(
  selection: ChartSelectionRecord,
  shown: ChartSelectionWindow,
  status: BridgeStatus,
  account: Pick<AccountSnapshot, 'accountLogin' | 'brokerServer'> | undefined,
): void {
  const { symbol, timeframe, pending } = shown;
  const { state, account: statusAccount, server: statusServer } = status;
  const login = account?.accountLogin;
  const server = account?.brokerServer;
  useEffect(() => {
    const accountKey = accountIdentityKey(login, server);
    if (state !== 'connected' || !accountKey) {
      return;
    }
    // The window on screen belongs to the status' account; a snapshot that still
    // shows the previous session must not be stored under this one.
    const statusAccountKey = accountIdentityKey(statusAccount, statusServer);
    if (statusAccountKey && statusAccountKey !== accountKey) {
      return;
    }
    if (!symbol || !timeframe) {
      return;
    }
    // A pick or restore still waiting for its snapshot leaves the previous account's
    // (or the default) window in `snapshot`, which must not replace the saved selection
    // of the account that just connected.
    if (pending) {
      return;
    }
    const shownSelection = { symbol, timeframe };
    const saved = selection.load(accountKey);
    // Only a pick made in this session replaces a saved window; a default, a fallback
    // or a failed restore leaves it as it is, and a window with nothing saved is kept.
    if (saved && !selection.hasUserPicked(accountKey, symbol) && !isSameChartSelection(saved, shownSelection)) {
      return;
    }
    selection.save(accountKey, shownSelection);
  }, [selection, login, server, state, statusAccount, statusServer, symbol, timeframe, pending]);
}
