import { setAsksBeforeTabClose, useAsksBeforeTabClose } from '../chart-tabs/tabCloseConfirmation';
import { SettingsCheckboxField } from './SettingsTextField';

/** App Settings -> Appearance: the switch that asks before a chart tab closes. */
export function ChartTabsSettingsSection() {
  const asks = useAsksBeforeTabClose();

  return (
    <>
      <h3>Chart tabs</h3>
      <SettingsCheckboxField label="Ask before closing a tab" checked={asks} onChange={setAsksBeforeTabClose} />
      <p className="settings-hint">Shows a question before a chart tab closes. Applies at once.</p>
    </>
  );
}
