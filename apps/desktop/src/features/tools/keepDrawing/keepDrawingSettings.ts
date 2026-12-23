import { createStore, type StoreApi } from 'zustand/vanilla';
import { writeStoredJson } from '../../../shared/storedValue';
import { storedFields, storedSwitch } from '../storedSettings';
import { settingsContext } from '../settingsContext';

/** What a keep-drawing store holds: whether a finished drawing keeps its tool active, and its toggle. */
export interface KeepDrawingState {
  readonly enabled: boolean;
  readonly toggle: () => void;
}

export type KeepDrawingStore = StoreApi<KeepDrawingState>;

/** Where the stay-in-drawing switch is kept between runs. */
export const KEEP_DRAWING_SETTINGS_KEY = 'better-charts.chart-keep-drawing';

/** The switch a store starts with when storage has no usable one: a finished drawing returns to the pointer. */
const DEFAULT_STAYS_IN_DRAWING_MODE = false;

/**
 * The stay-in-drawing switch of one mounted workspace: read from `storage` when the store is created, written on
 * every flip, so two workspaces never share a switch. `storage` is injectable for tests and defaults to
 * `localStorage` when a change is saved.
 */
export function createKeepDrawingStore(storage?: Pick<Storage, 'getItem' | 'setItem'>): KeepDrawingStore {
  return createStore<KeepDrawingState>()((set, get) => ({
    // Field-checked, so a stored value that names no switch falls back to the default.
    enabled: storedSwitch(storedFields(KEEP_DRAWING_SETTINGS_KEY, storage).enabled) ?? DEFAULT_STAYS_IN_DRAWING_MODE,
    toggle: () => {
      const enabled = !get().enabled;
      writeStoredJson(KEEP_DRAWING_SETTINGS_KEY, { enabled }, storage);
      set({ enabled });
    },
  }));
}

/** What the stay-in-drawing hook throws when no provider stands above the caller. */
const MISSING_KEEP_DRAWING_STORE = 'useKeepDrawing must be used inside a KeepDrawingContext provider.';

/** The keep-drawing store as its provider and every caller reach it: one context, and one hook to read the switch. */
const keepDrawingStore = settingsContext<KeepDrawingState>(MISSING_KEEP_DRAWING_STORE);

/** The stay-in-drawing switch of the mounted workspace; the provider creates the store and injects it here. */
export const KeepDrawingContext = keepDrawingStore.context;

/** The stay-in-drawing switch of this workspace: the same switch for every caller, whether it reads or flips it. */
export const useKeepDrawing = keepDrawingStore.useSettings;
