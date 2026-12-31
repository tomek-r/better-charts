import { LabelledCheckbox } from '../../../settingsForm/LabelledCheckbox';
import type { ChartSettingValue } from '../../settingFields';

/** A setting value a checkbox switches on and off, such as a colour or the unit a P&L is shown in. */
type ToggledSettingValue = Extract<ChartSettingValue, { readonly visible: boolean }>;

interface ToggledRowCheckboxProps {
  readonly label: string;
  readonly toggled: ToggledSettingValue;
  readonly onChange: (value: ChartSettingValue) => void;
}

/** The checkbox a toggled row opens with: it names the field and switches the control beside it on and off. */
export function ToggledRowCheckbox({ label, toggled, onChange }: ToggledRowCheckboxProps) {
  return (
    <LabelledCheckbox
      className="chart-settings-checkbox-row"
      checked={toggled.visible}
      onChange={(visible) => onChange({ ...toggled, visible })}
    >
      {label}
    </LabelledCheckbox>
  );
}
