// Every module states its own imports, so this block is a deliberately independent copy.
// jscpd:ignore-start
import type { RenderBar } from '../../chart/engine/bars/renderBar';
import type { IndicatorFrame, IndicatorPlot } from '../../chart/engine/indicators/indicatorFrame';
import type { SettingValues } from '../../chart/engine/settings/settingInputs';
import { BollingerWindowIndicator, type BollingerReading } from '../bollingerWindowIndicator';
import { linePlotSetting } from '../indicatorSettingValues';
import { bandFill, bandLevels, type OscillatorBands } from '../oscillatorBands';
// jscpd:ignore-end

export const PLOT_STYLE = 'plot';
export const DEFAULT_COLOR = '#2962FF';

/** The bands a %B reading is placed between: the upper at 1, the middle at 0.5 and the lower at 0. */
export const BBP_BANDS: OscillatorBands = {
  upper: { title: 'Upper Band', price: 1, color: '#787B86' },
  middle: { title: 'Middle Band', price: 0.5, color: '#787B8680' },
  lower: { title: 'Lower Band', price: 0, color: '#787B86' },
  background: '#787B861A',
};

/** The reading is a share of the band width, so it is written with two decimals of its own. */
const BBP_PRECISION = 2;
/** Bands that closed onto each other leave no width to measure, so the reading sits halfway between them. */
const FLAT_READING = 0.5;
const PLOT_TITLE = 'BB %B';
const PLOT_WIDTH = 1;

/** The one line the %B reading draws, titled the way the legend names it. */
function percentBPlot(settings: SettingValues): IndicatorPlot {
  return linePlotSetting(settings, PLOT_STYLE, { title: PLOT_TITLE, color: DEFAULT_COLOR, width: PLOT_WIDTH });
}

/** Where the source sits between the two bands: 0 on the lower one, 1 on the upper one. */
function percentBOfReading(reading: BollingerReading): number {
  const upper = reading.basis + reading.deviation;
  const lower = reading.basis - reading.deviation;
  if (upper === lower) {
    return FLAT_READING;
  }
  return (reading.source - lower) / (upper - lower);
}

/** Bollinger Bands %B: where the source sits inside the bands, measured against their width. */
export class BbpIndicator extends BollingerWindowIndicator {
  protected valuesAt(bar: RenderBar): readonly (number | null)[] {
    return this.measuredAt(bar, percentBOfReading);
  }

  protected frameStyle(settings: SettingValues): Omit<IndicatorFrame, 'bars'> {
    return {
      plots: [percentBPlot(settings)],
      levels: bandLevels(settings, BBP_BANDS),
      fills: bandFill(settings, BBP_BANDS.background),
      precision: BBP_PRECISION,
    };
  }
}
