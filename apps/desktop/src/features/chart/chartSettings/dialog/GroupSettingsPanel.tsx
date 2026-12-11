import type { ComponentType } from 'react';
import type { ChartSettings, SettingsGroupKey } from '../chartSettings';
import type { ChartSettingValue, SettingsSectionFields } from '../settingFields';
import { SettingsSection } from './SettingsSection';
import type { ChartSettingsPanelProps } from './chartSettingsPanelProps';

interface GroupSettingsPanelProps {
  readonly sections: readonly SettingsSectionFields[];
  readonly values: Readonly<Record<string, ChartSettingValue>>;
  readonly onChange: (key: string, value: ChartSettingValue) => void;
}

/** A tab that edits one group of settings: every section the group declares, in its own order. */
export function GroupSettingsPanel({ sections, values, onChange }: GroupSettingsPanelProps) {
  return (
    <>
      {sections.map((section) => (
        <SettingsSection key={section.title} section={section} values={values} onChange={onChange} />
      ))}
    </>
  );
}

/**
 * The panel of one settings group tab: the group's sections over the group's values, each edit written
 * back through the group's own with-value setter. One factory because the three group tabs differ only
 * in their sections, their group and that setter.
 */
export function groupSettingsPanel(
  sections: readonly SettingsSectionFields[],
  group: SettingsGroupKey,
  withValue: (settings: ChartSettings, key: string, value: ChartSettingValue) => ChartSettings,
): ComponentType<ChartSettingsPanelProps> {
  return function GroupSettingsPanelAdapter({ settings, onChange }: ChartSettingsPanelProps) {
    const setValue = (key: string, value: ChartSettingValue) => onChange(withValue(settings, key, value));
    return <GroupSettingsPanel sections={sections} values={settings[group]} onChange={setValue} />;
  };
}
