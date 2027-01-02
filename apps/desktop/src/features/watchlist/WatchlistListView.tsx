import { useRef, useState, type RefObject } from 'react';
import { useBridgeChartState, useBridgeConnectionSelector } from '../bridge/bridgeSelectors';
import { useChartPicks } from '../open-charts/chartPicks';
import { useSymbolSearchControls } from '../symbol-search/SymbolSearchProvider';
import type { WatchlistAccount } from './useWatchlistAccount';
import { useWatchQuotes } from './useWatchQuotes';
import { useWatchlistColumns } from './useWatchlistColumns';
import { WatchlistColumnsMenu } from './WatchlistColumnsMenu';
import { WatchlistMenu } from './WatchlistMenu';
import { ADD_SYMBOL_LABEL, WatchlistRows, addSymbolTitle } from './WatchlistRows';
import { nextSort, type WatchlistColumn, type WatchlistPriceColumn, type WatchlistSort } from './watchlistSort';
import type { Watchlist, WatchlistEntry } from './watchlists';
import type { useWatchlists } from './useWatchlists';

/** The commands the panel's loaded account offers over its lists and the rows of the active one. */
type WatchlistCommands = ReturnType<typeof useWatchlists>;

/** The symbols a list's rows name, in list order: a section names none. */
function symbolsOf(entries: readonly WatchlistEntry[]): readonly string[] {
  return entries.flatMap((entry) => (entry.kind === 'symbol' ? [entry.symbol] : []));
}

interface WatchlistAddButtonProps {
  readonly buttonRef: RefObject<HTMLButtonElement | null>;
  /** Whether the session is connected: an unconnected add button says so and opens nothing. */
  readonly connected: boolean;
  readonly onAddSymbol: () => void;
}

/** The header's add button: it opens the symbol search over the active list, once the session is connected. */
function WatchlistAddButton({ buttonRef, connected, onAddSymbol }: WatchlistAddButtonProps) {
  return (
    <button
      ref={buttonRef}
      type="button"
      className="watchlist-add-button"
      aria-label={ADD_SYMBOL_LABEL}
      title={addSymbolTitle(connected)}
      disabled={!connected}
      onClick={onAddSymbol}
    >
      <span aria-hidden="true">+</span>
    </button>
  );
}

interface WatchlistListViewProps {
  readonly account: WatchlistAccount;
  /** Every list of the account, in the order the list menu offers them. */
  readonly lists: readonly Watchlist[];
  /** The list the account shows, whose rows the view draws and whose symbols it feeds. */
  readonly activeList: Watchlist;
  readonly watchlists: WatchlistCommands;
}

/**
 * The loaded watchlists of one account: the header that holds the list menu, the add button and the settings
 * button, the feed's refusal under it when it has one, and the rows of the active list. The view watches the
 * symbols of the active list, so no feed runs before a list does; the sort outlives a switch of list, and
 * hiding the column it sorts by ends it.
 */
export function WatchlistListView({ account, lists, activeList, watchlists }: WatchlistListViewProps) {
  const bridgeState = useBridgeConnectionSelector(({ status }) => status.state);
  const serverTimeMs = useBridgeConnectionSelector(({ status }) => status.marketSession?.serverTimeMs);
  const connected = bridgeState === 'connected';
  const chartSymbol = useBridgeChartState().symbol;
  const picks = useChartPicks();
  const { openSearch } = useSymbolSearchControls();
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const { columns, toggleColumn } = useWatchlistColumns();
  const [sort, setSort] = useState<WatchlistSort | undefined>(undefined);
  const feed = useWatchQuotes(symbolsOf(activeList.entries), connected);

  /** Opens the symbol search over the active list, so a pick of it lands among its rows. */
  const addSymbolToActiveList = () => {
    openSearch({
      accountKey: account.accountKey,
      addSymbol: (symbol) => watchlists.addSymbol(activeList.watchlistId, symbol),
    });
  };

  /** Sorts the rows by a heading's column, cycling that column's sort as the clicks go. */
  const sortBy = (column: WatchlistColumn) => {
    setSort(nextSort(sort, column));
  };

  /** Toggles one price column, and ends the sort the column carried while it disappears. */
  const toggleColumnAndSort = (column: WatchlistPriceColumn) => {
    toggleColumn(column);
    if (sort?.column === column) {
      setSort(undefined);
    }
  };

  return (
    <div className="watchlist-panel">
      <div className="watchlist-header">
        <WatchlistMenu
          account={account}
          lists={lists}
          active={activeList}
          onActivate={watchlists.activateList}
          onCreate={watchlists.createList}
          onRename={watchlists.renameList}
          onAddSection={watchlists.addSection}
          onClear={watchlists.clearList}
          onDelete={watchlists.deleteList}
        />
        <WatchlistAddButton buttonRef={addButtonRef} connected={connected} onAddSymbol={addSymbolToActiveList} />
        <WatchlistColumnsMenu columns={columns} onToggleColumn={toggleColumnAndSort} />
      </div>
      {feed.error === undefined ? null : (
        <p className="watchlist-feed-error" role="status">
          {feed.error}
        </p>
      )}
      <WatchlistRows
        listName={activeList.name}
        entries={activeList.entries}
        activeSymbol={chartSymbol}
        connected={connected}
        prices={{ quotes: feed.quotes, unavailable: feed.unavailable, bridgeState, serverTimeMs }}
        columns={columns}
        sort={sort}
        onSort={sortBy}
        addButtonRef={addButtonRef}
        onOpenSymbol={picks.chooseSymbolByName}
        onRemoveSymbol={(symbol) => watchlists.removeSymbol(activeList.watchlistId, symbol)}
        onAddSymbol={addSymbolToActiveList}
        sectionActions={{
          rename: (title, nextTitle) => watchlists.renameSection(activeList.watchlistId, title, nextTitle),
          remove: (title) => watchlists.removeSection(activeList.watchlistId, title),
          fold: (title, isCollapsed) => watchlists.foldSection(activeList.watchlistId, title, isCollapsed),
        }}
        onMoveEntry={(movedKey, targetKey, edge) =>
          watchlists.moveEntry(activeList.watchlistId, movedKey, targetKey, edge)
        }
      />
    </div>
  );
}
