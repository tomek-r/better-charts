import type { IndicatorFrame, IndicatorPlot } from '../../chart/engine/indicators/indicatorFrame';
import type { SettingInputSource, SettingValues } from '../../chart/engine/settings/settingInputs';
import type { WindowSettings } from '../closedValueWindow';
import { linePlotSetting } from '../indicatorSettingValues';
import { bandFill, bandLevels } from '../oscillatorBands';
import { CCI_BANDS } from '../oscillatorBandSets';
import { WindowIndicator } from '../windowIndicator';
import { windowMean, windowMeanAbsDeviation } from '../windowStats';

export const PLOT_STYLE = 'plot';
export const DEFAULT_LENGTH = 20;
export const DEFAULT_SOURCE: SettingInputSource = 'hlc3';
export const DEFAULT_COLOR = '#2962FF';
export const CCI_PRECISION = 2;

const PLOT_TITLE = 'CCI';
const PLOT_WIDTH = 1;
/** The scale most of a window's readings fall inside: one hundredth of the mean deviation over 0.015. */
const MEAN_DEVIATION_FACTOR = 0.015;
/** A window the source never moved in leaves no deviation to measure the mean against, so it reads zero. */
const FLAT_READING = 0;
const DEFAULT_WINDOW_SETTINGS: WindowSettings = { length: DEFAULT_LENGTH, source: DEFAULT_SOURCE };

/** The one line the index draws, titled the way the legend names it. */
function cciPlot(settings: SettingValues): IndicatorPlot {
  return linePlotSetting(settings, PLOT_STYLE, { title: PLOT_TITLE, color: DEFAULT_COLOR, width: PLOT_WIDTH });
}

/**
 * The Commodity Channel Index: how far the source sits from the mean of its window, measured in the mean
 * absolute deviations of that same window.
 */
export class CciIndicator extends WindowIndicator {
  protected readonly defaults: WindowSettings = DEFAULT_WINDOW_SETTINGS;

  protected measure(values: readonly number[]): number {
    const mean = windowMean(values);
    const deviation = windowMeanAbsDeviation(values, mean);
    if (deviation === 0) {
      return FLAT_READING;
    }
    // The window hands the bar's own source value last, on top of the closed values it holds.
    const source = values[values.length - 1];
    return (source - mean) / (MEAN_DEVIATION_FACTOR * deviation);
  }

  protected frameStyle(settings: SettingValues): Omit<IndicatorFrame, 'bars'> {
    return {
      plots: [cciPlot(settings)],
      levels: bandLevels(settings, CCI_BANDS),
      fills: bandFill(settings, CCI_BANDS.background),
      precision: CCI_PRECISION,
    };
  }
}
