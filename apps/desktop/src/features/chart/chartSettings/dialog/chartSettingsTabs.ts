import { createElement, type ComponentType } from 'react';
import { CanvasIcon, ScalesIcon, StatusLineIcon } from '../../../../shared/ui/icons/sharedIcons';
import { CandlesIcon } from '../../../object-tree/CandlesIcon';
import { CANVAS_SETTINGS } from '../canvasSettings';
import type { ChartSettings, SettingsGroupKey } from '../chartSettings';
import { withCanvasValue, withScalesValue, withStatusLineValue } from '../chartSettings';
import { SCALES_SETTINGS } from '../scalesSettings';
import { STATUS_LINE_SETTINGS } from '../statusLineSettings';
import type { ChartSettingValue, SettingsSectionFields } from '../settingFields';
import { SettingsSection } from './SettingsSection';
import { SymbolSettingsPanel } from './SymbolSettingsPanel';
import type { ChartSettingsPanelProps } from './chartSettingsPanelProps';

interface GroupSettingsPanelProps {
  readonly sections: readonly SettingsSectionFields[];
  readonly values: Readonly<Record<string, ChartSettingValue>>;
  readonly onChange: (key: string, value: ChartSettingValue) => void;
}

/** A tab that edits one group of settings: every section the group declares, in its own order. */
function GroupSettingsPanel({ sections, values, onChange }: GroupSettingsPanelProps) {
  return sections.map((section) => createElement(SettingsSection, { key: section.title, section, values, onChange }));
}

/**
 * The panel of one settings group tab: the group's sections over the group's values, each edit written
 * back through the group's own with-value setter. One factory because the three group tabs differ only
 * in their sections, their group and that setter.
 */
function groupSettingsPanel(
  sections: readonly SettingsSectionFields[],
  group: SettingsGroupKey,
  withValue: (settings: ChartSettings, key: string, value: ChartSettingValue) => ChartSettings,
): ComponentType<ChartSettingsPanelProps> {
  return function GroupSettingsPanelAdapter({ settings, onChange }: ChartSettingsPanelProps) {
    const setValue = (key: string, value: ChartSettingValue) => onChange(withValue(settings, key, value));
    return createElement(GroupSettingsPanel, { sections, values: settings[group], onChange: setValue });
  };
}

/** One tab of the dialog's left column: its title, the icon beside it, and the panel it opens. */
interface ChartSettingsTab {
  readonly id: string;
  readonly title: string;
  readonly Icon: ComponentType;
  readonly Panel: ComponentType<ChartSettingsPanelProps>;
}

/** The dialog's tabs, in order; it opens on the first. A new tab is one entry here. */
export const CHART_SETTINGS_TABS: readonly ChartSettingsTab[] = [
  { id: 'symbol', title: 'Symbol', Icon: CandlesIcon, Panel: SymbolSettingsPanel },
  {
    id: 'statusLine',
    title: 'Status line',
    Icon: StatusLineIcon,
    Panel: groupSettingsPanel(STATUS_LINE_SETTINGS, 'statusLine', withStatusLineValue),
  },
  {
    id: 'scales',
    title: 'Scales and lines',
    Icon: ScalesIcon,
    Panel: groupSettingsPanel(SCALES_SETTINGS, 'scales', withScalesValue),
  },
  {
    id: 'canvas',
    title: 'Canvas',
    Icon: CanvasIcon,
    Panel: groupSettingsPanel(CANVAS_SETTINGS, 'canvas', withCanvasValue),
  },
];
