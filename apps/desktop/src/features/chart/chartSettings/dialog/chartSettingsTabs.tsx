import type { ComponentType } from 'react';
import { CanvasIcon, ScalesIcon, StatusLineIcon, TradingIcon } from '../../../../shared/ui/icons/sharedIcons';
import { CandlesIcon } from '../../../object-tree/CandlesIcon';
import { canvasSettingsSections } from '../canvasSettings';
import type { ChartSettings, SettingsGroupKey } from '../chartSettings';
import { withCanvasValue, withScalesValue, withStatusLineValue } from '../chartSettings';
import { scalesSettingsSections } from '../scalesSettings';
import { statusLineSettingsSections } from '../statusLineSettings';
import type { ChartSettingValue, SettingsSectionFields } from '../settingFields';
import { SettingsSection } from './SettingsSection';
import { TradingSettingsPanel } from './TradingSettingsPanel';
import { SymbolSettingsPanel } from './SymbolSettingsPanel';
import type { ChartSettingsPanelProps } from './chartSettingsPanelProps';

/**
 * The panel of one settings group tab: the group's sections over the group's values, each edit written back
 * through the group's own with-value setter. One factory because the group tabs differ only in those.
 */
function groupSettingsPanel(
  readSections: () => readonly SettingsSectionFields[],
  group: SettingsGroupKey,
  withValue: (settings: ChartSettings, key: string, value: ChartSettingValue) => ChartSettings,
): ComponentType<ChartSettingsPanelProps> {
  function GroupSettingsPanel({ settings, onChange }: ChartSettingsPanelProps) {
    const setValue = (key: string, value: ChartSettingValue) => onChange(withValue(settings, key, value));
    return (
      <>
        {readSections().map((section) => (
          <SettingsSection key={section.title} section={section} values={settings[group]} onChange={setValue} />
        ))}
      </>
    );
  }
  return GroupSettingsPanel;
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
    Panel: groupSettingsPanel(statusLineSettingsSections, 'statusLine', withStatusLineValue),
  },
  {
    id: 'scales',
    title: 'Scales and lines',
    Icon: ScalesIcon,
    Panel: groupSettingsPanel(scalesSettingsSections, 'scales', withScalesValue),
  },
  {
    id: 'canvas',
    title: 'Canvas',
    Icon: CanvasIcon,
    Panel: groupSettingsPanel(canvasSettingsSections, 'canvas', withCanvasValue),
  },
  {
    id: 'trading',
    title: 'Trading',
    Icon: TradingIcon,
    Panel: TradingSettingsPanel,
  },
];
