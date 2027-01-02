import { useCallback, useEffect, useState } from 'react';
import { SymbolSearchDialog } from './SymbolSearchDialog';
import { useSymbolSearch } from './useSymbolSearch';
import type { BrokerSymbol } from '../../shared/bridge/types';
import { useChartPicks } from '../open-charts/chartPicks';
import { useAddSymbolTab } from '../open-charts/chartTabs';
import { useBridgeConnectionSelector, useLastSymbolSelection } from '../bridge/bridgeSelectors';
import {
  useSymbolSearchControls,
  useSymbolSearchOpen,
  useSymbolSearchTarget,
  type SymbolReceiver,
} from './SymbolSearchProvider';
import { accountIdentityKey } from '../bridge/lastChartSelection/lastChartSelection';
import { useSessionAccount } from '../bridge/useSessionAccount';
import { useRecentSymbols, useSymbolListPersistence } from './useSymbolLists';
import { useSymbolSearchHotkeys } from './useSymbolSearchHotkeys';
import { useSymbolSearchResults } from './useSymbolSearchResults';
import { useNotifyError } from '../../shared/ui/notification/ErrorNotifications';

/** What a pick for a watchlist says when the session moved to another account while the search was open. */
const WATCHLIST_ACCOUNT_CHANGED = 'The account changed, so the symbol was not added to the watchlist';

export function SymbolSearchView() {
  const searchOpen = useSymbolSearchOpen();
  const target = useSymbolSearchTarget();
  const { openSearch, closeSearch } = useSymbolSearchControls();
  const addSymbolTab = useAddSymbolTab();
  const notifyError = useNotifyError();
  const [searchClosing, setSearchClosing] = useState(false);
  const finishClose = useCallback(() => {
    closeSearch();
    setSearchClosing(false);
  }, [closeSearch]);
  // Fade the panel out like the settings modal, then unmount: the dialog reports the end of its
  // backdrop animation, so the CSS alone decides how long the fade lasts. Escape reaches this only
  // while the search is open, so a closed search has nothing to fade.
  const requestClose = useCallback(() => {
    if (!searchOpen || searchClosing) {
      return;
    }
    setSearchClosing(true);
  }, [searchOpen, searchClosing]);
  // Favorites and recents belong to the MT5 account that listed the symbols, so a switch to another
  // broker or another login starts on that account's lists instead of showing symbols it does not offer.
  const { login, server } = useSessionAccount();
  const accountKey = accountIdentityKey(login, server);
  const search = useSymbolSearch(accountKey);
  const { chooseSymbol } = useChartPicks();
  // A boolean, so a heartbeat that leaves the state alone does not re-render the search view.
  const connected = useBridgeConnectionSelector(({ status }) => status.state === 'connected');
  const lastSymbolSelection = useLastSymbolSelection();
  const {
    searchQuery,
    setSearchQuery,
    searchResults,
    setSearchResults,
    searchSource,
    setSearchSource,
    searchLoading,
    setSearchLoading,
    searchError,
    setSearchError,
    favorites,
    recent,
    listsAccountKey,
    setRecent,
    searchQueryRef,
    toggleFavorite,
  } = search;

  useEffect(() => {
    searchQueryRef.current = searchQuery;
  }, [searchQuery, searchQueryRef]);

  useSymbolSearchResults({
    searchOpen,
    connected,
    accountKey,
    searchQuery,
    searchQueryRef,
    setSearchResults,
    setSearchSource,
    setSearchLoading,
    setSearchError,
  });
  useSymbolListPersistence(accountKey, listsAccountKey, favorites, recent);
  useRecentSymbols(lastSymbolSelection, setRecent);

  useEffect(() => {
    if (!connected) {
      setSearchLoading(false);
    }
  }, [connected, setSearchLoading]);

  useSymbolSearchHotkeys(searchOpen, requestClose, openSearch);

  /**
   * Sends a pick of the search to the watchlist that opened it: the list belongs to the account the
   * search listed its symbols for, so a session that moved on gets the pick nowhere and says so.
   */
  const addPickToWatchlist = (receiver: SymbolReceiver, symbol: string): void => {
    if (receiver.accountKey !== accountKey) {
      notifyError(WATCHLIST_ACCOUNT_CHANGED);
      return;
    }
    receiver.addSymbol(symbol);
  };

  const chooseConnectedSymbol = async (picked: BrokerSymbol) => {
    if (!connected) {
      return;
    }
    setSearchLoading(false);
    requestClose();
    setSearchQuery('');
    setSearchResults([]);
    // A pick for a new tab or a watchlist belongs to the account the search listed its symbols for: the
    // chart on screen is given no pick of its own.
    if (target === 'activeChart') {
      await chooseSymbol(picked);
      return;
    }
    if (target === 'newTab') {
      addSymbolTab(picked.symbol, accountKey);
      return;
    }
    addPickToWatchlist(target, picked.symbol);
  };

  if (!searchOpen) {
    return null;
  }

  return (
    <SymbolSearchDialog
      closing={searchClosing}
      onClose={requestClose}
      onExited={finishClose}
      searchQuery={searchQuery}
      setSearchQuery={setSearchQuery}
      searchResults={searchResults}
      searchLoading={searchLoading}
      searchError={searchError}
      searchSource={searchSource}
      favorites={favorites}
      recent={recent}
      chooseSymbol={chooseConnectedSymbol}
      toggleFavorite={toggleFavorite}
    />
  );
}
