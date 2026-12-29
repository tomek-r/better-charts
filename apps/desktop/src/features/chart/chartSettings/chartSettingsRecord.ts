import { createFieldStore, type FieldStore } from '../../../shared/store/fieldStore';
import { chartSettingsOverrides, resolveChartSettings, type ChartSettings } from './chartSettings';
import { createTauriChartSettingsStore, type ChartSettingsStore, type StoredChartSettings } from './chartSettingsStore';

/** The settings the chart holds for the scope on screen, and the preview the dialog is trying. */
export interface SettingsState {
  /** The scope the settings were loaded for; undefined while the chart had none to load. */
  readonly scopeKey: string | undefined;
  /** The raw layers from which `template` and `kept` were resolved, kept so theme switches re-apply defaults. */
  readonly stored?: StoredChartSettings;
  readonly template: ChartSettings;
  readonly kept: ChartSettings;
  readonly preview: ChartSettings | undefined;
  /** Whether the user already chose settings for this scope, which a late load must not overwrite. */
  readonly chosenByUser: boolean;
}

/** What one chart's settings record holds: which chart it is, and the settings loaded for its scope. */
export interface ChartSettingsFields {
  /** The chart the app draws; undefined when the record was created without its id. */
  chartId: string | undefined;
  /** The settings of the scope on screen; undefined until a load answers. */
  state: SettingsState | undefined;
}

/**
 * One chart's settings, created outside React: the backend they are kept in, and the identity and
 * loaded state every scope of that chart reads. Two scopes handed the same record read the one
 * state, so the chart's own pane and the header that names it load, save and apply it once.
 */
export interface ChartSettingsRecord {
  readonly settingsStore: ChartSettingsStore;
  readonly fieldStore: FieldStore<ChartSettingsFields>;
}

/** The state one scope's settings start as: its template, and the kept settings it resolves to. */
export function settingsState(scopeKey: string | undefined, stored: StoredChartSettings | undefined): SettingsState {
  const template = stored === undefined ? resolveChartSettings([]) : resolveChartSettings([stored.template]);
  const kept = stored === undefined ? template : resolveChartSettings([stored.template, stored.overrides]);
  return { scopeKey, stored, template, kept, preview: undefined, chosenByUser: false };
}

/** Re-resolves `template` and `kept` against the active theme while preserving explicit user overrides. */
export function rethemeSettings(current: SettingsState | undefined): SettingsState | undefined {
  if (current === undefined) {
    return undefined;
  }
  const { stored } = current;
  if (stored !== undefined) {
    const template = resolveChartSettings([stored.template]);
    const kept = resolveChartSettings([stored.template, stored.overrides]);
    return { ...current, template, kept };
  }
  const overrides = chartSettingsOverrides(current.template, current.kept);
  const template = resolveChartSettings([]);
  const kept = resolveChartSettings([overrides]);
  return { ...current, template, kept };
}

/** The state a load answers with, unless the user already chose settings for this same scope. */
export function loadedSettings(
  current: SettingsState | undefined,
  scopeKey: string | undefined,
  stored: StoredChartSettings | undefined,
): SettingsState {
  if (current !== undefined && current.chosenByUser && current.scopeKey === scopeKey) {
    return current;
  }
  return settingsState(scopeKey, stored);
}

/** The state of the scope on screen: the one loaded for it, or the defaults while it has none. */
export function scopeSettings(current: SettingsState | undefined, scopeKey: string | undefined): SettingsState {
  if (current !== undefined && current.scopeKey === scopeKey) {
    return current;
  }
  return settingsState(scopeKey, undefined);
}

/** One chart's settings, named by the chart id the caller already knows when it has one. */
export function createChartSettingsRecord(chartId?: string): ChartSettingsRecord {
  return {
    settingsStore: createTauriChartSettingsStore(),
    fieldStore: createFieldStore<ChartSettingsFields>({ chartId, state: undefined }),
  };
}
