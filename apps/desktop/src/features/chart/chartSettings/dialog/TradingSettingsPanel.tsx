import { useOneClickTradingToggle } from '../../../execution/useOneClickTradingToggle';
import { LabelledCheckbox } from '../../settingsForm/LabelledCheckbox';
import { withTradingValue } from '../chartSettings';
import { TRADING_SETTINGS } from '../tradingSettings';
import { SettingsSection } from './SettingsSection';
import type { ChartSettingsPanelProps } from './chartSettingsPanelProps';

/**
 * Chart Settings -> Trading: the per-chart trading appearance sections plus the app-wide
 * execution switch, which is never stored in chart settings or templates.
 */
export function TradingSettingsPanel({ settings, onChange }: ChartSettingsPanelProps) {
  const { enabled: oneClickTrading, requestChange, confirmation } = useOneClickTradingToggle();

  return (
    <>
      {TRADING_SETTINGS.map((section) => (
        <SettingsSection
          key={section.title}
          section={section}
          values={settings.trading}
          onChange={(key, value) => onChange(withTradingValue(settings, key, value))}
        />
      ))}
      <section>
        <h3>Execution</h3>
        <div className="chart-settings-row chart-settings-row-wide">
          <LabelledCheckbox className="chart-settings-checkbox-row" checked={oneClickTrading} onChange={requestChange}>
            One-click trading
          </LabelledCheckbox>
          <p className="chart-settings-hint">
            App-wide setting. Send orders, closes, and reversals immediately without confirmation. MT5 OrderCheck still
            runs before every order.
          </p>
        </div>
      </section>
      {confirmation}
    </>
  );
}
