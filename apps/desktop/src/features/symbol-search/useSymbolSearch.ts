import { useCallback, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { BrokerSymbol } from '../../shared/bridge/types';
import { favoritesKey, loadSymbolsForAccount, MAX_SAVED_SYMBOLS, recentKey } from './symbolStorage';

/** The favorites and the recent list of one account, tagged with the account they were read for. */
interface AccountSymbolLists {
  accountKey: string | undefined;
  favorites: BrokerSymbol[];
  recent: BrokerSymbol[];
}

function loadLists(accountKey: string | undefined): AccountSymbolLists {
  return {
    accountKey,
    favorites: loadSymbolsForAccount(favoritesKey, accountKey),
    recent: loadSymbolsForAccount(recentKey, accountKey),
  };
}

/** The favorites with `item` dropped, or at their head and deduplicated when it was not there. */
function toggledFavorites(favorites: BrokerSymbol[], item: BrokerSymbol): BrokerSymbol[] {
  const withoutItem = favorites.filter((entry) => entry.symbol !== item.symbol);
  if (withoutItem.length < favorites.length) {
    return withoutItem;
  }
  return [item, ...withoutItem].slice(0, MAX_SAVED_SYMBOLS);
}

export function useSymbolSearch(accountKey: string | undefined) {
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<BrokerSymbol[]>([]);
  const [searchSource, setSearchSource] = useState<'live' | 'cached'>();
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string>();
  const [lists, setLists] = useState<AccountSymbolLists>(() => loadLists(accountKey));
  const searchQueryRef = useRef('');
  const loadedLists = useMemo(() => loadLists(accountKey), [accountKey]);
  const activeLists = lists.accountKey === accountKey ? lists : loadedLists;

  const updateAccountLists = useCallback(
    (transform: (current: AccountSymbolLists) => AccountSymbolLists) => {
      if (accountKey === undefined) {
        return;
      }
      setLists((previous) => transform(previous.accountKey === accountKey ? previous : loadLists(accountKey)));
    },
    [accountKey],
  );

  const toggleFavorite = useCallback(
    (item: BrokerSymbol) => {
      updateAccountLists((current) => ({ ...current, favorites: toggledFavorites(current.favorites, item) }));
    },
    [updateAccountLists],
  );

  const setRecent = useCallback<Dispatch<SetStateAction<BrokerSymbol[]>>>(
    (update) => {
      updateAccountLists((current) => ({
        ...current,
        recent: typeof update === 'function' ? update(current.recent) : update,
      }));
    },
    [updateAccountLists],
  );

  return {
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
    favorites: activeLists.favorites,
    recent: activeLists.recent,
    listsAccountKey: activeLists.accountKey,
    setRecent,
    searchQueryRef,
    toggleFavorite,
  };
}
