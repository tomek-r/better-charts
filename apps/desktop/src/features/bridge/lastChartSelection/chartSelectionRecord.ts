import { loadLastChartSelection, saveLastChartSelection, type LastChartSelection } from './lastChartSelection';

/** Where one chart's saved selections live: one entry per account identity. */
export interface SelectionStorage {
  load(accountKey: string | undefined): LastChartSelection | undefined;
  save(accountKey: string, selection: LastChartSelection): void;
}

/** The window's own storage, which a chart uses when it was given none of its own. */
export const browserSelectionStorage: SelectionStorage = {
  load: (accountKey) => loadLastChartSelection(accountKey),
  save: (accountKey, selection) => saveLastChartSelection(accountKey, selection),
};

/** The account and symbol one chart's user picked, kept until that chart's session starts over. */
interface UserPick {
  accountKey: string | undefined;
  symbol: string;
}

export interface ChartSelectionRecord extends SelectionStorage {
  recordUserPick(accountKey: string | undefined, symbol: string): void;
  hasUserPicked(accountKey: string | undefined, symbol: string): boolean;
  clearUserPick(): void;
  subscribeToUserPicks(listener: () => void): () => void;
}

/**
 * One chart's saved selections and the pick its user made. Each chart keeps its own, so
 * several charts never overwrite each other's saved window or stop each other's restore.
 */
export function createChartSelectionRecord(storage: SelectionStorage = browserSelectionStorage): ChartSelectionRecord {
  // The session's default window is on screen before the saved one is read. Only a pick the
  // user made in this session may replace an account's saved window; a default, a fallback or
  // a failed restore never does. It lives as long as this chart's session.
  let userPick: UserPick | undefined;
  const userPickListeners = new Set<() => void>();

  const recordUserPick = (accountKey: string | undefined, symbol: string): void => {
    userPick = { accountKey, symbol };
    for (const listener of userPickListeners) {
      listener();
    }
  };

  /** The session starts over: the next one records only the picks made in it. */
  const clearUserPick = (): void => {
    userPick = undefined;
  };

  /** A pick of another symbol or account never vouches for the window shown. */
  const hasUserPicked = (accountKey: string | undefined, symbol: string): boolean =>
    Boolean(accountKey && userPick?.accountKey === accountKey && userPick.symbol === symbol);

  /** Lets the saved window's restore stop retrying the moment the user picks a window. */
  const subscribeToUserPicks = (listener: () => void) => {
    userPickListeners.add(listener);
    return () => {
      userPickListeners.delete(listener);
    };
  };

  return {
    load: (accountKey) => storage.load(accountKey),
    save: (accountKey, selection) => storage.save(accountKey, selection),
    recordUserPick,
    clearUserPick,
    hasUserPicked,
    subscribeToUserPicks,
  };
}
