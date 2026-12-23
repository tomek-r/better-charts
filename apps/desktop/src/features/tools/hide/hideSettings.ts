import { createStore, type StoreApi } from 'zustand/vanilla';
import { writeStoredJson } from '../../../shared/storedValue';
import { storedFields } from '../storedSettings';
import { settingsContext } from '../settingsContext';

export type HideMode = 'drawings' | 'indicators' | 'positions' | 'all';

export interface HiddenParts {
  readonly drawingsHidden: boolean;
  readonly indicatorsHidden: boolean;
  readonly positionsHidden: boolean;
}

/** What a hide store holds: the mode, the three switches it drives, and the commands that change them. */
export interface HideState extends HiddenParts {
  readonly mode: HideMode;
  readonly chooseMode: (mode: HideMode) => void;
  readonly toggle: () => void;
  readonly showAllForNewDrawing: () => void;
}

export type HideStore = StoreApi<HideState>;

/** Where the chart hide's mode is kept between runs. */
export const HIDE_SETTINGS_KEY = 'better-charts.chart-hide';

/** The hide mode a store starts with when storage has no usable one. */
const DEFAULT_HIDE_MODE: HideMode = 'drawings';

/**
 * What every hide store starts with besides the mode: nothing hidden. A chart never opens with its
 * positions or drawings silently missing, so only the mode comes back from storage.
 */
const NOTHING_HIDDEN: HiddenParts = {
  drawingsHidden: false,
  indicatorsHidden: false,
  positionsHidden: false,
};

/** A stored hide mode, or nothing when the field is missing or names no mode. */
function storedHideMode(value: unknown): HideMode | undefined {
  if (value === 'drawings' || value === 'indicators' || value === 'positions' || value === 'all') {
    return value;
  }
  return undefined;
}

/** The mode read from `storage`, field-checked, so a malformed value falls back to the default. */
function loadHideMode(storage?: Pick<Storage, 'getItem'>): HideMode {
  const stored = storedFields(HIDE_SETTINGS_KEY, storage);
  return storedHideMode(stored.mode) ?? DEFAULT_HIDE_MODE;
}

/** Writes the mode, so the next run reads it back. */
function saveHideMode(mode: HideMode, storage?: Pick<Storage, 'setItem'>): void {
  writeStoredJson(HIDE_SETTINGS_KEY, { mode }, storage);
}

/** Whether every one of the three parts is hidden. */
function allPartsHidden(hidden: HiddenParts): boolean {
  return hidden.drawingsHidden && hidden.indicatorsHidden && hidden.positionsHidden;
}

/** The chosen switch turns on when it was off or all three were on; alone it turns off. */
function chosenModeOn(chosen: boolean, allHidden: boolean): boolean {
  return !chosen || allHidden;
}

/** The three switches one mode leaves on: the chosen switch turns on unless it was on alone; the others turn off. */
function switchesForMode(mode: HideMode, hidden: HiddenParts): HiddenParts {
  const allHidden = allPartsHidden(hidden);
  if (mode === 'all') {
    return { drawingsHidden: !allHidden, indicatorsHidden: !allHidden, positionsHidden: !allHidden };
  }
  return {
    drawingsHidden: mode === 'drawings' && chosenModeOn(hidden.drawingsHidden, allHidden),
    indicatorsHidden: mode === 'indicators' && chosenModeOn(hidden.indicatorsHidden, allHidden),
    positionsHidden: mode === 'positions' && chosenModeOn(hidden.positionsHidden, allHidden),
  };
}

/** Whether the hide the stored mode names is on: mode all needs all three parts hidden. */
export function isHideModeActive(state: HiddenParts & { readonly mode: HideMode }): boolean {
  if (state.mode === 'all') {
    return allPartsHidden(state);
  }
  if (state.mode === 'drawings') {
    return state.drawingsHidden;
  }
  if (state.mode === 'indicators') {
    return state.indicatorsHidden;
  }
  return state.positionsHidden;
}

/**
 * The hide settings of one mounted workspace, read from `storage` when the store is created and saved on
 * every mode change, so two workspaces never see each other's settings. `storage` is injectable for tests
 * and defaults to `localStorage` when a change is saved.
 */
export function createHideStore(storage?: Pick<Storage, 'getItem' | 'setItem'>): HideStore {
  return createStore<HideState>()((set, get) => {
    /** Stores the mode, then switches the parts as that mode asks. */
    const applyMode = (mode: HideMode): void => {
      const hidden = get();
      saveHideMode(mode, storage);
      set({ mode, ...switchesForMode(mode, hidden) });
    };
    return {
      ...NOTHING_HIDDEN,
      mode: loadHideMode(storage),
      chooseMode: applyMode,
      toggle: () => {
        applyMode(get().mode);
      },
      showAllForNewDrawing: () => {
        if (!get().drawingsHidden) {
          return;
        }
        set({ ...NOTHING_HIDDEN });
      },
    };
  });
}

/** What the hide hook throws when no provider stands above the caller. */
const MISSING_HIDE_STORE = 'useHide must be used inside a HideContext provider.';

/** The hide store as its provider and every caller reach it: one context, and one hook to read the settings. */
const hideStore = settingsContext<HideState>(MISSING_HIDE_STORE);

/** The hide settings of the mounted workspace; the provider creates the store and injects it here. */
export const HideContext = hideStore.context;

/** The hide settings of this workspace: the same settings for every caller, whether it reads or changes them. */
export const useHide = hideStore.useSettings;
