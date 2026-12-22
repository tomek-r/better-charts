import { createStore, type StoreApi } from 'zustand/vanilla';
import { writeStoredJson } from '../../../shared/storedValue';
import { storedFields, storedSwitch } from '../storedSettings';
import { settingsContext } from '../settingsContext';

export type LockMode = 'drawings' | 'indicators' | 'all';

export interface LockSettings {
  mode: LockMode;
  drawingsLocked: boolean;
  indicatorsLocked: boolean;
}

/** Where the chart lock's settings are kept between runs. */
export const LOCK_SETTINGS_KEY = 'better-charts.chart-lock';

/** The lock as it starts: mode all, with both locks off. */
export const DEFAULT_LOCK_SETTINGS: LockSettings = {
  mode: 'all',
  drawingsLocked: false,
  indicatorsLocked: false,
};

/** A stored lock mode, or nothing when the field is missing or names no mode. */
function storedLockMode(value: unknown): LockMode | undefined {
  return value === 'drawings' || value === 'indicators' || value === 'all' ? value : undefined;
}

/**
 * The stored lock settings. Every field is checked on its own, so one malformed field falls back to its
 * own default and leaves the fields beside it as they were saved. `storage` is injectable for tests.
 */
export function loadLockSettings(storage?: Pick<Storage, 'getItem'>): LockSettings {
  const stored = storedFields(LOCK_SETTINGS_KEY, storage);
  return {
    mode: storedLockMode(stored.mode) ?? DEFAULT_LOCK_SETTINGS.mode,
    drawingsLocked: storedSwitch(stored.drawingsLocked) ?? DEFAULT_LOCK_SETTINGS.drawingsLocked,
    indicatorsLocked: storedSwitch(stored.indicatorsLocked) ?? DEFAULT_LOCK_SETTINGS.indicatorsLocked,
  };
}

/** Writes the settings as they stand, so the next run reads them back. */
function saveLockSettings(settings: LockSettings, storage?: Pick<Storage, 'setItem'>): void {
  writeStoredJson(LOCK_SETTINGS_KEY, settings, storage);
}

/** The settings `state` holds, leaving out the commands that change them. */
function settingsOf(state: LockSettings): LockSettings {
  return {
    mode: state.mode,
    drawingsLocked: state.drawingsLocked,
    indicatorsLocked: state.indicatorsLocked,
  };
}

/** The chosen switch turns on when it was off or both were on; alone it turns off. */
function chosenModeOn(chosen: boolean, other: boolean): boolean {
  return !chosen || other;
}

/** The two switches one mode leaves on: a chosen switch turns on unless it was on alone; the other turns off. */
function switchesForMode(
  mode: LockMode,
  drawingsLocked: boolean,
  indicatorsLocked: boolean,
): Pick<LockSettings, 'drawingsLocked' | 'indicatorsLocked'> {
  if (mode === 'all') {
    const bothOn = drawingsLocked && indicatorsLocked;
    return { drawingsLocked: !bothOn, indicatorsLocked: !bothOn };
  }
  if (mode === 'drawings') {
    return {
      drawingsLocked: chosenModeOn(drawingsLocked, indicatorsLocked),
      indicatorsLocked: false,
    };
  }
  return {
    drawingsLocked: false,
    indicatorsLocked: chosenModeOn(indicatorsLocked, drawingsLocked),
  };
}

/** Whether the lock the stored mode names is on: mode all needs both locks on. */
export function isLockModeActive(settings: LockSettings): boolean {
  if (settings.mode === 'all') {
    return settings.drawingsLocked && settings.indicatorsLocked;
  }
  if (settings.mode === 'drawings') {
    return settings.drawingsLocked;
  }
  return settings.indicatorsLocked;
}

/** What a lock store holds: the lock settings and the commands that change them. */
export interface LockSettingsState extends LockSettings {
  /** Stores the mode, then switches the locks as that mode asks. */
  chooseMode: (mode: LockMode) => void;
  /** Switches the locks as choosing the stored mode again would. */
  toggle: () => void;
  /** Switches only the drawings lock off, leaving the mode and the indicators lock as they were. */
  releaseDrawings: () => void;
}

export type LockSettingsStore = StoreApi<LockSettingsState>;

/**
 * The lock settings of one mounted workspace, read from `storage` when the store is created and saved on
 * every change, so two workspaces never see each other's settings. `storage` is injectable for tests and
 * defaults to `localStorage` when a change is saved.
 */
export function createLockStore(storage?: Pick<Storage, 'getItem' | 'setItem'>): LockSettingsStore {
  return createStore<LockSettingsState>()((set, get) => {
    /** Applies a change and saves the settings it leaves behind. */
    const commit = (changes: Partial<LockSettings>): void => {
      set(changes);
      saveLockSettings(settingsOf(get()), storage);
    };
    const applyMode = (mode: LockMode): void => {
      const { drawingsLocked, indicatorsLocked } = get();
      commit({ mode, ...switchesForMode(mode, drawingsLocked, indicatorsLocked) });
    };
    return {
      ...loadLockSettings(storage),
      chooseMode: applyMode,
      toggle: () => {
        applyMode(get().mode);
      },
      releaseDrawings: () => {
        commit({ drawingsLocked: false });
      },
    };
  });
}

/** What the lock hook throws when no provider stands above the caller. */
const MISSING_LOCK_STORE = 'useLock must be used inside a LockContext provider.';

/** The lock store as its provider and every caller reach it: one context, and one hook to read the settings. */
const lockStore = settingsContext<LockSettingsState>(MISSING_LOCK_STORE);

/** The lock settings of the mounted workspace; the provider creates the store and injects it here. */
export const LockContext = lockStore.context;

/** The lock settings of this workspace: the same settings for every caller, whether it reads or changes them. */
export const useLock = lockStore.useSettings;
