import { useRef, type RefObject } from 'react';
import { useBridgeChartState, useBridgeConnectionSelector } from '../bridge/bridgeSelectors';
import { useChartPicks } from '../open-charts/chartPicks';
import { useSymbolSearchControls } from '../symbol-search/SymbolSearchProvider';
import { useWatchlistAccount, type WatchlistAccount } from './useWatchlistAccount';
import { useWatchlists } from './useWatchlists';
import { WatchlistMenu } from './WatchlistMenu';
import { ADD_SYMBOL_LABEL, WatchlistRows, addSymbolTitle } from './WatchlistRows';
import './watchlist.css';

/** What the panel tells a session that has no account yet: the connection it has still to make. */
const NO_ACCOUNT_MESSAGE = 'Connect MetaTrader 5 to see the watchlists of your account.';

/** What the panel says while the account's lists are on their way for the first time. */
const LOADING_MESSAGE = 'Loading watchlists';

/** The panel's answer to a load that could not answer: what went wrong, and the way to ask again. */
function WatchlistLoadFailure({ message, onRetry }: { readonly message: string; readonly onRetry: () => void }) {
  return (
    <div className="watchlist-failure" role="alert">
      <p className="watchlist-failure-text">{message}</p>
      <button type="button" className="watchlist-retry-button" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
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

/**
 * One account's watchlists: its header, which holds the list menu and the add button, and the rows of the list
 * the account shows. A load that could not answer says so and asks again on demand; until the first answer
 * lands the panel says it is loading.
 */
function WatchlistAccountPanel({ account }: { readonly account: WatchlistAccount }) {
  const watchlists = useWatchlists(account.accountKey);
  const connected = useBridgeConnectionSelector(({ status }) => status.state === 'connected');
  const chartSymbol = useBridgeChartState().symbol;
  const picks = useChartPicks();
  const { openSearch } = useSymbolSearchControls();
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const { lists, loadError, reload } = watchlists;

  if (loadError !== undefined) {
    return <WatchlistLoadFailure message={loadError} onRetry={reload} />;
  }
  if (lists === undefined) {
    return (
      <p className="watchlist-status" role="status">
        {LOADING_MESSAGE}
      </p>
    );
  }
  // A loaded answer holds exactly one active list, which every command but Create acts on.
  const activeList = lists.find((list) => list.isActive);
  if (activeList === undefined) {
    return null;
  }
  /** Opens the symbol search over the active list, so a pick of it lands among its rows. */
  const addSymbolToActiveList = () => {
    openSearch({
      accountKey: account.accountKey,
      addSymbol: (symbol) => watchlists.addSymbol(activeList.watchlistId, symbol),
    });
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
      </div>
      <WatchlistRows
        listName={activeList.name}
        entries={activeList.entries}
        activeSymbol={chartSymbol}
        connected={connected}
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

/**
 * The watchlist drawer's panel: the lists of the account the session shows, or, while no account has been
 * shown, the one sentence that says how to get them.
 */
export function WatchlistPanel() {
  const account = useWatchlistAccount();
  if (account === undefined) {
    return <p className="watchlist-notice">{NO_ACCOUNT_MESSAGE}</p>;
  }
  // Keyed by the account, so no list, menu or dialog of the account before it stays on screen.
  return <WatchlistAccountPanel key={account.accountKey} account={account} />;
}
