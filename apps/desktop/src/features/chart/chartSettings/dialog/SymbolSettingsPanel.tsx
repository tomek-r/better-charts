import { useId, useMemo, useState } from 'react';
import { useBridgeChartState, useBridgeConnectionSelector } from '../../../bridge/bridgeSelectors';
import { isTickBuiltInterval } from '../../../../shared/bridge/chartIntervals';
import { EXCHANGE_TIME_ZONE, chartTimeZoneOptions } from '../../timeZone/chartTimeZones';
import { Select, type SelectOption } from '../../../../shared/ui/select/Select';
import { CHART_PRICE_OPTIONS, isChartPrice, type ChartPrice } from '../chartPrice';
import { barStyleSettingSections } from '../barStyleSettings';
import { withChartPrice, withSettingValue, withTimeZone } from '../chartSettings';
import type { ChartSettingValue } from '../settingFields';
import type { ChartSettingsPanelProps } from './chartSettingsPanelProps';
import { SettingsSection } from './SettingsSection';

/** The row's visible label, which is also the select's accessible name. */
const TIME_ZONE_LABEL = 'Timezone';

/** The one zone a chart can name before the broker reports its offset: the exchange's own. */
const EXCHANGE_ONLY_OPTIONS: readonly SelectOption[] = [{ value: EXCHANGE_TIME_ZONE, label: 'Exchange' }];

/** Every zone the picker offers, or the exchange alone while the broker's offset is still unknown. */
function timeZoneOptions(atMs: number, brokerUtcOffsetMinutes: number | null): readonly SelectOption[] {
  if (brokerUtcOffsetMinutes === null) {
    return EXCHANGE_ONLY_OPTIONS;
  }
  return chartTimeZoneOptions(atMs, brokerUtcOffsetMinutes).map((option) => ({
    value: option.zone,
    label: option.label,
  }));
}

/** The zone the chart draws its times in, as one row of the settings dialog. */
function TimeZoneSettingRow({ zone, onChange }: { zone: string; onChange: (zone: string) => void }) {
  const brokerUtcOffsetMinutes = useBridgeConnectionSelector(({ status }) => status.brokerUtcOffsetMinutes) ?? null;
  // The cities' offsets are read once, when the row mounts: a label would otherwise move under the pointer
  // when a zone crosses midnight while the dialog is open. The exchange row names the broker's offset, so it
  // is rebuilt when the bridge reports that offset after the row has drawn.
  const [openedAtMs] = useState(() => Date.now());
  const options = useMemo(
    () => timeZoneOptions(openedAtMs, brokerUtcOffsetMinutes),
    [openedAtMs, brokerUtcOffsetMinutes],
  );
  return (
    <div className="chart-settings-row">
      <span>{TIME_ZONE_LABEL}</span>
      <Select ariaLabel={TIME_ZONE_LABEL} options={options} value={zone} onChange={onChange} />
    </div>
  );
}

/** The row's visible label, which is also the select's accessible name. */
const CHART_PRICE_LABEL = 'Chart price';

/** Explains which intervals the chart price applies to while a tick-built one is on screen. */
const TICK_BUILT_PRICE_HINT =
  "Applies to the tick, seconds and range intervals. Regular timeframes use MT5's symbol chart mode.";

/** Explains that the choice does nothing here, because MT5 built these bars from its own chart mode. */
const REGULAR_TIMEFRAME_PRICE_HINT =
  "No effect on this timeframe: MT5 builds its bars from the symbol's chart mode. " +
  'Applies to tick, seconds and range intervals.';

/** The price the chart builds its tick-made intervals from, and what choosing another does. */
interface ChartPriceSettingRowProps {
  readonly price: ChartPrice;
  readonly onChange: (price: ChartPrice) => void;
}

/** One row of the Symbol tab: which price the chart's tick-built intervals are built from. */
function ChartPriceSettingRow({ price, onChange }: ChartPriceSettingRowProps) {
  // The hint under the row explains which intervals the price applies to, so the select points at it.
  const hintId = useId();
  // The timeframe on screen decides whether the choice reaches the candles at all.
  const { timeframe } = useBridgeChartState();
  const hint = isTickBuiltInterval(timeframe) ? TICK_BUILT_PRICE_HINT : REGULAR_TIMEFRAME_PRICE_HINT;
  // The select answers with a plain string, so anything but a price this build offers is not an edit.
  const choosePrice = (answer: string) => {
    if (isChartPrice(answer)) {
      onChange(answer);
    }
  };
  return (
    <>
      <div className="chart-settings-row">
        <span>{CHART_PRICE_LABEL}</span>
        <Select
          ariaLabel={CHART_PRICE_LABEL}
          options={CHART_PRICE_OPTIONS}
          value={price}
          onChange={choosePrice}
          describedBy={hintId}
        />
      </div>
      <p id={hintId} className="chart-settings-hint">
        {hint}
      </p>
    </>
  );
}

/**
 * The Symbol tab: the fields the bar type on screen declares, then the zone the chart draws its times in and the
 * price its tick-built intervals are built from.
 */
export function SymbolSettingsPanel({ settings, onChange }: ChartSettingsPanelProps) {
  const { barStyle } = settings;
  const values = settings.barStyles[barStyle];
  const setValue = (key: string, value: ChartSettingValue) =>
    onChange(withSettingValue(settings, barStyle, key, value));
  return (
    <>
      {barStyleSettingSections(barStyle).map((section) => (
        <SettingsSection key={section.title} section={section} values={values} onChange={setValue} />
      ))}
      <TimeZoneSettingRow zone={settings.timeZone} onChange={(zone) => onChange(withTimeZone(settings, zone))} />
      <ChartPriceSettingRow
        price={settings.chartPrice}
        onChange={(price) => onChange(withChartPrice(settings, price))}
      />
    </>
  );
}
