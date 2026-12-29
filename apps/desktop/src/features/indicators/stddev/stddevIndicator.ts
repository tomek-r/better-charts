import type { IndicatorFrame, IndicatorPlot } from '../../chart/engine/indicators/indicatorFrame';
import type { SettingInputSource, SettingValues } from '../../chart/engine/settings/settingInputs';
import type { WindowSettings } from '../closedValueWindow';
import { linePlotSetting } from '../indicatorSettingValues';
import { WindowIndicator } from '../windowIndicator';
import { windowMean, windowPopulationStdev } from '../windowStats';

export const PLOT_STYLE = 'plot';
export const DEFAULT_LENGTH = 20;
export const DEFAULT_SOURCE: SettingInputSource = 'close';
export const DEFAULT_COLOR = '#2962FF';

const PLOT_TITLE = 'StdDev';
const PLOT_WIDTH = 1;
const DEFAULT_WINDOW_SETTINGS: WindowSettings = { length: DEFAULT_LENGTH, source: DEFAULT_SOURCE };

/** The one line the standard deviation draws, titled the way the legend names it. */
function deviationPlot(settings: SettingValues): IndicatorPlot {
  return linePlotSetting(settings, PLOT_STYLE, { title: PLOT_TITLE, color: DEFAULT_COLOR, width: PLOT_WIDTH });
}

/**
 * Pine's `ta.stdev` over the indicator's source: how far the newest `length` source values sit from their mean,
 * measured as a population deviation.
 */
export class StdDevIndicator extends WindowIndicator {
  protected readonly defaults: WindowSettings = DEFAULT_WINDOW_SETTINGS;

  protected measure(values: readonly number[]): number {
    return windowPopulationStdev(values, windowMean(values));
  }

  protected frameStyle(settings: SettingValues): Omit<IndicatorFrame, 'bars'> {
    return { plots: [deviationPlot(settings)] };
  }
}
