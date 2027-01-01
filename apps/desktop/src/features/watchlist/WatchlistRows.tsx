import { useRef, type KeyboardEvent, type RefObject } from 'react';
import type { WatchlistEntry } from './watchlists';

/** What a list that holds no rows says in place of them. */
const EMPTY_LIST_MESSAGE = 'This list is empty.';

/** The label every control that opens the symbol search for the active list wears, the header's included. */
export const ADD_SYMBOL_LABEL = 'Add symbol';

/** What an add button says while the session is not connected, so a press explains itself. */
const DISCONNECTED_ADD_TITLE = 'Connect MetaTrader 5 to add symbols';

/** The title every add button wears: its own label while connected, the reason it is refused while not. */
export function addSymbolTitle(connected: boolean): string {
  return connected ? ADD_SYMBOL_LABEL : DISCONNECTED_ADD_TITLE;
}

/** The keys that remove the row the focus stands in. */
const REMOVE_KEYS: ReadonlySet<string> = new Set(['Delete', 'Backspace']);

/** The letter a symbol's round badge wears: its first letter. */
function badgeLetter(symbol: string): string {
  return symbol.slice(0, 1).toUpperCase();
}

/** The symbols a list holds, in list order: the rows a removal may hand the focus to. */
function listedSymbols(entries: readonly WatchlistEntry[]): readonly string[] {
  return entries.flatMap((entry) => (entry.kind === 'symbol' ? [entry.symbol] : []));
}

interface WatchlistSymbolRowProps {
  readonly symbol: string;
  /** Whether the active chart shows this symbol, which the row marks as current. */
  readonly isCurrent: boolean;
  /** Whether the session is connected: a row opens no chart while it is not. */
  readonly connected: boolean;
  /** The row buttons by symbol, so a removal can hand the focus to the row that takes its place. */
  readonly rowRefs: RefObject<Map<string, HTMLButtonElement>>;
  readonly onOpenSymbol: (symbol: string) => void;
  readonly onRemoveSymbol: (symbol: string) => void;
}

/**
 * One symbol row: the button that opens the symbol on the active chart, wearing the round letter of the symbol,
 * and the quiet button that removes it. Delete or Backspace anywhere in the row removes it as well.
 */
function WatchlistSymbolRow({
  symbol,
  isCurrent,
  connected,
  rowRefs,
  onOpenSymbol,
  onRemoveSymbol,
}: WatchlistSymbolRowProps) {
  const bindRow = (button: HTMLButtonElement | null) => {
    if (button === null) {
      rowRefs.current.delete(symbol);
      return;
    }
    rowRefs.current.set(symbol, button);
  };
  const openSymbol = () => {
    if (connected) {
      onOpenSymbol(symbol);
    }
  };
  const onRowKeyDown = (event: KeyboardEvent<HTMLLIElement>) => {
    if (!REMOVE_KEYS.has(event.key)) {
      return;
    }
    // The chart removes its selected indicator on a window Delete, which a row that takes the key keeps from it.
    event.preventDefault();
    event.stopPropagation();
    onRemoveSymbol(symbol);
  };
  return (
    <li className="watchlist-row" onKeyDown={onRowKeyDown}>
      <button
        ref={bindRow}
        type="button"
        className="watchlist-row-symbol"
        aria-current={isCurrent ? 'true' : undefined}
        aria-disabled={connected ? undefined : 'true'}
        onClick={openSymbol}
      >
        <span className="watchlist-row-badge" aria-hidden="true">
          {badgeLetter(symbol)}
        </span>
        <span className="watchlist-row-label">{symbol}</span>
      </button>
      <button
        type="button"
        className="watchlist-row-remove"
        aria-label={`Remove ${symbol}`}
        onClick={() => onRemoveSymbol(symbol)}
      >
        ×
      </button>
    </li>
  );
}

/** One section row: the title of the symbols that follow it, shown as the row's heading. */
function WatchlistSectionRow({ title }: { readonly title: string }) {
  return (
    <li className="watchlist-section-row">
      <h2 className="watchlist-section-title">{title}</h2>
    </li>
  );
}

/** What a list that holds no rows shows: the note that says so and the button that adds its first symbol. */
function WatchlistEmptyList({
  connected,
  onAddSymbol,
}: {
  readonly connected: boolean;
  readonly onAddSymbol: () => void;
}) {
  return (
    <div className="watchlist-empty">
      <p className="watchlist-empty-text">{EMPTY_LIST_MESSAGE}</p>
      <button
        type="button"
        className="watchlist-empty-add"
        title={addSymbolTitle(connected)}
        disabled={!connected}
        onClick={onAddSymbol}
      >
        {ADD_SYMBOL_LABEL}
      </button>
    </div>
  );
}

export interface WatchlistRowsProps {
  /** The name of the list, which names its rows for assistive tech. */
  readonly listName: string;
  readonly entries: readonly WatchlistEntry[];
  /** The symbol the active chart shows, which the row of that symbol marks as current. */
  readonly activeSymbol: string | undefined;
  /** Whether the session is connected: no row opens a chart while it is not. */
  readonly connected: boolean;
  /** The panel's add button, which takes the focus once a removal leaves no row behind. */
  readonly addButtonRef: RefObject<HTMLButtonElement | null>;
  readonly onOpenSymbol: (symbol: string) => void;
  readonly onRemoveSymbol: (symbol: string) => void;
  readonly onAddSymbol: () => void;
}

/**
 * The rows of one list in list order: a symbol row opens its symbol on the active chart and removes itself, a
 * section row shows its title as a heading, and a list of no rows says so beside its first add button. A removal
 * hands the focus on to the row that takes its place, and to the panel's add button when no row is left.
 */
export function WatchlistRows({
  listName,
  entries,
  activeSymbol,
  connected,
  addButtonRef,
  onOpenSymbol,
  onRemoveSymbol,
  onAddSymbol,
}: WatchlistRowsProps) {
  const rowRefs = useRef(new Map<string, HTMLButtonElement>());
  // The rows are read before the removal, while the row that goes is still in the list.
  const removeAndFocusRow = (symbol: string) => {
    const symbols = listedSymbols(entries);
    const removedIndex = symbols.indexOf(symbol);
    const nextSymbol = symbols[removedIndex + 1] ?? symbols[removedIndex - 1];
    onRemoveSymbol(symbol);
    if (nextSymbol === undefined) {
      addButtonRef.current?.focus();
      return;
    }
    rowRefs.current.get(nextSymbol)?.focus();
  };
  if (entries.length === 0) {
    return <WatchlistEmptyList connected={connected} onAddSymbol={onAddSymbol} />;
  }
  return (
    <ul className="watchlist-rows" aria-label={listName}>
      {entries.map((entry) =>
        entry.kind === 'section' ? (
          <WatchlistSectionRow key={`section:${entry.title}`} title={entry.title} />
        ) : (
          <WatchlistSymbolRow
            key={`symbol:${entry.symbol}`}
            symbol={entry.symbol}
            isCurrent={entry.symbol === activeSymbol}
            connected={connected}
            rowRefs={rowRefs}
            onOpenSymbol={onOpenSymbol}
            onRemoveSymbol={removeAndFocusRow}
          />
        ),
      )}
    </ul>
  );
}
