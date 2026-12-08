import type { BrokerSymbol } from '../../shared/bridge/types';

export const favoritesKey = 'better-charts.symbol-favorites.v2';
export const recentKey = 'better-charts.symbol-recent.v2';

/** Each saved list (favorites, recent) keeps this many symbols. */
export const MAX_SAVED_SYMBOLS = 10;

/**
 * Every account's saved lists under one storage key, keyed by the `login@server` identity whose search
 * listed the symbols: a symbol shown by one account must never reach the search dialog of another,
 * neither another login on the same broker nor the same login on another broker.
 */
type AccountSymbolMap = Record<string, BrokerSymbol[]>;

/** Whether a stored entry carries every required {@link BrokerSymbol} field. */
function isBrokerSymbol(value: unknown): value is BrokerSymbol {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const fields = value as Record<string, unknown>;
  return (
    typeof fields.symbol === 'string' &&
    typeof fields.description === 'string' &&
    typeof fields.digits === 'number' &&
    typeof fields.tickSize === 'string' &&
    typeof fields.pointSize === 'string' &&
    typeof fields.contractSize === 'string' &&
    typeof fields.volumeMin === 'string' &&
    typeof fields.volumeMax === 'string' &&
    typeof fields.volumeStep === 'string' &&
    typeof fields.stopsLevel === 'number' &&
    typeof fields.freezeLevel === 'number' &&
    typeof fields.fillingMode === 'number' &&
    typeof fields.orderMode === 'number' &&
    typeof fields.expirationMode === 'number' &&
    typeof fields.tradeExecution === 'number' &&
    typeof fields.tradeMode === 'number'
  );
}

/** The complete, unique symbols of a stored list, newest kept first. */
export function sanitizeSymbols(value: unknown): BrokerSymbol[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .filter(isBrokerSymbol)
    .filter((item, index, all) => all.findIndex((candidate) => candidate.symbol === item.symbol) === index)
    .slice(0, MAX_SAVED_SYMBOLS);
}

/** Every account's lists stored under `key`; an unreadable or foreign shape reads as none. */
function readAccountMap(key: string): AccountSymbolMap {
  let parsed: unknown;
  try {
    parsed = JSON.parse(localStorage.getItem(key) ?? '{}');
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {};
  }
  const map: AccountSymbolMap = {};
  for (const [accountKey, symbols] of Object.entries(parsed)) {
    map[accountKey] = sanitizeSymbols(symbols);
  }
  return map;
}

/** The list `key` holds for `accountKey`, or nothing when the session reports no account or the list is empty. */
export function loadSymbolsForAccount(key: string, accountKey: string | undefined): BrokerSymbol[] {
  if (!accountKey) {
    return [];
  }
  return readAccountMap(key)[accountKey] ?? [];
}

/** Stores `symbols` as `key`'s list for `accountKey`, leaving every other account's list untouched. */
export function saveSymbolsForAccount(key: string, accountKey: string | undefined, symbols: BrokerSymbol[]): void {
  if (!accountKey) {
    return;
  }
  const map = readAccountMap(key);
  map[accountKey] = symbols.slice(0, MAX_SAVED_SYMBOLS);
  try {
    localStorage.setItem(key, JSON.stringify(map));
  } catch {
    /* storage is optional */
  }
}
