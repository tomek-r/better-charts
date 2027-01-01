import { isFilledText, isRecord } from '../../shared/wire/unknownValues';

/** Raised for a saved watchlist this build cannot read; the file stays untouched. */
const UNREADABLE_WATCHLISTS_MESSAGE = 'The saved watchlists could not be read';

/** How many active lists a saved answer holds: the user watches one list at a time. */
const ACTIVE_WATCHLIST_COUNT = 1;

/** One row of a watchlist: a symbol the user follows, or a titled section of them. */
export type WatchlistEntry =
  | { readonly kind: 'symbol'; readonly symbol: string }
  | { readonly kind: 'section'; readonly title: string; readonly isCollapsed: boolean };

/** One saved watchlist: its name, whether the account shows it, and its rows in list order. */
export interface Watchlist {
  readonly watchlistId: string;
  readonly name: string;
  readonly isActive: boolean;
  readonly entries: readonly WatchlistEntry[];
}

/** Stops a reader on what this build cannot read: every reader throws rather than answering a default. */
function unreadable(): never {
  throw new Error(UNREADABLE_WATCHLISTS_MESSAGE);
}

/** A symbol row needs a symbol; a row without one is no symbol the list could show. */
function symbolEntry(symbol: unknown): WatchlistEntry {
  if (!isFilledText(symbol)) {
    unreadable();
  }
  return { kind: 'symbol', symbol };
}

/** A section row needs its title and whether its rows are folded away. */
function sectionEntry(raw: Readonly<Record<string, unknown>>): WatchlistEntry {
  const { title, isCollapsed } = raw;
  if (!isFilledText(title) || typeof isCollapsed !== 'boolean') {
    unreadable();
  }
  return { kind: 'section', title, isCollapsed };
}

/** One row read by its kind: a kind this build does not know is no row it could draw. */
function readEntry(raw: unknown): WatchlistEntry {
  if (!isRecord(raw)) {
    unreadable();
  }
  if (raw.kind === 'symbol') {
    return symbolEntry(raw.symbol);
  }
  if (raw.kind === 'section') {
    return sectionEntry(raw);
  }
  return unreadable();
}

/** The rows of one list in order: a list of no rows is a list somebody just made. */
function readEntries(raw: unknown): readonly WatchlistEntry[] {
  if (!Array.isArray(raw)) {
    unreadable();
  }
  return raw.map(readEntry);
}

/** One saved list, every field checked: a list this build cannot read is an error, never a default. */
export function readWatchlist(value: unknown): Watchlist {
  if (!isRecord(value)) {
    unreadable();
  }
  const { watchlistId, name, isActive, entries } = value;
  if (!isFilledText(watchlistId) || !isFilledText(name) || typeof isActive !== 'boolean') {
    unreadable();
  }
  return { watchlistId, name, isActive, entries: readEntries(entries) };
}

/**
 * The whole saved answer of one account, every field of every list checked, with exactly one list
 * active: the watchlist shows these lists, so an answer this build cannot read is an error rather
 * than whichever lists happened to survive.
 */
export function readWatchlists(value: unknown): readonly Watchlist[] {
  if (!Array.isArray(value) || value.length === 0) {
    unreadable();
  }
  const lists = value.map(readWatchlist);
  if (lists.filter((list) => list.isActive).length !== ACTIVE_WATCHLIST_COUNT) {
    unreadable();
  }
  return lists;
}

/** Whether `entry` shows `symbol`: only a symbol row shows one, a section title names no symbol. */
function isRowOfSymbol(entry: WatchlistEntry, symbol: string): boolean {
  return entry.kind === 'symbol' && entry.symbol === symbol;
}

/**
 * The rows with `symbol` appended, or the very rows given when the list holds it already: a symbol
 * added twice is still one row, and a list showing it needs no save.
 */
export function withSymbol(entries: readonly WatchlistEntry[], symbol: string): readonly WatchlistEntry[] {
  if (entries.some((entry) => isRowOfSymbol(entry, symbol))) {
    return entries;
  }
  return [...entries, { kind: 'symbol', symbol }];
}

/**
 * The rows with every row of `symbol` left out, or the very rows given when the list holds none: the
 * sections and the other symbols keep their order, and a list without the symbol needs no save.
 */
export function withoutSymbol(entries: readonly WatchlistEntry[], symbol: string): readonly WatchlistEntry[] {
  const remaining = entries.filter((entry) => !isRowOfSymbol(entry, symbol));
  return remaining.length === entries.length ? entries : remaining;
}
