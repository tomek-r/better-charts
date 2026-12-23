import { createStore, type StoreApi } from 'zustand/vanilla';
import { writeStoredJson } from '../../../shared/storedValue';
import { storedFields, storedSwitch } from '../storedSettings';
import { settingsContext } from '../settingsContext';

/** What a remove-objects store holds: whether locked drawings are removed too, and its toggle. */
export interface RemoveObjectsState {
  readonly alwaysRemoveLocked: boolean;
  readonly toggleAlwaysRemoveLocked: () => void;
}

export type RemoveObjectsStore = StoreApi<RemoveObjectsState>;

/** Where the remove-objects switch is kept between runs. */
export const REMOVE_SETTINGS_KEY = 'better-charts.chart-remove';

/** The switch a store starts with when storage has no usable one: locked drawings stay. */
const DEFAULT_ALWAYS_REMOVE_LOCKED = false;

/**
 * The remove-objects switch of one mounted workspace: read from `storage` when the store is created, written on
 * every flip, so two workspaces never share a switch. `storage` is injectable for tests and defaults to
 * `localStorage` when a change is saved.
 */
export function createRemoveObjectsStore(storage?: Pick<Storage, 'getItem' | 'setItem'>): RemoveObjectsStore {
  return createStore<RemoveObjectsState>()((set, get) => ({
    // Field-checked, so a stored value that names no switch falls back to the default.
    alwaysRemoveLocked:
      storedSwitch(storedFields(REMOVE_SETTINGS_KEY, storage).alwaysRemoveLocked) ?? DEFAULT_ALWAYS_REMOVE_LOCKED,
    toggleAlwaysRemoveLocked: () => {
      const alwaysRemoveLocked = !get().alwaysRemoveLocked;
      writeStoredJson(REMOVE_SETTINGS_KEY, { alwaysRemoveLocked }, storage);
      set({ alwaysRemoveLocked });
    },
  }));
}

/** What the remove-objects hook throws when no provider stands above the caller. */
const MISSING_REMOVE_STORE = 'useRemoveObjects must be used inside a RemoveObjectsContext provider.';

/** The remove-objects store as its provider and every caller reach it: one context, and one hook to read the switch. */
const removeStore = settingsContext<RemoveObjectsState>(MISSING_REMOVE_STORE);

/** The remove-objects switch of the mounted workspace; the provider creates the store and injects it here. */
export const RemoveObjectsContext = removeStore.context;

/** The remove-objects switch of this workspace: the same switch for every caller, whether it reads or flips it. */
export const useRemoveObjects = removeStore.useSettings;
