import { timeframeOptions } from '../../../shared/bridge/timeframes';
import { isDrawableInterval } from '../../../shared/bridge/chartIntervalModel';
import { isTickBuiltInterval, seriesTimeframeOf } from '../../../shared/bridge/chartIntervals';

/** The chart window one account was last watching: a symbol and a timeframe, nothing else. */
export interface LastChartSelection {
  symbol: string;
  timeframe: string;
}

export const lastChartSelectionKey = 'better-charts.last-chart-selection.v1';

// The session's default window is on screen before the saved one is read. Only a
// pick the user made in this session may replace an account's saved window; a
// default, a fallback or a failed restore never does. Page-wide, because the
// record outlives the pick's own chart window until the session starts over.
let userPick: { accountKey: string | undefined; symbol: string } | undefined;

type UserPickListener = () => void;

const userPickListeners = new Set<UserPickListener>();

export function recordUserPickForAccount(accountKey: string | undefined, symbol: string): void {
  userPick = { accountKey, symbol };
  for (const listener of userPickListeners) {
    listener();
  }
}

/** The session starts over: the next one records only the picks made in it. */
export function clearUserPickAccount(): void {
  userPick = undefined;
}

/** Whether the user picked `symbol` in this session: a failed pick of another symbol never vouches for the one shown. */
export function hasUserPickedForAccount(accountKey: string | undefined, symbol: string): boolean {
  return Boolean(accountKey && userPick?.accountKey === accountKey && userPick.symbol === symbol);
}

/** Lets the saved window's restore stop retrying the moment the user picks a window. */
export function subscribeToUserPicks(listener: UserPickListener): () => void {
  userPickListeners.add(listener);
  return () => {
    userPickListeners.delete(listener);
  };
}

/** One entry per account identity; the identity itself is the storage key. */
type StoredSelections = Record<string, LastChartSelection>;

const knownTimeframes = new Set(timeframeOptions.map((option) => option.wire));

/**
 * Storage key for one account. Both halves are required, so a half identity is
 * never stored and one account's entry can never answer another's.
 */
export function accountIdentityKey(login: string | undefined, server: string | undefined): string | undefined {
  const trimmedLogin = login?.trim();
  const trimmedServer = server?.trim();
  if (!trimmedLogin || !trimmedServer) {
    return undefined;
  }
  return `${trimmedLogin}@${trimmedServer}`;
}

/** True when both describe the same window; a missing side never matches. */
export function isSameChartSelection(
  first: LastChartSelection | undefined,
  second: LastChartSelection | undefined,
): boolean {
  return Boolean(first && second && first.symbol === second.symbol && first.timeframe === second.timeframe);
}

/**
 * The saved selection when its interval is one this app serves: a
 * `config/timeframes.json` code and, when the handshake advertises any, one of
 * those, or any tick-built interval this app draws from the symbol's raw ticks
 * itself. An aggregated interval needs its base timeframe served, because that
 * is the series the chart asks the bridge for. An empty handshake list means
 * "not reported", as in the timeframe bar.
 */
export function restorableSelection(
  selection: LastChartSelection | undefined,
  supportedTimeframes: readonly string[] | undefined,
): LastChartSelection | undefined {
  if (!selection || !isDrawableInterval(selection.timeframe)) {
    return undefined;
  }
  if (isTickBuiltInterval(selection.timeframe)) {
    return selection;
  }
  const served = supportedTimeframes?.length ? supportedTimeframes : [...knownTimeframes];
  return served.includes(seriesTimeframeOf(selection.timeframe)) ? selection : undefined;
}

function readSelection(value: unknown): LastChartSelection | undefined {
  if (!value || typeof value !== 'object') {
    return undefined;
  }
  const { symbol, timeframe } = value as Record<string, unknown>;
  if (typeof symbol !== 'string' || typeof timeframe !== 'string' || !symbol || !timeframe) {
    return undefined;
  }
  return { symbol, timeframe };
}

/** Every readable entry; anything that is not a symbol+timeframe pair is dropped. */
function readSelections(storage: Pick<Storage, 'getItem'>): StoredSelections {
  let value: unknown;
  try {
    value = JSON.parse(storage.getItem(lastChartSelectionKey) ?? '{}');
  } catch (error) {
    if (!(error instanceof SyntaxError)) {
      throw error;
    }
    // Unreadable text is replaced by the next save instead of blocking it.
    return {};
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }
  const selections: StoredSelections = {};
  for (const [accountKey, entry] of Object.entries(value as Record<string, unknown>)) {
    const selection = readSelection(entry);
    if (selection) {
      selections[accountKey] = selection;
    }
  }
  return selections;
}

/** The selection stored for `accountKey`; missing, malformed or foreign storage reads as none. */
export function loadLastChartSelection(
  accountKey: string | undefined,
  storage?: Pick<Storage, 'getItem'>,
): LastChartSelection | undefined {
  if (!accountKey) {
    return undefined;
  }
  try {
    return readSelections(storage ?? localStorage)[accountKey];
  } catch {
    return undefined;
  }
}

/** Replaces the entry of `accountKey`; storage is optional, so a refusal is silent. */
export function saveLastChartSelection(
  accountKey: string | undefined,
  selection: LastChartSelection,
  storage?: Pick<Storage, 'getItem' | 'setItem'>,
): void {
  if (!accountKey) {
    return;
  }
  try {
    const target = storage ?? localStorage;
    const selections = readSelections(target);
    selections[accountKey] = { symbol: selection.symbol, timeframe: selection.timeframe };
    target.setItem(lastChartSelectionKey, JSON.stringify(selections));
  } catch {
    // A refusal is silent, as documented above.
  }
}
