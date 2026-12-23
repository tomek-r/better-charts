import type { SettingInputDefinition, SettingValues } from '../engine/settings/settingInputs';
import { defaultSettingValues, type SettingsSchema } from '../engine/settings/settingsSchema';

/** An input the dialog offers no field for: its value is stored and checked, but never edited. */
function isHiddenInput(definition: SettingInputDefinition): boolean {
  return definition.kind === 'string' && definition.hidden === true;
}

/** The input ids a reset leaves alone, because the dialog has no field that could edit them. */
function hiddenInputIds(settings: SettingsSchema): ReadonlySet<string> {
  const inputs = settings.inputs ?? [];
  return new Set(inputs.filter(isHiddenInput).map(({ id }) => id));
}

/**
 * The draft a reset to defaults builds: every input back to its default, except a hidden one, which keeps the
 * value the draft already holds because the user never had a field to change it with.
 */
export function buildResetSettingValues(settings: SettingsSchema, draft: SettingValues): SettingValues {
  const resetValues = defaultSettingValues(settings);
  const hiddenIds = hiddenInputIds(settings);
  if (hiddenIds.size === 0) {
    return resetValues;
  }
  const keptHiddenEntries = Object.entries(draft).filter(([id]) => hiddenIds.has(id));
  return { ...resetValues, ...Object.fromEntries(keptHiddenEntries) };
}
