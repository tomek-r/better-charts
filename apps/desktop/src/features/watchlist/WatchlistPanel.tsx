import { useWatchlistAccount, type WatchlistAccount } from './useWatchlistAccount';
import { useWatchlists } from './useWatchlists';
import { WatchlistListView } from './WatchlistListView';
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

/**
 * One account's watchlists: a load that could not answer says so and asks again on demand, a load still on
 * its way says it is loading, and a loaded answer hands the list the account shows to the view that draws it.
 */
function WatchlistAccountPanel({ account }: { readonly account: WatchlistAccount }) {
  const watchlists = useWatchlists(account.accountKey);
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
  return <WatchlistListView account={account} lists={lists} activeList={activeList} watchlists={watchlists} />;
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
