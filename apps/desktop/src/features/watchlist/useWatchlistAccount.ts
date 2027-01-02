import { useEffect } from 'react';
import { readStoredJson, writeStoredJson } from '../../shared/storedValue';
import { isFilledText, isRecord } from '../../shared/wire/unknownValues';
import { useBridgeAccountSelector } from '../bridge/bridgeSelectors';
import { accountIdentityKey } from '../bridge/lastChartSelection/lastChartSelection';
import { useSessionAccount } from '../bridge/useSessionAccount';

/** Where the account the watchlist showed last is kept, for a session that shows no account of its own. */
const WATCHLIST_ACCOUNT_STORAGE_KEY = 'better-charts.watchlist-account';

/** The account whose watchlists a panel shows, with the key those lists are scoped by. */
export interface WatchlistAccount {
  readonly accountKey: string;
  readonly login: string;
  readonly server: string;
  /**
   * The holder's name the connected account's snapshot reports: a remembered account has none,
   * because the name is not kept on the device.
   */
  readonly name?: string;
}

/** The account one session shows, keyed as its watchlists are; a half identity names no account. */
function watchlistAccountOf(login: string | undefined, server: string | undefined): WatchlistAccount | undefined {
  if (login === undefined || server === undefined) {
    return undefined;
  }
  const accountKey = accountIdentityKey(login, server);
  if (accountKey === undefined) {
    return undefined;
  }
  // The key is both halves trimmed, so the account is remembered as the key names it.
  return { accountKey, login: login.trim(), server: server.trim() };
}

/** The account with the holder's name its snapshot reports, the name trimmed; absent while it reports none. */
function liveWatchlistAccount(
  account: WatchlistAccount | undefined,
  accountName: string | null | undefined,
): WatchlistAccount | undefined {
  const name = accountName?.trim();
  if (account === undefined || name === undefined || name === '') {
    return account;
  }
  return { ...account, name };
}

/** The account the watchlist showed last; a missing or malformed entry reads as none. */
function storedWatchlistAccount(): WatchlistAccount | undefined {
  const stored = readStoredJson(WATCHLIST_ACCOUNT_STORAGE_KEY);
  if (!isRecord(stored) || !isFilledText(stored.login) || !isFilledText(stored.server)) {
    return undefined;
  }
  return watchlistAccountOf(stored.login, stored.server);
}

/** Keeps the account the watchlist shows, so a session that shows none still shows the lists it had. */
function useRememberedWatchlistAccount(account: WatchlistAccount | undefined): void {
  const login = account?.login;
  const server = account?.server;
  useEffect(() => {
    if (login === undefined || server === undefined) {
      return;
    }
    writeStoredJson(WATCHLIST_ACCOUNT_STORAGE_KEY, { login, server });
  }, [login, server]);
}

/**
 * The account whose watchlists the panel shows: the connected one while the session has one, else the
 * one it showed last. None while no account has ever been shown, so a panel has no lists to read.
 * Only the connected account carries the holder's name, which the account snapshot reports.
 */
export function useWatchlistAccount(): WatchlistAccount | undefined {
  const { login, server } = useSessionAccount();
  const accountName = useBridgeAccountSelector((account) => account?.accountName);
  const live = liveWatchlistAccount(watchlistAccountOf(login, server), accountName);
  useRememberedWatchlistAccount(live);
  return live ?? storedWatchlistAccount();
}
