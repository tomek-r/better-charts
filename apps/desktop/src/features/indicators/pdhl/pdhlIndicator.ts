import type { RenderBar } from '../../chart/engine/bars/renderBar';
import type { IndicatorFrame } from '../../chart/engine/indicators/indicatorFrame';
import type { SettingValues } from '../../chart/engine/settings/settingInputs';
import { BarByBarIndicator } from '../barByBarIndicator';
import { linePlotSetting, stringSetting } from '../indicatorSettingValues';
import { PeriodOhlcTracker, periodAnchorOf, type PeriodAnchor } from '../periodAnchor';

export const TIMEFRAME_INPUT = 'timeframe';
export const DEFAULT_TIMEFRAME: PeriodAnchor = 'day';

/** The two lines a prior period projects, in the order the frame draws and the Style tab lists them. */
export const PDHL_LINES = [
  { id: 'high', title: 'Previous High', color: '#089981' },
  { id: 'low', title: 'Previous Low', color: '#F23645' },
] as const;

const PLOT_WIDTH = 1;
const NO_VALUES = [null, null] as const;

/** The two lines as the frame draws them: a level holds its price across the bar rather than sloping. */
function pdhlPlots(settings: SettingValues): IndicatorFrame['plots'] {
  return PDHL_LINES.map((line) => ({
    ...linePlotSetting(settings, line.id, { title: line.title, color: line.color, width: PLOT_WIDTH }),
    style: 'stepline' as const,
  }));
}

/** Previous Period High/Low: the highest high and the lowest low of the period before the chart's own. */
export class PdhlIndicator extends BarByBarIndicator {
  private readonly periods = new PeriodOhlcTracker();

  /** Both levels come from the period before the chart's own, so the series' first period draws none. */
  warmupBars(): number {
    return 0;
  }

  protected reset(settings: SettingValues): void {
    const anchor = stringSetting(settings, TIMEFRAME_INPUT, DEFAULT_TIMEFRAME);
    this.periods.reset(periodAnchorOf(anchor, DEFAULT_TIMEFRAME));
  }

  protected valuesAt(bar: RenderBar): readonly (number | null)[] {
    const previous = this.periods.priorAt(bar);
    if (previous === null) {
      return NO_VALUES;
    }
    return [previous.high, previous.low];
  }

  protected commit(bar: RenderBar): void {
    this.periods.commit(bar);
  }

  protected frameStyle(settings: SettingValues): Omit<IndicatorFrame, 'bars'> {
    return { plots: pdhlPlots(settings) };
  }
}
