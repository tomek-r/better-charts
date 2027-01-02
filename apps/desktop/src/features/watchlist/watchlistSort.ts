import type { WatchQuote } from '../../shared/bridge/types';
import type { WatchlistEntry } from './watchlists';

/** The column a watchlist sorts by. */
export type WatchlistColumn = 'symbol' | 'last' | 'change' | 'changePercent';

/**
 * A column whose cell shows a live price of the quote: its values are decimal strings, read as numbers
 * for the order on screen.
 */
export type WatchlistPriceColumn = Exclude<WatchlistColumn, 'symbol'>;

/** Every price column, in the order its cells show. */
export const WATCHLIST_PRICE_COLUMNS: readonly WatchlistPriceColumn[] = ['last', 'change', 'changePercent'];

/** The one active sort of a watchlist: its column and direction. */
export interface WatchlistSort {
  readonly column: WatchlistColumn;
  readonly direction: 'ascending' | 'descending';
}

/** One symbol row of a list. */
type SymbolRow = Extract<WatchlistEntry, { readonly kind: 'symbol' }>;

/** The sort after a click on `column`: first ascending, then descending, then none; another column starts over. */
export function nextSort(current: WatchlistSort | undefined, column: WatchlistColumn): WatchlistSort | undefined {
  if (current === undefined || current.column !== column) {
    return { column, direction: 'ascending' };
  }
  return current.direction === 'ascending' ? { column, direction: 'descending' } : undefined;
}

/**
 * The rows with the symbols of each section sorted by `sort`, and the heading-less rows above the first
 * section likewise; a section never moves, equal values keep their list order and missing values stay last
 * in both directions. Without a sort the very rows given are answered.
 */
export function sortedEntries(
  entries: readonly WatchlistEntry[],
  sort: WatchlistSort | undefined,
  quotes: ReadonlyMap<string, WatchQuote>,
): readonly WatchlistEntry[] {
  if (sort === undefined) {
    return entries;
  }
  const sorted: WatchlistEntry[] = [];
  let group: SymbolRow[] = [];
  for (const entry of entries) {
    if (entry.kind === 'symbol') {
      group.push(entry);
      continue;
    }
    sorted.push(...sortedSymbols(group, sort, quotes), entry);
    group = [];
  }
  sorted.push(...sortedSymbols(group, sort, quotes));
  return sorted;
}

/** The symbols of one group ordered by `sort`; the stable sort keeps the list order of equal values. */
function sortedSymbols(
  symbols: readonly SymbolRow[],
  sort: WatchlistSort,
  quotes: ReadonlyMap<string, WatchQuote>,
): readonly SymbolRow[] {
  return [...symbols].sort((first, second) => compareSymbolsBy(first, second, sort, quotes));
}

/** The order of two symbols: a missing value lands last and a descending sort reverses the present ones. */
function compareSymbolsBy(
  first: SymbolRow,
  second: SymbolRow,
  sort: WatchlistSort,
  quotes: ReadonlyMap<string, WatchQuote>,
): number {
  const column = sort.column;
  if (column === 'symbol') {
    return directed(compareText(first.symbol, second.symbol), sort);
  }
  const firstValue = quoteNumber(quotes.get(first.symbol), column);
  const secondValue = quoteNumber(quotes.get(second.symbol), column);
  if (firstValue === undefined) {
    return secondValue === undefined ? 0 : 1;
  }
  if (secondValue === undefined) {
    return -1;
  }
  return directed(firstValue - secondValue, sort);
}

/** The comparison reversed for a descending sort. */
function directed(order: number, sort: WatchlistSort): number {
  return sort.direction === 'ascending' ? order : -order;
}

/** Two names in code-unit order. */
function compareText(first: string, second: string): number {
  if (first < second) {
    return -1;
  }
  if (first > second) {
    return 1;
  }
  return 0;
}

/** The number a quote's column shows, or undefined when the feed has not delivered it. */
function quoteNumber(quote: WatchQuote | undefined, column: WatchlistPriceColumn): number | undefined {
  if (quote === undefined) {
    return undefined;
  }
  const text = columnText(quote, column);
  if (text === null) {
    return undefined;
  }
  const value = Number(text);
  return Number.isFinite(value) ? value : undefined;
}

/** The wire decimal string of a quote column. */
function columnText(quote: WatchQuote, column: WatchlistPriceColumn): string | null {
  if (column === 'last') {
    return quote.lastPrice;
  }
  return column === 'change' ? quote.change : quote.changePercent;
}
