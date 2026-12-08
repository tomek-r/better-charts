import { useEffect, useRef, type Dispatch, type SetStateAction } from 'react';
import type { BrokerSymbol } from '../../shared/bridge/types';
import { favoritesKey, MAX_SAVED_SYMBOLS, recentKey, saveSymbolsForAccount } from './symbolStorage';

/**
 * A list may only be written back to the account it was read for, and never to a session that reports
 * no account: otherwise the next account's symbols would land in the previous account's lists.
 */
function listsBelongTo(accountKey: string | undefined, listsAccountKey: string | undefined): boolean {
  return accountKey !== undefined && listsAccountKey === accountKey;
}

/** Writes the favorites and the recent list to local storage whenever either changes. */
export function useSymbolListPersistence(
  accountKey: string | undefined,
  listsAccountKey: string | undefined,
  favorites: BrokerSymbol[],
  recent: BrokerSymbol[],
): void {
  useEffect(() => {
    if (listsBelongTo(accountKey, listsAccountKey)) {
      saveSymbolsForAccount(favoritesKey, accountKey, favorites);
    }
  }, [accountKey, listsAccountKey, favorites]);

  useEffect(() => {
    if (listsBelongTo(accountKey, listsAccountKey)) {
      saveSymbolsForAccount(recentKey, accountKey, recent);
    }
  }, [accountKey, listsAccountKey, recent]);
}

/**
 * Puts each symbol the chart switches to at the head of the recent list, once per pick. A switch recreates
 * `setRecent` for the new account, so the last recorded pick is remembered here: without it, that effect
 * would copy the pick of the account left behind into the new account's recent list.
 */
export function useRecentSymbols(
  lastSymbolSelection: BrokerSymbol | undefined,
  setRecent: Dispatch<SetStateAction<BrokerSymbol[]>>,
): void {
  const lastRecordedRef = useRef<BrokerSymbol | undefined>(undefined);
  useEffect(() => {
    if (lastSymbolSelection === undefined || lastSymbolSelection === lastRecordedRef.current) {
      return;
    }
    lastRecordedRef.current = lastSymbolSelection;
    setRecent((previous) =>
      [lastSymbolSelection, ...previous.filter((item) => item.symbol !== lastSymbolSelection.symbol)].slice(
        0,
        MAX_SAVED_SYMBOLS,
      ),
    );
  }, [lastSymbolSelection, setRecent]);
}
