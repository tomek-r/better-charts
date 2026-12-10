import { CHART_PRICE_OPTIONS, isChartPrice, type ChartPrice } from '../chartPrice';
import { Select } from '../../../../shared/ui/select/Select';

/** The row's visible label, which is also the select's accessible name. */
const CHART_PRICE_LABEL = 'Chart price';

/** The price the chart builds its tick-made intervals from, and what choosing another does. */
interface ChartPriceSettingRowProps {
  readonly price: ChartPrice;
  readonly onChange: (price: ChartPrice) => void;
}

/** One row of the Symbol tab: which price the chart's tick-built intervals are built from. */
export function ChartPriceSettingRow({ price, onChange }: ChartPriceSettingRowProps) {
  // The select answers with a plain string, so anything but a price this build offers is not an edit.
  const choosePrice = (answer: string) => {
    if (isChartPrice(answer)) {
      onChange(answer);
    }
  };
  return (
    <div className="chart-settings-row">
      <span>{CHART_PRICE_LABEL}</span>
      <Select ariaLabel={CHART_PRICE_LABEL} options={CHART_PRICE_OPTIONS} value={price} onChange={choosePrice} />
    </div>
  );
}
