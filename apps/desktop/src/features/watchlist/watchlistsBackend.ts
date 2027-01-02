import { invoke } from '@tauri-apps/api/core';
import { readWatchlist, readWatchlists, type Watchlist, type WatchlistEntry } from './watchlists';

/**
 * Where one account's watchlists are kept: the lists it saved, and the changes to them. The interface is
 * the whole contract, so a build with another backend answers the same six calls. Every call names the
 * account first, and every call but the first two answers nothing; a refusal rejects with the plain
 * string the user reads.
 */
export interface WatchlistsBackend {
  /** Every list the account saved, in list order, exactly one of them active. */
  load(accountKey: string): Promise<readonly Watchlist[]>;
  /** Appends a list named `name` holding `entries`, makes it the active one, and answers with it. */
  create(accountKey: string, name: string, entries: readonly WatchlistEntry[]): Promise<Watchlist>;
  /** Renames one saved list; a list the account no longer has rejects. */
  rename(accountKey: string, watchlistId: string, name: string): Promise<void>;
  /** Makes one saved list the active one; a list the account no longer has rejects. */
  activate(accountKey: string, watchlistId: string): Promise<void>;
  /** Drops one saved list; a list the account no longer has rejects. */
  remove(accountKey: string, watchlistId: string): Promise<void>;
  /** Replaces the rows of one saved list; a refused list changes nothing. */
  saveEntries(accountKey: string, watchlistId: string, entries: readonly WatchlistEntry[]): Promise<void>;
}

/** The backend's six commands, named after the trait they answer. */
const LOAD_WATCHLISTS_COMMAND = 'load_watchlists';
const CREATE_WATCHLIST_COMMAND = 'create_watchlist';
const RENAME_WATCHLIST_COMMAND = 'rename_watchlist';
const ACTIVATE_WATCHLIST_COMMAND = 'activate_watchlist';
const DELETE_WATCHLIST_COMMAND = 'delete_watchlist';
const SAVE_WATCHLIST_ENTRIES_COMMAND = 'save_watchlist_entries';

/** The backend of the desktop app: the six Rust commands, and nothing else. */
export function createTauriWatchlistsBackend(): WatchlistsBackend {
  return {
    load: async (accountKey) => readWatchlists(await invoke(LOAD_WATCHLISTS_COMMAND, { accountKey })),
    create: async (accountKey, name, entries) =>
      readWatchlist(await invoke(CREATE_WATCHLIST_COMMAND, { accountKey, name, entries })),
    rename: async (accountKey, watchlistId, name) => {
      await invoke(RENAME_WATCHLIST_COMMAND, { accountKey, watchlistId, name });
    },
    activate: async (accountKey, watchlistId) => {
      await invoke(ACTIVATE_WATCHLIST_COMMAND, { accountKey, watchlistId });
    },
    remove: async (accountKey, watchlistId) => {
      await invoke(DELETE_WATCHLIST_COMMAND, { accountKey, watchlistId });
    },
    saveEntries: async (accountKey, watchlistId, entries) => {
      await invoke(SAVE_WATCHLIST_ENTRIES_COMMAND, { accountKey, watchlistId, entries });
    },
  };
}
