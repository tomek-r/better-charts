import { useCallback, useEffect, useState } from 'react';
import { SymbolSearchDialog } from './SymbolSearchDialog';
import { useSymbolSearch } from './useSymbolSearch';
import type { BrokerSymbol } from '../../shared/bridge/types';
import { useBridgeActions } from '../bridge/BridgeSessionProvider';
import {
  useBridgeAccountSelector,
  useBridgeConnectionSelector,
  useLastSymbolSelection,
} from '../bridge/bridgeSelectors';
import { useSymbolSearchControls, useSymbolSearchOpen } from './SymbolSearchProvider';
import { accountIdentityKey } from '../bridge/lastChartSelection/lastChartSelection';
import { useRecentSymbols, useSymbolListPersistence } from './useSymbolLists';
import { useSymbolSearchHotkeys } from './useSymbolSearchHotkeys';
import { useSymbolSearchResults } from './useSymbolSearchResults';

export function SymbolSearchView() {
  const searchOpen = useSymbolSearchOpen();
  const { setSearchOpen } = useSymbolSearchControls();
  const [searchClosing, setSearchClosing] = useState(false);
  const finishClose = useCallback(() => {
    setSearchOpen(false);
    setSearchClosing(false);
  }, [setSearchOpen]);
  // Fade the panel out like the settings modal, then unmount: the dialog reports the end of its
  // backdrop animation, so the CSS alone decides how long the fade lasts. Escape reaches this even
  // with the dialog unmounted, so a closed search has nothing to fade.
  const requestClose = useCallback(() => {
    if (!searchOpen || searchClosing) {
      return;
    }
    setSearchClosing(true);
  }, [searchOpen, searchClosing]);
  // Favorites and recents belong to the MT5 account that listed the symbols, so a switch to another
  // broker or another login starts on that account's lists instead of showing symbols it does not offer.
  const accountLogin = useBridgeAccountSelector((account) => account?.accountLogin);
  const accountBrokerServer = useBridgeAccountSelector((account) => account?.brokerServer);
  const statusAccount = useBridgeConnectionSelector(({ status }) => status.account);
  const statusServer = useBridgeConnectionSelector(({ status }) => status.server);
  const accountKey = accountIdentityKey(accountLogin || statusAccount, accountBrokerServer || statusServer);
  const search = useSymbolSearch(accountKey);
  const { chooseSymbol } = useBridgeActions();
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

  useSymbolSearchHotkeys(requestClose, setSearchOpen);

  const chooseConnectedSymbol = async (item: BrokerSymbol) => {
    if (!connected) {
      return;
    }
    setSearchLoading(false);
    requestClose();
    setSearchQuery('');
    setSearchResults([]);
    await chooseSymbol(item);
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
