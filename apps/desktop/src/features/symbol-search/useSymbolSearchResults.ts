import { useEffect, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { SubscriptionScope } from '../../shared/bridge/subscriptionScope';
import type { BrokerSymbol, SymbolSearchResult } from '../../shared/bridge/types';

const SEARCH_RESULT_LIMIT = 20;
const SEARCH_DEBOUNCE_MS = 200;

interface SymbolSearchResultsState {
  searchOpen: boolean;
  connected: boolean;
  /** The `login@server` identity the answers belong to: another account searches through its own session. */
  accountKey: string | undefined;
  searchQuery: string;
  searchQueryRef: RefObject<string>;
  setSearchResults: Dispatch<SetStateAction<BrokerSymbol[]>>;
  setSearchSource: Dispatch<SetStateAction<'live' | 'cached' | undefined>>;
  setSearchLoading: Dispatch<SetStateAction<boolean>>;
  setSearchError: Dispatch<SetStateAction<string | undefined>>;
}

/**
 * While the search is open on a connected bridge: takes the backend's `symbol-search-result` events for the
 * current query, and asks the backend for the typed query after a short pause.
 */
export function useSymbolSearchResults({
  searchOpen,
  connected,
  accountKey,
  searchQuery,
  searchQueryRef,
  setSearchResults,
  setSearchSource,
  setSearchLoading,
  setSearchError,
}: SymbolSearchResultsState): void {
  useEffect(() => {
    if (!searchOpen) {
      return;
    }
    let disposed = false;
    const subscriptions = new SubscriptionScope();
    void listen<SymbolSearchResult>('symbol-search-result', (event) => {
      if (!disposed && event.payload.query === searchQueryRef.current.trim()) {
        setSearchResults(event.payload.symbols);
        setSearchSource(event.payload.source);
        setSearchLoading(false);
        setSearchError(undefined);
      }
    })
      .then((stopListening) => subscriptions.add(stopListening))
      .catch(() => {
        if (!disposed) {
          setSearchLoading(false);
          setSearchError('Symbol search is unavailable.');
        }
      });
    return () => {
      disposed = true;
      subscriptions.dispose();
    };
  }, [searchOpen, searchQueryRef, setSearchError, setSearchLoading, setSearchResults, setSearchSource]);

  useEffect(() => {
    if (!searchOpen || !connected || !searchQuery.trim()) {
      setSearchResults([]);
      setSearchSource(undefined);
      setSearchLoading(false);
      setSearchError(undefined);
      return;
    }
    let active = true;
    setSearchLoading(true);
    setSearchResults([]);
    setSearchSource(undefined);
    setSearchError(undefined);
    const timer = window.setTimeout(() => {
      void invoke('search_symbols', { query: searchQuery.trim(), limit: SEARCH_RESULT_LIMIT }).catch(() => {
        if (!active) {
          return;
        }
        setSearchLoading(false);
        setSearchError('Symbol search is unavailable.');
      });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [
    searchOpen,
    connected,
    accountKey,
    searchQuery,
    setSearchError,
    setSearchLoading,
    setSearchResults,
    setSearchSource,
  ]);
}
