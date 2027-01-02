import type { RefObject } from 'react';
import type { BridgeState, WatchQuote } from '../../shared/bridge/types';
import type { DropEdge } from '../../shared/ui/reorder/rowDropTarget';
import { useWatchlistRowOrder } from './useWatchlistRowOrder';
import { WatchlistColumnHeadings } from './WatchlistColumnHeadings';
import { WatchlistSectionRow } from './WatchlistSectionRow';
import { WatchlistSymbolRow } from './WatchlistSymbolRow';
import { entryKey, visibleEntries } from './watchlistOrder';
import { watchedMarket } from './watchlistMarket';
import { sortedEntries, type WatchlistColumn, type WatchlistPriceColumn, type WatchlistSort } from './watchlistSort';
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

/** The commands the rows of one list offer its sections. */
export interface WatchlistSectionActions {
  /** Names the section `title` `nextTitle`, keeping the symbols it heads where they are. */
  readonly rename: (title: string, nextTitle: string) => void;
  /** Drops the section `title`'s heading, keeping the symbols it heads in place. */
  readonly remove: (title: string) => void;
  /** Folds or unfolds the symbols the section `title` heads. */
  readonly fold: (title: string, isCollapsed: boolean) => void;
}

/** The live prices of one list's symbols, as the quote feed and the bridge status give them. */
export interface WatchlistPrices {
  readonly quotes: ReadonlyMap<string, WatchQuote>;
  readonly unavailable: ReadonlySet<string>;
  readonly bridgeState: BridgeState;
  readonly serverTimeMs: number | undefined;
}

/** The grid columns of the table: the symbol column takes the rest, each price column fits its content. */
function tableColumns(columns: readonly WatchlistPriceColumn[]): string {
  return ['minmax(0, 1fr)', ...columns.map(() => 'auto')].join(' ');
}

export interface WatchlistRowsProps {
  /** The name of the list, which names its rows for assistive tech. */
  readonly listName: string;
  readonly entries: readonly WatchlistEntry[];
  /** The symbol the active chart shows, which the row of that symbol marks as current. */
  readonly activeSymbol: string | undefined;
  /** Whether the session is connected: no row opens a chart while it is not. */
  readonly connected: boolean;
  /** The live prices of the list's symbols, which fill its price cells and market dots. */
  readonly prices: WatchlistPrices;
  /** The price columns the list shows after the symbol column. */
  readonly columns: readonly WatchlistPriceColumn[];
  /** The active sort, or undefined while the rows keep their list order. */
  readonly sort: WatchlistSort | undefined;
  /** Sorts the rows by the column of a heading click. */
  readonly onSort: (column: WatchlistColumn) => void;
  /** The panel's add button, which takes the focus once a removal leaves no row behind. */
  readonly addButtonRef: RefObject<HTMLButtonElement | null>;
  readonly onOpenSymbol: (symbol: string) => void;
  readonly onRemoveSymbol: (symbol: string) => void;
  readonly onAddSymbol: () => void;
  readonly sectionActions: WatchlistSectionActions;
  /** Moves the row keyed `movedKey` to the `edge` of the row keyed `targetKey`. */
  readonly onMoveEntry: (movedKey: string, targetKey: string, edge: DropEdge) => void;
}

/**
 * The visible rows of one list, sorted by the active sort before anything else: a symbol row opens its
 * symbol on the active chart, a section row folds, renames and removes itself, and a list of no rows says so
 * beside its first add button. Rows reorder by drag and keyboard while no sort is active, and a removal hands
 * the focus on to the row that takes its place on screen, and to the panel's add button when no row is left.
 */
export function WatchlistRows({
  listName,
  entries,
  activeSymbol,
  connected,
  prices,
  columns,
  sort,
  onSort,
  addButtonRef,
  onOpenSymbol,
  onRemoveSymbol,
  onAddSymbol,
  sectionActions,
  onMoveEntry,
}: WatchlistRowsProps) {
  const removeEntry = (entry: WatchlistEntry) => {
    if (entry.kind === 'section') {
      sectionActions.remove(entry.title);
      return;
    }
    onRemoveSymbol(entry.symbol);
  };
  const sorted = sortedEntries(entries, sort, prices.quotes);
  const rowOrder = useWatchlistRowOrder(sorted, onMoveEntry, removeEntry, addButtonRef, sort === undefined);
  if (entries.length === 0) {
    return <WatchlistEmptyList connected={connected} onAddSymbol={onAddSymbol} />;
  }
  return (
    <div className="watchlist-table" style={{ gridTemplateColumns: tableColumns(columns) }}>
      <WatchlistColumnHeadings columns={columns} sort={sort} onSort={onSort} />
      <ul className="watchlist-rows" aria-label={listName}>
        {visibleEntries(sorted).map((entry, index) => {
          const key = entryKey(entry);
          if (entry.kind === 'section') {
            return (
              <WatchlistSectionRow
                key={key}
                title={entry.title}
                isCollapsed={entry.isCollapsed}
                rowProps={rowOrder.rowProps(entry, index)}
                rowButtonRef={rowOrder.rowButtonRef(key)}
                onFold={() => sectionActions.fold(entry.title, !entry.isCollapsed)}
                onRename={(nextTitle) => {
                  sectionActions.rename(entry.title, nextTitle);
                  // A renamed section is keyed anew, so its row mounts anew and takes the focus back here.
                  rowOrder.focusAfterChange(entryKey({ ...entry, title: nextTitle }));
                }}
                onRemove={() => rowOrder.removeRow(entry)}
              />
            );
          }
          const quote = prices.quotes.get(entry.symbol);
          const market = watchedMarket({
            quote,
            bridgeState: prices.bridgeState,
            serverTimeMs: prices.serverTimeMs,
            isUnavailable: prices.unavailable.has(entry.symbol),
          });
          return (
            <WatchlistSymbolRow
              key={key}
              symbol={entry.symbol}
              isCurrent={entry.symbol === activeSymbol}
              connected={connected}
              columns={columns}
              quote={quote}
              market={market}
              rowProps={rowOrder.rowProps(entry, index)}
              rowButtonRef={rowOrder.rowButtonRef(key)}
              onOpenSymbol={onOpenSymbol}
              onRemove={() => rowOrder.removeRow(entry)}
            />
          );
        })}
      </ul>
    </div>
  );
}
