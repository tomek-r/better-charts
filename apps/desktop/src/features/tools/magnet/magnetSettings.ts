import { createStore, type StoreApi } from 'zustand/vanilla';
import { writeStoredJson } from '../../../shared/storedValue';
import { storedFields, storedSwitch } from '../storedSettings';
import { settingsContext } from '../settingsContext';
import type { MagnetMode, MagnetSettings } from '../../chart/engine/tools/magnet';

export type { MagnetSettings };

/** Where the drawing magnet's settings are kept between runs. */
export const MAGNET_SETTINGS_KEY = 'better-charts.drawing-magnet';

/** The magnet as it starts: off, weak, and offering only the prices the bars themselves offer. */
export const DEFAULT_MAGNET_SETTINGS: MagnetSettings = {
  enabled: false,
  mode: 'weak',
  snapToIndicators: false,
};

/** A stored mode, or nothing when the field is missing or names no mode. */
function storedMode(value: unknown): MagnetMode | undefined {
  return value === 'weak' || value === 'strong' ? value : undefined;
}

/**
 * The stored magnet settings. Every field is checked on its own, so one malformed field falls back to its
 * own default and leaves the fields beside it as they were saved. `storage` is injectable for tests.
 */
export function loadMagnetSettings(storage?: Pick<Storage, 'getItem'>): MagnetSettings {
  const stored = storedFields(MAGNET_SETTINGS_KEY, storage);
  return {
    enabled: storedSwitch(stored.enabled) ?? DEFAULT_MAGNET_SETTINGS.enabled,
    mode: storedMode(stored.mode) ?? DEFAULT_MAGNET_SETTINGS.mode,
    snapToIndicators: storedSwitch(stored.snapToIndicators) ?? DEFAULT_MAGNET_SETTINGS.snapToIndicators,
  };
}

/** Writes the settings as they stand, so the next run reads them back. */
function saveMagnetSettings(settings: MagnetSettings, storage?: Pick<Storage, 'setItem'>): void {
  writeStoredJson(MAGNET_SETTINGS_KEY, settings, storage);
}

/** The settings `state` holds, leaving out the commands that change them. */
function settingsOf(state: MagnetSettings): MagnetSettings {
  return { enabled: state.enabled, mode: state.mode, snapToIndicators: state.snapToIndicators };
}

/** What a magnet store holds: the magnet's settings and the one command that changes each of them. */
export interface MagnetSettingsState extends MagnetSettings {
  /** Switches the magnet on or off, and saves the choice. */
  setEnabled: (enabled: boolean) => void;
  /** Chooses how far the magnet reaches; choosing a mode is asking for the magnet, so it arrives on. */
  chooseMode: (mode: MagnetMode) => void;
  /** Says whether indicator plots offer prices, and saves the choice. */
  setSnapToIndicators: (snap: boolean) => void;
}

export type MagnetSettingsStore = StoreApi<MagnetSettingsState>;

/**
 * The magnet settings of one mounted workspace, read from `storage` when the store is created and saved on
 * every change, so two workspaces never see each other's settings. `storage` is injectable for tests and
 * defaults to `localStorage` when a change is saved.
 */
export function createMagnetStore(storage?: Pick<Storage, 'getItem' | 'setItem'>): MagnetSettingsStore {
  return createStore<MagnetSettingsState>()((set, get) => {
    /** Applies a change and saves the settings it leaves behind. */
    const commit = (changes: Partial<MagnetSettings>): void => {
      set(changes);
      saveMagnetSettings(settingsOf(get()), storage);
    };
    return {
      ...loadMagnetSettings(storage),
      setEnabled: (enabled) => {
        commit({ enabled });
      },
      chooseMode: (mode) => {
        commit({ mode, enabled: true });
      },
      setSnapToIndicators: (snapToIndicators) => {
        commit({ snapToIndicators });
      },
    };
  });
}

/** What the magnet hook throws when no provider stands above the caller. */
const MISSING_MAGNET_STORE = 'useMagnet must be used inside a MagnetContext provider.';

/** The magnet store as its provider and every caller reach it: one context, and one hook to read the settings. */
const magnetStore = settingsContext<MagnetSettingsState>(MISSING_MAGNET_STORE);

/** The magnet settings of the mounted workspace; the provider creates the store and injects it here. */
export const MagnetContext = magnetStore.context;

/** The magnet settings of this workspace: the same settings for every caller, whether it reads or changes them. */
export const useMagnet = magnetStore.useSettings;
