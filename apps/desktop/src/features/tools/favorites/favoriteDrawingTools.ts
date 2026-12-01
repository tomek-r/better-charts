import { createContext } from 'react';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { useRequiredContext } from '../../../shared/context/useRequiredContext';
import type { DrawingToolbarPosition } from '../drawingToolbar/useDrawingToolbarPosition';

/** The starred tool ids, kept across sessions; the rail's flyout stars them and the favorites bar lists them. */
export const FAVORITE_DRAWING_TOOLS_KEY = 'better-charts.favorite-drawing-tools';

/** Where the favorites bar was dragged to, so it stands where the user left it on the next run. */
export const FAVORITE_BAR_POSITION_KEY = 'better-charts.favorite-toolbar-pos';

/** The starred ids; missing, malformed or unreadable storage yields none, and a repeated id is kept once.
 * `storage` is injectable for tests. */
export function loadFavoriteDrawingTools(storage?: Pick<Storage, 'getItem'>): string[] {
  try {
    const raw = (storage ?? localStorage).getItem(FAVORITE_DRAWING_TOOLS_KEY);
    const value: unknown = raw === null ? [] : JSON.parse(raw);
    if (!Array.isArray(value)) {
      return [];
    }
    return [...new Set(value.filter((item): item is string => typeof item === 'string'))];
  } catch {
    return [];
  }
}

export function saveFavoriteDrawingTools(ids: readonly string[], storage?: Pick<Storage, 'setItem'>): void {
  try {
    (storage ?? localStorage).setItem(FAVORITE_DRAWING_TOOLS_KEY, JSON.stringify(ids));
  } catch {
    /* storage is optional: the favorites then last until the window closes */
  }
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
      const next = current.includes(id) ? current.filter((existing) => existing !== id) : [...current, id];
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

/** The two offsets of a stored place, when the stored value carries both as numbers. */
function storedOffsets(value: unknown): { left: number; top: number } | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const { left, top } = value as Record<string, unknown>;
  if (typeof left !== 'number' || typeof top !== 'number' || !Number.isFinite(left) || !Number.isFinite(top)) {
    return undefined;
  }
  return { left: Math.max(left, 0), top: Math.max(top, 0) };
}

/** The place the favorites bar was left at; nothing usable stored reads as the default place. */
export function loadFavoriteBarPosition(storage?: Pick<Storage, 'getItem'>): DrawingToolbarPosition {
  try {
    const raw = (storage ?? localStorage).getItem(FAVORITE_BAR_POSITION_KEY);
    const offsets = raw === null ? undefined : storedOffsets(JSON.parse(raw));
    return offsets === undefined ? { anchor: 'topCentre' } : { anchor: 'dragged', ...offsets };
  } catch {
    return { anchor: 'topCentre' };
  }
}

export function saveFavoriteBarPosition(position: DrawingToolbarPosition, storage?: Pick<Storage, 'setItem'>): void {
  if (position.anchor !== 'dragged') {
    // The default place is not a choice to remember: the bar centres itself again next run.
    return;
  }
  try {
    const offsets = { left: position.left, top: position.top };
    (storage ?? localStorage).setItem(FAVORITE_BAR_POSITION_KEY, JSON.stringify(offsets));
  } catch {
    /* storage is optional: the bar then keeps its place for the session only */
  }
}
