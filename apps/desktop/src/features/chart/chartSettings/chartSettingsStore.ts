import { invoke } from '@tauri-apps/api/core';
import { isRecord } from '../../../shared/wire/unknownValues';
import { takeOverClosedChartWork } from '../closedChartWork';
import type { ChartScope } from '../useChartScope';
import { readChartSettingsLayer, type ChartSettingsLayer } from './chartSettings';

/** What the backend holds for one chart at one account and symbol: its template and its overrides. */
export interface StoredChartSettings {
  readonly templateId: string;
  readonly template: ChartSettingsLayer;
  readonly overrides: ChartSettingsLayer;
}

/**
 * Where each chart's settings live: the template it starts from and the overrides of the account
 * and symbol it shows, kept by the Rust backend in the app data folder. The interface is the whole
 * contract, so a build with another backend answers the same two calls.
 */
export interface ChartSettingsStore {
  /** The template and overrides of one chart for one account and symbol. */
  load(scope: ChartScope): Promise<StoredChartSettings>;
  /** Replaces that chart's overrides; an empty layer removes them, so the chart falls back to its template. */
  saveOverrides(scope: ChartScope, overrides: ChartSettingsLayer): Promise<void>;
}

/** The backend's two commands, named after the trait they answer. */
const LOAD_SETTINGS_COMMAND = 'load_chart_settings';
const SAVE_OVERRIDES_COMMAND = 'save_chart_setting_overrides';

/** Raised when the backend answered with settings this build cannot read; the file stays untouched. */
const UNREADABLE_SETTINGS_MESSAGE = 'Saved chart settings could not be read';

/**
 * The answered settings, both layers read by the same reader the model uses. An answer this build
 * cannot read is an error rather than the defaults, which would then be saved over what the user
 * made.
 */
function readStoredSettings(value: unknown): StoredChartSettings {
  if (!isRecord(value) || typeof value.templateId !== 'string') {
    throw new Error(UNREADABLE_SETTINGS_MESSAGE);
  }
  return {
    templateId: value.templateId,
    template: readChartSettingsLayer(value.templateSettings),
    overrides: readChartSettingsLayer(value.overrides),
  };
}

/** The store of the desktop app: the two Rust commands, and nothing else. */
export function createTauriChartSettingsStore(): ChartSettingsStore {
  return {
    load: async (scope) => {
      await takeOverClosedChartWork(scope);
      const { chartId, accountKey, symbol } = scope;
      const answered = await invoke(LOAD_SETTINGS_COMMAND, { chartId, accountKey, symbol });
      return readStoredSettings(answered);
    },
    saveOverrides: async ({ chartId, accountKey, symbol }, overrides) => {
      await invoke(SAVE_OVERRIDES_COMMAND, { chartId, accountKey, symbol, overrides });
    },
  };
}
