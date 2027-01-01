import { useEffect, useRef, useState } from 'react';
import { errorText } from '../../shared/errorText';
import { useEventCallback } from '../../shared/identity/useEventCallback';
import { useNotifyError } from '../../shared/ui/notification/ErrorNotifications';
import type { DropEdge } from '../../shared/ui/reorder/rowDropTarget';
import { withoutSymbol, type Watchlist, type WatchlistEntry } from './watchlists';
import {
  movedEntry,
  withSection,
  withSectionFolded,
  withSectionTitle,
  withSymbol,
  withoutSection,
} from './watchlistOrder';
import { createTauriWatchlistsBackend, type WatchlistsBackend } from './watchlistsBackend';

/** The rows of a list that holds none. */
const NO_ENTRIES: readonly WatchlistEntry[] = [];

/** What a row change refuses with when the account no longer has the list it names. */
const WATCHLIST_NOT_SAVED = 'This watchlist is no longer saved';

/** One change of the account's lists, made against the lists the backend answers when its turn comes. */
type WatchlistChange = (saved: readonly Watchlist[]) => Promise<void>;

/** Reworking the rows of one saved list: the rows to save, or the rows it was given for nothing to save. */
type RowsRework = (entries: readonly WatchlistEntry[]) => readonly WatchlistEntry[];

/**
 * Everything a surface reads of one account's watchlists, and every change it may ask of them. A row
 * change names the list it changes, and reports that the list is gone once the account no longer has it.
 */
export interface WatchlistsView {
  /** The lists the account has saved, or none until the first load answers. */
  readonly lists: readonly Watchlist[] | undefined;
  /** Why the last load could not answer; the next load that can clears it. */
  readonly loadError: string | undefined;
  /** Reads the account's lists again, and shows them. */
  reload(): void;
  /** Appends a list of `name` holding `entries` and makes it the active one. */
  createList(name: string, entries?: readonly WatchlistEntry[]): void;
  renameList(watchlistId: string, name: string): void;
  activateList(watchlistId: string): void;
  deleteList(watchlistId: string): void;
  /** Drops every row of one saved list. */
  clearList(watchlistId: string): void;
  /** Appends a symbol the list does not hold yet; a symbol it holds already saves nothing. */
  addSymbol(watchlistId: string, symbol: string): void;
  removeSymbol(watchlistId: string, symbol: string): void;
  /** Appends a section of `title`, unfolded, as the last row. */
  addSection(watchlistId: string, title: string): void;
  /** Names a section `nextTitle` and keeps the rows it heads where they are. */
  renameSection(watchlistId: string, title: string, nextTitle: string): void;
  /** Drops a section's heading and keeps the symbols it heads in place. */
  removeSection(watchlistId: string, title: string): void;
  /** Folds or unfolds the symbols a section heads. */
  foldSection(watchlistId: string, title: string, isCollapsed: boolean): void;
  /** Moves the row keyed `movedKey` to the `edge` of the row keyed `targetKey`. */
  moveEntry(watchlistId: string, movedKey: string, targetKey: string, edge: DropEdge): void;
}

/**
 * One change of the rows of one saved list: the rows `rework` answers are saved, and the rows the list
 * already holds are left alone. A list the account no longer has refuses, so the user is told it is gone.
 */
function rowsChange(
  backend: WatchlistsBackend,
  accountKey: string,
  watchlistId: string,
  rework: RowsRework,
): WatchlistChange {
  return async (saved) => {
    const target = saved.find((list) => list.watchlistId === watchlistId);
    if (target === undefined) {
      throw new Error(WATCHLIST_NOT_SAVED);
    }
    const entries = rework(target.entries);
    if (entries === target.entries) {
      return;
    }
    await backend.saveEntries(accountKey, watchlistId, entries);
  };
}

/** The rows of a cleared list; a list that holds none keeps the rows it has, so nothing is saved. */
function clearedRows(entries: readonly WatchlistEntry[]): readonly WatchlistEntry[] {
  return entries.length === 0 ? entries : [];
}

/**
 * One account's watchlists for a component the caller mounts once per account: the lists, why they could
 * not be read, and every change. Every read and every change takes its turn in one queue, so each change
 * reads the lists the backend answers by then and two quick changes never overwrite each other.
 */
export function useWatchlists(accountKey: string): WatchlistsView {
  const [lists, setLists] = useState<readonly Watchlist[] | undefined>(undefined);
  const [loadError, setLoadError] = useState<string | undefined>(undefined);
  // One backend, one queue and one mounted flag for the life of the mounted account.
  const [backend] = useState<WatchlistsBackend>(createTauriWatchlistsBackend);
  const turns = useRef<Promise<void>>(Promise.resolve());
  const mounted = useRef(true);
  const notifyError = useNotifyError();

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /** Reads the account's lists and shows them, or shows why they could not be read. */
  const load = useEventCallback(async (): Promise<void> => {
    try {
      const loaded = await backend.load(accountKey);
      if (!mounted.current) {
        return;
      }
      setLists(loaded);
      setLoadError(undefined);
    } catch (error: unknown) {
      if (mounted.current) {
        setLoadError(errorText(error));
      }
    }
  });

  /**
   * Queues one turn, so every read and every change reaches the backend after the turn before it. A turn
   * already queued reaches the backend even after the component is gone.
   */
  const enqueue = useEventCallback((turn: () => Promise<void>): void => {
    turns.current = turns.current.then(turn);
  });

  /**
   * Takes one turn of the change queue: the lists as the backend answers them now, the change made
   * against them, and the lists shown again. A refusal is reported to the user, and the queue still
   * takes its next turn.
   */
  const change = useEventCallback((make: WatchlistChange): void => {
    enqueue(async () => {
      try {
        await make(await backend.load(accountKey));
      } catch (error: unknown) {
        notifyError(errorText(error));
      }
      await load();
    });
  });

  useEffect(() => {
    enqueue(load);
  }, [enqueue, load]);

  const reload = useEventCallback(() => {
    enqueue(load);
  });

  const saveRows = useEventCallback((watchlistId: string, rework: RowsRework) => {
    change(rowsChange(backend, accountKey, watchlistId, rework));
  });

  const createList = useEventCallback((name: string, entries: readonly WatchlistEntry[] = NO_ENTRIES) => {
    change(async () => {
      await backend.create(accountKey, name, entries);
    });
  });

  const renameList = useEventCallback((watchlistId: string, name: string) => {
    change(() => backend.rename(accountKey, watchlistId, name));
  });

  const activateList = useEventCallback((watchlistId: string) => {
    change(() => backend.activate(accountKey, watchlistId));
  });

  const deleteList = useEventCallback((watchlistId: string) => {
    change(() => backend.remove(accountKey, watchlistId));
  });

  const clearList = useEventCallback((watchlistId: string) => {
    saveRows(watchlistId, clearedRows);
  });

  const addSymbol = useEventCallback((watchlistId: string, symbol: string) => {
    saveRows(watchlistId, (entries) => withSymbol(entries, symbol));
  });

  const removeSymbol = useEventCallback((watchlistId: string, symbol: string) => {
    saveRows(watchlistId, (entries) => withoutSymbol(entries, symbol));
  });

  const addSection = useEventCallback((watchlistId: string, title: string) => {
    saveRows(watchlistId, (entries) => withSection(entries, title));
  });

  const renameSection = useEventCallback((watchlistId: string, title: string, nextTitle: string) => {
    saveRows(watchlistId, (entries) => withSectionTitle(entries, title, nextTitle));
  });

  const removeSection = useEventCallback((watchlistId: string, title: string) => {
    saveRows(watchlistId, (entries) => withoutSection(entries, title));
  });

  const foldSection = useEventCallback((watchlistId: string, title: string, isCollapsed: boolean) => {
    saveRows(watchlistId, (entries) => withSectionFolded(entries, title, isCollapsed));
  });

  const moveEntry = useEventCallback((watchlistId: string, movedKey: string, targetKey: string, edge: DropEdge) => {
    saveRows(watchlistId, (entries) => movedEntry(entries, movedKey, targetKey, edge));
  });

  return {
    lists,
    loadError,
    reload,
    createList,
    renameList,
    activateList,
    deleteList,
    clearList,
    addSymbol,
    removeSymbol,
    addSection,
    renameSection,
    removeSection,
    foldSection,
    moveEntry,
  };
}
