import { isDrawableInterval } from '../../../shared/bridge/chartIntervalModel';
import { readStoredStringList, writeStoredJson } from '../../../shared/storedValue';

export const timeframeFavoritesKey = 'better-charts.timeframe-favorites.v1';

export const DEFAULT_TIMEFRAME_FAVORITES: readonly string[] = ['M1', 'M5', 'M15', 'H1', 'H4', 'D1', 'MN1'];

/** Wire codes the user starred: a timeframe of the contract, or any N-tick interval this app draws.
 * Missing or malformed storage yields the defaults; an empty array is a deliberate choice and is kept.
 * `storage` is injectable for tests. */
export function loadTimeframeFavorites(storage?: Pick<Storage, 'getItem'>): string[] {
  return readStoredStringList(timeframeFavoritesKey, DEFAULT_TIMEFRAME_FAVORITES, isDrawableInterval, storage);
}

export function saveTimeframeFavorites(favorites: readonly string[], storage?: Pick<Storage, 'setItem'>) {
  writeStoredJson(timeframeFavoritesKey, favorites, storage);
}
