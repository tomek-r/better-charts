import { useState } from 'react';
import { readStoredStringList, toggledString, writeStoredJson } from '../../shared/storedValue';
import { WATCHLIST_PRICE_COLUMNS, type WatchlistPriceColumn } from './watchlistSort';

/** The device's entry that keeps the price columns the watchlist table shows. */
const COLUMNS_KEY = 'better-charts.watchlist-columns';

/** Whether a name the device or a user gives is a price column of the watchlist table. */
function isPriceColumn(name: string): name is WatchlistPriceColumn {
  return WATCHLIST_PRICE_COLUMNS.some((column) => column === name);
}

/** The price columns the given names pick, in table order whatever order the names hold. */
function inTableOrder(names: readonly string[]): WatchlistPriceColumn[] {
  return WATCHLIST_PRICE_COLUMNS.filter((column) => names.includes(column));
}

/** The columns this device shows: every one of them until the user hides a column, none of them allowed. */
function storedColumns(): WatchlistPriceColumn[] {
  return inTableOrder(readStoredStringList(COLUMNS_KEY, WATCHLIST_PRICE_COLUMNS, isPriceColumn));
}

/** The columns after one toggle, in table order, which the device keeps for the next visit. */
function nextColumns(current: readonly WatchlistPriceColumn[], column: WatchlistPriceColumn): WatchlistPriceColumn[] {
  return inTableOrder(toggledString(current, column));
}

/** The price columns the table shows and the toggle that hides or shows one of them. */
export interface WatchlistColumns {
  readonly columns: readonly WatchlistPriceColumn[];
  readonly toggleColumn: (column: WatchlistPriceColumn) => void;
}

/**
 * The price columns the watchlist table shows, kept on this device under 'better-charts.watchlist-columns'.
 * All three are visible until the user hides one, hiding every column is allowed and remembered, names the
 * table does not know are ignored, and the columns always come in table order.
 */
export function useWatchlistColumns(): WatchlistColumns {
  const [columns, setColumns] = useState<readonly WatchlistPriceColumn[]>(storedColumns);
  const toggleColumn = (column: WatchlistPriceColumn) => {
    // Worked out here and not in a state updater: an updater stays pure, so it writes no device entry.
    const next = nextColumns(columns, column);
    writeStoredJson(COLUMNS_KEY, next);
    setColumns(next);
  };
  return { columns, toggleColumn };
}
