import { createContext } from 'react';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { useRequiredContext } from '../../../shared/context/useRequiredContext';
import { readStoredJson, readStoredStringList, toggledString, writeStoredJson } from '../../../shared/storedValue';
import type { DrawingToolbarPosition } from '../drawingToolbar/useDrawingToolbarPosition';

/** The starred tool ids, kept across sessions; the rail's flyout stars them and the favorites bar lists them. */
export const FAVORITE_DRAWING_TOOLS_KEY = 'better-charts.favorite-drawing-tools';

/** Where the favorites bar was dragged to, so it stands where the user left it on the next run. */
export const FAVORITE_BAR_POSITION_KEY = 'better-charts.favorite-toolbar-pos';

/** The starred ids; missing, malformed or unreadable storage yields none, and a repeated id is kept once.
 * `storage` is injectable for tests. */
export function loadFavoriteDrawingTools(storage?: Pick<Storage, 'getItem'>): string[] {
  return readStoredStringList(FAVORITE_DRAWING_TOOLS_KEY, [], () => true, storage);
}

export function saveFavoriteDrawingTools(ids: readonly string[], storage?: Pick<Storage, 'setItem'>): void {
  writeStoredJson(FAVORITE_DRAWING_TOOLS_KEY, ids, storage);
}

/** What the favorites store holds: the starred ids and the one command that changes them. */
export interface FavoriteDrawingToolsState {
  /** The starred tool ids, in the order they were starred. */
  readonly favorites: readonly string[];
  /** Stars an unstarred tool or unstars a starred one, and saves the list. */
  toggleFavorite: (id: string) => void;
}

export type FavoriteDrawingToolsStore = StoreApi<FavoriteDrawingToolsState>;

/**
 * The starred ids of one mounted workspace, read from `storage` when the store is created: the rail's flyout
 * and the favorites bar subscribe to the same list, so starring a tool in one of them reaches the other without
 * either passing state down, while two mounted workspaces never see each other's list. `storage` is injectable
 * for tests and defaults to `localStorage` when the store persists a change.
 */
export function createFavoriteDrawingToolsStore(
  storage?: Pick<Storage, 'getItem' | 'setItem'>,
): FavoriteDrawingToolsStore {
  return createStore<FavoriteDrawingToolsState>()((set, get) => ({
    favorites: loadFavoriteDrawingTools(storage),
    toggleFavorite: (id) => {
      const current = get().favorites;
      const next = toggledString(current, id);
      saveFavoriteDrawingTools(next, storage);
      set({ favorites: next });
    },
  }));
}

/** The favorites of the mounted workspace; the provider creates the store and injects it here. */
export const FavoriteToolsContext = createContext<FavoriteDrawingToolsStore | null>(null);

export interface FavoriteDrawingTools {
  /** The starred tool ids, in the order they were starred. */
  readonly favorites: readonly string[];
  readonly isFavorite: (id: string) => boolean;
  readonly toggleFavorite: (id: string) => void;
}

/** The starred tools of this workspace: the same list for every caller, whether it lists them or stars them. */
export function useFavoriteDrawingTools(): FavoriteDrawingTools {
  const store = useRequiredContext(
    FavoriteToolsContext,
    'useFavoriteDrawingTools must be used inside DrawingContextProvider.',
  );
  const { favorites, toggleFavorite } = useStore(
    store,
    useShallow((state) => ({ favorites: state.favorites, toggleFavorite: state.toggleFavorite })),
  );
  return { favorites, isFavorite: (id: string) => favorites.includes(id), toggleFavorite };
}

/** The two shares of a stored place; the {left, top} pixels of an earlier version carry no shares. */
function storedShares(value: unknown): { across: number; down: number } | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const { across, down } = value as Record<string, unknown>;
  if (typeof across !== 'number' || typeof down !== 'number' || !Number.isFinite(across) || !Number.isFinite(down)) {
    return undefined;
  }
  return { across: clampedShare(across), down: clampedShare(down) };
}

/** One stored share limited to 0..1, so a place written outside the room still stands inside it. */
function clampedShare(share: number): number {
  return Math.min(Math.max(share, 0), 1);
}

/** The place the favorites bar was left at; missing, malformed or earlier-version storage reads as the default. */
export function loadFavoriteBarPosition(storage?: Pick<Storage, 'getItem'>): DrawingToolbarPosition {
  const shares = storedShares(readStoredJson(FAVORITE_BAR_POSITION_KEY, storage));
  return shares === undefined ? { anchor: 'topCentre' } : { anchor: 'dragged', ...shares };
}

export function saveFavoriteBarPosition(position: DrawingToolbarPosition, storage?: Pick<Storage, 'setItem'>): void {
  if (position.anchor !== 'dragged') {
    // The default place is not a choice to remember: the bar centres itself again next run.
    return;
  }
  writeStoredJson(FAVORITE_BAR_POSITION_KEY, { across: position.across, down: position.down }, storage);
}
