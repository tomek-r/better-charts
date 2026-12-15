import { useOneClickTradingToggle } from '../execution/useOneClickTradingToggle';
import { SettingsCheckboxField } from './SettingsTextField';

/** App Settings -> Trading: the app-wide one-click trading switch. */
export function OneClickTradingSection() {
  const { enabled, requestChange, confirmation } = useOneClickTradingToggle();

  return (
    <>
      <h3>One-click trading</h3>
      <SettingsCheckboxField label="One-click trading" checked={enabled} onChange={requestChange} />
      <p className="settings-hint">
        Sends orders, position closes, partial closes, and reversals immediately, without a confirmation step or review.
        MT5 OrderCheck still runs before every order and the trading safety gates stay active.
      </p>
      {confirmation}
    </>
  );
}
